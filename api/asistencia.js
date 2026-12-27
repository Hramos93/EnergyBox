import { getVenezuelaDateString } from './_lib/botFlows.js';
import {
  VALID_ATTENDANCE_SHIFTS,
  buildCoachSessionCookie,
  createCoachSessionToken,
  getCoachSigningSecret,
  listAthletesForAttendance,
  parseSessionCookieFromRequest,
  recordAttendanceBatchInSupabase,
  recordTrialVisitorInSupabase,
  validateAttendanceDateWindow,
  verifyCoachCredentials,
  verifyCoachSessionToken
} from './_lib/coachAttendance.js';
import {
  applyApiSecurityHeaders,
  checkPersistentRateLimit,
  getClientIpHash,
  getQueryParam,
  isAllowedOrigin,
  readJsonBody,
  resetPersistentRateLimit,
  sendJson
} from './_lib/httpSecurity.js';
import {
  sendCoachAttendanceTelegramReport,
  sendCoachSecurityAlertTelegram,
  sendTrialVisitorTelegramAlert
} from './_lib/telegramAlerts.js';

const MAX_BODY_BYTES = 16 * 1024;
const LOGIN_WINDOW_SECONDS = 15 * 60; // 15 minutos
const MAX_FAILED_LOGINS = 5;
const ALERT_FAILED_THRESHOLD = 3;
const failedLoginBuckets = new Map();

export function clearCoachLoginRateLimiter() {
  failedLoginBuckets.clear();
}

/**
 * Vercel Serverless Function: /api/asistencia
 * - GET: Requiere cookie HttpOnly firmada. Devuelve lista de atletas (0 teléfonos/finanzas).
 * - POST (login | logout | record): Autenticación individual Rosdelys/Alexander,
 *   descuento de clases por turno y reporte automático al Telegram del dueño.
 */
export default async function handler(req, res) {
  applyApiSecurityHeaders(res, { referrerPolicy: 'no-referrer' });

  const signingSecret = getCoachSigningSecret();
  if (!signingSecret) {
    console.error('[Asistencia API] Falta secreto de firma (WHATSAPP_APP_SECRET o COACH_SESSION_SECRET).');
    return sendJson(res, 500, { ok: false, message: 'Error de configuración en el servidor.' });
  }

  // -------------------------------------------------------------------------
  // 1. GET /api/asistencia -> Consultar atletas del turno (Sesión requerida)
  // -------------------------------------------------------------------------
  if (req.method === 'GET') {
    const rawCookie = parseSessionCookieFromRequest(req);
    const session = verifyCoachSessionToken(rawCookie, signingSecret);
    if (!session) {
      return sendJson(res, 401, { ok: false, authenticated: false });
    }

    const requestedDate = getQueryParam(req, 'fecha') || getVenezuelaDateString();
    const dateCheck = validateAttendanceDateWindow(requestedDate);
    if (!dateCheck.valid) {
      return sendJson(res, 400, { ok: false, message: dateCheck.error });
    }

    const requestedShift = getQueryParam(req, 'turno') || '6:30 AM';
    const safeShift = VALID_ATTENDANCE_SHIFTS.includes(requestedShift)
      ? requestedShift
      : '6:30 AM';

    const listRes = await listAthletesForAttendance({
      fecha: dateCheck.fecha,
      turno: safeShift
    });

    if (!listRes.ok) {
      console.error('[Asistencia API] Error listando atletas:', listRes.error);
      return sendJson(res, 503, {
        ok: false,
        message: 'No se pudo cargar la lista de atletas. Verifica la conexión con Supabase.'
      });
    }

    return sendJson(res, 200, {
      ok: true,
      authenticated: true,
      coach: session.coach,
      fecha: listRes.fecha,
      turno: listRes.turno,
      athletes: listRes.athletes
    });
  }

  // -------------------------------------------------------------------------
  // 2. POST /api/asistencia -> Login, Logout o Registro de Asistencia
  // -------------------------------------------------------------------------
  if (req.method === 'POST') {
    if (!isAllowedOrigin(req)) {
      return sendJson(res, 403, { ok: false, message: 'Origen no permitido.' });
    }

    const contentType = String(req.headers?.['content-type'] || '').toLowerCase();
    if (!contentType.includes('application/json')) {
      return sendJson(res, 415, { ok: false, message: 'Content-Type inválido.' });
    }

    let body;
    try {
      body = await readJsonBody(req, MAX_BODY_BYTES);
    } catch (err) {
      if (err.message === 'PAYLOAD_TOO_LARGE') {
        return sendJson(res, 413, { ok: false, message: 'Solicitud demasiado grande.' });
      }
      return sendJson(res, 400, { ok: false, message: 'JSON inválido.' });
    }

    const action = String(body?.action || '').trim();

    // A) Cerrar sesión
    if (action === 'logout') {
      res.setHeader('Set-Cookie', buildCoachSessionCookie('', 0));
      return sendJson(res, 200, { ok: true });
    }

    // B) Iniciar sesión con clave individual por entrenador
    if (action === 'login') {
      const ipHash = getClientIpHash(req);
      const lockCheck = await checkPersistentRateLimit({
        scope: 'coach_login',
        ipHash,
        windowSeconds: LOGIN_WINDOW_SECONDS,
        maxAttempts: MAX_FAILED_LOGINS,
        increment: false,
        localMap: failedLoginBuckets
      });

      if (!lockCheck.allowed) {
        return sendJson(res, 429, {
          ok: false,
          message: 'Acceso bloqueado temporalmente por seguridad (15 min).'
        });
      }

      const coach = String(body?.coach || '').trim();
      const accessKey = String(body?.accessKey || '');
      const check = verifyCoachCredentials(coach, accessKey);

      if (!check.valid) {
        if (check.reason === 'COACH_KEY_NOT_CONFIGURED') {
          return sendJson(res, 503, {
            ok: false,
            message: `La clave de ${coach} aún no está configurada en Vercel.`
          });
        }

        const attemptState = await checkPersistentRateLimit({
          scope: 'coach_login',
          ipHash,
          windowSeconds: LOGIN_WINDOW_SECONDS,
          maxAttempts: MAX_FAILED_LOGINS,
          increment: true,
          alertThreshold: ALERT_FAILED_THRESHOLD,
          localMap: failedLoginBuckets
        });

        if (
          attemptState.shouldAlert &&
          process.env.TELEGRAM_BOT_TOKEN &&
          process.env.TELEGRAM_CHAT_ID
        ) {
          await sendCoachSecurityAlertTelegram({
            attemptedCoach: coach,
            failedAttempts: attemptState.count
          });
        }

        return sendJson(res, 401, {
          ok: false,
          message: 'Clave de entrenador incorrecta.'
        });
      }

      await resetPersistentRateLimit({
        scope: 'coach_login',
        ipHash,
        localMap: failedLoginBuckets
      });
      const token = createCoachSessionToken(check.coach, signingSecret);
      res.setHeader('Set-Cookie', buildCoachSessionCookie(token));

      return sendJson(res, 200, {
        ok: true,
        coach: check.coach
      });
    }

    // C) Registrar asistencia del turno (requiere cookie de sesión válida)
    if (action === 'record') {
      const rawCookie = parseSessionCookieFromRequest(req);
      const session = verifyCoachSessionToken(rawCookie, signingSecret);
      if (!session) {
        return sendJson(res, 401, {
          ok: false,
          message: 'Tu sesión expiró. Vuelve a ingresar tu clave.'
        });
      }

      const dateCheck = validateAttendanceDateWindow(body?.fecha);
      if (!dateCheck.valid) {
        return sendJson(res, 400, { ok: false, message: dateCheck.error });
      }

      const turno = String(body?.turno || '').trim();
      if (!VALID_ATTENDANCE_SHIFTS.includes(turno)) {
        return sendJson(res, 400, { ok: false, message: 'Selecciona un turno válido.' });
      }

      const batchRes = await recordAttendanceBatchInSupabase({
        athleteUids: body?.athleteUids,
        fecha: dateCheck.fecha,
        turno,
        entrenador: session.coach // Siempre forzado desde la cookie firmada
      });

      if (!batchRes.ok) {
        const msg =
          batchRes.error === 'EMPTY_ATHLETE_SELECTION'
            ? 'Selecciona al menos un atleta presente.'
            : 'No se pudo guardar la asistencia en este momento.';
        return sendJson(res, 400, { ok: false, message: msg });
      }

      if (
        batchRes.recordedCount > 0 &&
        process.env.TELEGRAM_BOT_TOKEN &&
        process.env.TELEGRAM_CHAT_ID
      ) {
        await sendCoachAttendanceTelegramReport({
          entrenador: session.coach,
          fecha: dateCheck.fecha,
          turno,
          recordedCount: batchRes.recordedCount,
          recordedNames: batchRes.recordedNames,
          alerts: batchRes.alerts
        });
      }

      console.info(
        '[Asistencia API] Turno registrado:',
        JSON.stringify({
          coach: session.coach,
          turno,
          recordedCount: batchRes.recordedCount,
          alreadyMarkedCount: batchRes.alreadyMarkedCount,
          alertsCount: batchRes.alerts.length
        })
      );

      // Respuesta limpia sin números telefónicos de atletas
      return sendJson(res, 200, {
        ok: true,
        coach: session.coach,
        recordedCount: batchRes.recordedCount,
        alreadyMarkedCount: batchRes.alreadyMarkedCount
      });
    }

    // D) Registrar Visitante / 1.ª Clase Gratis (requiere cookie de sesión válida, 0 fuga de teléfono)
    if (action === 'record_visitor') {
      const rawCookie = parseSessionCookieFromRequest(req);
      const session = verifyCoachSessionToken(rawCookie, signingSecret);
      if (!session) {
        return sendJson(res, 401, {
          ok: false,
          message: 'Tu sesión expiró. Vuelve a ingresar tu clave.'
        });
      }

      const dateCheck = validateAttendanceDateWindow(body?.fecha);
      if (!dateCheck.valid) {
        return sendJson(res, 400, { ok: false, message: dateCheck.error });
      }

      const turno = String(body?.turno || '').trim();
      if (!VALID_ATTENDANCE_SHIFTS.includes(turno)) {
        return sendJson(res, 400, { ok: false, message: 'Selecciona un turno válido.' });
      }

      const visRes = await recordTrialVisitorInSupabase({
        nombreCompleto: body?.nombreCompleto,
        telefono: body?.telefono,
        notaCoach: body?.notaCoach,
        fecha: dateCheck.fecha,
        turno,
        entrenador: session.coach
      });

      if (!visRes.ok) {
        const errMsg =
          visRes.error === 'INVALID_VISITOR_NAME'
            ? 'Escribe el nombre y apellido del visitante.'
            : visRes.error === 'INVALID_VISITOR_PHONE'
              ? 'El WhatsApp opcional no tiene un formato válido (ej. 0414-1234567).'
              : 'No se pudo registrar al visitante en este momento.';
        return sendJson(res, 400, { ok: false, message: errMsg });
      }

      if (
        visRes.recorded &&
        process.env.TELEGRAM_BOT_TOKEN &&
        process.env.TELEGRAM_CHAT_ID
      ) {
        await sendTrialVisitorTelegramAlert({
          entrenador: session.coach,
          fecha: dateCheck.fecha,
          turno,
          visitorName: visRes.visitorName,
          telefono: visRes.telefono,
          notaCoach: visRes.notaCoach,
          matchedLead: visRes.matchedLead
        });
      }

      return sendJson(res, 200, {
        ok: true,
        coach: session.coach,
        recorded: visRes.recorded,
        duplicate: visRes.duplicate,
        visitorName: visRes.visitorName
      });
    }

    return sendJson(res, 400, { ok: false, message: 'Acción no válida.' });
  }

  res.setHeader('Allow', 'GET, POST');
  return sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
}

import crypto from 'node:crypto';
import { getVenezuelaDateString } from './_lib/botFlows.js';
import {
  VALID_ATTENDANCE_SHIFTS,
  buildCoachSessionCookie,
  createCoachSessionToken,
  getCoachSigningSecret,
  listAthletesForAttendance,
  parseSessionCookieFromRequest,
  recordAttendanceBatchInSupabase,
  validateAttendanceDateWindow,
  verifyCoachCredentials,
  verifyCoachSessionToken
} from './_lib/coachAttendance.js';
import {
  sendCoachAttendanceTelegramReport,
  sendCoachSecurityAlertTelegram
} from './_lib/telegramAlerts.js';

const MAX_BODY_BYTES = 16 * 1024;
const LOGIN_WINDOW_MS = 15 * 60 * 1000; // 15 minutos
const MAX_FAILED_LOGINS = 5;
const failedLoginBuckets = new Map();

export function clearCoachLoginRateLimiter() {
  failedLoginBuckets.clear();
}

function applySecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
}

function sendJson(res, statusCode, payload) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    return res.status(statusCode).json(payload);
  }
  res.statusCode = statusCode;
  return res.end(JSON.stringify(payload));
}

function isAllowedOrigin(req) {
  const fetchSite = String(req.headers?.['sec-fetch-site'] || '').toLowerCase();
  if (fetchSite === 'cross-site') return false;

  const origin = req.headers?.origin;
  if (!origin) return true;

  try {
    const host = new URL(origin).hostname.toLowerCase();
    return (
      host === 'www.energyboxvzla.com' ||
      host === 'energyboxvzla.com' ||
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host.endsWith('.vercel.app')
    );
  } catch {
    return false;
  }
}

function getIpHash(req) {
  const forwarded = String(req.headers?.['x-forwarded-for'] || '').split(',')[0].trim();
  const ip = forwarded || req.socket?.remoteAddress || 'local';
  return crypto.createHash('sha256').update(ip, 'utf8').digest('hex').slice(0, 24);
}

function isIpLockedOut(ipHash, now = Date.now()) {
  const entry = failedLoginBuckets.get(ipHash);
  if (!entry) return false;
  if (now - entry.windowStart > LOGIN_WINDOW_MS) {
    failedLoginBuckets.delete(ipHash);
    return false;
  }
  return entry.count >= MAX_FAILED_LOGINS;
}

function recordFailedLoginAttempt(ipHash, now = Date.now()) {
  const entry = failedLoginBuckets.get(ipHash);
  if (!entry || now - entry.windowStart > LOGIN_WINDOW_MS) {
    if (!failedLoginBuckets.has(ipHash) && failedLoginBuckets.size >= 500) {
      failedLoginBuckets.delete(failedLoginBuckets.keys().next().value);
    }
    const fresh = { count: 1, windowStart: now, alerted: false };
    failedLoginBuckets.set(ipHash, fresh);
    return fresh;
  }
  entry.count += 1;
  return entry;
}

function clearFailedLoginAttempts(ipHash) {
  failedLoginBuckets.delete(ipHash);
}

function getQueryParam(req, key) {
  if (typeof req.url === 'string') {
    try {
      const parsed = new URL(req.url, 'https://www.energyboxvzla.com');
      const v = parsed.searchParams.get(key);
      if (v !== null) return v;
    } catch {
      // Fallback a req.query
    }
  }
  if (req.query && Object.prototype.hasOwnProperty.call(req.query, key)) {
    const raw = req.query[key];
    return Array.isArray(raw) ? raw[0] : raw;
  }
  return null;
}

async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    if (Buffer.byteLength(JSON.stringify(req.body), 'utf8') > MAX_BODY_BYTES) {
      throw new Error('PAYLOAD_TOO_LARGE');
    }
    return req.body;
  }
  if (typeof req.body === 'string') {
    if (Buffer.byteLength(req.body, 'utf8') > MAX_BODY_BYTES) {
      throw new Error('PAYLOAD_TOO_LARGE');
    }
    return req.body ? JSON.parse(req.body) : {};
  }
  if (typeof req[Symbol.asyncIterator] === 'function' && !req.readableEnded) {
    const chunks = [];
    let total = 0;
    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > MAX_BODY_BYTES) throw new Error('PAYLOAD_TOO_LARGE');
      chunks.push(buf);
    }
    const raw = Buffer.concat(chunks).toString('utf8');
    return raw ? JSON.parse(raw) : {};
  }
  return {};
}

/**
 * Vercel Serverless Function: /api/asistencia
 * - GET: Requiere cookie HttpOnly firmada. Devuelve lista de atletas (0 teléfonos/finanzas).
 * - POST (login | logout | record): Autenticación individual Rosdelys/Alexander,
 *   descuento de clases por turno y reporte automático al Telegram del dueño.
 */
export default async function handler(req, res) {
  applySecurityHeaders(res);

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
      body = await readJsonBody(req);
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
      const ipHash = getIpHash(req);
      if (isIpLockedOut(ipHash)) {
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

        const attemptState = recordFailedLoginAttempt(ipHash);
        if (
          attemptState.count >= 3 &&
          !attemptState.alerted &&
          process.env.TELEGRAM_BOT_TOKEN &&
          process.env.TELEGRAM_CHAT_ID
        ) {
          attemptState.alerted = true;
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

      clearFailedLoginAttempts(ipHash);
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

    return sendJson(res, 400, { ok: false, message: 'Acción no válida.' });
  }

  res.setHeader('Allow', 'GET, POST');
  return sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
}

/**
 * =========================================================================
 * ENERGY BOX C.A. - SEGURIDAD Y PERSISTENCIA DE ASISTENCIA DE COACHES
 * =========================================================================
 * Controles de Ciberseguridad:
 * 1. Credenciales individuales por entrenador (COACH_ACCESS_ROSDELYS y
 *    COACH_ACCESS_ALEXANDER) verificadas con crypto.timingSafeEqual.
 * 2. Token de sesión firmado con HMAC-SHA256 en cookie HttpOnly; Secure; SameSite=Strict
 *    (8 horas de duración, atado criptográficamente al nombre del entrenador).
 * 3. Cero exposición de teléfonos, cédulas ni montos financieros al navegador:
 *    opera exclusivamente mediante UUID opacos (`athlete_uid`).
 */

import crypto from 'node:crypto';
import { normalizeVenezuelanPhone } from './athleteProfile.js';
import {
  getVenezuelaDateString,
  sanitizeCustomerMessageText,
  sanitizeProfileFullName
} from './botFlows.js';
import { buildSupabaseHeaders, validateSupabaseOrigin } from './supabaseLeads.js';

export const VALID_COACHES = ['Rosdelys', 'Alexander'];
export const VALID_ATTENDANCE_SHIFTS = ['6:30 AM', '7:30 AM', '6:30 PM', '7:30 PM'];
export const SESSION_COOKIE_NAME = 'eb_coach_session';
export const SESSION_TTL_SECONDS = 8 * 60 * 60; // 8 horas

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SUPABASE_TIMEOUT_MS = 4500;

function timingSafeCompare(candidate, expected) {
  if (typeof candidate !== 'string' || typeof expected !== 'string') return false;
  if (candidate.length === 0 || expected.length === 0) return false;
  const h1 = crypto.createHash('sha256').update(candidate, 'utf8').digest();
  const h2 = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(h1, h2) && candidate.length === expected.length;
}

export function getCoachSigningSecret() {
  const dedicated = (process.env.COACH_SESSION_SECRET || '').trim();
  if (dedicated.length >= 16) return dedicated;

  const fallbackBase = (process.env.WHATSAPP_APP_SECRET || '').trim();
  if (!fallbackBase) return '';
  return crypto
    .createHmac('sha256', fallbackBase)
    .update('energybox_coach_attendance_v1', 'utf8')
    .digest('hex');
}

export function verifyCoachCredentials(coachName, providedKey) {
  if (!VALID_COACHES.includes(coachName)) {
    return { valid: false, reason: 'INVALID_COACH_NAME' };
  }

  const envVarName =
    coachName === 'Rosdelys' ? 'COACH_ACCESS_ROSDELYS' : 'COACH_ACCESS_ALEXANDER';
  const expectedKey = (process.env[envVarName] || '').trim();

  if (expectedKey.length < 6) {
    return { valid: false, reason: 'COACH_KEY_NOT_CONFIGURED' };
  }

  const cleanCandidate = typeof providedKey === 'string' ? providedKey.trim() : '';
  if (!timingSafeCompare(cleanCandidate, expectedKey)) {
    return { valid: false, reason: 'WRONG_KEY' };
  }

  return { valid: true, coach: coachName };
}

export function createCoachSessionToken(
  coachName,
  signingSecret = getCoachSigningSecret(),
  nowMs = Date.now()
) {
  if (!VALID_COACHES.includes(coachName) || !signingSecret) return '';
  const expMs = nowMs + SESSION_TTL_SECONDS * 1000;
  const payload = `${coachName}.${expMs}`;
  const sig = crypto.createHmac('sha256', signingSecret).update(payload, 'utf8').digest('hex');
  return `${payload}.${sig}`;
}

export function verifyCoachSessionToken(
  rawToken,
  signingSecret = getCoachSigningSecret(),
  nowMs = Date.now()
) {
  if (typeof rawToken !== 'string' || !signingSecret) return null;
  const parts = rawToken.trim().split('.');
  if (parts.length !== 3) return null;

  const [coachName, expStr, providedSig] = parts;
  if (!VALID_COACHES.includes(coachName)) return null;
  if (!/^\d{10,15}$/.test(expStr)) return null;

  const expMs = Number(expStr);
  if (!Number.isFinite(expMs) || expMs <= nowMs) return null;

  const expectedSig = crypto
    .createHmac('sha256', signingSecret)
    .update(`${coachName}.${expStr}`, 'utf8')
    .digest('hex');

  if (!timingSafeCompare(providedSig, expectedSig)) return null;
  return { coach: coachName, expiresAt: expMs };
}

export function parseSessionCookieFromRequest(req) {
  const cookieHeader = req.headers?.cookie;
  if (typeof cookieHeader !== 'string' || !cookieHeader) return '';

  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    if (key === SESSION_COOKIE_NAME) {
      return decodeURIComponent(val);
    }
  }
  return '';
}

export function buildCoachSessionCookie(token, maxAgeSeconds = SESSION_TTL_SECONDS) {
  const isProd = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
  const secureFlag = isProd ? '; Secure' : '';
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(
    token
  )}; HttpOnly${secureFlag}; SameSite=Strict; Path=/api/asistencia; Max-Age=${maxAgeSeconds}`;
}

/**
 * Valida que la fecha de asistencia esté dentro de una ventana operativa razonable
 * (hoy o hasta 7 días atrás en hora Venezuela; nunca fechas futuras ni meses antiguos).
 */
export function validateAttendanceDateWindow(isoDate, now = new Date()) {
  const clean = String(isoDate || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    return { valid: false, error: 'Formato de fecha inválido.' };
  }

  const todayVet = getVenezuelaDateString(now);
  if (clean > todayVet) {
    return { valid: false, error: 'No se puede registrar asistencia en una fecha futura.' };
  }

  const [ty, tm, td] = todayVet.split('-').map(Number);
  const minDateObj = new Date(Date.UTC(ty, tm - 1, td - 7));
  const minIso = minDateObj.toISOString().slice(0, 10);

  if (clean < minIso) {
    return {
      valid: false,
      error: 'Solo se permite registrar asistencias de los últimos 7 días.'
    };
  }

  return { valid: true, fecha: clean };
}

/**
 * Consulta la lista de atletas para el coach (0 teléfonos, 0 cédulas, 0 montos).
 */
export async function listAthletesForAttendance({
  fecha,
  turno = '6:30 AM',
  supabaseUrl = process.env.SUPABASE_URL,
  supabaseSecretKey = process.env.SUPABASE_SERVICE_ROLE_KEY,
  fetchImpl = globalThis.fetch
}) {
  const baseOrigin = validateSupabaseOrigin(supabaseUrl);
  const rawKey = typeof supabaseSecretKey === 'string' ? supabaseSecretKey.trim() : '';

  if (!baseOrigin || !rawKey) {
    return { ok: false, error: 'MISSING_SUPABASE_CREDENTIALS' };
  }

  const safeShift = VALID_ATTENDANCE_SHIFTS.includes(turno) ? turno : '6:30 AM';

  try {
    const res = await fetchImpl(
      `${baseOrigin}/rest/v1/rpc/list_athletes_for_coach_attendance`,
      {
        method: 'POST',
        headers: buildSupabaseHeaders(rawKey),
        body: JSON.stringify({
          p_fecha: fecha,
          p_turno: safeShift
        }),
        signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS)
      }
    );

    if (!res.ok) {
      return { ok: false, error: `SUPABASE_LIST_HTTP_${res.status}` };
    }

    const data = await res.json();
    const rawList = Array.isArray(data?.athletes) ? data.athletes : [];

    // Filtro explícito de salida para garantizar 0 fuga de campos sensibles
    const safeAthletes = rawList.map((a) => ({
      athleteUid: String(a.athleteUid || ''),
      nombreCompleto: String(a.nombreCompleto || ''),
      turnoHabitual: String(a.turnoHabitual || ''),
      clasesRestantes: Number(a.clasesRestantes || 0),
      clasesPlanActual: Number(a.clasesPlanActual || 0),
      clasesEnMora: Math.max(0, Number(a.clasesEnMora || 0)),
      fechaVencimiento: String(a.fechaVencimiento || ''),
      estadoPlan: String(a.estadoPlan || 'sin_clases'),
      tieneCondicionSalud: Boolean(a.tieneCondicionSalud),
      detalleCondicionSalud: a.tieneCondicionSalud
        ? String(a.detalleCondicionSalud || '')
        : '',
      yaMarcadoEnTurno: Boolean(a.yaMarcadoEnTurno)
    }));

    return {
      ok: true,
      fecha: data?.fecha || fecha,
      turno: data?.turno || safeShift,
      athletes: safeAthletes
    };
  } catch (err) {
    const code = err?.name === 'TimeoutError' ? 'SUPABASE_TIMEOUT' : 'SUPABASE_NETWORK_ERROR';
    return { ok: false, error: code };
  }
}

/**
 * Registra el lote de asistencia de un turno y descuenta 1 clase por atleta presente.
 */
export async function recordAttendanceBatchInSupabase({
  athleteUids = [],
  fecha,
  turno,
  entrenador,
  supabaseUrl = process.env.SUPABASE_URL,
  supabaseSecretKey = process.env.SUPABASE_SERVICE_ROLE_KEY,
  fetchImpl = globalThis.fetch
}) {
  const baseOrigin = validateSupabaseOrigin(supabaseUrl);
  const rawKey = typeof supabaseSecretKey === 'string' ? supabaseSecretKey.trim() : '';

  if (!baseOrigin || !rawKey) {
    return { ok: false, error: 'MISSING_SUPABASE_CREDENTIALS' };
  }

  if (!VALID_ATTENDANCE_SHIFTS.includes(turno)) {
    return { ok: false, error: 'INVALID_SHIFT' };
  }
  if (!VALID_COACHES.includes(entrenador)) {
    return { ok: false, error: 'INVALID_COACH' };
  }

  const uniqueUids = Array.from(
    new Set(
      (Array.isArray(athleteUids) ? athleteUids : [])
        .map((id) => String(id || '').trim())
        .filter((id) => UUID_REGEX.test(id))
    )
  ).slice(0, 60);

  if (uniqueUids.length === 0) {
    return { ok: false, error: 'EMPTY_ATHLETE_SELECTION' };
  }

  try {
    const res = await fetchImpl(`${baseOrigin}/rest/v1/rpc/record_coach_attendance_batch`, {
      method: 'POST',
      headers: buildSupabaseHeaders(rawKey),
      body: JSON.stringify({
        p_athlete_uids: uniqueUids,
        p_fecha: fecha,
        p_turno: turno,
        p_entrenador: entrenador
      }),
      signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS)
    });

    if (!res.ok) {
      return { ok: false, error: `SUPABASE_ATTENDANCE_HTTP_${res.status}` };
    }

    const data = await res.json();
    return {
      ok: true,
      recordedCount: Number(data?.recordedCount || 0),
      alreadyMarkedCount: Number(data?.alreadyMarkedCount || 0),
      recordedNames: Array.isArray(data?.recordedNames) ? data.recordedNames : [],
      alerts: Array.isArray(data?.alerts) ? data.alerts : []
    };
  } catch (err) {
    const code = err?.name === 'TimeoutError' ? 'SUPABASE_TIMEOUT' : 'SUPABASE_NETWORK_ERROR';
    return { ok: false, error: code };
  }
}

/**
 * Registra en 5 segundos la asistencia de un Visitante / 1.ª Clase Gratis desde /asistencia.
 * - Normaliza teléfono opcional y cruza con leads_whatsapp si coincide el nombre.
 * - El teléfono retornado por Supabase SOLO lo consume el servidor para el botón de Telegram
 *   del dueño; jamás se reenvía al navegador del entrenador.
 */
export async function recordTrialVisitorInSupabase({
  nombreCompleto,
  telefono = '',
  notaCoach = '',
  fecha,
  turno,
  entrenador,
  supabaseUrl = process.env.SUPABASE_URL,
  supabaseSecretKey = process.env.SUPABASE_SERVICE_ROLE_KEY,
  fetchImpl = globalThis.fetch
}) {
  const baseOrigin = validateSupabaseOrigin(supabaseUrl);
  const rawKey = typeof supabaseSecretKey === 'string' ? supabaseSecretKey.trim() : '';

  if (!baseOrigin || !rawKey) {
    return { ok: false, error: 'MISSING_SUPABASE_CREDENTIALS' };
  }
  if (!VALID_ATTENDANCE_SHIFTS.includes(turno)) {
    return { ok: false, error: 'INVALID_SHIFT' };
  }
  if (!VALID_COACHES.includes(entrenador)) {
    return { ok: false, error: 'INVALID_COACH' };
  }

  const cleanName = sanitizeProfileFullName(nombreCompleto || '').slice(0, 80);
  const letters = cleanName.match(/\p{L}/gu) || [];
  if (letters.length < 3) {
    return { ok: false, error: 'INVALID_VISITOR_NAME' };
  }

  const rawTel = String(telefono || '').trim();
  let normalizedPhone = '';
  if (rawTel) {
    normalizedPhone = normalizeVenezuelanPhone(rawTel);
    if (!normalizedPhone) {
      return { ok: false, error: 'INVALID_VISITOR_PHONE' };
    }
  }

  const cleanNote = sanitizeCustomerMessageText(notaCoach || '').slice(0, 160);

  try {
    const res = await fetchImpl(`${baseOrigin}/rest/v1/rpc/record_trial_visitor_attendance`, {
      method: 'POST',
      headers: buildSupabaseHeaders(rawKey),
      body: JSON.stringify({
        p_nombre_completo: cleanName,
        p_fecha: fecha,
        p_turno: turno,
        p_entrenador: entrenador,
        p_telefono: normalizedPhone,
        p_nota_coach: cleanNote
      }),
      signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS)
    });

    if (!res.ok) {
      return { ok: false, error: `SUPABASE_VISITOR_HTTP_${res.status}` };
    }

    const data = await res.json();
    return {
      ok: true,
      recorded: Boolean(data?.recorded),
      duplicate: Boolean(data?.duplicate),
      visitorName: String(data?.visitorName || cleanName),
      telefono: String(data?.telefono || normalizedPhone || ''),
      notaCoach: cleanNote,
      matchedLead: Boolean(data?.matchedLead)
    };
  } catch (err) {
    const code = err?.name === 'TimeoutError' ? 'SUPABASE_TIMEOUT' : 'SUPABASE_NETWORK_ERROR';
    return { ok: false, error: code };
  }
}

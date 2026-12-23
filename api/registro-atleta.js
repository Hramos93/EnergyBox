import crypto from 'node:crypto';
import { validateAthleteRegistrationPayload } from './_lib/athleteProfile.js';
import { saveFullAthleteProfileInSupabase } from './_lib/supabasePayments.js';
import { sendCoachTelegramRegistrationAlert } from './_lib/telegramAlerts.js';

const MAX_BODY_BYTES = 16 * 1024; // 16 KB tope estricto anti-DoS
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000; // 10 minutos
const RATE_LIMIT_MAX_REQUESTS = 8;
const MAX_RATE_BUCKETS = 500;

const ipBuckets = new Map();

export function clearRegistrationRateLimiter() {
  ipBuckets.clear();
}

function applySecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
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
  if (fetchSite === 'cross-site') {
    return false;
  }

  const origin = req.headers?.origin;
  if (!origin) {
    return true;
  }

  try {
    const parsed = new URL(origin);
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'www.energyboxvzla.com' ||
      host === 'energyboxvzla.com' ||
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host.endsWith('.vercel.app')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function checkRateLimit(req, now = Date.now()) {
  const forwarded = String(req.headers?.['x-forwarded-for'] || '').split(',')[0].trim();
  const realIp = forwarded || req.socket?.remoteAddress || 'local';
  const ipHash = crypto.createHash('sha256').update(realIp, 'utf8').digest('hex').slice(0, 24);

  const existing = ipBuckets.get(ipHash);
  if (!existing || now - existing.windowStart > RATE_LIMIT_WINDOW_MS) {
    if (!ipBuckets.has(ipHash) && ipBuckets.size >= MAX_RATE_BUCKETS) {
      const oldestKey = ipBuckets.keys().next().value;
      ipBuckets.delete(oldestKey);
    }
    ipBuckets.set(ipHash, { count: 1, windowStart: now });
    return true;
  }

  if (existing.count >= RATE_LIMIT_MAX_REQUESTS) {
    return false;
  }
  existing.count += 1;
  return true;
}

async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    const size = Buffer.byteLength(JSON.stringify(req.body), 'utf8');
    if (size > MAX_BODY_BYTES) throw new Error('PAYLOAD_TOO_LARGE');
    return req.body;
  }

  if (typeof req.body === 'string') {
    if (Buffer.byteLength(req.body, 'utf8') > MAX_BODY_BYTES) {
      throw new Error('PAYLOAD_TOO_LARGE');
    }
    return JSON.parse(req.body);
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
 * Vercel Serverless Function: POST /api/registro-atleta
 * - Write-Only (0 retorno de PII ni lectura de perfiles previos -> 0 IDOR/Enumeración).
 * - Anti-CSRF por validación de Origin + Sec-Fetch-Site + JSON Content-Type.
 * - Honeypot oculto para bots automatizados y Rate Limiting por hash de IP.
 */
export default async function handler(req, res) {
  applySecurityHeaders(res);

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
  }

  if (!isAllowedOrigin(req)) {
    return sendJson(res, 403, { ok: false, error: 'Forbidden origin' });
  }

  const contentType = String(req.headers?.['content-type'] || '').toLowerCase();
  if (!contentType.includes('application/json')) {
    return sendJson(res, 415, { ok: false, error: 'Unsupported Media Type' });
  }

  if (!checkRateLimit(req)) {
    return sendJson(res, 429, {
      ok: false,
      message: 'Demasiados intentos seguidos. Espera unos minutos e intenta nuevamente.'
    });
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    if (err.message === 'PAYLOAD_TOO_LARGE') {
      return sendJson(res, 413, { ok: false, message: 'Los datos enviados exceden el tamaño permitido.' });
    }
    return sendJson(res, 400, { ok: false, message: 'Formato JSON inválido.' });
  }

  // Honeypot invisible: si un bot llena `website_url`, descartar silenciosamente
  if (typeof body?.website_url === 'string' && body.website_url.trim() !== '') {
    return sendJson(res, 200, { ok: true });
  }

  const validation = validateAthleteRegistrationPayload(body);
  if (!validation.ok) {
    return sendJson(res, 400, {
      ok: false,
      field: validation.field,
      code: validation.code,
      message: validation.message
    });
  }

  const athleteData = validation.data;
  const hasSupabase = Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
  const hasTelegram = Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID);

  let dbSaved = false;
  let coachAlerted = false;

  if (hasSupabase) {
    const dbRes = await saveFullAthleteProfileInSupabase(athleteData);
    dbSaved = Boolean(dbRes.saved);
    if (!dbRes.saved) {
      console.error('[Registro Atleta] Error guardando en Supabase:', dbRes.error || dbRes.reason);
      return sendJson(res, 503, {
        ok: false,
        message:
          'No pudimos guardar tu ficha en este momento. Por favor intenta de nuevo en unos segundos.'
      });
    }
  }

  if (hasTelegram) {
    const tgRes = await sendCoachTelegramRegistrationAlert(athleteData);
    coachAlerted = Boolean(tgRes.alerted);
  }

  // Log operativo 100% libre de PII
  console.info(
    '[Registro Atleta] Ficha procesada:',
    JSON.stringify({
      supabaseActive: hasSupabase,
      dbSaved,
      telegramActive: hasTelegram,
      coachAlerted,
      isMinor: athleteData.esMenorEdad,
      hasHealthNote: athleteData.tieneCondicionSalud
    })
  );

  return sendJson(res, 200, {
    ok: true,
    isMinor: athleteData.esMenorEdad
  });
}

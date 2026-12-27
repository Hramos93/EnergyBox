/**
 * =========================================================================
 * ENERGY BOX C.A. - SEGURIDAD HTTP COMPARTIDA Y RATE-LIMIT PERSISTENTE
 * =========================================================================
 * Centraliza para todos los endpoints serverless (/api/*):
 * 1. Cabeceras seguras (nosniff, no-store, DENY, Referrer-Policy).
 * 2. Respuestas JSON / texto plano y lectura segura de body / rawBody con
 *    límites estrictos de bytes anti-DoS.
 * 3. Comparación criptográfica en tiempo constante (timingSafeCompare).
 * 4. Validación estricta de Origin/Sec-Fetch-Site sin comodines *.vercel.app.
 * 5. Rate-limiting persistente en Supabase (public.security_rate_limits) con
 *    hash SHA-256 de IP (0 PII) y fallback automático en RAM.
 */

import crypto from 'node:crypto';
import { buildSupabaseHeaders, validateSupabaseOrigin } from './supabaseLeads.js';

const RATE_LIMIT_RPC_TIMEOUT_MS = 2000;
const MAX_LOCAL_BUCKETS = 500;
const DEFAULT_MAX_JSON_BYTES = 16 * 1024;

const PRODUCTION_ALLOWED_HOSTS = new Set([
  'www.energyboxvzla.com',
  'energyboxvzla.com'
]);

/**
 * Comparación en tiempo constante (anti timing-attacks) usando digest SHA-256.
 */
export function timingSafeCompare(candidate, expected) {
  if (typeof candidate !== 'string' || typeof expected !== 'string') {
    return false;
  }
  if (candidate.length === 0 || expected.length === 0) {
    return false;
  }
  const h1 = crypto.createHash('sha256').update(candidate, 'utf8').digest();
  const h2 = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(h1, h2) && candidate.length === expected.length;
}

/**
 * Aplica cabeceras HTTP defensivas estándar en funciones serverless.
 */
export function applyApiSecurityHeaders(res, { referrerPolicy = '' } = {}) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Frame-Options', 'DENY');
  if (referrerPolicy) {
    res.setHeader('Referrer-Policy', referrerPolicy);
  }
}

export function sendJson(res, statusCode, payload) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    return res.status(statusCode).json(payload);
  }
  res.statusCode = statusCode;
  return res.end(JSON.stringify(payload));
}

export function sendPlainText(res, statusCode, bodyText) {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  if (typeof res.status === 'function' && typeof res.send === 'function') {
    return res.status(statusCode).send(bodyText);
  }
  res.statusCode = statusCode;
  return res.end(bodyText);
}

/**
 * Extrae parámetros de query soportando tanto URL cruda (ej. hub.mode) como req.query.
 */
export function getQueryParam(req, key) {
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

/**
 * Lee y parsea JSON imponiendo límite estricto de bytes (PAYLOAD_TOO_LARGE).
 */
export async function readJsonBody(req, maxBytes = DEFAULT_MAX_JSON_BYTES) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    if (Buffer.byteLength(JSON.stringify(req.body), 'utf8') > maxBytes) {
      throw new Error('PAYLOAD_TOO_LARGE');
    }
    return req.body;
  }

  if (typeof req.body === 'string') {
    if (Buffer.byteLength(req.body, 'utf8') > maxBytes) {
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
      if (total > maxBytes) {
        throw new Error('PAYLOAD_TOO_LARGE');
      }
      chunks.push(buf);
    }
    const raw = Buffer.concat(chunks).toString('utf8');
    return raw ? JSON.parse(raw) : {};
  }

  return {};
}

/**
 * Lee los bytes crudos de la solicitud sin alterar el formato (requerido para verificar
 * firmas HMAC como X-Hub-Signature-256 de Meta WhatsApp Cloud API).
 */
export async function readRawBody(req, maxBytes = 256 * 1024) {
  if (Buffer.isBuffer(req.rawBody)) {
    if (req.rawBody.length > maxBytes) {
      throw new Error('PAYLOAD_TOO_LARGE');
    }
    return req.rawBody;
  }

  if (typeof req.rawBody === 'string') {
    const buf = Buffer.from(req.rawBody, 'utf8');
    if (buf.length > maxBytes) {
      throw new Error('PAYLOAD_TOO_LARGE');
    }
    return buf;
  }

  if (typeof req[Symbol.asyncIterator] === 'function' && !req.readableEnded) {
    const chunks = [];
    let totalBytes = 0;

    for await (const chunk of req) {
      const bufChunk = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += bufChunk.length;
      if (totalBytes > maxBytes) {
        throw new Error('PAYLOAD_TOO_LARGE');
      }
      chunks.push(bufChunk);
    }

    if (chunks.length > 0) {
      return Buffer.concat(chunks);
    }
  }

  if (req.body !== undefined && req.body !== null) {
    const serialized =
      typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
    const buf = Buffer.from(serialized, 'utf8');
    if (buf.length > maxBytes) {
      throw new Error('PAYLOAD_TOO_LARGE');
    }
    return buf;
  }

  return Buffer.alloc(0);
}

export function getClientIpHash(req) {
  const forwarded = String(req.headers?.['x-forwarded-for'] || '')
    .split(',')[0]
    .trim();
  const realIp = forwarded || req.socket?.remoteAddress || 'local';
  return crypto.createHash('sha256').update(realIp, 'utf8').digest('hex').slice(0, 24);
}

/**
 * Valida que una petición mutante (POST) provenga de un origen propio legítimo.
 */
export function isAllowedOrigin(req, env = process.env) {
  const fetchSite = String(req.headers?.['sec-fetch-site'] || '').toLowerCase();
  if (fetchSite === 'cross-site') {
    return false;
  }

  const origin = req.headers?.origin;
  if (!origin) {
    return true;
  }

  let parsed;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }

  const host = parsed.hostname.toLowerCase();
  const protocol = parsed.protocol.toLowerCase();

  if (PRODUCTION_ALLOWED_HOSTS.has(host)) {
    return protocol === 'https:';
  }

  const vercelEnv = String(env?.VERCEL_ENV || '')
    .trim()
    .toLowerCase();
  const nodeEnv = String(env?.NODE_ENV || '')
    .trim()
    .toLowerCase();
  const isProduction =
    vercelEnv === 'production' || (!vercelEnv && nodeEnv === 'production');

  if (isProduction) {
    return false;
  }

  if (host === 'localhost' || host === '127.0.0.1') {
    return protocol === 'http:' || protocol === 'https:';
  }

  const ownPreviewHosts = [env?.VERCEL_URL, env?.VERCEL_BRANCH_URL]
    .map((v) =>
      String(v || '')
        .trim()
        .replace(/^https?:\/\//i, '')
        .split('/')[0]
        .toLowerCase()
    )
    .filter(Boolean);

  if (protocol === 'https:' && ownPreviewHosts.includes(host)) {
    return true;
  }

  return false;
}

function evaluateLocalRateBucket({
  localMap,
  ipHash,
  windowMs,
  maxAttempts,
  increment = true,
  alertThreshold = 0,
  now = Date.now()
}) {
  const entry = localMap.get(ipHash);
  const expired = !entry || now - entry.windowStart > windowMs;

  if (!increment) {
    if (expired) {
      if (entry) localMap.delete(ipHash);
      return { allowed: true, count: 0, shouldAlert: false, source: 'memory' };
    }
    return {
      allowed: entry.count < maxAttempts,
      count: entry.count,
      shouldAlert: false,
      source: 'memory'
    };
  }

  if (expired) {
    if (!localMap.has(ipHash) && localMap.size >= MAX_LOCAL_BUCKETS) {
      localMap.delete(localMap.keys().next().value);
    }
    const shouldAlert = alertThreshold > 0 && 1 >= alertThreshold;
    const fresh = { count: 1, windowStart: now, alerted: shouldAlert };
    localMap.set(ipHash, fresh);
    return {
      allowed: 1 <= maxAttempts,
      count: 1,
      shouldAlert,
      source: 'memory'
    };
  }

  entry.count += 1;
  const shouldAlert =
    alertThreshold > 0 && entry.count >= alertThreshold && !entry.alerted;
  if (shouldAlert) {
    entry.alerted = true;
  }

  return {
    allowed: entry.count <= maxAttempts,
    count: entry.count,
    shouldAlert,
    source: 'memory'
  };
}

export async function checkPersistentRateLimit({
  scope,
  ipHash,
  windowSeconds,
  maxAttempts,
  increment = true,
  alertThreshold = 0,
  localMap,
  supabaseUrl = process.env.SUPABASE_URL,
  supabaseSecretKey = process.env.SUPABASE_SERVICE_ROLE_KEY,
  fetchImpl = globalThis.fetch,
  now = Date.now()
}) {
  const baseOrigin = validateSupabaseOrigin(supabaseUrl);
  const rawKey = typeof supabaseSecretKey === 'string' ? supabaseSecretKey.trim() : '';
  const bucketKey = `${scope}:${ipHash}`;

  if (baseOrigin && rawKey && typeof fetchImpl === 'function') {
    try {
      const res = await fetchImpl(`${baseOrigin}/rest/v1/rpc/check_security_rate_limit`, {
        method: 'POST',
        headers: buildSupabaseHeaders(rawKey),
        body: JSON.stringify({
          p_bucket_key: bucketKey,
          p_window_seconds: windowSeconds,
          p_max_attempts: maxAttempts,
          p_increment: Boolean(increment),
          p_alert_threshold: alertThreshold
        }),
        signal: AbortSignal.timeout(RATE_LIMIT_RPC_TIMEOUT_MS)
      });

      if (res.ok) {
        const data = await res.json();
        if (typeof data?.allowed === 'boolean') {
          return {
            allowed: data.allowed,
            count: Number(data.count || 0),
            shouldAlert: Boolean(data.shouldAlert),
            source: 'supabase'
          };
        }
      }
    } catch {
      // Fallback automático a memoria local
    }
  }

  return evaluateLocalRateBucket({
    localMap,
    ipHash,
    windowMs: windowSeconds * 1000,
    maxAttempts,
    increment,
    alertThreshold,
    now
  });
}

export async function resetPersistentRateLimit({
  scope,
  ipHash,
  localMap,
  supabaseUrl = process.env.SUPABASE_URL,
  supabaseSecretKey = process.env.SUPABASE_SERVICE_ROLE_KEY,
  fetchImpl = globalThis.fetch
}) {
  if (localMap) {
    localMap.delete(ipHash);
  }

  const baseOrigin = validateSupabaseOrigin(supabaseUrl);
  const rawKey = typeof supabaseSecretKey === 'string' ? supabaseSecretKey.trim() : '';
  if (!baseOrigin || !rawKey || typeof fetchImpl !== 'function') return;

  try {
    await fetchImpl(`${baseOrigin}/rest/v1/rpc/reset_security_rate_limit`, {
      method: 'POST',
      headers: buildSupabaseHeaders(rawKey),
      body: JSON.stringify({
        p_bucket_key: `${scope}:${ipHash}`
      }),
      signal: AbortSignal.timeout(RATE_LIMIT_RPC_TIMEOUT_MS)
    });
  } catch {
    // Ignorar error de limpieza no crítico
  }
}

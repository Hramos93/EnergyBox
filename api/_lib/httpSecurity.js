/**
 * =========================================================================
 * ENERGY BOX C.A. - SEGURIDAD HTTP COMPARTIDA Y RATE-LIMIT PERSISTENTE
 * =========================================================================
 * 1. Validación estricta de Origin/Sec-Fetch-Site sin comodines *.vercel.app
 *    abiertos en producción (bloquea ataques cruzados desde proyectos Vercel ajenos).
 * 2. Rate-limiting persistente en Supabase (public.security_rate_limits) usando
 *    únicamente hashes SHA-256 de IP (0 PII), resistente a cold starts de Vercel,
 *    con fallback automático en memoria RAM si Supabase no responde.
 */

import crypto from 'node:crypto';
import { buildSupabaseHeaders, validateSupabaseOrigin } from './supabaseLeads.js';

const RATE_LIMIT_RPC_TIMEOUT_MS = 2000;
const MAX_LOCAL_BUCKETS = 500;

const PRODUCTION_ALLOWED_HOSTS = new Set([
  'www.energyboxvzla.com',
  'energyboxvzla.com'
]);

export function getClientIpHash(req) {
  const forwarded = String(req.headers?.['x-forwarded-for'] || '')
    .split(',')[0]
    .trim();
  const realIp = forwarded || req.socket?.remoteAddress || 'local';
  return crypto.createHash('sha256').update(realIp, 'utf8').digest('hex').slice(0, 24);
}

/**
 * Valida que una petición mutante (POST) provenga de un origen propio legítimo.
 * - En producción (`VERCEL_ENV === 'production'`), SOLO acepta HTTPS desde
 *   `www.energyboxvzla.com` o `energyboxvzla.com` (cero comodín `*.vercel.app`).
 * - En desarrollo/preview, acepta `localhost`, `127.0.0.1` y únicamente el host
 *   exacto del deployment propio (`VERCEL_URL` / `VERCEL_BRANCH_URL`), jamás
 *   subdominios `.vercel.app` arbitrarios de terceros.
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

  // Dominios oficiales de Energy Box siempre requieren HTTPS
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

  // Desarrollo local
  if (host === 'localhost' || host === '127.0.0.1') {
    return protocol === 'http:' || protocol === 'https:';
  }

  // Preview deployment propio en Vercel (solo coincidencia exacta con nuestro deployment)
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

/**
 * Consulta o incrementa un contador de seguridad en Supabase (`check_security_rate_limit`),
 * resistiendo reinicios (cold starts) y múltiples instancias serverless.
 * Si Supabase no está configurado o falla la red, aplica fallback seguro en `localMap`.
 */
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

/**
 * Limpia el contador de intentos fallidos tras un inicio de sesión legítimo.
 */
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

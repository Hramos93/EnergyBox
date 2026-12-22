import crypto from 'node:crypto';
import {
  extractIncomingCustomerMessages,
  resolveBotReply
} from '../_lib/botFlows.js';
import { sendResolvedBotReply } from '../_lib/whatsappClient.js';
import { syncLeadWithSupabase } from '../_lib/supabaseLeads.js';
import { sendCoachTelegramAlert } from '../_lib/telegramAlerts.js';

const MAX_BODY_BYTES = 256 * 1024; // 256 KB límite anti-DoS
const MAX_DEDUP_CACHE_SIZE = 250;
const MAX_SESSION_CACHE_SIZE = 500;
const SESSION_TTL_MS = 30 * 60 * 1000; // 30 minutos de memoria conversacional en instancia caliente

const processedMessageIds = new Set();
const recentSessions = new Map();

export function clearProcessedMessagesCache() {
  processedMessageIds.clear();
  recentSessions.clear();
}

function hashPhoneKey(phoneDigits) {
  return crypto.createHash('sha256').update(String(phoneDigits), 'utf8').digest('hex');
}

function getRecentSession(phoneDigits, now = Date.now()) {
  const key = hashPhoneKey(phoneDigits);
  const entry = recentSessions.get(key);
  if (!entry) return null;

  if (now - entry.updatedAt > SESSION_TTL_MS) {
    recentSessions.delete(key);
    return null;
  }
  return entry;
}

function saveRecentSession(phoneDigits, state, now = Date.now()) {
  const key = hashPhoneKey(phoneDigits);
  if (!recentSessions.has(key) && recentSessions.size >= MAX_SESSION_CACHE_SIZE) {
    const oldestKey = recentSessions.keys().next().value;
    recentSessions.delete(oldestKey);
  }
  recentSessions.set(key, { state, updatedAt: now });
}

function registerMessageIdOnce(messageId) {
  if (!messageId) return true;
  if (processedMessageIds.has(messageId)) return false;

  if (processedMessageIds.size >= MAX_DEDUP_CACHE_SIZE) {
    const oldestKey = processedMessageIds.values().next().value;
    processedMessageIds.delete(oldestKey);
  }
  processedMessageIds.add(messageId);
  return true;
}

/**
 * Comparación en tiempo constante (anti timing-attacks) usando digest SHA-256.
 */
function timingSafeCompare(candidate, expected) {
  if (typeof candidate !== 'string' || typeof expected !== 'string') {
    return false;
  }
  if (candidate.length === 0 || expected.length === 0) {
    return false;
  }
  const candidateHash = crypto.createHash('sha256').update(candidate, 'utf8').digest();
  const expectedHash = crypto.createHash('sha256').update(expected, 'utf8').digest();
  const hashesMatch = crypto.timingSafeEqual(candidateHash, expectedHash);
  return hashesMatch && candidate.length === expected.length;
}

/**
 * Extrae parámetros de query soportando tanto URL cruda (hub.mode) como req.query de Vercel.
 */
function getQueryParam(req, key) {
  if (typeof req.url === 'string') {
    try {
      const parsedUrl = new URL(req.url, 'https://www.energyboxvzla.com');
      const val = parsedUrl.searchParams.get(key);
      if (val !== null) return val;
    } catch {
      // Fallback a req.query si req.url no es parseable
    }
  }
  if (req.query && Object.prototype.hasOwnProperty.call(req.query, key)) {
    const raw = req.query[key];
    return Array.isArray(raw) ? raw[0] : raw;
  }
  return null;
}

/**
 * Aplica cabeceras base de seguridad OWASP a todas las respuestas del webhook.
 */
function applySecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Frame-Options', 'DENY');
}

function sendText(res, statusCode, body) {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  if (typeof res.status === 'function' && typeof res.send === 'function') {
    return res.status(statusCode).send(body);
  }
  res.statusCode = statusCode;
  return res.end(body);
}

function sendJson(res, statusCode, payload) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    return res.status(statusCode).json(payload);
  }
  res.statusCode = statusCode;
  return res.end(JSON.stringify(payload));
}

/**
 * Lee el cuerpo crudo (rawBody) respetando límite máximo de memoria para preservar
 * los bytes exactos en caso de verificación HMAC-SHA256.
 */
async function readRawBody(req) {
  if (Buffer.isBuffer(req.rawBody)) {
    if (req.rawBody.length > MAX_BODY_BYTES) {
      throw new Error('PAYLOAD_TOO_LARGE');
    }
    return req.rawBody;
  }

  if (typeof req.rawBody === 'string') {
    const buf = Buffer.from(req.rawBody, 'utf8');
    if (buf.length > MAX_BODY_BYTES) {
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
      if (totalBytes > MAX_BODY_BYTES) {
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
    if (buf.length > MAX_BODY_BYTES) {
      throw new Error('PAYLOAD_TOO_LARGE');
    }
    return buf;
  }

  return Buffer.alloc(0);
}

/**
 * Construye un resumen operativo sin datos personales (0 PII) para Vercel Runtime Logs.
 */
function summarizeWebhookPayload(payload, signatureVerified) {
  const entries = Array.isArray(payload?.entry) ? payload.entry : [];
  const fields = new Set();
  let messagesCount = 0;
  let statusesCount = 0;

  for (const entry of entries) {
    const changes = Array.isArray(entry?.changes) ? entry.changes : [];
    for (const change of changes) {
      if (typeof change?.field === 'string') {
        fields.add(change.field);
      }
      if (Array.isArray(change?.value?.messages)) {
        messagesCount += change.value.messages.length;
      }
      if (Array.isArray(change?.value?.statuses)) {
        statusesCount += change.value.statuses.length;
      }
    }
  }

  return {
    object: typeof payload?.object === 'string' ? payload.object : 'unknown',
    entriesCount: entries.length,
    fields: Array.from(fields),
    messagesCount,
    statusesCount,
    signatureVerified
  };
}

/**
 * Vercel Serverless Function: /api/webhook/whatsapp
 *
 * Seguridad activa:
 * - GET: Comparación constante de WHATSAPP_VERIFY_TOKEN + salida text/plain; nosniff.
 * - POST: Validación criptográfica HMAC-SHA256 OBLIGATORIA (fail-closed) de X-Hub-Signature-256
 *   usando WHATSAPP_APP_SECRET sobre el rawBody exacto (máx 256 KB).
 * - Privacidad: 0 PII en Vercel Runtime Logs.
 *
 * TODO(nivel-2b): Persistir leads y estado conversacional 24h en Supabase con RLS.
 */
export default async function handler(req, res) {
  applySecurityHeaders(res);

  // 1. Handshake de verificación de Meta (GET)
  if (req.method === 'GET') {
    const expectedToken = process.env.WHATSAPP_VERIFY_TOKEN;
    if (!expectedToken || expectedToken.trim() === '') {
      console.error('[WhatsApp Webhook] Error: WHATSAPP_VERIFY_TOKEN no está configurado.');
      return sendText(res, 500, 'Server configuration error');
    }

    const mode = getQueryParam(req, 'hub.mode');
    const token = getQueryParam(req, 'hub.verify_token');
    const challenge = getQueryParam(req, 'hub.challenge');

    if (
      mode === 'subscribe' &&
      typeof token === 'string' &&
      challenge !== null &&
      timingSafeCompare(token, expectedToken.trim())
    ) {
      // text/plain estricto evita Reflected XSS a través de hub.challenge
      return sendText(res, 200, String(challenge));
    }

    return sendText(res, 403, 'Forbidden');
  }

  // 2. Recepción de eventos de WhatsApp Cloud API (POST)
  if (req.method === 'POST') {
    const rawAppSecret = process.env.WHATSAPP_APP_SECRET;
    if (typeof rawAppSecret !== 'string' || rawAppSecret.trim() === '') {
      console.error('[WhatsApp Webhook] Error crítico: WHATSAPP_APP_SECRET no está configurado.');
      return sendJson(res, 500, { ok: false, error: 'Server configuration error' });
    }
    const appSecret = rawAppSecret.trim();

    let rawBody;
    try {
      rawBody = await readRawBody(req);
    } catch (err) {
      if (err.message === 'PAYLOAD_TOO_LARGE') {
        return sendJson(res, 413, { ok: false, error: 'Payload Too Large' });
      }
      return sendJson(res, 400, { ok: false, error: 'Bad Request' });
    }

    // Validación criptográfica HMAC-SHA256 OBLIGATORIA (Fail-Closed)
    const signatureHeader = req.headers?.['x-hub-signature-256'];
    const expectedSignature =
      'sha256=' +
      crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');

    if (
      typeof signatureHeader !== 'string' ||
      !timingSafeCompare(signatureHeader.trim(), expectedSignature)
    ) {
      console.warn('[WhatsApp Webhook] Firma X-Hub-Signature-256 inválida o ausente.');
      return sendJson(res, 401, { ok: false, error: 'Invalid signature' });
    }
    const signatureVerified = true;

    let payload = {};
    if (rawBody.length > 0) {
      try {
        payload = JSON.parse(rawBody.toString('utf8'));
      } catch {
        return sendJson(res, 400, { ok: false, error: 'Invalid JSON payload' });
      }
    }

    const summary = summarizeWebhookPayload(payload, signatureVerified);
    const incomingMessages = extractIncomingCustomerMessages(payload);

    let repliesSent = 0;
    let repliesSkippedDuplicate = 0;
    let repliesSuppressedForCoach = 0;
    let repliesFailed = 0;
    let leadsSynced = 0;
    let leadsSyncFailed = 0;
    let coachAlertsSent = 0;
    let coachAlertsFailed = 0;
    const replyKinds = [];

    const hasGraphCredentials = Boolean(
      process.env.WHATSAPP_ACCESS_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID
    );
    const hasSupabaseCredentials = Boolean(
      process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY
    );
    const hasTelegramCredentials = Boolean(
      process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID
    );

    if (
      incomingMessages.length > 0 &&
      (hasGraphCredentials || hasSupabaseCredentials || hasTelegramCredentials)
    ) {
      for (const msg of incomingMessages) {
        if (!registerMessageIdOnce(msg.messageId)) {
          repliesSkippedDuplicate += 1;
          continue;
        }

        let currentSession = getRecentSession(msg.from);

        if (hasSupabaseCredentials) {
          const dbSync = await syncLeadWithSupabase({
            telefono: msg.from,
            nombre: msg.fullName,
            intent: msg.intent,
            messageId: msg.messageId,
            ultimoMensaje: msg.messagePreview
          });

          if (dbSync.synced) {
            if (dbSync.duplicate) {
              repliesSkippedDuplicate += 1;
              continue;
            }
            leadsSynced += 1;
            currentSession = dbSync.previousState ? { state: dbSync.previousState } : null;
          } else if (dbSync.error) {
            leadsSyncFailed += 1;
            console.error('[WhatsApp Webhook] Error en Supabase sync:', dbSync.error);
          }
        }

        const replyPlan = hasGraphCredentials
          ? resolveBotReply({
              to: msg.from,
              firstName: msg.firstName,
              intent: msg.intent,
              session: currentSession
            })
          : null;

        if (hasGraphCredentials && !replyPlan) {
          repliesSuppressedForCoach += 1;
          saveRecentSession(msg.from, 'coach_silent');
        }

        // Ejecutar en paralelo respuesta al cliente en WhatsApp + alerta push al Coach en Telegram
        const tasks = [];

        if (hasGraphCredentials && replyPlan) {
          tasks.push(
            sendResolvedBotReply({ replyPlan })
              .then((result) => {
                if (result.sent) {
                  repliesSent += 1;
                  replyKinds.push(replyPlan.replyKind);
                  saveRecentSession(msg.from, replyPlan.nextSessionState);
                }
              })
              .catch((err) => {
                repliesFailed += 1;
                console.error(
                  '[WhatsApp Webhook] Fallo al enviar respuesta automática:',
                  err?.message || 'UNKNOWN_ERROR'
                );
              })
          );
        }

        if (hasTelegramCredentials) {
          tasks.push(
            sendCoachTelegramAlert({
              telefono: msg.from,
              fullName: msg.fullName,
              firstName: msg.firstName,
              intent: msg.intent,
              messagePreview: msg.messagePreview,
              isEnrollmentCta: msg.isEnrollmentCta
            }).then((alertRes) => {
              if (alertRes.alerted) {
                coachAlertsSent += 1;
              } else if (alertRes.error) {
                coachAlertsFailed += 1;
                console.error('[WhatsApp Webhook] Error en alerta Telegram:', alertRes.error);
              }
            })
          );
        }

        if (tasks.length > 0) {
          await Promise.allSettled(tasks);
        }
      }
    }

    console.info(
      '[WhatsApp Webhook] Evento recibido:',
      JSON.stringify({
        ...summary,
        botNivel1Active: hasGraphCredentials,
        supabaseActive: hasSupabaseCredentials,
        telegramAlertsActive: hasTelegramCredentials,
        leadsSynced,
        leadsSyncFailed,
        coachAlertsSent,
        coachAlertsFailed,
        repliesSent,
        replyKinds,
        repliesSuppressedForCoach,
        repliesSkippedDuplicate,
        repliesFailed
      })
    );

    return sendJson(res, 200, { ok: true, status: 'EVENT_RECEIVED' });
  }

  // 3. Cualquier otro verbo HTTP es rechazado explícitamente
  res.setHeader('Allow', 'GET, POST');
  return sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
}

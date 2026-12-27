import crypto from 'node:crypto';
import {
  PLAN_CATALOG,
  buildAthleteRegisteredAwaitProofMessage,
  buildPaymentProofReceivedMessage,
  createPlainTextPayload,
  extractIncomingCustomerMessages,
  inferPlanFromText,
  isPlanSelectionIntent,
  parseAthleteIdentity,
  resolveBotReply
} from '../_lib/botFlows.js';
import { sendResolvedBotReply } from '../_lib/whatsappClient.js';
import { downloadWhatsAppMedia } from '../_lib/whatsappMedia.js';
import { syncLeadWithSupabase } from '../_lib/supabaseLeads.js';
import {
  registerPaymentInSupabase,
  uploadPaymentProofToStorage,
  upsertAthleteInSupabase
} from '../_lib/supabasePayments.js';
import {
  sendCoachTelegramAlert,
  sendCoachTelegramPaymentAlert
} from '../_lib/telegramAlerts.js';

const MAX_BODY_BYTES = 256 * 1024; // 256 KB límite anti-DoS para el JSON del webhook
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

function saveRecentSession(phoneDigits, patch = {}, now = Date.now()) {
  const key = hashPhoneKey(phoneDigits);
  const prev = recentSessions.get(key) || {};
  if (!recentSessions.has(key) && recentSessions.size >= MAX_SESSION_CACHE_SIZE) {
    const oldestKey = recentSessions.keys().next().value;
    recentSessions.delete(oldestKey);
  }
  const nextEntry = {
    state: patch.state !== undefined ? patch.state : prev.state || 'menu_active',
    selectedPlan:
      patch.selectedPlan !== undefined ? patch.selectedPlan : prev.selectedPlan || '',
    athlete: patch.athlete !== undefined ? patch.athlete : prev.athlete || null,
    pendingProofWithoutPlan:
      patch.pendingProofWithoutPlan !== undefined
        ? patch.pendingProofWithoutPlan
        : Boolean(prev.pendingProofWithoutPlan),
    updatedAt: now
  };
  recentSessions.set(key, nextEntry);
  return nextEntry;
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
    let paymentsRecorded = 0;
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

        const cachedSession = getRecentSession(msg.from);
        let currentSession = cachedSession;
        let knownAthlete = cachedSession?.athlete || null;
        let activePlan = cachedSession?.selectedPlan || '';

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
            if (dbSync.athlete) {
              knownAthlete = dbSync.athlete;
            }
            if (dbSync.selectedPlan) {
              activePlan = dbSync.selectedPlan;
            }
            currentSession = dbSync.previousState
              ? {
                  state: dbSync.previousState,
                  selectedPlan: activePlan,
                  athlete: knownAthlete,
                  pendingProofWithoutPlan: Boolean(cachedSession?.pendingProofWithoutPlan)
                }
              : cachedSession
                ? { ...cachedSession, selectedPlan: activePlan, athlete: knownAthlete }
                : null;
          } else if (dbSync.error) {
            leadsSyncFailed += 1;
            console.error('[WhatsApp Webhook] Error en Supabase sync:', dbSync.error);
          }
        }

        if (isPlanSelectionIntent(msg.intent)) {
          activePlan = msg.intent;
        }

        // -------------------------------------------------------------------
        // CASO ESPECIAL 1: Recepción de FOTO o PDF de Comprobante de Pago
        // -------------------------------------------------------------------
        if (msg.intent === 'comprobante_pago') {
          let effectiveAthlete = knownAthlete;
          if (!effectiveAthlete) {
            const captionIdentity = parseAthleteIdentity(msg.textBody, msg.fullName);
            if (captionIdentity) {
              effectiveAthlete = captionIdentity;
              if (hasSupabaseCredentials) {
                const upRes = await upsertAthleteInSupabase({
                  telefono: msg.from,
                  nombreCompleto: captionIdentity.nombreCompleto,
                  cedula: captionIdentity.cedula,
                  plan: activePlan
                });
                if (upRes.saved && upRes.athlete) {
                  effectiveAthlete = upRes.athlete;
                }
              }
            }
          }

          const effectivePlan =
            activePlan || inferPlanFromText(msg.textBody) || 'por_confirmar';
          const planMeta = PLAN_CATALOG[effectivePlan];

          let mediaRes = { downloaded: false, error: 'SKIPPED_NO_GRAPH_CREDENTIALS' };
          if (hasGraphCredentials && msg.mediaId) {
            mediaRes = await downloadWhatsAppMedia({
              mediaId: msg.mediaId,
              fallbackMimeType: msg.mimeType
            });
          }

          // Si el archivo supera 5 MB, tiene formato inválido o falla validación de Magic Bytes, avisar con claridad
          if (
            mediaRes.error === 'MEDIA_TOO_LARGE' ||
            mediaRes.error === 'UNSUPPORTED_MEDIA_MIME' ||
            mediaRes.error === 'INVALID_MEDIA_MAGIC_BYTES'
          ) {
            const friendlyError =
              mediaRes.error === 'MEDIA_TOO_LARGE'
                ? '⚠️ El archivo enviado supera el límite de *5 MB*. Por favor envía una captura de pantalla normal en imagen (JPG o PNG) para registrar tu pago.'
                : '⚠️ El archivo enviado no pudo verificarse como una imagen o PDF válido. Por favor envía tu comprobante como *captura de pantalla (JPG o PNG)* o documento *PDF* auténtico.';

            const errTasks = [];
            if (hasGraphCredentials) {
              const errReplyPlan = {
                replyKind: 'comprobante_formato_invalido',
                interactive: null,
                textFallback: createPlainTextPayload(msg.from, friendlyError, false),
                nextSessionState: 'awaiting_payment_proof'
              };
              errTasks.push(
                sendResolvedBotReply({ replyPlan: errReplyPlan }).then((r) => {
                  if (r.sent) {
                    repliesSent += 1;
                    replyKinds.push(errReplyPlan.replyKind);
                  }
                })
              );
            }
            if (hasTelegramCredentials) {
              errTasks.push(
                sendCoachTelegramPaymentAlert({
                  telefono: msg.from,
                  athleteName: effectiveAthlete?.nombreCompleto || msg.fullName,
                  athleteCedula: effectiveAthlete?.cedula || '',
                  firstName: msg.firstName,
                  planCode: effectivePlan,
                  captionText: msg.messagePreview,
                  downloadError: mediaRes.error
                }).then((a) => {
                  if (a.alerted) coachAlertsSent += 1;
                })
              );
            }
            await Promise.allSettled(errTasks);
            continue;
          }

          let storagePath = '';
          let storageSaved = false;
          let paymentId = null;

          if (hasSupabaseCredentials && mediaRes.downloaded) {
            const storageRes = await uploadPaymentProofToStorage({
              telefono: msg.from,
              buffer: mediaRes.buffer,
              mimeType: mediaRes.mimeType,
              ext: mediaRes.ext
            });
            if (storageRes.uploaded) {
              storagePath = storageRes.storagePath;
              storageSaved = true;
            }
          }

          if (hasSupabaseCredentials) {
            const payRes = await registerPaymentInSupabase({
              telefono: msg.from,
              nombreCompleto: effectiveAthlete?.nombreCompleto || msg.fullName,
              cedula: effectiveAthlete?.cedula || '',
              plan: effectivePlan,
              montoRefUsd: planMeta ? planMeta.usdRef : 0,
              comprobantePath: storagePath,
              comprobanteMime: mediaRes.downloaded ? mediaRes.mimeType : msg.mimeType,
              notaCliente: msg.textBody ? msg.messagePreview : '',
              whatsappMediaId: msg.mediaId,
              whatsappMessageId: msg.messageId
            });
            if (payRes.saved) {
              paymentsRecorded += 1;
              paymentId = payRes.paymentId;
            }
          }

          const proofReplyPlan = hasGraphCredentials
            ? buildPaymentProofReceivedMessage(msg.from, {
                firstName: msg.firstName,
                athlete: effectiveAthlete,
                planCode: effectivePlan
              })
            : null;

          saveRecentSession(msg.from, {
            state: proofReplyPlan ? proofReplyPlan.nextSessionState : 'coach_silent',
            selectedPlan: effectivePlan === 'por_confirmar' ? '' : effectivePlan,
            athlete: effectiveAthlete,
            pendingProofWithoutPlan: effectivePlan === 'por_confirmar'
          });

          const proofTasks = [];
          if (hasGraphCredentials && proofReplyPlan) {
            proofTasks.push(
              sendResolvedBotReply({ replyPlan: proofReplyPlan })
                .then((r) => {
                  if (r.sent) {
                    repliesSent += 1;
                    replyKinds.push(proofReplyPlan.replyKind);
                  }
                })
                .catch(() => {
                  repliesFailed += 1;
                })
            );
          }

          if (hasTelegramCredentials) {
            proofTasks.push(
              sendCoachTelegramPaymentAlert({
                telefono: msg.from,
                athleteName: effectiveAthlete?.nombreCompleto || msg.fullName,
                athleteCedula: effectiveAthlete?.cedula || '',
                firstName: msg.firstName,
                planCode: effectivePlan,
                clasesEnMora: Number(effectiveAthlete?.clasesEnMora || 0),
                captionText: msg.textBody ? msg.messagePreview : '',
                mediaBuffer: mediaRes.downloaded ? mediaRes.buffer : null,
                mimeType: mediaRes.downloaded ? mediaRes.mimeType : msg.mimeType,
                ext: mediaRes.downloaded ? mediaRes.ext : 'jpg',
                paymentId,
                storageSaved,
                downloadError: mediaRes.downloaded ? '' : mediaRes.error || ''
              }).then((a) => {
                if (a.alerted) coachAlertsSent += 1;
                else if (a.error) coachAlertsFailed += 1;
              })
            );
          }

          if (proofTasks.length > 0) {
            await Promise.allSettled(proofTasks);
          }
          continue;
        }

        // -------------------------------------------------------------------
        // CASO ESPECIAL 2: El atleta envió primero la foto sin plan y ahora
        // toca el botón del plan para terminar de asociarlo sin reenviar foto
        // -------------------------------------------------------------------
        if (
          isPlanSelectionIntent(msg.intent) &&
          currentSession?.pendingProofWithoutPlan &&
          knownAthlete?.cedula
        ) {
          const plan = PLAN_CATALOG[msg.intent];
          const confirmPlanReply = {
            replyKind: 'comprobante_plan_vinculado',
            interactive: null,
            textFallback: createPlainTextPayload(
              msg.from,
              `✅ ¡Listo, *${knownAthlete.nombreCompleto}*! Asociamos tu comprobante recibido al *${plan.label} (Ref $${plan.usdRef})* para verificación administrativa. ¡Nos vemos en el box! 💪🔥`,
              false
            ),
            nextSessionState: 'coach_silent'
          };

          saveRecentSession(msg.from, {
            state: 'coach_silent',
            selectedPlan: msg.intent,
            athlete: knownAthlete,
            pendingProofWithoutPlan: false
          });

          const linkTasks = [];
          if (hasGraphCredentials) {
            linkTasks.push(
              sendResolvedBotReply({ replyPlan: confirmPlanReply }).then((r) => {
                if (r.sent) {
                  repliesSent += 1;
                  replyKinds.push(confirmPlanReply.replyKind);
                }
              })
            );
          }
          if (hasTelegramCredentials) {
            linkTasks.push(
              sendCoachTelegramAlert({
                telefono: msg.from,
                fullName: knownAthlete.nombreCompleto,
                firstName: msg.firstName,
                athleteCedula: knownAthlete.cedula,
                intent: msg.intent,
                messagePreview: 'Confirmó plan de comprobante enviado previamente'
              }).then((a) => {
                if (a.alerted) coachAlertsSent += 1;
              })
            );
          }
          await Promise.allSettled(linkTasks);
          continue;
        }

        // -------------------------------------------------------------------
        // CASO ESPECIAL 3: Atleta nuevo escribe su Nombre, Apellido y Cédula
        // mientras está en estado awaiting_athlete_id
        // -------------------------------------------------------------------
        if (
          msg.intent === 'free_text' &&
          currentSession?.state === 'awaiting_athlete_id'
        ) {
          const parsedIdentity = parseAthleteIdentity(msg.textBody, msg.fullName);
          if (parsedIdentity) {
            let savedAthlete = parsedIdentity;
            if (hasSupabaseCredentials) {
              const upRes = await upsertAthleteInSupabase({
                telefono: msg.from,
                nombreCompleto: parsedIdentity.nombreCompleto,
                cedula: parsedIdentity.cedula,
                plan: activePlan
              });
              if (upRes.saved && upRes.athlete) {
                savedAthlete = upRes.athlete;
              }
            }

            const alreadySentPhoto = Boolean(currentSession?.pendingProofWithoutPlan);
            const plan = PLAN_CATALOG[activePlan] || PLAN_CATALOG.plan_basico_25;
            const idReplyPayload = alreadySentPhoto
              ? createPlainTextPayload(
                  msg.from,
                  `✅ ¡Ficha vinculada, *${savedAthlete.nombreCompleto}* (${savedAthlete.cedula})! Tu comprobante del *${plan.label} (Ref $${plan.usdRef})* ya quedó completo en verificación administrativa. ¡Nos vemos en el box! 💪🔥`,
                  false
                )
              : buildAthleteRegisteredAwaitProofMessage(msg.from, {
                  nombreCompleto: savedAthlete.nombreCompleto,
                  cedula: savedAthlete.cedula,
                  planCode: activePlan || 'plan_basico_25'
                });

            const nextState = alreadySentPhoto ? 'coach_silent' : 'awaiting_payment_proof';
            saveRecentSession(msg.from, {
              state: nextState,
              selectedPlan: activePlan || 'plan_basico_25',
              athlete: savedAthlete,
              pendingProofWithoutPlan: false
            });

            const idTasks = [];
            if (hasGraphCredentials) {
              const idReplyPlan = {
                replyKind: 'athlete_identity_registered',
                interactive: null,
                textFallback: idReplyPayload,
                nextSessionState: nextState
              };
              idTasks.push(
                sendResolvedBotReply({ replyPlan: idReplyPlan })
                  .then((r) => {
                    if (r.sent) {
                      repliesSent += 1;
                      replyKinds.push(idReplyPlan.replyKind);
                    }
                  })
                  .catch(() => {
                    repliesFailed += 1;
                  })
              );
            }

            if (hasTelegramCredentials && alreadySentPhoto) {
              idTasks.push(
                sendCoachTelegramAlert({
                  telefono: msg.from,
                  fullName: savedAthlete.nombreCompleto,
                  firstName: msg.firstName,
                  athleteCedula: savedAthlete.cedula,
                  intent: activePlan || 'plan_basico_25',
                  messagePreview: `Vinculó ficha C.I. ${savedAthlete.cedula}`
                }).then((a) => {
                  if (a.alerted) coachAlertsSent += 1;
                })
              );
            }

            if (idTasks.length > 0) {
              await Promise.allSettled(idTasks);
            }
            continue;
          }
        }

        // -------------------------------------------------------------------
        // FLUJO ESTÁNDAR DE BOTONES Y CONSULTAS
        // -------------------------------------------------------------------
        const replyPlan = hasGraphCredentials
          ? resolveBotReply({
              to: msg.from,
              firstName: msg.firstName,
              intent: msg.intent,
              session: currentSession,
              athlete: knownAthlete
            })
          : null;

        if (hasGraphCredentials && !replyPlan) {
          repliesSuppressedForCoach += 1;
          saveRecentSession(msg.from, { state: 'coach_silent' });
        }

        const tasks = [];

        if (hasGraphCredentials && replyPlan) {
          tasks.push(
            sendResolvedBotReply({ replyPlan })
              .then((result) => {
                if (result.sent) {
                  repliesSent += 1;
                  replyKinds.push(replyPlan.replyKind);
                  saveRecentSession(msg.from, {
                    state: replyPlan.nextSessionState,
                    selectedPlan:
                      replyPlan.selectedPlan !== undefined
                        ? replyPlan.selectedPlan
                        : activePlan,
                    athlete: knownAthlete
                  });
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
              fullName: knownAthlete?.nombreCompleto || msg.fullName,
              firstName: msg.firstName,
              athleteCedula: knownAthlete?.cedula || '',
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
        paymentsRecorded,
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

  res.setHeader('Allow', 'GET, POST');
  return sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
}

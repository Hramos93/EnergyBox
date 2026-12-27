import crypto from 'node:crypto';
import {
  buildPaymentApprovedWhatsAppMessage,
  buildPaymentRejectedWhatsAppMessage,
  sanitizeProfileFirstName
} from '../_lib/botFlows.js';
import { sendResolvedBotReply } from '../_lib/whatsappClient.js';
import { resolvePaymentInSupabase } from '../_lib/supabasePayments.js';
import {
  answerTelegramCallbackQuery,
  buildTelegramPaymentInlineKeyboard,
  editTelegramMessageButtons,
  editTelegramPaymentResolutionCard,
  extractMoraContextFromCaption
} from '../_lib/telegramAlerts.js';

const MAX_BODY_BYTES = 64 * 1024;
const CALLBACK_REGEX = /^pay:(ok|ok_full|ask_no|no|back):(\d{1,12})$/;

function applySecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Frame-Options', 'DENY');
}

function sendJson(res, statusCode, payload) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    return res.status(statusCode).json(payload);
  }
  res.statusCode = statusCode;
  return res.end(JSON.stringify(payload));
}

function timingSafeCompare(candidate, expected) {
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

async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    const raw = JSON.stringify(req.body);
    if (Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES) throw new Error('PAYLOAD_TOO_LARGE');
    return req.body;
  }
  if (typeof req.body === 'string') {
    if (Buffer.byteLength(req.body, 'utf8') > MAX_BODY_BYTES) throw new Error('PAYLOAD_TOO_LARGE');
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

function extractExistingUrlRow(message) {
  const keyboard = message?.reply_markup?.inline_keyboard;
  if (!Array.isArray(keyboard)) return null;
  for (const row of keyboard) {
    if (Array.isArray(row) && row.some((btn) => typeof btn?.url === 'string')) {
      return row;
    }
  }
  return null;
}

/**
 * Vercel Serverless Function: POST /api/webhook/telegram (Canal 1)
 * - Doble blindaje de seguridad:
 *   1) Cabecera secreta `X-Telegram-Bot-Api-Secret-Token` obligatoria (fail-closed)
 *      comparada en tiempo constante contra `TELEGRAM_WEBHOOK_SECRET`.
 *   2) Verificación estricta de origen del clic: `message.chat.id === TELEGRAM_CHAT_ID`.
 * - Cero PII en logs de Vercel.
 */
export default async function handler(req, res) {
  applySecurityHeaders(res);

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
  }

  const expectedSecret = (process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
  if (!expectedSecret) {
    console.error('[Telegram Webhook] Error crítico: TELEGRAM_WEBHOOK_SECRET no configurado.');
    return sendJson(res, 500, { ok: false, error: 'Server configuration error' });
  }

  const providedSecret = req.headers?.['x-telegram-bot-api-secret-token'];
  if (typeof providedSecret !== 'string' || !timingSafeCompare(providedSecret.trim(), expectedSecret)) {
    console.warn('[Telegram Webhook] Cabecera X-Telegram-Bot-Api-Secret-Token inválida.');
    return sendJson(res, 401, { ok: false, error: 'Unauthorized' });
  }

  let update;
  try {
    update = await readJsonBody(req);
  } catch (err) {
    if (err.message === 'PAYLOAD_TOO_LARGE') {
      return sendJson(res, 413, { ok: false, error: 'Payload Too Large' });
    }
    return sendJson(res, 400, { ok: false, error: 'Invalid JSON' });
  }

  const cq = update?.callback_query;
  if (!cq) {
    // Otros eventos de Telegram (mensajes normales en el chat) se responden 200 sin acción
    return sendJson(res, 200, { ok: true, ignored: true });
  }

  const authorizedChatId = String(process.env.TELEGRAM_CHAT_ID || '').trim();
  const incomingChatId = String(cq.message?.chat?.id ?? '').trim();

  if (!authorizedChatId || incomingChatId !== authorizedChatId) {
    await answerTelegramCallbackQuery({
      callbackQueryId: cq.id,
      text: '⛔ Chat no autorizado para gestionar pagos.',
      showAlert: true
    });
    console.warn('[Telegram Webhook] Intento de callback desde chat_id no autorizado.');
    return sendJson(res, 200, { ok: true, unauthorizedChat: true });
  }

  const rawData = typeof cq.data === 'string' ? cq.data.trim() : '';
  const match = rawData.match(CALLBACK_REGEX);
  if (!match) {
    await answerTelegramCallbackQuery({
      callbackQueryId: cq.id,
      text: 'Acción no reconocida.'
    });
    return sendJson(res, 200, { ok: true, unknownAction: true });
  }

  const action = match[1];
  const paymentId = Number(match[2]);
  const messageId = cq.message?.message_id;
  const existingUrlRow = extractExistingUrlRow(cq.message);

  // 1. Confirmación anti-dedazo antes de rechazar (`pay:ask_no:<id>`)
  if (action === 'ask_no') {
    const confirmMarkup = buildTelegramPaymentInlineKeyboard({
      paymentId,
      existingUrlRow,
      mode: 'confirm_reject'
    });
    await Promise.allSettled([
      editTelegramMessageButtons({
        chatId: incomingChatId,
        messageId,
        replyMarkup: confirmMarkup
      }),
      answerTelegramCallbackQuery({
        callbackQueryId: cq.id,
        text: '⚠️ Toca "Confirmar Rechazo" para notificar al atleta o "Cancelar".'
      })
    ]);
    return sendJson(res, 200, { ok: true, step: 'confirm_reject' });
  }

  // 2. Cancelar rechazo (`pay:back:<id>`) -> vuelve a los botones originales (conservando opciones de mora si existían)
  if (action === 'back') {
    const captionForBack = cq.message?.caption || cq.message?.text || '';
    const moraCtx = extractMoraContextFromCaption(captionForBack);
    const pendingMarkup = buildTelegramPaymentInlineKeyboard({
      paymentId,
      existingUrlRow,
      clasesEnMora: moraCtx.clasesEnMora,
      planClassesCount: moraCtx.planClassesCount,
      mode: 'pending'
    });
    await Promise.allSettled([
      editTelegramMessageButtons({
        chatId: incomingChatId,
        messageId,
        replyMarkup: pendingMarkup
      }),
      answerTelegramCallbackQuery({
        callbackQueryId: cq.id,
        text: 'Operación cancelada.'
      })
    ]);
    return sendJson(res, 200, { ok: true, step: 'restored_pending' });
  }

  // 3. Resolución definitiva (`pay:ok:<id>`, `pay:ok_full:<id>` o `pay:no:<id>`)
  const approved = action === 'ok' || action === 'ok_full';
  const forgiveDebt = action === 'ok_full';
  const targetStatus = approved ? 'verificado_en_banco' : 'rechazado';

  const dbResult = await resolvePaymentInSupabase({
    paymentId,
    newStatus: targetStatus,
    actor: 'telegram_admin',
    forgiveDebt
  });

  if (!dbResult.resolved) {
    const msg = dbResult.notFound
      ? `No se encontró el Pago #${paymentId} en Supabase.`
      : 'Error conectando con Supabase. Verifica que hayas corrido la última migración SQL.';
    await answerTelegramCallbackQuery({
      callbackQueryId: cq.id,
      text: msg,
      showAlert: true
    });
    console.error('[Telegram Webhook] Fallo al resolver pago:', dbResult.error || dbResult.reason);
    return sendJson(res, 200, { ok: false, error: dbResult.error || 'RESOLVE_FAILED' });
  }

  const shortName = sanitizeProfileFirstName(dbResult.nombreCompleto) || 'Atleta';
  const isMediaMessage = Boolean(cq.message?.photo || cq.message?.document);
  const originalPlainText = cq.message?.caption || cq.message?.text || '';

  // Si ya había sido resuelto previamente (doble clic), no reenviar WhatsApp duplicado
  if (dbResult.alreadyResolved) {
    await Promise.allSettled([
      editTelegramPaymentResolutionCard({
        chatId: incomingChatId,
        messageId,
        isMediaMessage,
        originalPlainText,
        approved: dbResult.currentStatus === 'verificado_en_banco',
        waSent: true,
        cleanPhone: dbResult.telefono,
        shortName
      }),
      answerTelegramCallbackQuery({
        callbackQueryId: cq.id,
        text: `ℹ️ Este pago ya estaba ${
          dbResult.currentStatus === 'verificado_en_banco' ? 'aprobado' : 'rechazado'
        }.`
      })
    ]);
    return sendJson(res, 200, { ok: true, alreadyResolved: true });
  }

  // Enviar notificación automática al WhatsApp del atleta (+58 414-9147288)
  const waReplyPlan = approved
    ? buildPaymentApprovedWhatsAppMessage(dbResult.telefono, {
        athleteName: dbResult.nombreCompleto,
        cedula: dbResult.cedula,
        planCode: dbResult.plan,
        paymentId: dbResult.paymentId,
        clasesRestantes: dbResult.clasesRestantes,
        clasesDescontadasMora: dbResult.clasesDescontadasMora,
        clasesEnMoraRestantes: dbResult.clasesEnMoraRestantes,
        hasExplicitBalance: true,
        fechaVencimiento: dbResult.fechaVencimiento
      })
    : buildPaymentRejectedWhatsAppMessage(dbResult.telefono, {
        athleteName: dbResult.nombreCompleto,
        planCode: dbResult.plan
      });

  let waSent = false;
  const hasGraphCredentials = Boolean(
    process.env.WHATSAPP_ACCESS_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID
  );

  if (hasGraphCredentials && dbResult.telefono) {
    try {
      const sendRes = await sendResolvedBotReply({ replyPlan: waReplyPlan });
      waSent = Boolean(sendRes.sent);
    } catch (err) {
      // Ej. ventana de 24h vencida en Meta (131047): se reporta en la tarjeta de Telegram
      waSent = false;
      console.warn(
        '[Telegram Webhook] Envío automático WhatsApp no disponible:',
        err?.message || 'META_SEND_FAILED'
      );
    }
  }

  const manualFallbackText = waReplyPlan.textFallback?.text?.body || '';

  await Promise.allSettled([
    editTelegramPaymentResolutionCard({
      chatId: incomingChatId,
      messageId,
      isMediaMessage,
      originalPlainText,
      approved,
      waSent,
      cleanPhone: dbResult.telefono,
      shortName,
      manualWaText: manualFallbackText,
      clasesRestantes: approved ? dbResult.clasesRestantes : null,
      clasesDescontadasMora: dbResult.clasesDescontadasMora,
      moraPerdonada: dbResult.moraPerdonada
    }),
    answerTelegramCallbackQuery({
      callbackQueryId: cq.id,
      text: approved
        ? waSent
          ? `✅ Pago #${paymentId} aprobado y confirmado al atleta por WhatsApp.`
          : `✅ Pago #${paymentId} aprobado en BD. Usa el botón de la tarjeta para avisarle (+24h).`
        : `❌ Pago #${paymentId} marcado como no validado.`
    })
  ]);

  console.info(
    '[Telegram Webhook] Pago procesado:',
    JSON.stringify({
      paymentId,
      action: targetStatus,
      waSent
    })
  );

  return sendJson(res, 200, { ok: true, resolved: targetStatus, waSent });
}

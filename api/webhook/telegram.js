import {
  buildPaymentApprovedWhatsAppMessage,
  buildPaymentRejectedWhatsAppMessage,
  createPlainTextPayload,
  formatIsoDateLatam,
  sanitizeProfileFirstName
} from '../_lib/botFlows.js';
import {
  applyApiSecurityHeaders,
  readJsonBody,
  sendJson,
  timingSafeCompare
} from '../_lib/httpSecurity.js';
import { sendResolvedBotReply } from '../_lib/whatsappClient.js';
import {
  applyMedicalFreezeInSupabase,
  resolvePaymentInSupabase
} from '../_lib/supabasePayments.js';
import {
  answerTelegramCallbackQuery,
  buildTelegramPaymentInlineKeyboard,
  editTelegramMessageButtons,
  editTelegramPaymentResolutionCard,
  escapeTelegramHtml,
  extractMoraContextFromCaption,
  sendTelegramAdminTextReply
} from '../_lib/telegramAlerts.js';

const MAX_BODY_BYTES = 64 * 1024;
const CALLBACK_REGEX = /^pay:(ok|ok_full|ask_no|no|back):(\d{1,12})$/;

/**
 * Parsea comandos administrativos `/pausa` o `/freeze` enviados por el dueño en Telegram:
 * Formato: `/pausa <cédula o teléfono> <días 1-90> [motivo opcional]`
 */
export function parseTelegramFreezeCommand(rawText = '') {
  const trimmed = String(rawText || '').trim();
  const cmdMatch = trimmed.match(/^\/(?:pausa|freeze)(?:@[A-Za-z0-9_]+)?(?:\s+([\s\S]*))?$/i);
  if (!cmdMatch) {
    return { isFreezeCommand: false };
  }

  const rest = String(cmdMatch[1] || '').trim();
  if (!rest || /^(?:ayuda|help|\?)$/i.test(rest)) {
    return { isFreezeCommand: true, needHelp: true };
  }

  const tokens = rest.split(/\s+/);
  if (tokens.length < 2) {
    return { isFreezeCommand: true, invalidArgs: true };
  }

  const identificador = tokens[0];
  const dias = Number(tokens[1]);
  if (!Number.isInteger(dias) || dias < 1 || dias > 90) {
    return { isFreezeCommand: true, invalidArgs: true };
  }

  const motivo = tokens.slice(2).join(' ').trim() || 'Reposo médico';
  return {
    isFreezeCommand: true,
    identificador,
    dias,
    motivo
  };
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
  applyApiSecurityHeaders(res);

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
    update = await readJsonBody(req, MAX_BODY_BYTES);
  } catch (err) {
    if (err.message === 'PAYLOAD_TOO_LARGE') {
      return sendJson(res, 413, { ok: false, error: 'Payload Too Large' });
    }
    return sendJson(res, 400, { ok: false, error: 'Invalid JSON' });
  }

  const authorizedChatId = String(process.env.TELEGRAM_CHAT_ID || '').trim();

  // -------------------------------------------------------------------------
  // A) Comando administrativo en texto: /pausa <cédula o teléfono> <días> [motivo]
  //    Exclusivo para el chat privado autorizado del dueño (TELEGRAM_CHAT_ID)
  // -------------------------------------------------------------------------
  const textMsg = update?.message;
  if (!update?.callback_query && textMsg && typeof textMsg.text === 'string') {
    const freezeCmd = parseTelegramFreezeCommand(textMsg.text);
    if (!freezeCmd.isFreezeCommand) {
      return sendJson(res, 200, { ok: true, ignored: true });
    }

    const msgChatId = String(textMsg.chat?.id ?? '').trim();
    if (!authorizedChatId || msgChatId !== authorizedChatId) {
      console.warn('[Telegram Webhook] Intento de comando /pausa desde chat_id no autorizado.');
      return sendJson(res, 200, { ok: true, unauthorizedChat: true });
    }

    if (freezeCmd.needHelp || freezeCmd.invalidArgs) {
      const helpHtml = [
        `<b>🩺 Pausa por Reposo o Lesión Médica — Energy Box</b>`,
        ``,
        `Usa el comando con este formato (entre 1 y 90 días):`,
        `<code>/pausa &lt;cédula o teléfono&gt; &lt;días&gt; &lt;motivo&gt;</code>`,
        ``,
        `<b>Ejemplo:</b>`,
        `<code>/pausa 28006232 10 Reposo médico esguince</code>`
      ].join('\n');
      await sendTelegramAdminTextReply({ chatId: msgChatId, htmlText: helpHtml });
      return sendJson(res, 200, { ok: true, step: 'freeze_help' });
    }

    const freezeRes = await applyMedicalFreezeInSupabase({
      identificador: freezeCmd.identificador,
      dias: freezeCmd.dias,
      motivo: freezeCmd.motivo,
      actor: 'telegram_admin'
    });

    if (!freezeRes.ok) {
      await sendTelegramAdminTextReply({
        chatId: msgChatId,
        htmlText:
          '⚠️ Error conectando con Supabase. Verifica haber ejecutado la última actualización de <code>supabase_leads_whatsapp.sql</code>.'
      });
      return sendJson(res, 200, { ok: false, error: freezeRes.error });
    }

    if (!freezeRes.found) {
      await sendTelegramAdminTextReply({
        chatId: msgChatId,
        htmlText: `⚠️ No encontramos ningún atleta registrado con el identificador <b>${escapeTelegramHtml(
          freezeCmd.identificador
        )}</b>.`
      });
      return sendJson(res, 200, { ok: true, found: false });
    }

    const shortName = sanitizeProfileFirstName(freezeRes.nombreCompleto) || 'Atleta';
    const prevHuman = formatIsoDateLatam(freezeRes.fechaAnterior) || 'Sin fecha previa';
    const newHuman = formatIsoDateLatam(freezeRes.fechaNueva);

    const athleteFreezeBody =
      `🩺 *Constancia de Pausa Médica — Energy Box*\n\n` +
      `Hola *${shortName}*, aprobamos la pausa de tu plan por *${freezeRes.motivo}*:\n` +
      `• *Clases resguardadas:* ${freezeRes.clasesRestantes} ${
        freezeRes.clasesRestantes === 1 ? 'clase disponible' : 'clases disponibles'
      }\n` +
      `• *Extensión aplicada:* +${freezeRes.diasExtendidos} días\n` +
      `• *Nueva vigencia hasta:* *${newHuman}*\n\n` +
      `¡Recupérate muy pronto! Te esperamos de vuelta en Las Clavellinas cuando tengas tu alta médica 💪`;

    let waFreezeSent = false;
    const hasGraphCredentials = Boolean(
      process.env.WHATSAPP_ACCESS_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID
    );
    if (hasGraphCredentials && freezeRes.telefono) {
      try {
        const sendRes = await sendResolvedBotReply({
          replyPlan: {
            replyKind: 'medical_freeze_notification',
            interactive: null,
            textFallback: createPlainTextPayload(freezeRes.telefono, athleteFreezeBody, false)
          }
        });
        waFreezeSent = Boolean(sendRes.sent);
      } catch {
        waFreezeSent = false;
      }
    }

    const inlineButtons = [];
    if (freezeRes.telefono) {
      inlineButtons.push([
        {
          text: waFreezeSent
            ? `💬 Abrir WhatsApp de ${shortName}`
            : `📲 Enviar constancia a ${shortName} en WhatsApp`,
          url: `https://wa.me/${freezeRes.telefono}?text=${encodeURIComponent(athleteFreezeBody)}`
        }
      ]);
    }

    const confirmHtml = [
      `<b>🩺 PAUSA MÉDICA APLICADA — ENERGY BOX</b>`,
      ``,
      `👤 <b>Atleta:</b> ${escapeTelegramHtml(freezeRes.nombreCompleto)} (${escapeTelegramHtml(
        freezeRes.cedula
      )})`,
      `🎟️ <b>Clases resguardadas:</b> ${freezeRes.clasesRestantes}`,
      `📅 <b>Vigencia anterior:</b> ${escapeTelegramHtml(prevHuman)}`,
      `✅ <b>Nueva vigencia:</b> <b>${escapeTelegramHtml(newHuman)}</b> (+${
        freezeRes.diasExtendidos
      } días)`,
      `📝 <b>Motivo:</b> ${escapeTelegramHtml(freezeRes.motivo)}`,
      waFreezeSent
        ? `📲 <b>WhatsApp:</b> Constancia enviada automáticamente al atleta`
        : `ℹ️ <b>WhatsApp:</b> Toca el botón abajo para enviarle la constancia`
    ].join('\n');

    await sendTelegramAdminTextReply({
      chatId: msgChatId,
      htmlText: confirmHtml,
      inlineButtons
    });

    return sendJson(res, 200, {
      ok: true,
      freezeApplied: true,
      diasExtendidos: freezeRes.diasExtendidos,
      waSent: waFreezeSent
    });
  }

  // -------------------------------------------------------------------------
  // B) Botones interactivos de pagos (callback_query)
  // -------------------------------------------------------------------------
  const cq = update?.callback_query;
  if (!cq) {
    return sendJson(res, 200, { ok: true, ignored: true });
  }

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

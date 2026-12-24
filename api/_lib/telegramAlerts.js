/**
 * =========================================================================
 * ENERGY BOX C.A. - ALERTAS PUSH Y REENVÍO DE COMPROBANTES A TELEGRAM
 * =========================================================================
 * - Envía tarjetas de prospectos de alta intención con botón 1-clic a WhatsApp.
 * - Reenvía la FOTO o PDF real del comprobante de pago junto con la ficha
 *   cruzada del atleta (Nombre, Cédula, Teléfono, Plan y ID de pago en Supabase).
 */

import { PLAN_CATALOG } from './botFlows.js';

const TELEGRAM_TIMEOUT_MS = 4500;

const HIGH_INTENT_SET = new Set([
  'turno_manana',
  'turno_noche',
  'clase_gratis',
  'plan_semanal_7',
  'plan_basico_25',
  'plan_plus_30',
  'comprobante_pago',
  'free_text'
]);

/**
 * Escapa entidades HTML para garantizar que ningún símbolo escrito por el usuario
 * (<, >, &, ") rompa el parse_mode: 'HTML' de Telegram ni inyecte etiquetas.
 */
export function escapeTelegramHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Decide si el evento amerita notificar el celular de los coaches para evitar ruido.
 */
export function shouldSendCoachAlert({
  intent,
  isEnrollmentCta = false,
  alertLevel = process.env.TELEGRAM_ALERT_LEVEL || 'high_intent'
}) {
  const mode = String(alertLevel || 'high_intent').trim().toLowerCase();
  if (mode === 'off' || mode === 'disabled') return false;
  if (mode === 'all') return true;

  if (HIGH_INTENT_SET.has(intent)) return true;
  if (intent === 'planes' && isEnrollmentCta) return true;
  return false;
}

function getIntentLabel(intent, isEnrollmentCta) {
  if (PLAN_CATALOG[intent]) {
    const p = PLAN_CATALOG[intent];
    return `💳 Selección para Inscripción/Pago: ${p.label} (Ref $${p.usdRef})`;
  }

  switch (intent) {
    case 'turno_manana':
      return '🎟️ PASE CLASE GRATIS — Turno Mañana (6:30/7:30 AM)';
    case 'turno_noche':
      return '🎟️ PASE CLASE GRATIS — Turno Tarde/Noche (6:30/7:30 PM)';
    case 'clase_gratis':
      return '🔥 Solicitud de 1ª Clase Gratis';
    case 'inscripcion_pagos':
      return '💳 Abrió menú de Inscripción y Pagos';
    case 'comprobante_pago':
      return '🧾 Envió Comprobante de Pago';
    case 'planes':
      return isEnrollmentCta
        ? '💳 Interés de Inscripción en Plan (Web)'
        : '💰 Consulta de Planes y Tarifas BCV';
    case 'horarios':
    case 'ubicacion':
      return '📍 Consulta de Horario y Ubicación';
    case 'free_text':
      return '💬 Consulta Abierta para Coach';
    default:
      return '👋 Nuevo Contacto en Asistente';
  }
}

function formatVenezuelaTimestamp(now = new Date()) {
  try {
    return new Intl.DateTimeFormat('es-VE', {
      timeZone: 'America/Caracas',
      dateStyle: 'short',
      timeStyle: 'short'
    }).format(now);
  } catch {
    return now.toISOString();
  }
}

/**
 * Envía tarjeta push de texto a Telegram con botón táctil 1-clic para abrir WhatsApp.
 */
export async function sendCoachTelegramAlert({
  telefono,
  fullName = '',
  firstName = '',
  athleteCedula = '',
  intent = 'free_text',
  messagePreview = '',
  isEnrollmentCta = false,
  botToken = process.env.TELEGRAM_BOT_TOKEN,
  chatId = process.env.TELEGRAM_CHAT_ID,
  alertLevel = process.env.TELEGRAM_ALERT_LEVEL || 'high_intent',
  fetchImpl = globalThis.fetch,
  now = new Date()
}) {
  const cleanToken = typeof botToken === 'string' ? botToken.trim() : '';
  const cleanChatId = typeof chatId === 'string' ? chatId.trim() : '';

  if (!cleanToken || !cleanChatId) {
    return { alerted: false, reason: 'MISSING_TELEGRAM_CREDENTIALS' };
  }

  if (!shouldSendCoachAlert({ intent, isEnrollmentCta, alertLevel })) {
    return { alerted: false, reason: 'FILTERED_LOW_INTENT' };
  }

  const cleanPhone = String(telefono || '').replace(/\D/g, '');
  const displayName = fullName || firstName || 'Prospecto WhatsApp';
  const shortName = firstName || 'Prospecto';
  const actionLabel = getIntentLabel(intent, isEnrollmentCta);
  const vetTime = formatVenezuelaTimestamp(now);

  const htmlLines = [
    `<b>🔔 ALERTA ENERGY BOX — WHATSAPP</b>`,
    ``,
    `👤 <b>Prospecto:</b> ${escapeTelegramHtml(displayName)}`
  ];

  if (athleteCedula) {
    htmlLines.push(`🪪 <b>Cédula:</b> ${escapeTelegramHtml(athleteCedula)}`);
  }

  htmlLines.push(
    `📱 <b>Teléfono:</b> +${escapeTelegramHtml(cleanPhone)}`,
    `🎯 <b>Acción:</b> ${escapeTelegramHtml(actionLabel)}`
  );

  if (messagePreview) {
    htmlLines.push(`💬 <b>Mensaje:</b> "${escapeTelegramHtml(messagePreview)}"`);
  }

  htmlLines.push(`🕒 <b>Hora (VET):</b> ${escapeTelegramHtml(vetTime)}`);

  const coachGreeting = firstName
    ? `Hola ${firstName}! Soy coach de Energy Box 💪 Vi tu mensaje en nuestro asistente y te escribo para atenderte personalmente.`
    : `Hola! Soy coach de Energy Box 💪 Vi tu mensaje en nuestro asistente y te escribo para atenderte personalmente.`;

  const waUrl = `https://wa.me/${cleanPhone}?text=${encodeURIComponent(coachGreeting)}`;
  const telegramApiUrl = `https://api.telegram.org/bot${cleanToken}/sendMessage`;

  try {
    const response = await fetchImpl(telegramApiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: cleanChatId,
        text: htmlLines.join('\n'),
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: `💬 Abrir WhatsApp de ${shortName}`,
                url: waUrl
              }
            ]
          ]
        }
      }),
      signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS)
    });

    if (!response.ok) {
      return { alerted: false, error: `TELEGRAM_HTTP_${response.status}` };
    }

    return { alerted: true };
  } catch (err) {
    const code = err?.name === 'TimeoutError' ? 'TELEGRAM_TIMEOUT' : 'TELEGRAM_NETWORK_ERROR';
    return { alerted: false, error: code };
  }
}

/**
 * Envía la FOTO o PDF real del comprobante de pago a Telegram con toda la ficha
 * cruzada del atleta (Nombre, Cédula, Teléfono, Plan, Estado en Supabase).
 * Si el archivo no pudo descargarse o Telegram rechaza el binario, hace fallback
 * automático a mensaje de texto para nunca perder una notificación de pago.
 */
export async function sendCoachTelegramPaymentAlert({
  telefono,
  athleteName = '',
  athleteCedula = '',
  firstName = '',
  planCode = 'por_confirmar',
  captionText = '',
  mediaBuffer = null,
  mimeType = 'image/jpeg',
  ext = 'jpg',
  paymentId = null,
  storageSaved = false,
  downloadError = '',
  botToken = process.env.TELEGRAM_BOT_TOKEN,
  chatId = process.env.TELEGRAM_CHAT_ID,
  fetchImpl = globalThis.fetch,
  now = new Date()
}) {
  const cleanToken = typeof botToken === 'string' ? botToken.trim() : '';
  const cleanChatId = typeof chatId === 'string' ? chatId.trim() : '';

  if (!cleanToken || !cleanChatId) {
    return { alerted: false, reason: 'MISSING_TELEGRAM_CREDENTIALS' };
  }

  const cleanPhone = String(telefono || '').replace(/\D/g, '');
  const displayName = athleteName || firstName || 'Atleta WhatsApp';
  const shortName = firstName || displayName.split(/\s+/)[0] || 'Atleta';
  const cedulaDisplay = athleteCedula || 'Pendiente por registrar';
  const planObj = PLAN_CATALOG[planCode];
  const planDisplay = planObj
    ? `${planObj.label} — Ref $${planObj.usdRef} (BCV)`
    : 'Por confirmar (envió capture directo)';
  const vetTime = formatVenezuelaTimestamp(now);

  let dbStatus = 'Pendiente de migración SQL';
  if (paymentId !== null && paymentId !== undefined) {
    dbStatus = `Pago #${paymentId}${storageSaved ? ' + Bóveda OK' : ''}`;
  } else if (storageSaved) {
    dbStatus = 'Capture guardado en Bóveda';
  }

  const captionLines = [
    `<b>🧾 COMPROBANTE DE PAGO — ENERGY BOX</b>`,
    ``,
    `👤 <b>Atleta:</b> ${escapeTelegramHtml(displayName)}`,
    `🪪 <b>Cédula:</b> ${escapeTelegramHtml(cedulaDisplay)}`,
    `📱 <b>Teléfono:</b> +${escapeTelegramHtml(cleanPhone)}`,
    `💳 <b>Plan:</b> ${escapeTelegramHtml(planDisplay)}`,
    `🗄️ <b>Registro:</b> ${escapeTelegramHtml(dbStatus)}`
  ];

  if (captionText) {
    captionLines.push(`💬 <b>Nota:</b> "${escapeTelegramHtml(captionText)}"`);
  }
  if (downloadError) {
    captionLines.push(`⚠️ <b>Adjunto:</b> ${escapeTelegramHtml(downloadError)}`);
  }
  captionLines.push(`🕒 <b>Hora (VET):</b> ${escapeTelegramHtml(vetTime)}`);

  const confirmGreeting = firstName
    ? `Hola ${firstName}! Confirmamos tu pago en Energy Box 💪 ¡Tu plan ya quedó activo, nos vemos para entrenar!`
    : `Hola! Confirmamos tu pago en Energy Box 💪 ¡Tu plan ya quedó activo, nos vemos para entrenar!`;

  const replyMarkup = buildTelegramPaymentInlineKeyboard({
    paymentId,
    cleanPhone,
    shortName,
    customWaMessage: confirmGreeting,
    mode: 'pending'
  });

  const formattedCaption = captionLines.join('\n').slice(0, 1020);

  // 1. Si tenemos el binario de la imagen o PDF, enviarlo nativamente a Telegram
  if (Buffer.isBuffer(mediaBuffer) && mediaBuffer.byteLength > 0) {
    const isPdf = mimeType === 'application/pdf' || ext === 'pdf';
    const endpoint = isPdf ? 'sendDocument' : 'sendPhoto';
    const fieldName = isPdf ? 'document' : 'photo';
    const filename = `comprobante_${cleanPhone}.${ext || (isPdf ? 'pdf' : 'jpg')}`;

    try {
      const form = new FormData();
      form.append('chat_id', cleanChatId);
      form.append('caption', formattedCaption);
      form.append('parse_mode', 'HTML');
      form.append('reply_markup', JSON.stringify(replyMarkup));
      form.append(fieldName, new Blob([mediaBuffer], { type: mimeType }), filename);

      const mediaRes = await fetchImpl(
        `https://api.telegram.org/bot${cleanToken}/${endpoint}`,
        {
          method: 'POST',
          body: form,
          signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS)
        }
      );

      if (mediaRes.ok) {
        return { alerted: true, mode: endpoint };
      }
    } catch {
      // Continuar a fallback de texto para no perder la alerta del pago
    }
  }

  // 2. Fallback seguro por texto si no hay binario o falló el envío multipart
  try {
    const textRes = await fetchImpl(`https://api.telegram.org/bot${cleanToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: cleanChatId,
        text: formattedCaption,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        reply_markup: replyMarkup
      }),
      signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS)
    });

    if (!textRes.ok) {
      return { alerted: false, error: `TELEGRAM_HTTP_${textRes.status}` };
    }
    return { alerted: true, mode: 'sendMessage_fallback' };
  } catch (err) {
    const code = err?.name === 'TimeoutError' ? 'TELEGRAM_TIMEOUT' : 'TELEGRAM_NETWORK_ERROR';
    return { alerted: false, error: code };
  }
}

/**
 * Envía tarjeta de Ficha Oficial de Atleta a los coaches en Telegram cuando alguien
 * completa https://www.energyboxvzla.com/registro, resaltando condiciones médicas o minoría de edad.
 */
export async function sendCoachTelegramRegistrationAlert(
  athleteData,
  {
    botToken = process.env.TELEGRAM_BOT_TOKEN,
    chatId = process.env.TELEGRAM_CHAT_ID,
    fetchImpl = globalThis.fetch,
    now = new Date()
  } = {}
) {
  const cleanToken = typeof botToken === 'string' ? botToken.trim() : '';
  const cleanChatId = typeof chatId === 'string' ? chatId.trim() : '';

  if (!cleanToken || !cleanChatId) {
    return { alerted: false, reason: 'MISSING_TELEGRAM_CREDENTIALS' };
  }

  const headerTitle = athleteData.tieneCondicionSalud
    ? '<b>⚠️ NUEVA FICHA DE ATLETA (ATENCIÓN SALUD) — ENERGY BOX</b>'
    : '<b>🏋️ NUEVA FICHA DE ATLETA — ENERGY BOX</b>';

  const ageBadge = athleteData.esMenorEdad
    ? `${athleteData.edad} años · ⚖️ MENOR DE EDAD`
    : `${athleteData.edad} años`;

  const lines = [
    headerTitle,
    ``,
    `👤 <b>Atleta:</b> ${escapeTelegramHtml(athleteData.nombreCompleto)} (${escapeTelegramHtml(ageBadge)})`,
    `🪪 <b>Cédula:</b> ${escapeTelegramHtml(athleteData.cedula)}`,
    `📱 <b>WhatsApp:</b> +${escapeTelegramHtml(athleteData.telefono)}`,
    `🕒 <b>Turno habitual:</b> ${escapeTelegramHtml(athleteData.turnoHabitual)}`,
    `⚡ <b>Experiencia:</b> ${escapeTelegramHtml(athleteData.experienciaLabel)}`,
    `📍 <b>Sector:</b> ${escapeTelegramHtml(athleteData.sectorResidencia)}`
  ];

  if (athleteData.instagramHandle) {
    lines.push(`📸 <b>Instagram:</b> ${escapeTelegramHtml(athleteData.instagramHandle)}`);
  }

  lines.push(
    `🆘 <b>Emergencia:</b> ${escapeTelegramHtml(athleteData.emergenciaNombre)} (${escapeTelegramHtml(athleteData.emergenciaParentesco)}) — +${escapeTelegramHtml(athleteData.emergenciaTelefono)}`
  );

  if (athleteData.tieneCondicionSalud) {
    lines.push(
      `🩺 <b>Condición / Lesión / Alergia:</b> ⚠️ "${escapeTelegramHtml(athleteData.detalleCondicionSalud)}"`
    );
  } else {
    lines.push(`🩺 <b>Salud:</b> Sin lesiones ni alergias reportadas ✅`);
  }

  lines.push(`🕒 <b>Hora (VET):</b> ${escapeTelegramHtml(formatVenezuelaTimestamp(now))}`);

  const shortName = athleteData.nombreCompleto.split(/\s+/)[0] || 'Atleta';
  const welcomeMsg = `Hola ${shortName}! Ya recibimos tu ficha oficial de atleta en Energy Box 💪 ¡Bienvenido/a a nuestra comunidad en Las Clavellinas!`;
  const waUrl = `https://wa.me/${athleteData.telefono}?text=${encodeURIComponent(welcomeMsg)}`;

  try {
    const response = await fetchImpl(
      `https://api.telegram.org/bot${cleanToken}/sendMessage`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: cleanChatId,
          text: lines.join('\n'),
          parse_mode: 'HTML',
          disable_web_page_preview: true,
          reply_markup: {
            inline_keyboard: [
              [
                {
                  text: `💬 Saludar a ${shortName} en WhatsApp`,
                  url: waUrl
                }
              ]
            ]
          }
        }),
        signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS)
      }
    );

    if (!response.ok) {
      return { alerted: false, error: `TELEGRAM_HTTP_${response.status}` };
    }
    return { alerted: true };
  } catch (err) {
    const code = err?.name === 'TimeoutError' ? 'TELEGRAM_TIMEOUT' : 'TELEGRAM_NETWORK_ERROR';
    return { alerted: false, error: code };
  }
}

/**
 * Construye el teclado inline para las tarjetas de pago en Telegram (Canal 1):
 * - Si hay `paymentId`: Fila 1 con botones callback (`pay:ok:<id>` y `pay:ask_no:<id>`)
 *   y Fila 2 con enlace directo al WhatsApp del atleta como respaldo.
 * - `confirm_reject`: Fila 1 de seguridad anti-dedazo (`pay:no:<id>` y `pay:back:<id>`).
 * - `resolved`: Retira botones de decisión y deja únicamente el botón de WhatsApp.
 */
export function buildTelegramPaymentInlineKeyboard({
  paymentId = null,
  cleanPhone = '',
  shortName = 'Atleta',
  customWaMessage = '',
  existingUrlRow = null,
  mode = 'pending'
}) {
  const numericId = Number(paymentId);
  const hasValidId = Number.isInteger(numericId) && numericId > 0;

  let waRow = existingUrlRow;
  if (!waRow && cleanPhone) {
    const textMsg =
      customWaMessage ||
      `Hola ${shortName}! Te escribimos de administración de Energy Box 💪`;
    const waUrl = `https://wa.me/${cleanPhone}?text=${encodeURIComponent(textMsg)}`;
    waRow = [
      {
        text: hasValidId
          ? `💬 Abrir WhatsApp de ${shortName}`
          : `✅ Confirmar pago a ${shortName}`,
        url: waUrl
      }
    ];
  }

  const rows = [];
  if (hasValidId && mode === 'pending') {
    rows.push([
      { text: '✅ Aprobar Pago', callback_data: `pay:ok:${numericId}` },
      { text: '❌ No validado', callback_data: `pay:ask_no:${numericId}` }
    ]);
  } else if (hasValidId && mode === 'confirm_reject') {
    rows.push([
      { text: '⚠️ Confirmar Rechazo', callback_data: `pay:no:${numericId}` },
      { text: '↩️ Cancelar', callback_data: `pay:back:${numericId}` }
    ]);
  }

  if (Array.isArray(waRow) && waRow.length > 0) {
    rows.push(waRow);
  }

  return { inline_keyboard: rows };
}

/**
 * Responde inmediatamente al callback_query de Telegram para quitar el spinner del botón.
 */
export async function answerTelegramCallbackQuery({
  callbackQueryId,
  text = '',
  showAlert = false,
  botToken = process.env.TELEGRAM_BOT_TOKEN,
  fetchImpl = globalThis.fetch
}) {
  const cleanToken = typeof botToken === 'string' ? botToken.trim() : '';
  if (!cleanToken || !callbackQueryId) return { ok: false };

  try {
    const res = await fetchImpl(
      `https://api.telegram.org/bot${cleanToken}/answerCallbackQuery`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          callback_query_id: String(callbackQueryId),
          text: String(text || '').slice(0, 190),
          show_alert: Boolean(showAlert)
        }),
        signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS)
      }
    );
    return { ok: res.ok };
  } catch {
    return { ok: false };
  }
}

/**
 * Actualiza únicamente los botones inline de un mensaje de Telegram (sin tocar foto ni texto).
 */
export async function editTelegramMessageButtons({
  chatId,
  messageId,
  replyMarkup,
  botToken = process.env.TELEGRAM_BOT_TOKEN,
  fetchImpl = globalThis.fetch
}) {
  const cleanToken = typeof botToken === 'string' ? botToken.trim() : '';
  if (!cleanToken || !chatId || !messageId) return { ok: false };

  try {
    const res = await fetchImpl(
      `https://api.telegram.org/bot${cleanToken}/editMessageReplyMarkup`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          message_id: messageId,
          reply_markup: replyMarkup
        }),
        signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS)
      }
    );
    return { ok: res.ok };
  } catch {
    return { ok: false };
  }
}

/**
 * Edita la tarjeta del comprobante en Telegram tras aprobar o rechazar el pago,
 * agregando el sello de auditoría y retirando los botones de decisión para evitar doble toque.
 */
export async function editTelegramPaymentResolutionCard({
  chatId,
  messageId,
  isMediaMessage = true,
  originalPlainText = '',
  approved = true,
  waSent = false,
  cleanPhone = '',
  shortName = 'Atleta',
  manualWaText = '',
  botToken = process.env.TELEGRAM_BOT_TOKEN,
  fetchImpl = globalThis.fetch,
  now = new Date()
}) {
  const cleanToken = typeof botToken === 'string' ? botToken.trim() : '';
  if (!cleanToken || !chatId || !messageId) return { ok: false };

  const vetTime = formatVenezuelaTimestamp(now);
  const statusLine = approved
    ? `✅ <b>ESTADO: APROBADO EN BANCO</b> (${escapeTelegramHtml(vetTime)})`
    : `❌ <b>ESTADO: NO VALIDADO</b> (${escapeTelegramHtml(vetTime)})`;
  const deliveryLine = waSent
    ? `📲 <b>WhatsApp:</b> Notificación enviada automáticamente al atleta`
    : `⚠️ <b>WhatsApp (+24h):</b> Toca el botón abajo para avisarle manualmente`;

  const baseEscaped = escapeTelegramHtml(originalPlainText).slice(0, 820);
  const updatedHtml = `${baseEscaped}\n\n${statusLine}\n${deliveryLine}`.slice(0, 1020);

  const replyMarkup = buildTelegramPaymentInlineKeyboard({
    paymentId: null,
    cleanPhone,
    shortName,
    customWaMessage: manualWaText,
    mode: 'resolved'
  });

  const endpoint = isMediaMessage ? 'editMessageCaption' : 'editMessageText';
  const payload = isMediaMessage
    ? {
        chat_id: chatId,
        message_id: messageId,
        caption: updatedHtml,
        parse_mode: 'HTML',
        reply_markup: replyMarkup
      }
    : {
        chat_id: chatId,
        message_id: messageId,
        text: updatedHtml,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        reply_markup: replyMarkup
      };

  try {
    const res = await fetchImpl(`https://api.telegram.org/bot${cleanToken}/${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS)
    });
    return { ok: res.ok };
  } catch {
    return { ok: false };
  }
}

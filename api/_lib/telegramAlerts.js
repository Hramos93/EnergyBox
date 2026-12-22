/**
 * =========================================================================
 * ENERGY BOX C.A. - ALERTAS PUSH INSTANTÁNEAS A COACHES EN TELEGRAM
 * =========================================================================
 * Notifica al celular / grupo privado de Coaches cuando:
 * - Un prospecto genera su Pase de 1ª Clase Gratis (Turno Mañana o Noche).
 * - Solicita Clase Gratis o viene de un botón de Inscripción de Planes.
 * - Escribe cualquier consulta abierta o mensaje libre para un coach humano
 *   (incluso cuando el bot está en silencio coach_silent para no interrumpir).
 */

const TELEGRAM_TIMEOUT_MS = 3500;

const HIGH_INTENT_SET = new Set([
  'turno_manana',
  'turno_noche',
  'clase_gratis',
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
 * Por defecto ('high_intent') alerta en Clase Gratis, elección de Turno, intención
 * explícita de inscripción o cualquier pregunta abierta escrita por el cliente.
 * Si TELEGRAM_ALERT_LEVEL='all', alerta en cualquier interacción.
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
  switch (intent) {
    case 'turno_manana':
      return '🎟️ PASE CLASE GRATIS — Turno Mañana (6:30/7:30 AM)';
    case 'turno_noche':
      return '🎟️ PASE CLASE GRATIS — Turno Tarde/Noche (6:30/7:30 PM)';
    case 'clase_gratis':
      return '🔥 Solicitud de 1ª Clase Gratis';
    case 'planes':
      return isEnrollmentCta
        ? '💳 Interés de Inscripción en Plan (Web)'
        : '💰 Consulta de Planes y Tarifas BCV';
    case 'horarios':
      return '📅 Consulta de Horarios';
    case 'ubicacion':
      return '📍 Consulta de Ubicación';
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
 * Envía tarjeta push a Telegram con botón táctil 1-clic para abrir el WhatsApp del prospecto.
 */
export async function sendCoachTelegramAlert({
  telefono,
  fullName = '',
  firstName = '',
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
    `👤 <b>Prospecto:</b> ${escapeTelegramHtml(displayName)}`,
    `📱 <b>Teléfono:</b> +${escapeTelegramHtml(cleanPhone)}`,
    `🎯 <b>Acción:</b> ${escapeTelegramHtml(actionLabel)}`
  ];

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

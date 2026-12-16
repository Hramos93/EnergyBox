import {
  buildWelcomeInteractiveMessage,
  buildWelcomeTextFallbackMessage
} from './botFlows.js';

const DEFAULT_GRAPH_VERSION = 'v21.0';
const REQUEST_TIMEOUT_MS = 4500;

/**
 * Envía un payload JSON a Meta WhatsApp Cloud API sin exponer PII ni secretos en logs.
 */
async function postToMetaMessagesApi({ phoneNumberId, accessToken, graphVersion, body, fetchImpl }) {
  const safeVersion = /^v\d+\.\d+$/.test(graphVersion) ? graphVersion : DEFAULT_GRAPH_VERSION;
  const safePhoneId = String(phoneNumberId).replace(/\D/g, '');
  const url = `https://graph.facebook.com/${safeVersion}/${safePhoneId}/messages`;

  const response = await fetchImpl(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  });

  if (!response.ok) {
    let errorCode = response.status;
    try {
      const errJson = await response.json();
      if (errJson?.error?.code) {
        errorCode = `${response.status}:${errJson.error.code}`;
      }
    } catch {
      // Ignorar cuerpo no JSON
    }
    const err = new Error(`META_API_ERROR_${errorCode}`);
    err.status = response.status;
    throw err;
  }

  return response;
}

/**
 * Envía cualquier respuesta resuelta por resolveBotReply (interactiva con fallback a texto,
 * o texto directo como el acuse de atención humana).
 */
export async function sendResolvedBotReply({
  replyPlan,
  accessToken = process.env.WHATSAPP_ACCESS_TOKEN,
  phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID,
  graphVersion = process.env.WHATSAPP_GRAPH_VERSION || DEFAULT_GRAPH_VERSION,
  fetchImpl = globalThis.fetch
}) {
  if (!replyPlan) {
    return { sent: false, reason: 'SILENT_FOR_COACH' };
  }

  if (!accessToken || !phoneNumberId) {
    return { sent: false, reason: 'MISSING_CREDENTIALS' };
  }

  if (replyPlan.interactive) {
    try {
      await postToMetaMessagesApi({
        phoneNumberId,
        accessToken,
        graphVersion,
        body: replyPlan.interactive,
        fetchImpl
      });
      return { sent: true, mode: 'interactive_buttons', replyKind: replyPlan.replyKind };
    } catch (err) {
      if (err?.status === 400 && replyPlan.textFallback) {
        await postToMetaMessagesApi({
          phoneNumberId,
          accessToken,
          graphVersion,
          body: replyPlan.textFallback,
          fetchImpl
        });
        return { sent: true, mode: 'text_fallback', replyKind: replyPlan.replyKind };
      }
      throw err;
    }
  }

  await postToMetaMessagesApi({
    phoneNumberId,
    accessToken,
    graphVersion,
    body: replyPlan.textFallback,
    fetchImpl
  });
  return { sent: true, mode: 'plain_text', replyKind: replyPlan.replyKind };
}

/**
 * Helper directo compatible con Nivel 1 para enviar únicamente la bienvenida.
 */
export async function sendWelcomeReply({
  to,
  firstName = '',
  accessToken = process.env.WHATSAPP_ACCESS_TOKEN,
  phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID,
  graphVersion = process.env.WHATSAPP_GRAPH_VERSION || DEFAULT_GRAPH_VERSION,
  fetchImpl = globalThis.fetch
}) {
  return sendResolvedBotReply({
    replyPlan: {
      replyKind: 'welcome_menu',
      interactive: buildWelcomeInteractiveMessage(to, firstName),
      textFallback: buildWelcomeTextFallbackMessage(to, firstName)
    },
    accessToken,
    phoneNumberId,
    graphVersion,
    fetchImpl
  });
}

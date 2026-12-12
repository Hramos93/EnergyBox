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
 * Envía el saludo de bienvenida Nivel 1 (intenta primero con 3 Botones Interactivos
 * y aplica fallback a texto plano si Meta rechaza el formato interactivo con 400).
 */
export async function sendWelcomeReply({
  to,
  firstName = '',
  accessToken = process.env.WHATSAPP_ACCESS_TOKEN,
  phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID,
  graphVersion = process.env.WHATSAPP_GRAPH_VERSION || DEFAULT_GRAPH_VERSION,
  fetchImpl = globalThis.fetch
}) {
  if (!accessToken || !phoneNumberId) {
    return { sent: false, reason: 'MISSING_CREDENTIALS' };
  }

  const interactivePayload = buildWelcomeInteractiveMessage(to, firstName);

  try {
    await postToMetaMessagesApi({
      phoneNumberId,
      accessToken,
      graphVersion,
      body: interactivePayload,
      fetchImpl
    });
    return { sent: true, mode: 'interactive_buttons' };
  } catch (err) {
    // Si falla por formato interactivo (HTTP 400), reintentar en texto plano numerado
    if (err?.status === 400) {
      const fallbackPayload = buildWelcomeTextFallbackMessage(to, firstName);
      await postToMetaMessagesApi({
        phoneNumberId,
        accessToken,
        graphVersion,
        body: fallbackPayload,
        fetchImpl
      });
      return { sent: true, mode: 'text_fallback' };
    }
    throw err;
  }
}

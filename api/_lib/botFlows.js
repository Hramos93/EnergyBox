/**
 * =========================================================================
 * ENERGY BOX C.A. - FLUJOS CONVERSACIONALES DE WHATSAPP (NIVEL 1 - CX)
 * =========================================================================
 * Prioridad: Experiencia del Cliente (fricción cero con botones táctiles
 * nativos de WhatsApp + respaldo numérico 1, 2, 3).
 */

const PHONE_DIGITS_REGEX = /^\d{7,15}$/;

/**
 * Limpia el nombre de perfil de WhatsApp para usarlo de forma cálida y segura
 * en el saludo (toma el primer nombre, remueve caracteres de control/fórmulas).
 */
export function sanitizeProfileFirstName(rawName) {
  if (typeof rawName !== 'string') return '';

  // Remover caracteres de control y símbolos potencialmente peligrosos o ruidosos
  const cleaned = rawName
    .replace(/[\u0000-\u001F\u007F<>`$\\]/g, '')
    .replace(/^[=+\-@]+/, '')
    .trim();

  if (!cleaned) return '';

  const firstToken = cleaned.split(/\s+/)[0] || '';
  // Conservar letras (incluyendo acentos), números simples y guiones cortos
  const safeName = firstToken.replace(/[^\p{L}\p{N}-]/gu, '').slice(0, 25);
  return safeName;
}

/**
 * Extrae únicamente mensajes reales enviados por clientes desde el payload de Meta.
 * Ignora explícitamente eventos 'statuses' (sent, delivered, read, failed) y ecos
 * del propio número comercial para prevenir bucles infinitos.
 */
export function extractIncomingCustomerMessages(payload) {
  const results = [];
  const entries = Array.isArray(payload?.entry) ? payload.entry : [];

  for (const entry of entries) {
    const changes = Array.isArray(entry?.changes) ? entry.changes : [];
    for (const change of changes) {
      if (change?.field !== 'messages') continue;

      const value = change.value;
      if (!Array.isArray(value?.messages) || value.messages.length === 0) {
        continue;
      }

      const businessDisplayDigits = String(
        value?.metadata?.display_phone_number || ''
      ).replace(/\D/g, '');

      const contacts = Array.isArray(value?.contacts) ? value.contacts : [];
      const contactNameByWaId = new Map();
      for (const contact of contacts) {
        if (typeof contact?.wa_id === 'string') {
          contactNameByWaId.set(contact.wa_id, contact?.profile?.name || '');
        }
      }

      for (const msg of value.messages) {
        const from = typeof msg?.from === 'string' ? msg.from.trim() : '';
        if (!PHONE_DIGITS_REGEX.test(from)) continue;

        // Prevenir bucle si el remitente coincide con el número del propio box
        if (businessDisplayDigits && from === businessDisplayDigits) continue;

        const messageId = typeof msg?.id === 'string' ? msg.id : '';
        const rawProfileName = contactNameByWaId.get(from) || '';

        results.push({
          messageId,
          from,
          firstName: sanitizeProfileFirstName(rawProfileName),
          type: typeof msg?.type === 'string' ? msg.type : 'unknown'
        });
      }
    }
  }

  return results;
}

/**
 * Construye el texto base de bienvenida de Energy Box (Nivel 1).
 */
export function buildWelcomeBodyText(firstName = '') {
  const greetingName = firstName ? ` ${firstName}` : '';
  return (
    `¡Hola${greetingName}! 👋 Bienvenido a *Energy Box* 🏋️‍♂️🔥\n` +
    `Tu box de CrossFit y Entrenamiento Funcional en *Las Clavellinas, Guarenas*.\n\n` +
    `✨ Recuerda que tu *1ª Clase de Prueba es GRATIS* (100% guiada y adaptable a cualquier nivel).\n\n` +
    `¿Qué te gustaría conocer hoy? Toca un botón o escribe el número:\n` +
    `*1.* Horarios de clases\n` +
    `*2.* Planes y precios (Tasa BCV)\n` +
    `*3.* Ubicación exacta`
  );
}

/**
 * Construye el payload oficial de Meta Cloud API con 3 Botones Interactivos
 * (Nota: Meta exige <= 20 caracteres en cada button.reply.title).
 */
export function buildWelcomeInteractiveMessage(to, firstName = '') {
  return {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to,
    type: 'interactive',
    interactive: {
      type: 'button',
      header: {
        type: 'text',
        text: '⚡ Energy Box Guarenas'
      },
      body: {
        text: buildWelcomeBodyText(firstName)
      },
      footer: {
        text: 'Toca una opción o responde 1, 2 o 3 👇'
      },
      action: {
        buttons: [
          {
            type: 'reply',
            reply: {
              id: 'EB_OPT_1_HORARIOS',
              title: '1. Horarios'
            }
          },
          {
            type: 'reply',
            reply: {
              id: 'EB_OPT_2_PLANES',
              title: '2. Planes y precios'
            }
          },
          {
            type: 'reply',
            reply: {
              id: 'EB_OPT_3_UBICACION',
              title: '3. Ubicación'
            }
          }
        ]
      }
    }
  };
}

/**
 * Payload de respaldo en texto plano por si un cliente antiguo no soporta interactive.
 */
export function buildWelcomeTextFallbackMessage(to, firstName = '') {
  return {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to,
    type: 'text',
    text: {
      preview_url: false,
      body: buildWelcomeBodyText(firstName)
    }
  };
}

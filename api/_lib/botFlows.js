/**
 * =========================================================================
 * ENERGY BOX C.A. - FLUJOS CONVERSACIONALES DE WHATSAPP (NIVEL 1 & NIVEL 2A)
 * =========================================================================
 * Prioridad: Experiencia del Cliente (fricción cero con botones táctiles
 * nativos de WhatsApp + soporte numérico 1, 2, 3 + palabras clave naturales
 * + silencio inteligente para no interrumpir a los coaches humanos).
 */

const PHONE_DIGITS_REGEX = /^\d{7,15}$/;

export const BUTTON_IDS = {
  HORARIOS: 'EB_OPT_1_HORARIOS',
  PLANES: 'EB_OPT_2_PLANES',
  UBICACION: 'EB_OPT_3_UBICACION',
  CLASE_GRATIS: 'EB_OPT_CLASE_GRATIS'
};

const MENU_BUTTONS_ALL = [
  { id: BUTTON_IDS.HORARIOS, title: '1. Horarios' },
  { id: BUTTON_IDS.PLANES, title: '2. Planes y precios' },
  { id: BUTTON_IDS.UBICACION, title: '3. Ubicación' }
];

/**
 * Limpia el nombre completo de perfil de WhatsApp (para futuro registro de leads en Nivel 2B)
 * neutralizando caracteres de control o prefijos de inyección de fórmulas.
 */
export function sanitizeProfileFullName(rawName) {
  if (typeof rawName !== 'string') return '';
  return rawName
    .replace(/[\u0000-\u001F\u007F<>`$\\]/g, '')
    .replace(/^[=+\-@]+/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

/**
 * Toma únicamente el primer nombre limpio para un saludo cercano y natural.
 */
export function sanitizeProfileFirstName(rawName) {
  const cleaned = sanitizeProfileFullName(rawName);
  if (!cleaned) return '';

  const firstToken = cleaned.split(/\s+/)[0] || '';
  return firstToken.replace(/[^\p{L}\p{N}-]/gu, '').slice(0, 25);
}

/**
 * Normaliza texto libre (minúsculas, sin tildes repetidas ni puntuación externa)
 * para clasificar la intención del cliente con tolerancia a errores comunes.
 */
function normalizeText(input) {
  if (typeof input !== 'string') return '';
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Clasifica la intención de un mensaje entrante de WhatsApp:
 * - 'horarios'     (Botón 1, "1", "horarios", "turnos")
 * - 'planes'       (Botón 2, "2", "planes", "precios", "tarifas", CTA web de plan)
 * - 'ubicacion'    (Botón 3, "3", "ubicacion", "direccion", "mapa", "clavellinas")
 * - 'clase_gratis' (Botón Quiero clase gratis, "4", CTA web de clase de prueba gratis)
 * - 'menu'         ("0", "menu", "hola", "buenas", saludo explícito)
 * - 'free_text'    (Cualquier otra respuesta abierta para un coach humano)
 */
export function classifyCustomerIntent({ type, buttonId = '', textBody = '' }) {
  // 1. Selección exacta por botón interactivo de WhatsApp
  if (buttonId) {
    if (buttonId === BUTTON_IDS.HORARIOS) return 'horarios';
    if (buttonId === BUTTON_IDS.PLANES) return 'planes';
    if (buttonId === BUTTON_IDS.UBICACION) return 'ubicacion';
    if (buttonId === BUTTON_IDS.CLASE_GRATIS) return 'clase_gratis';
  }

  const norm = normalizeText(textBody);
  if (!norm) {
    return type === 'text' ? 'free_text' : 'menu';
  }

  // 2. Respuestas numéricas directas ("1", "1.", "opcion 1", etc.)
  if (/^(?:opcion\s*)?1[.)]?$/.test(norm)) return 'horarios';
  if (/^(?:opcion\s*)?2[.)]?$/.test(norm)) return 'planes';
  if (/^(?:opcion\s*)?3[.)]?$/.test(norm)) return 'ubicacion';
  if (/^(?:opcion\s*)?4[.)]?$/.test(norm)) return 'clase_gratis';
  if (/^(?:0|menu|inicio|opciones|volver)[.!]*$/.test(norm)) return 'menu';

  // 3. Mensajes pre-llenados desde botones de la web energyboxvzla.com o consultas claras
  if (/\b(?:clase\s+de\s+prueba|clase\s+gratis|prueba\s+gratis)\b/.test(norm)) {
    return 'clase_gratis';
  }
  if (
    /\b(?:plan\s+basico|plan\s+plus|planes|precios?|tarifas?|mensualidad|cuanto\s+cuesta|tasa\s+bcv)\b/.test(
      norm
    )
  ) {
    return 'planes';
  }
  if (
    /\b(?:horarios?|a\s+que\s+hora\s+abren|que\s+turnos\s+tienen)\b/.test(norm)
  ) {
    return 'horarios';
  }
  if (
    /\b(?:ubicacion|direccion|donde\s+quedan|donde\s+estan\s+ubicados|como\s+llego|google\s+maps)\b/.test(
      norm
    )
  ) {
    return 'ubicacion';
  }

  // 4. Saludos iniciales comunes
  if (
    /^(?:hola+|buenas|buenos\s+dias|buenas\s+tardes|buenas\s+noches|saludos|info|informacion)\b/.test(
      norm
    ) &&
    norm.length <= 65
  ) {
    return 'menu';
  }

  return 'free_text';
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

        if (businessDisplayDigits && from === businessDisplayDigits) continue;

        const messageId = typeof msg?.id === 'string' ? msg.id : '';
        const type = typeof msg?.type === 'string' ? msg.type : 'unknown';
        const rawProfileName = contactNameByWaId.get(from) || '';

        let buttonId = '';
        let textBody = '';

        if (type === 'interactive') {
          buttonId = msg?.interactive?.button_reply?.id || '';
          textBody = msg?.interactive?.button_reply?.title || '';
        } else if (type === 'button') {
          buttonId = msg?.button?.payload || '';
          textBody = msg?.button?.text || '';
        } else if (type === 'text') {
          textBody = typeof msg?.text?.body === 'string' ? msg.text.body : '';
        }

        const intent = classifyCustomerIntent({ type, buttonId, textBody });

        results.push({
          messageId,
          from,
          fullName: sanitizeProfileFullName(rawProfileName),
          firstName: sanitizeProfileFirstName(rawProfileName),
          type,
          buttonId,
          intent,
          timestamp: typeof msg?.timestamp === 'string' ? msg.timestamp : ''
        });
      }
    }
  }

  return results;
}

/**
 * Helper interno para armar mensajes interactivos cumpliendo los límites de Meta:
 * - header <= 60 chars
 * - body <= 1024 chars
 * - footer <= 60 chars
 * - máx 3 botones, cada title <= 20 chars
 */
function createInteractiveButtonsPayload({ to, headerText, bodyText, footerText, buttons }) {
  return {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to,
    type: 'interactive',
    interactive: {
      type: 'button',
      header: {
        type: 'text',
        text: headerText
      },
      body: {
        text: bodyText
      },
      footer: {
        text: footerText
      },
      action: {
        buttons: buttons.map((btn) => ({
          type: 'reply',
          reply: {
            id: btn.id,
            title: btn.title
          }
        }))
      }
    }
  };
}

export function createPlainTextPayload(to, bodyText, previewUrl = false) {
  return {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to,
    type: 'text',
    text: {
      preview_url: previewUrl,
      body: bodyText
    }
  };
}

/**
 * Texto base de bienvenida Nivel 1.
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

export function buildWelcomeInteractiveMessage(to, firstName = '') {
  return createInteractiveButtonsPayload({
    to,
    headerText: '⚡ Energy Box Guarenas',
    bodyText: buildWelcomeBodyText(firstName),
    footerText: 'Toca una opción o responde 1, 2 o 3 👇',
    buttons: MENU_BUTTONS_ALL
  });
}

export function buildWelcomeTextFallbackMessage(to, firstName = '') {
  return createPlainTextPayload(to, buildWelcomeBodyText(firstName), false);
}

/**
 * Opción 1: Horarios Oficiales de Energy Box Guarenas
 */
export function buildHorariosBodyText() {
  return (
    `Entrenamos de *Lunes a Viernes* en nuestra sede de Las Clavellinas:\n\n` +
    `🌅 *Turno Mañana:*\n` +
    `• 6:30 AM - 7:30 AM\n` +
    `• 7:30 AM - 8:30 AM\n\n` +
    `⏸️ *Mediodía:* Cerrado para recuperación\n\n` +
    `🌙 *Turno Tarde / Noche:*\n` +
    `• 6:30 PM - 7:30 PM\n` +
    `• 7:30 PM - 8:30 PM\n\n` +
    `⏱️ Todas las sesiones inician puntuales e incluyen calentamiento, técnica guiada por coaches y WOD adaptado a tu nivel.\n\n` +
    `✨ *¡Tu 1ª Clase de Prueba es GRATIS!*`
  );
}

export function buildHorariosInteractiveMessage(to) {
  return createInteractiveButtonsPayload({
    to,
    headerText: '📅 Horarios — Energy Box',
    bodyText: buildHorariosBodyText(),
    footerText: '¿Qué más deseas consultar? 👇',
    buttons: [
      { id: BUTTON_IDS.PLANES, title: '2. Planes y precios' },
      { id: BUTTON_IDS.UBICACION, title: '3. Ubicación' },
      { id: BUTTON_IDS.CLASE_GRATIS, title: 'Quiero clase gratis' }
    ]
  });
}

/**
 * Opción 2: Planes y Precios Oficiales (Tasa BCV)
 */
export function buildPlanesBodyText() {
  return (
    `Nuestras tarifas tienen cobro en Bolívares a la *Tasa Oficial BCV del día* (sin costo oculto de matrícula):\n\n` +
    `🔹 *Básico-Semanal — Ref $7 / sem*\n` +
    `• 3 clases en la semana a elección.\n\n` +
    `🔥 *Básico-Mensual (Más Popular) — Ref $25 / mes*\n` +
    `• 12 clases al mes (3 por semana) + seguimiento de tu progreso.\n\n` +
    `⚡ *Plus-Mensual — Ref $30 / mes*\n` +
    `• 16 clases al mes (4 por semana, mejor valor por clase).\n\n` +
    `✨ Todos incluyen supervisión de coaches y escalabilidad total. *¡Tu 1ª Clase de Prueba es GRATIS!*`
  );
}

export function buildPlanesInteractiveMessage(to) {
  return createInteractiveButtonsPayload({
    to,
    headerText: '💪 Planes y Tarifas (Tasa BCV)',
    bodyText: buildPlanesBodyText(),
    footerText: '¿Deseas ver horarios o agendar? 👇',
    buttons: [
      { id: BUTTON_IDS.HORARIOS, title: '1. Horarios' },
      { id: BUTTON_IDS.UBICACION, title: '3. Ubicación' },
      { id: BUTTON_IDS.CLASE_GRATIS, title: 'Quiero clase gratis' }
    ]
  });
}

/**
 * Opción 3: Ubicación Exacta en Las Clavellinas + Pin Google Maps
 */
export function buildUbicacionBodyText() {
  return (
    `Estamos ubicados en *Guarenas, Estado Miranda*:\n\n` +
    `📍 *Dirección:* Avenida Principal de Las Clavellinas, *al lado de la cancha techada*, Municipio Plaza.\n\n` +
    `🗺️ *Abrir ubicación exacta en Google Maps:*\n` +
    `https://www.google.com/maps?q=10.460466,-66.618428\n\n` +
    `🤝 Te espera un ambiente súper sano, sin egos y con coaches cuidando cada repetición.\n` +
    `✨ *Ven a vivir tu 1ª Clase de Prueba GRATIS.*`
  );
}

export function buildUbicacionInteractiveMessage(to) {
  return createInteractiveButtonsPayload({
    to,
    headerText: '📍 Ubicación — Las Clavellinas',
    bodyText: buildUbicacionBodyText(),
    footerText: '¿Deseas ver horarios o planes? 👇',
    buttons: [
      { id: BUTTON_IDS.HORARIOS, title: '1. Horarios' },
      { id: BUTTON_IDS.PLANES, title: '2. Planes y precios' },
      { id: BUTTON_IDS.CLASE_GRATIS, title: 'Quiero clase gratis' }
    ]
  });
}

/**
 * Acción de Conversión: Agendar 1ª Clase de Prueba Gratis / Atención de Coach
 */
export function buildClaseGratisBodyText(firstName = '') {
  const namePart = firstName ? `, ${firstName}` : '';
  return (
    `¡Excelente decisión${namePart}! 🔥🙌\n\n` +
    `Para coordinar tu *1ª Clase de Prueba GRATIS* en Las Clavellinas (solo necesitas ropa deportiva cómoda, zapatos deportivos, hidratación y toalla), déjanos escrito en un mensaje:\n\n` +
    `👉 *¿Qué día y turno te gustaría venir?*\n` +
    `• Mañana (6:30 AM o 7:30 AM)\n` +
    `• Tarde/Noche (6:30 PM o 7:30 PM)\n\n` +
    `Un coach de *Energy Box* te responderá por aquí mismo para confirmar tu cupo 💪.`
  );
}

export function buildClaseGratisInteractiveMessage(to, firstName = '') {
  return createInteractiveButtonsPayload({
    to,
    headerText: '🔥 Agenda tu 1ª Clase Gratis',
    bodyText: buildClaseGratisBodyText(firstName),
    footerText: 'También puedes consultar abajo 👇',
    buttons: MENU_BUTTONS_ALL
  });
}

/**
 * Confirmación única cuando el cliente escribe su turno o una consulta abierta
 * tras haber interactuado con el asistente, dejando luego el chat en silencio para el coach.
 */
export function buildHumanHandoffAckMessage(to, firstName = '') {
  const namePart = firstName ? ` ${firstName}` : '';
  const body =
    `¡Recibido${namePart}! 🙌 Un coach de *Energy Box* revisará tu mensaje y te atenderá por aquí en breve.\n\n` +
    `_(Si en cualquier momento deseas volver a ver la información automática, escribe *menú*)._`;
  return createPlainTextPayload(to, body, false);
}

/**
 * Resuelve qué payload(s) enviar según la intención detectada y el historial reciente.
 * Retorna `null` si el bot debe guardar silencio para no interrumpir al coach humano.
 */
export function resolveBotReply({ to, firstName = '', intent, session = null }) {
  switch (intent) {
    case 'horarios':
      return {
        replyKind: 'horarios',
        interactive: buildHorariosInteractiveMessage(to),
        textFallback: createPlainTextPayload(
          to,
          `📅 *Horarios — Energy Box*\n\n${buildHorariosBodyText()}`,
          false
        ),
        nextSessionState: 'menu_active'
      };

    case 'planes':
      return {
        replyKind: 'planes',
        interactive: buildPlanesInteractiveMessage(to),
        textFallback: createPlainTextPayload(
          to,
          `💪 *Planes y Tarifas (Tasa BCV)*\n\n${buildPlanesBodyText()}`,
          false
        ),
        nextSessionState: 'menu_active'
      };

    case 'ubicacion':
      return {
        replyKind: 'ubicacion',
        interactive: buildUbicacionInteractiveMessage(to),
        textFallback: createPlainTextPayload(
          to,
          `📍 *Ubicación — Las Clavellinas*\n\n${buildUbicacionBodyText()}`,
          true
        ),
        nextSessionState: 'menu_active'
      };

    case 'clase_gratis':
      return {
        replyKind: 'clase_gratis',
        interactive: buildClaseGratisInteractiveMessage(to, firstName),
        textFallback: createPlainTextPayload(
          to,
          `🔥 *Agenda tu 1ª Clase Gratis*\n\n${buildClaseGratisBodyText(firstName)}`,
          false
        ),
        nextSessionState: 'awaiting_coach'
      };

    case 'menu':
      return {
        replyKind: 'welcome_menu',
        interactive: buildWelcomeInteractiveMessage(to, firstName),
        textFallback: buildWelcomeTextFallbackMessage(to, firstName),
        nextSessionState: 'menu_active'
      };

    case 'free_text':
    default: {
      // Si no hay sesión previa reciente, es su primer mensaje ("Buenas, quiero entrenar...") -> Bienvenida
      if (!session) {
        return {
          replyKind: 'welcome_menu',
          interactive: buildWelcomeInteractiveMessage(to, firstName),
          textFallback: buildWelcomeTextFallbackMessage(to, firstName),
          nextSessionState: 'menu_active'
        };
      }

      // Si ya se envió el acuse de atención humana recientemente, guardar silencio total para el coach
      if (session.state === 'coach_silent') {
        return null;
      }

      // Enviar un único acuse breve de recepción y pasar a silencio para que el coach atienda sin interrupciones
      return {
        replyKind: 'human_handoff_ack',
        interactive: null,
        textFallback: buildHumanHandoffAckMessage(to, firstName),
        nextSessionState: 'coach_silent'
      };
    }
  }
}

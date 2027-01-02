/**
 * =========================================================================
 * ENERGY BOX C.A. - FLUJOS CONVERSACIONALES DE WHATSAPP (EMBUDO INTEGRAL)
 * =========================================================================
 * - Menú Principal: 1) Horario y ubicación | 2) Planes y precios | 3) Inscripción y pagos.
 * - Rama Clase Gratis: Selector táctil de Turno (Mañana / Tarde-Noche) + Pase 1-clic.
 * - Rama Inscripción y Pagos (100% en WhatsApp, 0 datos bancarios públicos):
 *   Selección de Plan ($7 / $25 / $30) -> Reconocimiento de Atleta en Supabase
 *   (pide Nombre, Apellido y Cédula solo la 1ª vez) -> Recepción de Foto/PDF del pago.
 */

const PHONE_DIGITS_REGEX = /^\d{7,15}$/;
const VE_PHONE_STRIP_REGEX = /(?:\+?58[-\s.]?)?0?4(?:12|14|16|24|26)[-\s.]?\d{3}[-\s.]?\d{4}\b/g;

export const COACH_WHATSAPP_NUMBER = '584167130325';
export const CHRISTMAS_BREAK_START_VET = '2026-12-19';
export const CHRISTMAS_BREAK_END_VET = '2027-01-10';

export const BUTTON_IDS = {
  HORARIOS: 'EB_OPT_1_HORARIOS',
  PLANES: 'EB_OPT_2_PLANES',
  UBICACION: 'EB_OPT_3_UBICACION',
  INSCRIPCION_PAGOS: 'EB_OPT_INSCRIPCION_PAGOS',
  PLAN_SEMANAL_7: 'EB_PLAN_SEMANAL_7',
  PLAN_BASICO_25: 'EB_PLAN_BASICO_25',
  PLAN_PLUS_30: 'EB_PLAN_PLUS_30',
  CLASE_GRATIS: 'EB_OPT_CLASE_GRATIS',
  TURNO_MANANA: 'EB_TURNO_MANANA',
  TURNO_NOCHE: 'EB_TURNO_NOCHE',
  MENU_PRINCIPAL: 'EB_MENU_PRINCIPAL'
};

export const PLAN_CATALOG = {
  plan_semanal_7: {
    code: 'plan_semanal_7',
    label: 'Plan 3 Clases',
    shortTitle: 'Plan 3 Clases ($7)',
    classesCount: 3,
    validityDays: 10,
    usdRef: 7
  },
  plan_basico_25: {
    code: 'plan_basico_25',
    label: 'Plan 12 Clases',
    shortTitle: 'Plan 12 Clases ($25)',
    classesCount: 12,
    validityDays: 35,
    usdRef: 25
  },
  plan_plus_30: {
    code: 'plan_plus_30',
    label: 'Plan 16 Clases',
    shortTitle: 'Plan 16 Clases ($30)',
    classesCount: 16,
    validityDays: 35,
    usdRef: 30
  }
};

const MENU_BUTTONS_ALL = [
  { id: BUTTON_IDS.HORARIOS, title: 'Horario y ubicación' },
  { id: BUTTON_IDS.PLANES, title: 'Planes y precios' },
  { id: BUTTON_IDS.INSCRIPCION_PAGOS, title: 'Inscripción y pagos' }
];

const PLAN_SELECTOR_BUTTONS = [
  { id: BUTTON_IDS.PLAN_SEMANAL_7, title: PLAN_CATALOG.plan_semanal_7.shortTitle },
  { id: BUTTON_IDS.PLAN_BASICO_25, title: PLAN_CATALOG.plan_basico_25.shortTitle },
  { id: BUTTON_IDS.PLAN_PLUS_30, title: PLAN_CATALOG.plan_plus_30.shortTitle }
];

export function isPlanSelectionIntent(intent) {
  return Boolean(intent && Object.prototype.hasOwnProperty.call(PLAN_CATALOG, intent));
}

/**
 * Obtiene la fecha actual en formato YYYY-MM-DD bajo el huso horario de Venezuela (America/Caracas).
 */
export function getVenezuelaDateString(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Caracas',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(now);

  const year = parts.find((p) => p.type === 'year')?.value || '2027';
  const month = parts.find((p) => p.type === 'month')?.value || '01';
  const day = parts.find((p) => p.type === 'day')?.value || '11';
  return `${year}-${month}-${day}`;
}

/**
 * Determina si está activa la Temporada Navideña (19 dic 2026 al 10 ene 2027 inclusive, hora VET).
 */
export function isChristmasBreakActive(now = new Date()) {
  const envOverride = (process.env.SEASONAL_MODE || '').trim().toLowerCase();
  if (envOverride === 'normal') return false;
  if (envOverride === 'christmas_2026') return true;

  const vetDate = getVenezuelaDateString(now);
  return vetDate >= CHRISTMAS_BREAK_START_VET && vetDate <= CHRISTMAS_BREAK_END_VET;
}

/**
 * Limpia el nombre completo de perfil de WhatsApp (para registro en Supabase)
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
 * Sanitiza el texto del mensaje escrito por el cliente antes de guardarlo en Supabase
 * o enviarlo a Telegram (remueve caracteres de control, neutraliza fórmulas =/+/-/@ para CSV
 * y trunca a 280 caracteres).
 */
export function sanitizeCustomerMessageText(rawText) {
  if (typeof rawText !== 'string') return '';
  return rawText
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[=+\-@]+/, '')
    .trim()
    .slice(0, 280);
}

function normalizeText(input) {
  if (typeof input !== 'string') return '';
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Extrae Nombre + Apellido + Cédula Venezolana de una línea escrita por el atleta
 * (ej. "Carlos Pérez 20123456", "Mariana Gómez V-19.876.543", "E-82123456 Juan Silva").
 * Ignora números telefónicos venezolanos (0412/0414/0416/0424/0426) para evitar falsos positivos.
 */
export function parseAthleteIdentity(rawText, fallbackFullName = '') {
  if (typeof rawText !== 'string') return null;

  const cleaned = sanitizeProfileFullName(rawText).replace(VE_PHONE_STRIP_REGEX, ' ');
  if (!cleaned) return null;

  const idMatch = cleaned.match(
    /(?:^|[\s,;:(])(?:c\.?\s*i\.?\s*[:#-]?\s*|cedula\s*[:#-]?\s*|cédula\s*[:#-]?\s*)?([VEJPvejp])?\s*[-.]?\s*(\d{1,3}(?:[.\s]\d{3}){1,2}|\d{6,9})(?=$|[\s,;:)])/
  );
  if (!idMatch) return null;

  const prefix = (idMatch[1] || 'V').toUpperCase();
  const digits = String(idMatch[2] || '').replace(/\D/g, '');
  if (digits.length < 6 || digits.length > 9) {
    return null;
  }

  const normalizedCedula = `${prefix}-${digits}`;

  const remainder = (
    cleaned.slice(0, idMatch.index) +
    ' ' +
    cleaned.slice(idMatch.index + idMatch[0].length)
  )
    .replace(/\b(?:c\.?\s*i\.?|cedula|cédula|nro|numero|número)\b/gi, ' ')
    .replace(/[,;:()/|]+/g, ' ')
    .replace(/^[-.\s]+|[-.\s]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  const letterMatches = remainder.match(/\p{L}/gu) || [];
  let nombreCompleto = '';

  if (letterMatches.length >= 3) {
    nombreCompleto = remainder.slice(0, 80);
  } else {
    const safeFallback = sanitizeProfileFullName(fallbackFullName);
    const fallbackLetters = safeFallback.match(/\p{L}/gu) || [];
    if (fallbackLetters.length >= 3) {
      nombreCompleto = safeFallback;
    }
  }

  if (!nombreCompleto) {
    return null;
  }

  return {
    nombreCompleto,
    cedula: normalizedCedula
  };
}

/**
 * Infiere el código de plan si el atleta lo menciona en el pie de foto del comprobante.
 */
export function inferPlanFromText(rawText) {
  const norm = normalizeText(rawText);
  if (!norm) return '';
  if (/\b(?:semanal|3\s*clases|\$?\s*7\s*(?:usd|dlr|dolares|ref)?)\b/.test(norm)) {
    return 'plan_semanal_7';
  }
  if (/\b(?:plus|16\s*clases|\$?\s*30\s*(?:usd|dlr|dolares|ref)?)\b/.test(norm)) {
    return 'plan_plus_30';
  }
  if (/\b(?:basico|12\s*clases|\$?\s*25\s*(?:usd|dlr|dolares|ref)?)\b/.test(norm)) {
    return 'plan_basico_25';
  }
  return '';
}

/**
 * Clasifica la intención de un mensaje entrante de WhatsApp.
 */
export function classifyCustomerIntent({ type, buttonId = '', textBody = '' }) {
  if (type === 'image' || type === 'document') {
    return 'comprobante_pago';
  }

  // 1. Selección exacta por botón interactivo de WhatsApp
  if (buttonId) {
    if (buttonId === BUTTON_IDS.HORARIOS) return 'horarios';
    if (buttonId === BUTTON_IDS.PLANES) return 'planes';
    if (buttonId === BUTTON_IDS.UBICACION) return 'ubicacion';
    if (buttonId === BUTTON_IDS.INSCRIPCION_PAGOS) return 'inscripcion_pagos';
    if (buttonId === BUTTON_IDS.PLAN_SEMANAL_7) return 'plan_semanal_7';
    if (buttonId === BUTTON_IDS.PLAN_BASICO_25) return 'plan_basico_25';
    if (buttonId === BUTTON_IDS.PLAN_PLUS_30) return 'plan_plus_30';
    if (buttonId === BUTTON_IDS.CLASE_GRATIS) return 'clase_gratis';
    if (buttonId === BUTTON_IDS.TURNO_MANANA) return 'turno_manana';
    if (buttonId === BUTTON_IDS.TURNO_NOCHE) return 'turno_noche';
    if (buttonId === BUTTON_IDS.MENU_PRINCIPAL) return 'menu';
  }

  const norm = normalizeText(textBody);
  if (!norm) {
    return type === 'text' ? 'free_text' : 'menu';
  }

  // 2. Respuestas numéricas directas ("1", "2", "3", "4", "0")
  if (/^(?:opcion\s*)?1[.)]?$/.test(norm)) return 'horarios';
  if (/^(?:opcion\s*)?2[.)]?$/.test(norm)) return 'planes';
  if (/^(?:opcion\s*)?3[.)]?$/.test(norm)) return 'ubicacion';
  if (/^(?:opcion\s*)?4[.)]?$/.test(norm)) return 'clase_gratis';
  if (/^(?:0|menu|inicio|opciones|volver|ver\s+menu(?:\s+inicial)?)[.!]*$/.test(norm)) {
    return 'menu';
  }

  // 3. Selección corta de turno por texto
  if (
    /^(?:turno\s+manana|en\s+la\s+manana|por\s+la\s+manana|6:?30\s*am|7:?30\s*am)[.!]*$/.test(
      norm
    )
  ) {
    return 'turno_manana';
  }
  if (
    /^(?:turno\s+(?:tarde\/?)?noche|turno\s+tarde|en\s+la\s+noche|en\s+la\s+tarde|6:?30\s*pm|7:?30\s*pm)[.!]*$/.test(
      norm
    )
  ) {
    return 'turno_noche';
  }

  // 4. Consulta de saldo de clases / vigencia del atleta
  if (
    /\b(?:mis\s+clases|mi\s+plan|mi\s+saldo|cuantas\s+clases\s+me\s+quedan|clases\s+disponibles|clases\s+restantes|cuando\s+vence\s+mi\s+plan)\b/.test(
      norm
    )
  ) {
    return 'mis_clases';
  }

  // 4B. Intención explícita de reportar pago / renovación / inscripción y pagos
  if (
    /\b(?:inscripcion\s+y\s+pagos?|reportar\s+(?:un\s+|mi\s+)?pago|ya\s+pague|registrar\s+pago|enviar\s+capture|enviar\s+comprobante|renovar\s+plan|renovacion)\b/.test(
      norm
    )
  ) {
    return 'inscripcion_pagos';
  }

  // 5. Mensajes pre-llenados desde energyboxvzla.com o consultas claras
  if (/\b(?:clase\s+de\s+prueba|clase\s+gratis|prueba\s+gratis)\b/.test(norm)) {
    return 'clase_gratis';
  }
  if (
    /\b(?:plan\s+(?:3|12|16)\s+clases|plan\s+basico|plan\s+plus|planes|precios?|tarifas?|mensualidad|cuanto\s+cuesta|tasa\s+bcv)\b/.test(
      norm
    )
  ) {
    return 'planes';
  }
  if (
    /\b(?:horario\s+y\s+ubicacion|horarios?|a\s+que\s+hora\s+abren|que\s+turnos\s+tienen)\b/.test(
      norm
    )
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

  // 6. Saludos iniciales comunes
  if (
    /^(?:hola+|buenas|buenos\s+dias|buenas\s+tardes|buenas\s+noches|saludos|info|informacion)\b/.test(
      norm
    ) &&
    norm.length <= 75
  ) {
    return 'menu';
  }

  return 'free_text';
}

/**
 * Extrae únicamente mensajes reales enviados por clientes desde el payload de Meta
 * (texto, botones interactivos, imágenes de comprobantes y documentos PDF).
 * Ignora eventos 'statuses' y ecos del propio número comercial.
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
        let hasMedia = false;
        let mediaType = '';
        let mediaId = '';
        let mimeType = '';
        let filename = '';

        if (type === 'interactive') {
          buttonId = msg?.interactive?.button_reply?.id || '';
          textBody = msg?.interactive?.button_reply?.title || '';
        } else if (type === 'button') {
          buttonId = msg?.button?.payload || '';
          textBody = msg?.button?.text || '';
        } else if (type === 'text') {
          textBody = typeof msg?.text?.body === 'string' ? msg.text.body : '';
        } else if (type === 'image') {
          hasMedia = true;
          mediaType = 'image';
          mediaId = typeof msg?.image?.id === 'string' ? msg.image.id.trim() : '';
          mimeType = typeof msg?.image?.mime_type === 'string' ? msg.image.mime_type.trim() : 'image/jpeg';
          textBody = typeof msg?.image?.caption === 'string' ? msg.image.caption : '';
        } else if (type === 'document') {
          hasMedia = true;
          mediaType = 'document';
          mediaId = typeof msg?.document?.id === 'string' ? msg.document.id.trim() : '';
          mimeType =
            typeof msg?.document?.mime_type === 'string'
              ? msg.document.mime_type.trim()
              : 'application/pdf';
          filename = sanitizeProfileFullName(msg?.document?.filename || '');
          textBody = typeof msg?.document?.caption === 'string' ? msg.document.caption : '';
        }

        const intent = classifyCustomerIntent({ type, buttonId, textBody });
        const messagePreview = sanitizeCustomerMessageText(
          textBody || (hasMedia ? `[Comprobante ${mediaType}]` : '')
        );
        const isEnrollmentCta = /\binscribirme\b/i.test(textBody);

        results.push({
          messageId,
          from,
          fullName: sanitizeProfileFullName(rawProfileName),
          firstName: sanitizeProfileFirstName(rawProfileName),
          type,
          buttonId,
          intent,
          textBody,
          messagePreview,
          isEnrollmentCta,
          hasMedia,
          mediaType,
          mediaId,
          mimeType,
          filename,
          timestamp: typeof msg?.timestamp === 'string' ? msg.timestamp : ''
        });
      }
    }
  }

  return results;
}

/**
 * Helper interno para armar mensajes interactivos cumpliendo los límites de Meta:
 * - header <= 60 chars, body <= 1024 chars, footer <= 60 chars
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
 * Texto base de bienvenida Nivel 1 (adapta automáticamente aviso navideño hasta el 10 de enero).
 */
export function buildWelcomeBodyText(firstName = '', options = {}) {
  const greetingName = firstName ? ` ${firstName}` : '';
  const christmasActive = isChristmasBreakActive(options.now);

  if (christmasActive) {
    return (
      `¡Hola${greetingName}! 👋🎄 Bienvenido a *Energy Box* 🏋️‍♂️🔥\n` +
      `Tu box de CrossFit y Entrenamiento Funcional en *Las Clavellinas, Guarenas*.\n\n` +
      `✨ *Temporada Navideña:* Estamos en receso hasta el *10 de enero* y regresamos con todo el *Lunes 11 de enero*. Recuerda que tu *1ª Clase de Prueba es GRATIS* y ya puedes dejar apartado tu cupo de reapertura.\n\n` +
      `¿En qué podemos ayudarte hoy?\n` +
      `📍 *Horario y ubicación* en Las Clavellinas\n` +
      `💪 *Planes y precios* (Tasa BCV)\n` +
      `💳 *Inscripción y pagos* (inscribirte o enviar tu capture)`
    );
  }

  return (
    `¡Hola${greetingName}! 👋 Bienvenido a *Energy Box* 🏋️‍♂️🔥\n` +
    `Tu box de CrossFit y Entrenamiento Funcional en *Las Clavellinas, Guarenas*.\n\n` +
    `✨ Recuerda que tu *1ª Clase de Prueba es GRATIS* (100% guiada y adaptable a cualquier nivel).\n\n` +
    `¿En qué podemos ayudarte hoy?\n` +
    `📍 *Horario y ubicación* en Las Clavellinas\n` +
    `💪 *Planes y precios* (Tasa BCV)\n` +
    `💳 *Inscripción y pagos* (inscribirte o enviar tu capture)`
  );
}

export function buildWelcomeInteractiveMessage(to, firstName = '', options = {}) {
  return createInteractiveButtonsPayload({
    to,
    headerText: isChristmasBreakActive(options.now)
      ? '🎄 Energy Box Guarenas'
      : '⚡ Energy Box Guarenas',
    bodyText: buildWelcomeBodyText(firstName, options),
    footerText: 'Selecciona una opción abajo 👇',
    buttons: MENU_BUTTONS_ALL
  });
}

export function buildWelcomeTextFallbackMessage(to, firstName = '', options = {}) {
  return createPlainTextPayload(to, buildWelcomeBodyText(firstName, options), false);
}

/**
 * Pantalla Unificada: Horario y Ubicación Oficial en Las Clavellinas (Guarenas)
 */
export function buildHorarioUbicacionBodyText(options = {}) {
  const seasonalPrefix = isChristmasBreakActive(options.now)
    ? `🎄 *Aviso Navideño:* En pausa hasta el *10 de enero*. Retomamos todos nuestros turnos el *Lunes 11 de enero*.\n\n`
    : '';

  return (
    seasonalPrefix +
    `📅 *Horarios (Lunes a Viernes):*\n` +
    `🌅 *Mañana:* 6:30 AM - 7:30 AM | 7:30 AM - 8:30 AM\n` +
    `⏸️ *Mediodía:* Cerrado para recuperación\n` +
    `🌙 *Tarde / Noche:* 6:30 PM - 7:30 PM | 7:30 PM - 8:30 PM\n\n` +
    `📍 *Ubicación (Guarenas, Edo. Miranda):*\n` +
    `Av. Principal de Las Clavellinas, *al lado de la cancha techada*, Municipio Plaza.\n` +
    `🗺️ *Google Maps:* https://www.google.com/maps?q=10.460466,-66.618428\n` +
    `📸 *Instagram:* https://www.instagram.com/energy.box1/\n\n` +
    `✨ Clases guiadas y adaptadas a tu nivel. *¡Tu 1ª Clase de Prueba es GRATIS!*`
  );
}

export function buildHorarioUbicacionInteractiveMessage(to, options = {}) {
  return createInteractiveButtonsPayload({
    to,
    headerText: '📍 Horario y Ubicación',
    bodyText: buildHorarioUbicacionBodyText(options),
    footerText: 'Agenda 1ª clase gratis o inscríbete 👇',
    buttons: [
      { id: BUTTON_IDS.CLASE_GRATIS, title: 'Quiero clase gratis' },
      { id: BUTTON_IDS.PLANES, title: 'Planes y precios' },
      { id: BUTTON_IDS.INSCRIPCION_PAGOS, title: 'Inscripción y pagos' }
    ]
  });
}

// Alias retrocompatibles para pruebas e integraciones existentes
export const buildHorariosBodyText = buildHorarioUbicacionBodyText;
export const buildHorariosInteractiveMessage = buildHorarioUbicacionInteractiveMessage;
export const buildUbicacionBodyText = buildHorarioUbicacionBodyText;
export const buildUbicacionInteractiveMessage = buildHorarioUbicacionInteractiveMessage;

/**
 * Pantalla 2: Planes y Precios Oficiales (Tasa BCV)
 */
export function buildPlanesBodyText() {
  return (
    `Cobro en Bolívares a la *Tasa Oficial BCV del día* (sin matrícula).\n` +
    `✅ *Se descuentan por asistencia:* tú eliges qué días venir de Lun a Vie dentro de tu vigencia.\n\n` +
    `🔹 *Plan 3 Clases — Ref $7*\n` +
    `• 3 asistencias a elección · Vigencia: *10 días continuos*.\n\n` +
    `🔥 *Plan 12 Clases (Más Popular) — Ref $25*\n` +
    `• 12 asistencias · Vigencia: *35 días continuos* _(1 mes + 5 días extra de holgura)_.\n\n` +
    `⚡ *Plan 16 Clases — Ref $30*\n` +
    `• 16 asistencias _(mejor valor por clase)_ · Vigencia: *35 días continuos*.\n\n` +
    `💳 *¿Listo para inscribirte o registrar tu pago?* Toca *Inscripción y pagos*.\n` +
    `✨ *¿Quieres probar primero?* Toca *Quiero clase gratis*.`
  );
}

export function buildPlanesInteractiveMessage(to) {
  return createInteractiveButtonsPayload({
    to,
    headerText: '💪 Planes y Tarifas (Tasa BCV)',
    bodyText: buildPlanesBodyText(),
    footerText: 'Inscríbete directo o prueba 1 clase 👇',
    buttons: [
      { id: BUTTON_IDS.INSCRIPCION_PAGOS, title: 'Inscripción y pagos' },
      { id: BUTTON_IDS.CLASE_GRATIS, title: 'Quiero clase gratis' },
      { id: BUTTON_IDS.HORARIOS, title: 'Horario y ubicación' }
    ]
  });
}

/**
 * Pantalla 3: Inscripción y Pagos -> Selección de los 3 Planes ($7 / $25 / $30)
 */
export function buildInscripcionPagosBodyText() {
  return (
    `Selecciona el plan que deseas *inscribir o reportar como pagado* (cobro a *Tasa Oficial BCV del día*, descontable por asistencia):\n\n` +
    `🔹 *Plan 3 Clases* — Ref $7 _(vigencia 10 días)_\n` +
    `🔥 *Plan 12 Clases* — Ref $25 _(vigencia 35 días)_\n` +
    `⚡ *Plan 16 Clases* — Ref $30 _(vigencia 35 días)_\n\n` +
    `👇 *Toca tu plan abajo:*\n` +
    `• Si ya realizaste el pago, podrás enviar la *foto de tu comprobante* aquí mismo.\n` +
    `• Si eres nuevo, podrás solicitar los datos de pago a administración.`
  );
}

export function buildInscripcionPagosInteractiveMessage(to) {
  return createInteractiveButtonsPayload({
    to,
    headerText: '💳 Inscripción y Pagos',
    bodyText: buildInscripcionPagosBodyText(),
    footerText: 'Elige tu plan en 1 toque 👇',
    buttons: PLAN_SELECTOR_BUTTONS
  });
}

/**
 * Respuesta tras elegir uno de los 3 planes ($7 / $25 / $30):
 * - Si el atleta YA está en public.atletas (tiene cédula): le pide directo la foto/PDF del capture.
 * - Si NO está registrado aún: le da 1) pedir datos de pago a administración (0416-7130325) si es nuevo,
 *   o 2) escribir una sola vez su Nombre, Apellido y Cédula si ya pagó y va a subir el capture.
 * Nunca publica datos bancarios en el bot.
 */
export function buildPlanPaymentStepMessage(
  to,
  planCode,
  { firstName = '', athlete = null } = {}
) {
  const plan = PLAN_CATALOG[planCode] || PLAN_CATALOG.plan_basico_25;
  const adminRequestText = firstName
    ? `Hola Energy Box! Soy ${firstName}, quiero inscribirme en el ${plan.label} (Ref $${plan.usdRef} BCV) y solicitar los datos de pago 💪`
    : `Hola Energy Box! Quiero inscribirme en el ${plan.label} (Ref $${plan.usdRef} BCV) y solicitar los datos de pago 💪`;
  const adminWaLink = `https://wa.me/${COACH_WHATSAPP_NUMBER}?text=${encodeURIComponent(
    adminRequestText
  )}`;

  if (athlete && athlete.cedula) {
    const bodyKnown =
      `✅ ¡Hola de nuevo, *${athlete.nombreCompleto}* (C.I. *${athlete.cedula}*)!\n\n` +
      `Seleccionaste: *${plan.label} — Ref $${plan.usdRef} (Tasa BCV)*.\n\n` +
      `📸 *Envía ahora aquí mismo la foto o PDF de tu comprobante de pago* para registrarlo automáticamente en tu ficha.\n\n` +
      `💬 _(Si necesitas confirmar el monto en Bs de hoy o solicitar los datos a administración, toca aquí: ${adminWaLink})_`;
    return createPlainTextPayload(to, bodyKnown, false);
  }

  const greeting = firstName ? `, ${firstName}` : '';
  const bodyNew =
    `💪 ¡Excelente elección${greeting}!\n` +
    `Seleccionaste: *${plan.label} — Ref $${plan.usdRef} (Tasa Oficial BCV)*.\n\n` +
    `1️⃣ *¿Ya realizaste el pago y vas a enviar tu capture?*\n` +
    `Como es tu primer registro por aquí, escribe primero en un mensaje tu *Nombre, Apellido y Cédula* (ejemplo: *Carlos Pérez 20123456*) para vincular tu ficha una sola vez.\n\n` +
    `2️⃣ *¿Eres nuevo y necesitas solicitar los datos de pago?*\n` +
    `Pídelos directamente a nuestra administración en 1 toque aquí:\n` +
    `👉 ${adminWaLink}`;

  return createPlainTextPayload(to, bodyNew, false);
}

/**
 * Construye el enlace a /registro con pre-llenado seguro de teléfono y nombre (NUNCA cédula).
 */
export function buildRegistroPrefillUrl({ telefono = '', nombreCompleto = '' } = {}) {
  const url = new URL('https://www.energyboxvzla.com/registro');
  const cleanDigits = String(telefono || '').replace(/\D/g, '');
  if (cleanDigits.length >= 10 && cleanDigits.length <= 15) {
    const localTel =
      cleanDigits.startsWith('58') && cleanDigits.length === 12
        ? `0${cleanDigits.slice(2)}`
        : cleanDigits;
    url.searchParams.set('tel', localTel);
  }
  const safeName = sanitizeProfileFullName(nombreCompleto);
  if (safeName && safeName.length >= 3) {
    url.searchParams.set('nombre', safeName);
  }
  return url.toString();
}

/**
 * Confirmación cuando un atleta nuevo acaba de enviar su Nombre + Apellido + Cédula.
 */
export function buildAthleteRegisteredAwaitProofMessage(
  to,
  { nombreCompleto, cedula, planCode = 'plan_basico_25' }
) {
  const plan = PLAN_CATALOG[planCode] || PLAN_CATALOG.plan_basico_25;
  const adminMsg = `Hola Energy Box! Soy ${nombreCompleto}, seleccioné el ${plan.label} (Ref $${plan.usdRef}) y quisiera solicitar los datos bancarios y el monto en Bs (Tasa BCV) para realizar mi pago`;
  const adminWaLink = `https://wa.me/${COACH_WHATSAPP_NUMBER}?text=${encodeURIComponent(
    adminMsg
  )}`;
  const body =
    `✅ ¡Ficha vinculada con éxito!\n` +
    `👤 *Atleta:* ${nombreCompleto}\n` +
    `🪪 *Cédula:* ${cedula}\n` +
    `_(En tus próximos pagos el sistema te reconocerá automáticamente por tu número)._\n\n` +
    `📸 *Último paso:* Envía ahora aquí mismo la *foto o PDF de tu comprobante* correspondiente al *${plan.label} (Ref $${plan.usdRef})*.\n\n` +
    `📲 *¿Aún necesitas nuestros datos bancarios o el monto exacto en Bs (BCV)?*\n` +
    `Solicítalos en 1 toque a Administración aquí:\n` +
    `👉 ${adminWaLink}`;

  return createPlainTextPayload(to, body, false);
}

/**
 * Confirmación tras recibir la foto o PDF del comprobante de pago.
 * Si el cliente envió la foto directo sin haber elegido plan, muestra los 3 botones de plan.
 */
export function buildPaymentProofReceivedMessage(
  to,
  { firstName = '', athlete = null, planCode = 'por_confirmar' } = {}
) {
  if (!planCode || planCode === 'por_confirmar' || !PLAN_CATALOG[planCode]) {
    const display = athlete?.nombreCompleto || firstName || '';
    const nameGreeting = display ? `, ${display}` : '';
    const idNote = athlete?.cedula
      ? `🪪 *Ficha reconocida:* ${athlete.nombreCompleto} (${athlete.cedula})\n\n`
      : '';
    const bodyAskPlan =
      `🧾 *¡Recibimos y resguardamos tu comprobante${nameGreeting}!* 🙌\n\n` +
      idNote +
      `Para dejarlo asociado correctamente en administración, *toca abajo a qué plan corresponde este pago*:`;

    return {
      replyKind: 'comprobante_ask_plan',
      interactive: createInteractiveButtonsPayload({
        to,
        headerText: '🧾 Comprobante Recibido',
        bodyText: bodyAskPlan,
        footerText: 'Confirma el plan pagado en 1 toque 👇',
        buttons: PLAN_SELECTOR_BUTTONS
      }),
      textFallback: createPlainTextPayload(
        to,
        `${bodyAskPlan}\n• Plan 3 Clases ($7)\n• Plan 12 Clases ($25)\n• Plan 16 Clases ($30)`,
        false
      ),
      nextSessionState: 'menu_active'
    };
  }

  const plan = PLAN_CATALOG[planCode];
  const athleteLabel = athlete?.nombreCompleto || firstName || 'Atleta Energy Box';
  const cedulaLine = athlete?.cedula ? `• *Cédula:* ${athlete.cedula}\n` : '';
  const registroUrl = buildRegistroPrefillUrl({
    telefono: to,
    nombreCompleto: athlete?.nombreCompleto || firstName
  });
  const fichaLine =
    athlete?.fichaCompleta === true
      ? ''
      : `\n📋 *¿Aún no has llenado tu Ficha de Salud y Emergencia?* Complétala una sola vez en 40 seg aquí:\n👉 ${registroUrl}\n`;
  const body =
    `🧾 *¡Comprobante recibido, ${firstName || athleteLabel}!* 🙌\n\n` +
    `Ya registramos tu soporte de pago en *Energy Box*:\n` +
    `• *Atleta:* ${athleteLabel}\n` +
    cedulaLine +
    `• *Plan:* ${plan.label} (Ref $${plan.usdRef})\n` +
    `• *Estado:* En verificación administrativa ✅\n` +
    fichaLine +
    `\nNuestro equipo validará la operación en banco. ¡Nos vemos en el box para entrenar con todo! 💪🔥\n\n` +
    `_(Escribe *menú* cuando desees volver a las opciones principales)._`;

  return {
    replyKind: 'comprobante_registrado',
    interactive: null,
    textFallback: createPlainTextPayload(to, body, false),
    nextSessionState: 'coach_silent'
  };
}

/**
 * Mensaje automático enviado al atleta por WhatsApp (+58 414-9147288) cuando
 * administración aprueba el pago desde Telegram (Canal 1).
 */
export function formatIsoDateLatam(isoDate) {
  const m = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  return `${m[3]}/${m[2]}/${m[1]}`;
}

export function buildPaymentApprovedWhatsAppMessage(
  to,
  {
    athleteName = '',
    cedula = '',
    planCode = '',
    paymentId = null,
    clasesRestantes = 0,
    clasesDescontadasMora = 0,
    clasesEnMoraRestantes = 0,
    hasExplicitBalance = false,
    fechaVencimiento = '',
    now = new Date()
  } = {}
) {
  const firstName = sanitizeProfileFirstName(athleteName) || 'Atleta';
  const plan = PLAN_CATALOG[planCode];
  const formattedExp = formatIsoDateLatam(fechaVencimiento);
  const deducted = Math.max(0, Number(clasesDescontadasMora || 0));
  const remainingDebt = Math.max(0, Number(clasesEnMoraRestantes || 0));
  const effectiveClasses =
    hasExplicitBalance || deducted > 0
      ? Math.max(0, Number(clasesRestantes || 0))
      : clasesRestantes > 0
        ? clasesRestantes
        : plan?.classesCount || 0;

  const moraAdjustmentLine =
    deducted > 0
      ? `• *Asistencias previas cubiertas:* ${deducted} ${
          deducted === 1 ? 'clase asistida' : 'clases asistidas'
        } antes del pago\n`
      : '';
  const remainingDebtLine =
    remainingDebt > 0
      ? `• *Asistencias aún pendientes por cubrir:* ${remainingDebt}\n`
      : '';

  const planLine = plan
    ? `• *Plan activo:* ${plan.label} (Ref $${plan.usdRef})\n` +
      moraAdjustmentLine +
      `• *Clases disponibles:* *${effectiveClasses} ${
        effectiveClasses === 1 ? 'clase' : 'clases'
      }* _(se descuentan por asistencia)_\n` +
      remainingDebtLine +
      (formattedExp
        ? `• *Vigente hasta:* *${formattedExp}* (${plan.validityDays} días continuos)\n`
        : `• *Vigencia:* ${plan.validityDays} días continuos para usar tus ${plan.classesCount} clases _(se descuentan por asistencia)_\n`)
    : `• *Plan:* Membresía Energy Box activa\n`;
  const idLine = cedula ? `• *Cédula:* ${cedula}\n` : '';
  const refLine = paymentId ? `• *Recibo interno:* #${paymentId}\n` : '';
  const seasonalLine = isChristmasBreakActive(now)
    ? `\n🎄 *Vigencia de Reapertura:* Tu membresía inicia a partir del *Lunes 11 de enero* (regreso de nuestra pausa navideña).\n`
    : '';

  const body =
    `✅ *¡Pago verificado en banco, ${firstName}!* 🙌🔥\n\n` +
    `Confirmamos exitosamente tu operación en *Energy Box*:\n` +
    `• *Atleta:* ${athleteName || firstName}\n` +
    idLine +
    planLine +
    refLine +
    seasonalLine +
    `\n¡Todo listo para entrenar con todo en Las Clavellinas! 💪⚡\n\n` +
    `_(Escribe *mis clases* para consultar tu saldo o *menú* aquí cuando desees consultar horarios o información)._`;

  return {
    replyKind: 'payment_approved_notification',
    interactive: null,
    textFallback: createPlainTextPayload(to, body, false)
  };
}

/**
 * Mensaje cordial enviado al atleta cuando administración marca un comprobante como
 * no validado en banco o ilegible, invitándolo a reenviar una captura clara.
 */
export function buildPaymentRejectedWhatsAppMessage(
  to,
  { athleteName = '', planCode = '' } = {}
) {
  const firstName = sanitizeProfileFirstName(athleteName) || '';
  const namePart = firstName ? `, ${firstName}` : '';
  const plan = PLAN_CATALOG[planCode];
  const planName = plan ? ` del *${plan.label}*` : '';
  const adminLink = `https://wa.me/${COACH_WHATSAPP_NUMBER}?text=${encodeURIComponent(
    'Hola Energy Box! Quiero revisar el comprobante de pago que envié al asistente'
  )}`;

  const body =
    `Hola${namePart} 👋 Revisamos tu soporte de pago${planName} en *Energy Box*, pero aún no logramos visualizar la operación en banco o los datos de la imagen no se distinguen con claridad.\n\n` +
    `📸 Por favor verifica tu comprobante y *envíanos una captura nítida aquí mismo* para validarlo de nuevo, o escríbenos directo a administración:\n` +
    `👉 ${adminLink}`;

  return {
    replyKind: 'payment_rejected_notification',
    interactive: null,
    textFallback: createPlainTextPayload(to, body, false)
  };
}

/**
 * Consulta automática cuando el atleta escribe "mis clases" o "mi plan" en WhatsApp.
 */
export function buildAthleteBalanceInteractiveMessage(
  to,
  { firstName = '', athlete = null, now = new Date() } = {}
) {
  const todayVet = getVenezuelaDateString(now);
  const displayName = athlete?.nombreCompleto || firstName || 'Atleta';
  const expIso = athlete?.fechaVencimiento || '';
  const isExpired = Boolean(expIso && expIso < todayVet);
  const activeClasses = isExpired ? 0 : Number(athlete?.clasesRestantes || 0);
  const planTotal = Number(athlete?.clasesPlan || 0);
  const moraClasses = Math.max(0, Number(athlete?.clasesEnMora || 0));
  const expHuman = formatIsoDateLatam(expIso);

  let bodyText;
  if (activeClasses > 0) {
    const ratioText = planTotal > 0 ? `${activeClasses} de ${planTotal} clases` : `${activeClasses} clases`;
    bodyText =
      `📊 *Estado de tus Clases — Energy Box*\n\n` +
      `👤 *Atleta:* ${displayName}\n` +
      `✅ *Disponibles:* *${ratioText}*\n` +
      (expHuman ? `📅 *Vigentes hasta:* *${expHuman}*\n` : '') +
      `\n_(Tus clases se descuentan únicamente por cada turno al que asistes)._`;
  } else if (athlete?.cedula) {
    const moraLine =
      moraClasses > 0
        ? `\n⚠️ Registras *${moraClasses} ${
            moraClasses === 1 ? 'asistencia pendiente' : 'asistencias pendientes'
          } por cubrir* _(se descontarán automáticamente al activar tu próxima renovación)_.\n`
        : '';
    bodyText =
      `📊 *Estado de tus Clases — Energy Box*\n\n` +
      `👤 *Atleta:* ${displayName} (${athlete.cedula})\n` +
      `ℹ️ Actualmente tienes *0 clases activas*` +
      (isExpired && expHuman ? ` _(tu vigencia anterior finalizó el ${expHuman})_` : '') +
      `.\n` +
      moraLine +
      `\nPara activar o renovar tu plan a Tasa BCV, toca *Inscripción y pagos* abajo 👇`;
  } else {
    bodyText =
      `📊 *Consulta de Clases — Energy Box*\n\n` +
      `Aún no encontramos un plan activo asociado a este número.\n\n` +
      `• Si deseas inscribirte o registrar un pago, toca *Inscripción y pagos*.\n` +
      `• Si eres nuevo y quieres probar, conoce nuestros *Planes y precios*.`;
  }

  return createInteractiveButtonsPayload({
    to,
    headerText: '🎟️ Mis Clases — Energy Box',
    bodyText,
    footerText: 'Renueva o consulta horarios 👇',
    buttons: [
      { id: BUTTON_IDS.INSCRIPCION_PAGOS, title: 'Inscripción y pagos' },
      { id: BUTTON_IDS.HORARIOS, title: 'Horario y ubicación' },
      { id: BUTTON_IDS.PLANES, title: 'Planes y precios' }
    ]
  });
}

/**
 * Embudo Micro-Compromiso (Paso 1): Selector Táctil de Turno (Mañana vs Tarde/Noche)
 */
export function buildClaseGratisBodyText(firstName = '', options = {}) {
  const namePart = firstName ? `, ${firstName}` : '';
  if (isChristmasBreakActive(options.now)) {
    return (
      `¡Vamos con todo${namePart}! 🔥🎄\n\n` +
      `Estamos en pausa navideña hasta el *10 de enero*, pero ya abrimos la *Lista Prioritaria de Reapertura (Lunes 11 de Enero)*. Tu *1ª Clase de Prueba es 100% GRATIS* y adaptada a tu ritmo desde cero.\n\n` +
      `📍 *Sede:* Las Clavellinas, Guarenas (al lado de la cancha techada).\n\n` +
      `Para generarte tu *Pase de Clase Gratis de Enero*, toca en qué turno prefieres entrenar:\n` +
      `🌅 *Mañana:* 6:30 AM o 7:30 AM\n` +
      `🌙 *Tarde / Noche:* 6:30 PM o 7:30 PM`
    );
  }

  return (
    `¡Vamos con todo${namePart}! 🔥🙌\n\n` +
    `Tu *1ª Clase de Prueba en Energy Box es 100% GRATIS* y adaptada a tu ritmo desde el primer día (no necesitas experiencia previa).\n\n` +
    `📍 *Sede:* Las Clavellinas, Guarenas (al lado de la cancha techada).\n\n` +
    `Para generarte tu *Pase de Clase Gratis*, toca en qué turno prefieres entrenar:\n` +
    `🌅 *Mañana:* 6:30 AM o 7:30 AM\n` +
    `🌙 *Tarde / Noche:* 6:30 PM o 7:30 PM`
  );
}

export function buildClaseGratisInteractiveMessage(to, firstName = '', options = {}) {
  return createInteractiveButtonsPayload({
    to,
    headerText: isChristmasBreakActive(options.now)
      ? '🎄 Cupo Reapertura 11 de Enero'
      : '🔥 Agenda tu 1ª Clase Gratis',
    bodyText: buildClaseGratisBodyText(firstName, options),
    footerText: 'Elige tu turno en 1 toque 👇',
    buttons: [
      { id: BUTTON_IDS.TURNO_MANANA, title: 'Turno Mañana' },
      { id: BUTTON_IDS.TURNO_NOCHE, title: 'Turno Tarde/Noche' },
      { id: BUTTON_IDS.MENU_PRINCIPAL, title: 'Ver menú inicial' }
    ]
  });
}

/**
 * Embudo Micro-Compromiso (Paso 2): Pase de 1ª Clase Gratis + Traspaso 1-Clic al Coach (0416-7130325)
 */
export function buildFreeTrialPassMessage(
  to,
  firstName = '',
  shiftKey = 'turno_noche',
  options = {}
) {
  const christmasActive = isChristmasBreakActive(options.now);
  const isMorning = shiftKey === 'turno_manana';
  const shiftDisplay = isMorning
    ? 'Mañana (6:30 AM o 7:30 AM)'
    : 'Tarde / Noche (6:30 PM o 7:30 PM)';
  const shiftShort = isMorning ? 'Turno Mañana (6:30/7:30 AM)' : 'Turno Tarde/Noche (6:30/7:30 PM)';
  const athleteLabel = firstName || 'Invitado/a';
  const reopenTag = christmasActive ? ' (Lista Prioritaria Reapertura Lunes 11 de Enero)' : '';

  const coachMessage = firstName
    ? `Hola Coach Energy Box! Soy ${firstName}, ya registré mi Pase de 1ra Clase Gratis${reopenTag} para el ${shiftShort} y quiero confirmar mi cupo 💪`
    : `Hola Coach Energy Box! Ya registré mi Pase de 1ra Clase Gratis${reopenTag} para el ${shiftShort} y quiero confirmar mi cupo 💪`;

  const coachWaLink = `https://wa.me/${COACH_WHATSAPP_NUMBER}?text=${encodeURIComponent(
    coachMessage
  )}`;

  const validityLine = christmasActive
    ? `🎄 *Vigencia:* Lista Prioritaria de Reapertura — *Desde el Lunes 11 de Enero* _(en pausa navideña hasta el 10 de ene)_.\n`
    : '';

  const closingStepText = christmasActive
    ? `Toca este enlace directo al WhatsApp de nuestro Coach para dejar apartado tu cupo en la semana de reapertura (desde el lunes 11 de enero):`
    : `Toca este enlace directo al WhatsApp de nuestro Coach para confirmar el día exacto en que nos visitas:`;

  const body =
    `🎟️ *PASE DE 1ª CLASE GRATIS — ENERGY BOX*\n` +
    `👤 *Atleta:* ${athleteLabel}\n` +
    `🕒 *Turno elegido:* ${shiftDisplay} (Lun a Vie)\n` +
    validityLine +
    `📍 *Lugar:* Av. Principal Las Clavellinas, al lado de la cancha techada, Guarenas.\n\n` +
    `🎒 *¿Qué llevar?* Ropa deportiva cómoda, zapatos deportivos, agua y toalla _(te recomendamos llegar 10 min antes)_.\n\n` +
    `✅ *ÚLTIMO PASO PARA APARTAR TU CUPO:*\n` +
    `${closingStepText}\n` +
    `👉 ${coachWaLink}\n\n` +
    `_(Escribe *menú* aquí cuando quieras volver a consultar horarios o planes)._`;

  return createPlainTextPayload(to, body, false);
}

/**
 * Confirmación única cuando el cliente escribe texto libre tras interactuar con el bot,
 * redirigiéndolo suavemente al Coach (0416-7130325) y pasando a silencio.
 */
export function buildHumanHandoffAckMessage(to, firstName = '') {
  const namePart = firstName ? ` ${firstName}` : '';
  const directCoachLink = `https://wa.me/${COACH_WHATSAPP_NUMBER}?text=${encodeURIComponent(
    'Hola Coach Energy Box! Tengo una consulta personalizada para entrenar en el box'
  )}`;
  const body =
    `¡Recibido${namePart}! 🙌 Ya guardamos tu contacto en *Energy Box*.\n\n` +
    `Un coach de *Energy Box* te atenderá de forma personalizada en 1 toque aquí:\n` +
    `👉 ${directCoachLink}\n\n` +
    `_(O escribe *menú* en este chat si deseas volver a ver horarios, planes o pagos)._`;
  return createPlainTextPayload(to, body, false);
}

/**
 * Resuelve qué payload enviar según la intención detectada, el estado de sesión y la ficha del atleta.
 */
export function resolveBotReply({
  to,
  firstName = '',
  intent,
  session = null,
  athlete = null,
  now = new Date()
}) {
  const opts = { now };
  switch (intent) {
    case 'horarios':
    case 'ubicacion':
      return {
        replyKind: 'horario_ubicacion',
        interactive: buildHorarioUbicacionInteractiveMessage(to, opts),
        textFallback: createPlainTextPayload(
          to,
          `📍 *Horario y Ubicación — Energy Box*\n\n${buildHorarioUbicacionBodyText(opts)}`,
          true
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

    case 'inscripcion_pagos':
      return {
        replyKind: 'inscripcion_pagos',
        interactive: buildInscripcionPagosInteractiveMessage(to),
        textFallback: createPlainTextPayload(
          to,
          `💳 *Inscripción y Pagos*\n\n${buildInscripcionPagosBodyText()}`,
          false
        ),
        nextSessionState: 'menu_active'
      };

    case 'mis_clases': {
      const balanceInteractive = buildAthleteBalanceInteractiveMessage(to, {
        firstName,
        athlete,
        now
      });
      return {
        replyKind: 'mis_clases',
        interactive: balanceInteractive,
        textFallback: createPlainTextPayload(to, balanceInteractive.interactive.body.text, false),
        nextSessionState: 'menu_active'
      };
    }

    case 'plan_semanal_7':
    case 'plan_basico_25':
    case 'plan_plus_30': {
      const hasAthlete = Boolean(athlete && athlete.cedula);
      return {
        replyKind: hasAthlete ? `${intent}_await_proof` : `${intent}_await_id`,
        interactive: null,
        textFallback: buildPlanPaymentStepMessage(to, intent, { firstName, athlete }),
        nextSessionState: hasAthlete ? 'awaiting_payment_proof' : 'awaiting_athlete_id',
        selectedPlan: intent
      };
    }

    case 'clase_gratis':
      return {
        replyKind: 'clase_gratis',
        interactive: buildClaseGratisInteractiveMessage(to, firstName, opts),
        textFallback: createPlainTextPayload(
          to,
          `🔥 *Agenda tu 1ª Clase Gratis*\n\n${buildClaseGratisBodyText(firstName, opts)}\n\nResponde *Turno Mañana* o *Turno Noche*.`,
          false
        ),
        nextSessionState: 'awaiting_coach'
      };

    case 'turno_manana':
    case 'turno_noche': {
      const passPayload = buildFreeTrialPassMessage(to, firstName, intent, opts);
      return {
        replyKind: intent,
        interactive: null,
        textFallback: passPayload,
        nextSessionState: 'coach_silent'
      };
    }

    case 'menu':
      return {
        replyKind: 'welcome_menu',
        interactive: buildWelcomeInteractiveMessage(to, firstName, opts),
        textFallback: buildWelcomeTextFallbackMessage(to, firstName, opts),
        nextSessionState: 'menu_active',
        selectedPlan: ''
      };

    case 'free_text':
    default: {
      if (!session) {
        return {
          replyKind: 'welcome_menu',
          interactive: buildWelcomeInteractiveMessage(to, firstName, opts),
          textFallback: buildWelcomeTextFallbackMessage(to, firstName, opts),
          nextSessionState: 'menu_active'
        };
      }

      if (session.state === 'coach_silent') {
        return null;
      }

      if (session.state === 'awaiting_payment_proof') {
        const plan = PLAN_CATALOG[session.selectedPlan] || PLAN_CATALOG.plan_basico_25;
        return {
          replyKind: 'remind_payment_proof',
          interactive: null,
          textFallback: createPlainTextPayload(
            to,
            `📸 Recibimos tu mensaje. Cuando tengas lista la *foto o PDF de tu comprobante* para el *${plan.label}*, envíala aquí mismo para completar tu registro (o escribe *menú* para volver al inicio).`,
            false
          ),
          nextSessionState: 'awaiting_payment_proof',
          selectedPlan: session.selectedPlan || ''
        };
      }

      return {
        replyKind: 'human_handoff_ack',
        interactive: null,
        textFallback: buildHumanHandoffAckMessage(to, firstName),
        nextSessionState: 'coach_silent'
      };
    }
  }
}

/**
 * =========================================================================
 * ENERGY BOX C.A. - FLUJOS CONVERSACIONALES DE WHATSAPP (EMBUDO COMPLETO)
 * =========================================================================
 * - Nivel 1: Saludo personalizado + 3 Botones Interactivos (Horarios, Planes, Ubicación).
 * - Nivel 2A: Respuestas exactas con navegación cruzada.
 * - Embudo Micro-Compromiso: Selector táctil de Turno (Mañana / Tarde-Noche)
 *   + Pase de 1ª Clase Gratis con enlace 1-clic al Coach humano (0416-7130325).
 */

const PHONE_DIGITS_REGEX = /^\d{7,15}$/;
export const COACH_WHATSAPP_NUMBER = '584167130325';
export const CHRISTMAS_BREAK_START_VET = '2026-12-19';
export const CHRISTMAS_BREAK_END_VET = '2027-01-04';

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
  const day = parts.find((p) => p.type === 'day')?.value || '05';
  return `${year}-${month}-${day}`;
}

/**
 * Determina si está activa la Temporada Navideña (19 dic 2026 al 4 ene 2027 inclusive, hora VET).
 * El lunes 5 de enero de 2027 a las 00:00 VET retorna automáticamente `false`.
 * Permite override manual opcional vía variable de entorno SEASONAL_MODE ('normal' | 'christmas_2026').
 */
export function isChristmasBreakActive(now = new Date()) {
  const envOverride = (process.env.SEASONAL_MODE || '').trim().toLowerCase();
  if (envOverride === 'normal') return false;
  if (envOverride === 'christmas_2026') return true;

  const vetDate = getVenezuelaDateString(now);
  return vetDate >= CHRISTMAS_BREAK_START_VET && vetDate <= CHRISTMAS_BREAK_END_VET;
}

export const BUTTON_IDS = {
  HORARIOS: 'EB_OPT_1_HORARIOS',
  PLANES: 'EB_OPT_2_PLANES',
  UBICACION: 'EB_OPT_3_UBICACION',
  CLASE_GRATIS: 'EB_OPT_CLASE_GRATIS',
  TURNO_MANANA: 'EB_TURNO_MANANA',
  TURNO_NOCHE: 'EB_TURNO_NOCHE',
  MENU_PRINCIPAL: 'EB_MENU_PRINCIPAL'
};

const MENU_BUTTONS_ALL = [
  { id: BUTTON_IDS.HORARIOS, title: '1. Horarios' },
  { id: BUTTON_IDS.PLANES, title: '2. Planes y precios' },
  { id: BUTTON_IDS.UBICACION, title: '3. Ubicación' }
];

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

/**
 * Normaliza texto libre (minúsculas y sin tildes) para clasificar intención.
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
 * - 'horarios'     (Botón 1, "1", "horarios")
 * - 'planes'       (Botón 2, "2", "planes", "precios", CTA web de plan)
 * - 'ubicacion'    (Botón 3, "3", "ubicacion", "direccion")
 * - 'clase_gratis' (Botón Quiero clase gratis, "4", CTA web de clase gratis)
 * - 'turno_manana' (Botón Turno Mañana o elección explícita de turno mañana)
 * - 'turno_noche'  (Botón Turno Tarde/Noche o elección explícita de turno noche)
 * - 'menu'         (Botón Ver menú inicial, "0", "menu", saludo inicial)
 * - 'free_text'    (Consulta abierta para coach humano)
 */
export function classifyCustomerIntent({ type, buttonId = '', textBody = '' }) {
  // 1. Selección exacta por botón interactivo de WhatsApp
  if (buttonId) {
    if (buttonId === BUTTON_IDS.HORARIOS) return 'horarios';
    if (buttonId === BUTTON_IDS.PLANES) return 'planes';
    if (buttonId === BUTTON_IDS.UBICACION) return 'ubicacion';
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

  // 3. Selección corta de turno por texto ("turno manana", "turno noche", "6:30 am", "6:30 pm")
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

  // 4. Mensajes pre-llenados desde energyboxvzla.com o consultas claras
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

  // 5. Saludos iniciales comunes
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
        const messagePreview = sanitizeCustomerMessageText(textBody);
        const isEnrollmentCta = /\binscribirme\b/i.test(textBody);

        results.push({
          messageId,
          from,
          fullName: sanitizeProfileFullName(rawProfileName),
          firstName: sanitizeProfileFirstName(rawProfileName),
          type,
          buttonId,
          intent,
          messagePreview,
          isEnrollmentCta,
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
 * Texto base de bienvenida Nivel 1 (adapta automáticamente aviso navideño hasta el 4 de enero).
 */
export function buildWelcomeBodyText(firstName = '', options = {}) {
  const greetingName = firstName ? ` ${firstName}` : '';
  const christmasActive = isChristmasBreakActive(options.now);

  if (christmasActive) {
    return (
      `¡Hola${greetingName}! 👋🎄 Bienvenido a *Energy Box* 🏋️‍♂️🔥\n` +
      `Tu box de CrossFit y Entrenamiento Funcional en *Las Clavellinas, Guarenas*.\n\n` +
      `✨ *Temporada Navideña:* Estamos en receso hasta el *4 de enero* y regresamos con todo el *Lunes 5 de enero*. Recuerda que tu *1ª Clase de Prueba es GRATIS* y ya puedes dejar apartado tu cupo de reapertura.\n\n` +
      `¿Qué te gustaría conocer hoy? Toca un botón o escribe el número:\n` +
      `*1.* Horarios de clases\n` +
      `*2.* Planes y precios (Tasa BCV)\n` +
      `*3.* Ubicación exacta`
    );
  }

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

export function buildWelcomeInteractiveMessage(to, firstName = '', options = {}) {
  return createInteractiveButtonsPayload({
    to,
    headerText: isChristmasBreakActive(options.now)
      ? '🎄 Energy Box Guarenas'
      : '⚡ Energy Box Guarenas',
    bodyText: buildWelcomeBodyText(firstName, options),
    footerText: 'Toca una opción o responde 1, 2 o 3 👇',
    buttons: MENU_BUTTONS_ALL
  });
}

export function buildWelcomeTextFallbackMessage(to, firstName = '', options = {}) {
  return createPlainTextPayload(to, buildWelcomeBodyText(firstName, options), false);
}

/**
 * Opción 1: Horarios Oficiales de Energy Box Guarenas
 */
export function buildHorariosBodyText(options = {}) {
  const seasonalPrefix = isChristmasBreakActive(options.now)
    ? `🎄 *Aviso Navideño:* En pausa hasta el *4 de enero*. Retomamos todos nuestros turnos el *Lunes 5 de enero*.\n\n`
    : '';

  return (
    seasonalPrefix +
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

export function buildHorariosInteractiveMessage(to, options = {}) {
  return createInteractiveButtonsPayload({
    to,
    headerText: '📅 Horarios — Energy Box',
    bodyText: buildHorariosBodyText(options),
    footerText: '¿Qué más deseas consultar? 👇',
    buttons: [
      { id: BUTTON_IDS.PLANES, title: '2. Planes y precios' },
      { id: BUTTON_IDS.UBICACION, title: '3. Ubicación' },
      { id: BUTTON_IDS.CLASE_GRATIS, title: 'Quiero clase gratis' }
    ]
  });
}

/**
 * Opción 2: Planes y Precios Oficiales (Tasa BCV) + Enlace a Administración/Coach
 */
export function buildPlanesBodyText() {
  const enrollLink = `https://wa.me/${COACH_WHATSAPP_NUMBER}?text=${encodeURIComponent(
    'Hola Energy Box! Ya revisé los planes a tasa BCV y quiero formalizar mi inscripción 💪'
  )}`;
  return (
    `Nuestras tarifas tienen cobro en Bolívares a la *Tasa Oficial BCV del día* (sin costo oculto de matrícula):\n\n` +
    `🔹 *Básico-Semanal — Ref $7 / sem*\n` +
    `• 3 clases en la semana a elección.\n\n` +
    `🔥 *Básico-Mensual (Más Popular) — Ref $25 / mes*\n` +
    `• 12 clases al mes (3 por semana) + seguimiento de tu progreso.\n\n` +
    `⚡ *Plus-Mensual — Ref $30 / mes*\n` +
    `• 16 clases al mes (4 por semana, mejor valor por clase).\n\n` +
    `✨ *¿Quieres probar primero?* Toca *Quiero clase gratis* abajo.\n` +
    `💳 *¿Ya decidiste inscribirte directo?* Coordina tu pago BCV con recepción aquí:\n${enrollLink}`
  );
}

export function buildPlanesInteractiveMessage(to) {
  return createInteractiveButtonsPayload({
    to,
    headerText: '💪 Planes y Tarifas (Tasa BCV)',
    bodyText: buildPlanesBodyText(),
    footerText: 'Prueba 1 clase gratis o ve horarios 👇',
    buttons: [
      { id: BUTTON_IDS.CLASE_GRATIS, title: 'Quiero clase gratis' },
      { id: BUTTON_IDS.HORARIOS, title: '1. Horarios' },
      { id: BUTTON_IDS.UBICACION, title: '3. Ubicación' }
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
    `📸 *Mira nuestros entrenamientos en Instagram:*\n` +
    `https://www.instagram.com/energy.box1/\n\n` +
    `🤝 Ambiente sano, sin egos y con coaches cuidando cada repetición. *¡Tu 1ª Clase de Prueba es GRATIS!*`
  );
}

export function buildUbicacionInteractiveMessage(to) {
  return createInteractiveButtonsPayload({
    to,
    headerText: '📍 Ubicación — Las Clavellinas',
    bodyText: buildUbicacionBodyText(),
    footerText: '¿Deseas agendar o ver horarios? 👇',
    buttons: [
      { id: BUTTON_IDS.CLASE_GRATIS, title: 'Quiero clase gratis' },
      { id: BUTTON_IDS.HORARIOS, title: '1. Horarios' },
      { id: BUTTON_IDS.PLANES, title: '2. Planes y precios' }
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
      `Estamos en pausa navideña hasta el *4 de enero*, pero ya abrimos la *Lista Prioritaria de Reapertura (Lunes 5 de Enero)*. Tu *1ª Clase de Prueba es 100% GRATIS* y adaptada a tu ritmo desde cero.\n\n` +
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
      ? '🎄 Cupo Reapertura 5 de Enero'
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
  const reopenTag = christmasActive ? ' (Lista Prioritaria Reapertura Lunes 5 de Enero)' : '';

  const coachMessage = firstName
    ? `Hola Coach Energy Box! Soy ${firstName}, ya registré mi Pase de 1ra Clase Gratis${reopenTag} para el ${shiftShort} y quiero confirmar mi cupo 💪`
    : `Hola Coach Energy Box! Ya registré mi Pase de 1ra Clase Gratis${reopenTag} para el ${shiftShort} y quiero confirmar mi cupo 💪`;

  const coachWaLink = `https://wa.me/${COACH_WHATSAPP_NUMBER}?text=${encodeURIComponent(
    coachMessage
  )}`;

  const validityLine = christmasActive
    ? `🎄 *Vigencia:* Lista Prioritaria de Reapertura — *Desde el Lunes 5 de Enero* _(en pausa navideña hasta el 4 de ene)_.\n`
    : '';

  const closingStepText = christmasActive
    ? `Toca este enlace directo al WhatsApp de nuestro Coach para dejar apartado tu cupo en la semana de reapertura (desde el lunes 5 de enero):`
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
    `_(O escribe *menú* en este chat si deseas volver a ver horarios, planes o ubicación)._`;
  return createPlainTextPayload(to, body, false);
}

/**
 * Resuelve qué payload enviar según la intención detectada y el estado de sesión.
 */
export function resolveBotReply({ to, firstName = '', intent, session = null, now = new Date() }) {
  const opts = { now };
  switch (intent) {
    case 'horarios':
      return {
        replyKind: 'horarios',
        interactive: buildHorariosInteractiveMessage(to, opts),
        textFallback: createPlainTextPayload(
          to,
          `📅 *Horarios — Energy Box*\n\n${buildHorariosBodyText(opts)}`,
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
        nextSessionState: 'menu_active'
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

      return {
        replyKind: 'human_handoff_ack',
        interactive: null,
        textFallback: buildHumanHandoffAckMessage(to, firstName),
        nextSessionState: 'coach_silent'
      };
    }
  }
}

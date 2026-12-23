/**
 * =========================================================================
 * ENERGY BOX C.A. - VALIDACIÓN Y NORMALIZACIÓN DE FICHA DE ATLETA
 * =========================================================================
 * - Normaliza celulares venezolanos (0412..., 424..., +58 0414...) a `584...`
 *   para cruce exacto al 100% con WhatsApp Business Cloud API y tabla `pagos`.
 * - Limpia cédulas con puntos/espacios (`29.595773` -> `V-29595773`).
 * - Calcula edad en huso Venezuela y detecta menores de 18 años (<18).
 * - Impide que el contacto de emergencia tenga el mismo teléfono del atleta.
 */

import { getVenezuelaDateString, sanitizeCustomerMessageText, sanitizeProfileFullName } from './botFlows.js';

export const ALLOWED_SHIFTS = new Set([
  '6:30 AM',
  '7:30 AM',
  '6:30 PM',
  '7:30 PM',
  'Variable'
]);

export const EXPERIENCE_LABELS = {
  desde_cero: 'Empiezo desde cero',
  intermedio_gym: 'Ya entreno gym / funcional',
  crossfit: 'Practico CrossFit'
};

export const ALLOWED_PARENTESCOS = new Set([
  'Madre / Padre',
  'Pareja / Esposo(a)',
  'Hermano(a)',
  'Hijo(a)',
  'Representante Legal',
  'Familiar / Amigo(a)'
]);

/**
 * Convierte cualquier teléfono venezolano común al estándar internacional sin '+' (ej. 584127300257):
 * - "0412-730.02.57" -> "584127300257"
 * - "4242770644" (cero inicial comido por Excel/Sheets) -> "584242770644"
 * - "+58 0414 1234567" -> "584141234567"
 * - "584167130325" -> "584167130325"
 */
export function normalizeVenezuelanPhone(rawPhone) {
  if (typeof rawPhone !== 'string' && typeof rawPhone !== 'number') return '';
  const digits = String(rawPhone).replace(/\D/g, '');
  if (!digits) return '';

  // +58 04XX XXXXXXX (13 dígitos con 0 sobrante)
  if (digits.length === 13 && digits.startsWith('580')) {
    return '58' + digits.slice(3);
  }

  // 04XX XXXXXXX o 02XX XXXXXXX (11 dígitos locales)
  if (digits.length === 11 && digits.startsWith('0')) {
    return '58' + digits.slice(1);
  }

  // 4XX XXXXXXX o 212 XXXXXXX (10 dígitos sin el 0 inicial, típico de Google Sheets)
  if (digits.length === 10 && /^[24]\d{9}$/.test(digits)) {
    return '58' + digits;
  }

  // Ya en formato 584XXXXXXXXX (12 dígitos)
  if (digits.length === 12 && digits.startsWith('58')) {
    return digits;
  }

  // Otros teléfonos internacionales válidos (10 a 15 dígitos que no inicien en 0)
  if (digits.length >= 10 && digits.length <= 15 && !digits.startsWith('0')) {
    return digits;
  }

  return '';
}

/**
 * Normaliza Cédula Venezolana ("V" o "E" + 6 a 9 dígitos sin puntos ni espacios).
 */
export function normalizeVenezuelanCedula(tipoDoc = 'V', rawCedula = '') {
  const combined = String(rawCedula || '').trim();
  if (!combined) return '';

  const inlinePrefixMatch = combined.match(/^([VEJPvejp])\s*[-.]?\s*(.+)$/);
  const chosenPrefix = (
    inlinePrefixMatch ? inlinePrefixMatch[1] : String(tipoDoc || 'V').trim()
  ).toUpperCase();
  const safePrefix = ['V', 'E', 'J', 'P'].includes(chosenPrefix) ? chosenPrefix : 'V';

  const digits = (inlinePrefixMatch ? inlinePrefixMatch[2] : combined).replace(/\D/g, '');
  if (digits.length < 6 || digits.length > 9) {
    return '';
  }

  return `${safePrefix}-${digits}`;
}

/**
 * Valida fecha de nacimiento YYYY-MM-DD y calcula edad exacta en hora de Venezuela.
 */
export function calculateAgeFromBirthDate(birthDateIso, now = new Date()) {
  const clean = String(birthDateIso || '').trim();
  const match = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    return { valid: false, error: 'INVALID_DATE_FORMAT' };
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  const checkDate = new Date(Date.UTC(year, month - 1, day));
  if (
    checkDate.getUTCFullYear() !== year ||
    checkDate.getUTCMonth() + 1 !== month ||
    checkDate.getUTCDate() !== day
  ) {
    return { valid: false, error: 'IMPOSSIBLE_CALENDAR_DATE' };
  }

  const todayVet = getVenezuelaDateString(now);
  const [curYear, curMonth, curDay] = todayVet.split('-').map(Number);

  let age = curYear - year;
  if (curMonth < month || (curMonth === month && curDay < day)) {
    age -= 1;
  }

  if (age < 10 || age > 95) {
    return { valid: false, error: 'AGE_OUT_OF_RANGE' };
  }

  return {
    valid: true,
    isoDate: clean,
    age,
    isMinor: age < 18
  };
}

/**
 * Limpia un usuario opcional de Instagram ("@usuario" o URL de perfil -> "@usuario").
 */
export function normalizeInstagramHandle(rawInput) {
  if (typeof rawInput !== 'string') return '';
  let trimmed = rawInput.trim();
  if (!trimmed) return '';

  const urlMatch = trimmed.match(/instagram\.com\/([A-Za-z0-9._]{1,30})/i);
  if (urlMatch) {
    trimmed = urlMatch[1];
  } else {
    trimmed = trimmed.replace(/^@+/, '');
  }

  trimmed = trimmed.toLowerCase().trim();
  if (!trimmed) return '';
  if (!/^[a-z0-9._]{1,30}$/.test(trimmed)) {
    return null; // Señala formato inválido si el usuario escribió caracteres prohibidos
  }
  return `@${trimmed}`;
}

/**
 * Valida y sanitiza toda la carga útil de POST /api/registro-atleta.
 */
export function validateAthleteRegistrationPayload(body = {}, now = new Date()) {
  if (!body || typeof body !== 'object') {
    return { ok: false, field: 'form', code: 'INVALID_PAYLOAD', message: 'Solicitud inválida.' };
  }

  // Nombre y Apellido (mínimo nombre + apellido o >= 4 letras reales)
  const nombreCompleto = sanitizeProfileFullName(body.nombreCompleto || '');
  const nameLetters = nombreCompleto.match(/\p{L}/gu) || [];
  const nameWords = nombreCompleto.split(/\s+/).filter(Boolean);
  if (nameLetters.length < 4 || nameWords.length < 2) {
    return {
      ok: false,
      field: 'nombreCompleto',
      code: 'INVALID_NAME',
      message: 'Por favor escribe tu nombre y apellido completos.'
    };
  }

  // Cédula
  const cedula = normalizeVenezuelanCedula(body.tipoDocumento || 'V', body.cedula || '');
  if (!cedula) {
    return {
      ok: false,
      field: 'cedula',
      code: 'INVALID_CEDULA',
      message: 'Ingresa un número de cédula válido (entre 6 y 9 dígitos).'
    };
  }

  // Teléfono principal (WhatsApp)
  const telefono = normalizeVenezuelanPhone(body.telefono || '');
  if (!telefono) {
    return {
      ok: false,
      field: 'telefono',
      code: 'INVALID_PHONE',
      message: 'Ingresa un número de WhatsApp válido (ej. 0414-1234567).'
    };
  }

  // Fecha de nacimiento
  const birthInfo = calculateAgeFromBirthDate(body.fechaNacimiento || '', now);
  if (!birthInfo.valid) {
    return {
      ok: false,
      field: 'fechaNacimiento',
      code: 'INVALID_BIRTHDATE',
      message: 'Verifica tu fecha de nacimiento (edad válida entre 10 y 95 años).'
    };
  }

  // Sector / Urbanización
  const sectorResidencia = sanitizeCustomerMessageText(body.sectorResidencia || '').slice(0, 120);
  if (sectorResidencia.length < 3) {
    return {
      ok: false,
      field: 'sectorResidencia',
      code: 'INVALID_SECTOR',
      message: 'Indica tu sector o urbanización (ej. Las Clavellinas, 27 de Febrero).'
    };
  }

  // Instagram opcional
  const instagramHandle = normalizeInstagramHandle(body.instagram || '');
  if (instagramHandle === null) {
    return {
      ok: false,
      field: 'instagram',
      code: 'INVALID_INSTAGRAM',
      message: 'El usuario de Instagram solo puede contener letras, números, puntos o guion bajo.'
    };
  }

  // Turno habitual (Bullet 1 del Punto 2)
  const turnoHabitual = String(body.turnoHabitual || '').trim();
  if (!ALLOWED_SHIFTS.has(turnoHabitual)) {
    return {
      ok: false,
      field: 'turnoHabitual',
      code: 'INVALID_SHIFT',
      message: 'Selecciona en qué turno habitual piensas entrenar.'
    };
  }

  // Experiencia previa (Bullet 2 del Punto 2)
  const experienciaPrevia = String(body.experienciaPrevia || '').trim();
  if (!Object.prototype.hasOwnProperty.call(EXPERIENCE_LABELS, experienciaPrevia)) {
    return {
      ok: false,
      field: 'experienciaPrevia',
      code: 'INVALID_EXPERIENCE',
      message: 'Selecciona tu nivel de experiencia actual.'
    };
  }

  // Contacto de Emergencia (Nombre + Parentesco + Teléfono distinto al del atleta)
  const emergenciaNombre = sanitizeProfileFullName(body.emergenciaNombre || '');
  const emergLetters = emergenciaNombre.match(/\p{L}/gu) || [];
  if (emergLetters.length < 3) {
    return {
      ok: false,
      field: 'emergenciaNombre',
      code: 'INVALID_EMERGENCY_NAME',
      message: 'Indica el nombre de tu contacto de emergencia.'
    };
  }

  const rawParentesco = sanitizeProfileFullName(body.emergenciaParentesco || '').slice(0, 40);
  const emergenciaParentesco = ALLOWED_PARENTESCOS.has(rawParentesco)
    ? rawParentesco
    : birthInfo.isMinor
      ? 'Representante Legal'
      : 'Familiar / Amigo(a)';

  const emergenciaTelefono = normalizeVenezuelanPhone(body.emergenciaTelefono || '');
  if (!emergenciaTelefono) {
    return {
      ok: false,
      field: 'emergenciaTelefono',
      code: 'INVALID_EMERGENCY_PHONE',
      message: 'Ingresa un teléfono válido para tu contacto de emergencia.'
    };
  }

  if (emergenciaTelefono === telefono) {
    return {
      ok: false,
      field: 'emergenciaTelefono',
      code: 'SAME_EMERGENCY_PHONE',
      message:
        'El teléfono de emergencia debe ser de un familiar o contacto distinto a tu propio número.'
    };
  }

  // Condición de Salud / Lesión / Alergia
  const tieneCondicionSalud =
    body.tieneCondicionSalud === true ||
    body.tieneCondicionSalud === 'si' ||
    body.tieneCondicionSalud === 'true';

  const detalleCondicionSalud = tieneCondicionSalud
    ? sanitizeCustomerMessageText(body.detalleCondicionSalud || '').slice(0, 280)
    : '';

  if (tieneCondicionSalud && detalleCondicionSalud.length < 3) {
    return {
      ok: false,
      field: 'detalleCondicionSalud',
      code: 'MISSING_HEALTH_DETAIL',
      message: 'Describe brevemente tu lesión, alergia o condición para que tu coach te cuide.'
    };
  }

  // Aceptación legal obligatoria
  if (body.aceptaTerminos !== true) {
    return {
      ok: false,
      field: 'aceptaTerminos',
      code: 'TERMS_REQUIRED',
      message: 'Debes aceptar las Condiciones del Servicio y Normas del Box para continuar.'
    };
  }

  return {
    ok: true,
    data: {
      telefono,
      nombreCompleto,
      cedula,
      fechaNacimiento: birthInfo.isoDate,
      edad: birthInfo.age,
      esMenorEdad: birthInfo.isMinor,
      sectorResidencia,
      instagramHandle,
      turnoHabitual,
      experienciaPrevia,
      experienciaLabel: EXPERIENCE_LABELS[experienciaPrevia],
      emergenciaNombre,
      emergenciaParentesco,
      emergenciaTelefono,
      tieneCondicionSalud,
      detalleCondicionSalud
    }
  };
}

/**
 * =========================================================================
 * ENERGY BOX C.A. - PERSISTENCIA DE ATLETAS, PAGOS Y COMPROBANTES (SUPABASE)
 * =========================================================================
 * - Registra/actualiza la ficha única del atleta (Nombre + Cédula) en public.atletas.
 * - Sube captures (JPG/PNG/WEBP/PDF) al bucket privado `comprobantes-pagos`.
 * - Crea el asiento auditable en public.pagos con estado `pendiente`.
 */

import crypto from 'node:crypto';
import { normalizeVenezuelanPhone } from './athleteProfile.js';
import { buildSupabaseHeaders, validateSupabaseOrigin } from './supabaseLeads.js';

const SUPABASE_PAYMENTS_TIMEOUT_MS = 4500;
const PRIVATE_BUCKET_NAME = 'comprobantes-pagos';

function getVenezuelaYearMonth(now = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Caracas',
      year: 'numeric',
      month: '2-digit'
    }).formatToParts(now);
    const year = parts.find((p) => p.type === 'year')?.value || '2026';
    const month = parts.find((p) => p.type === 'month')?.value || '12';
    return `${year}-${month}`;
  } catch {
    return '2026-12';
  }
}

/**
 * Registra o actualiza Nombre + Cédula del atleta en public.atletas vía RPC.
 */
export async function upsertAthleteInSupabase({
  telefono,
  nombreCompleto,
  cedula,
  plan = '',
  supabaseUrl = process.env.SUPABASE_URL,
  supabaseSecretKey = process.env.SUPABASE_SERVICE_ROLE_KEY,
  fetchImpl = globalThis.fetch
}) {
  const baseOrigin = validateSupabaseOrigin(supabaseUrl);
  const rawKey = typeof supabaseSecretKey === 'string' ? supabaseSecretKey.trim() : '';

  if (!baseOrigin || !rawKey) {
    return { saved: false, reason: 'MISSING_SUPABASE_CREDENTIALS' };
  }

  try {
    const response = await fetchImpl(`${baseOrigin}/rest/v1/rpc/upsert_whatsapp_athlete`, {
      method: 'POST',
      headers: buildSupabaseHeaders(rawKey),
      body: JSON.stringify({
        p_telefono: String(telefono || '').replace(/\D/g, ''),
        p_nombre_completo: String(nombreCompleto || '').trim(),
        p_cedula: String(cedula || '').trim().toUpperCase(),
        p_plan: String(plan || '').trim()
      }),
      signal: AbortSignal.timeout(SUPABASE_PAYMENTS_TIMEOUT_MS)
    });

    if (!response.ok) {
      return { saved: false, error: `SUPABASE_ATHLETE_HTTP_${response.status}` };
    }

    const data = await response.json();
    return {
      saved: true,
      athlete: {
        nombreCompleto: data?.athleteName || nombreCompleto,
        cedula: data?.athleteCedula || cedula,
        fichaCompleta: Boolean(data?.fichaCompleta)
      }
    };
  } catch (err) {
    const code = err?.name === 'TimeoutError' ? 'SUPABASE_TIMEOUT' : 'SUPABASE_NETWORK_ERROR';
    return { saved: false, error: code };
  }
}

/**
 * Guarda la ficha integral del atleta enviada desde https://www.energyboxvzla.com/registro.
 */
export async function saveFullAthleteProfileInSupabase(
  athleteData,
  {
    supabaseUrl = process.env.SUPABASE_URL,
    supabaseSecretKey = process.env.SUPABASE_SERVICE_ROLE_KEY,
    fetchImpl = globalThis.fetch
  } = {}
) {
  const baseOrigin = validateSupabaseOrigin(supabaseUrl);
  const rawKey = typeof supabaseSecretKey === 'string' ? supabaseSecretKey.trim() : '';

  if (!baseOrigin || !rawKey) {
    return { saved: false, reason: 'MISSING_SUPABASE_CREDENTIALS' };
  }

  try {
    const response = await fetchImpl(
      `${baseOrigin}/rest/v1/rpc/register_athlete_full_profile`,
      {
        method: 'POST',
        headers: buildSupabaseHeaders(rawKey),
        body: JSON.stringify({
          p_telefono: athleteData.telefono,
          p_nombre_completo: athleteData.nombreCompleto,
          p_cedula: athleteData.cedula,
          p_fecha_nacimiento: athleteData.fechaNacimiento,
          p_es_menor_edad: Boolean(athleteData.esMenorEdad),
          p_sector_residencia: athleteData.sectorResidencia,
          p_instagram_handle: athleteData.instagramHandle || '',
          p_turno_habitual: athleteData.turnoHabitual,
          p_experiencia_previa: athleteData.experienciaPrevia,
          p_emergencia_nombre: athleteData.emergenciaNombre,
          p_emergencia_parentesco: athleteData.emergenciaParentesco,
          p_emergencia_telefono: athleteData.emergenciaTelefono,
          p_tiene_condicion_salud: Boolean(athleteData.tieneCondicionSalud),
          p_detalle_condicion_salud: athleteData.detalleCondicionSalud || ''
        }),
        signal: AbortSignal.timeout(SUPABASE_PAYMENTS_TIMEOUT_MS)
      }
    );

    if (!response.ok) {
      return { saved: false, error: `SUPABASE_REGISTER_HTTP_${response.status}` };
    }

    return { saved: true };
  } catch (err) {
    const code = err?.name === 'TimeoutError' ? 'SUPABASE_TIMEOUT' : 'SUPABASE_NETWORK_ERROR';
    return { saved: false, error: code };
  }
}

/**
 * Sube el binario del comprobante al bucket privado `comprobantes-pagos` en Supabase Storage.
 * La ruta se genera del lado servidor (cero nombres controlados por usuario -> 0 Path Traversal).
 */
export async function uploadPaymentProofToStorage({
  telefono,
  buffer,
  mimeType = 'image/jpeg',
  ext = 'jpg',
  supabaseUrl = process.env.SUPABASE_URL,
  supabaseSecretKey = process.env.SUPABASE_SERVICE_ROLE_KEY,
  fetchImpl = globalThis.fetch,
  now = new Date()
}) {
  const baseOrigin = validateSupabaseOrigin(supabaseUrl);
  const rawKey = typeof supabaseSecretKey === 'string' ? supabaseSecretKey.trim() : '';

  if (!baseOrigin || !rawKey) {
    return { uploaded: false, reason: 'MISSING_SUPABASE_CREDENTIALS' };
  }
  if (!Buffer.isBuffer(buffer) || buffer.byteLength === 0) {
    return { uploaded: false, error: 'EMPTY_PROOF_BUFFER' };
  }

  const cleanPhone = String(telefono || '').replace(/\D/g, '') || 'unknown';
  const safeExt = /^[a-z0-9]{2,4}$/.test(ext) ? ext : 'jpg';
  const yearMonth = getVenezuelaYearMonth(now);
  const randomSuffix = crypto.randomBytes(4).toString('hex');
  const objectPath = `${yearMonth}/${cleanPhone}_${now.getTime()}_${randomSuffix}.${safeExt}`;

  const uploadUrl = `${baseOrigin}/storage/v1/object/${PRIVATE_BUCKET_NAME}/${objectPath}`;
  const headers = buildSupabaseHeaders(rawKey, mimeType);
  headers['x-upsert'] = 'false';

  try {
    const response = await fetchImpl(uploadUrl, {
      method: 'POST',
      headers,
      body: buffer,
      signal: AbortSignal.timeout(SUPABASE_PAYMENTS_TIMEOUT_MS)
    });

    if (!response.ok) {
      return { uploaded: false, error: `SUPABASE_STORAGE_HTTP_${response.status}` };
    }

    return {
      uploaded: true,
      storagePath: `${PRIVATE_BUCKET_NAME}/${objectPath}`
    };
  } catch (err) {
    const code =
      err?.name === 'TimeoutError' ? 'SUPABASE_STORAGE_TIMEOUT' : 'SUPABASE_STORAGE_NETWORK_ERROR';
    return { uploaded: false, error: code };
  }
}

/**
 * Registra la fila del pago en public.pagos vía RPC `register_whatsapp_payment`.
 */
export async function registerPaymentInSupabase({
  telefono,
  nombreCompleto = '',
  cedula = '',
  plan = 'por_confirmar',
  montoRefUsd = 0,
  comprobantePath = '',
  comprobanteMime = '',
  notaCliente = '',
  whatsappMediaId = '',
  whatsappMessageId = '',
  supabaseUrl = process.env.SUPABASE_URL,
  supabaseSecretKey = process.env.SUPABASE_SERVICE_ROLE_KEY,
  fetchImpl = globalThis.fetch
}) {
  const baseOrigin = validateSupabaseOrigin(supabaseUrl);
  const rawKey = typeof supabaseSecretKey === 'string' ? supabaseSecretKey.trim() : '';

  if (!baseOrigin || !rawKey) {
    return { saved: false, reason: 'MISSING_SUPABASE_CREDENTIALS' };
  }

  try {
    const response = await fetchImpl(`${baseOrigin}/rest/v1/rpc/register_whatsapp_payment`, {
      method: 'POST',
      headers: buildSupabaseHeaders(rawKey),
      body: JSON.stringify({
        p_telefono: String(telefono || '').replace(/\D/g, ''),
        p_nombre_completo: String(nombreCompleto || '').trim(),
        p_cedula: String(cedula || '').trim().toUpperCase(),
        p_plan: String(plan || 'por_confirmar').trim(),
        p_monto_ref_usd: Number(montoRefUsd || 0),
        p_comprobante_path: String(comprobantePath || '').trim(),
        p_comprobante_mime: String(comprobanteMime || '').trim(),
        p_nota_cliente: String(notaCliente || '').trim().slice(0, 280),
        p_whatsapp_media_id: String(whatsappMediaId || '').trim(),
        p_whatsapp_message_id: String(whatsappMessageId || '').trim()
      }),
      signal: AbortSignal.timeout(SUPABASE_PAYMENTS_TIMEOUT_MS)
    });

    if (!response.ok) {
      return { saved: false, error: `SUPABASE_PAYMENT_HTTP_${response.status}` };
    }

    const data = await response.json();
    return {
      saved: true,
      duplicate: Boolean(data?.duplicate),
      paymentId: data?.paymentId ?? null,
      fechaPagoVet: data?.fechaPagoVet || ''
    };
  } catch (err) {
    const code = err?.name === 'TimeoutError' ? 'SUPABASE_TIMEOUT' : 'SUPABASE_NETWORK_ERROR';
    return { saved: false, error: code };
  }
}

/**
 * Sella el plan y monto exactos en el último comprobante `pendiente` enviado sin plan
 * ("Foto primero, Plan después"), garantizando que nunca quede como `por_confirmar`
 * aunque el atleta escriba `menú` antes de que administración apruebe el pago.
 */
export async function linkPendingPaymentPlanInSupabase({
  telefono,
  plan,
  montoRefUsd = 0,
  supabaseUrl = process.env.SUPABASE_URL,
  supabaseSecretKey = process.env.SUPABASE_SERVICE_ROLE_KEY,
  fetchImpl = globalThis.fetch
}) {
  const baseOrigin = validateSupabaseOrigin(supabaseUrl);
  const rawKey = typeof supabaseSecretKey === 'string' ? supabaseSecretKey.trim() : '';

  if (!baseOrigin || !rawKey) {
    return { linked: false, reason: 'MISSING_SUPABASE_CREDENTIALS' };
  }

  try {
    const response = await fetchImpl(
      `${baseOrigin}/rest/v1/rpc/link_latest_pending_payment_plan`,
      {
        method: 'POST',
        headers: buildSupabaseHeaders(rawKey),
        body: JSON.stringify({
          p_telefono: String(telefono || '').replace(/\D/g, ''),
          p_plan: String(plan || '').trim(),
          p_monto_ref_usd: Number(montoRefUsd || 0)
        }),
        signal: AbortSignal.timeout(SUPABASE_PAYMENTS_TIMEOUT_MS)
      }
    );

    if (!response.ok) {
      return { linked: false, error: `SUPABASE_LINK_PLAN_HTTP_${response.status}` };
    }

    const data = await response.json();
    return {
      linked: Boolean(data?.linked),
      paymentId: data?.paymentId ?? null,
      plan: data?.plan || plan,
      montoRefUsd: Number(data?.montoRefUsd || montoRefUsd || 0)
    };
  } catch (err) {
    const code = err?.name === 'TimeoutError' ? 'SUPABASE_TIMEOUT' : 'SUPABASE_NETWORK_ERROR';
    return { linked: false, error: code };
  }
}

/**
 * Resuelve un pago desde Canal 1 (Telegram) cambiándolo de `pendiente` a
 * `verificado_en_banco` o `rechazado` de manera atómica e idempotente.
 */
export async function resolvePaymentInSupabase({
  paymentId,
  newStatus,
  actor = 'telegram_admin',
  forgiveDebt = false,
  supabaseUrl = process.env.SUPABASE_URL,
  supabaseSecretKey = process.env.SUPABASE_SERVICE_ROLE_KEY,
  fetchImpl = globalThis.fetch
}) {
  const baseOrigin = validateSupabaseOrigin(supabaseUrl);
  const rawKey = typeof supabaseSecretKey === 'string' ? supabaseSecretKey.trim() : '';
  const numericId = Number(paymentId);

  if (!Number.isInteger(numericId) || numericId <= 0) {
    return { resolved: false, error: 'INVALID_PAYMENT_ID' };
  }
  if (newStatus !== 'verificado_en_banco' && newStatus !== 'rechazado') {
    return { resolved: false, error: 'INVALID_PAYMENT_STATUS' };
  }
  if (!baseOrigin || !rawKey) {
    return { resolved: false, reason: 'MISSING_SUPABASE_CREDENTIALS' };
  }

  try {
    const response = await fetchImpl(`${baseOrigin}/rest/v1/rpc/resolve_whatsapp_payment`, {
      method: 'POST',
      headers: buildSupabaseHeaders(rawKey),
      body: JSON.stringify({
        p_payment_id: numericId,
        p_new_status: newStatus,
        p_actor: String(actor || 'telegram_admin').trim().slice(0, 40),
        p_forgive_debt: Boolean(forgiveDebt)
      }),
      signal: AbortSignal.timeout(SUPABASE_PAYMENTS_TIMEOUT_MS)
    });

    if (!response.ok) {
      return { resolved: false, error: `SUPABASE_RESOLVE_HTTP_${response.status}` };
    }

    const data = await response.json();
    if (!data?.found) {
      return { resolved: false, notFound: true, error: 'PAYMENT_NOT_FOUND' };
    }

    return {
      resolved: true,
      alreadyResolved: Boolean(data.alreadyResolved),
      paymentId: data.paymentId,
      currentStatus: data.currentStatus,
      telefono: data.telefono || '',
      nombreCompleto: data.nombreCompleto || '',
      cedula: data.cedula || '',
      plan: data.plan || 'por_confirmar',
      montoRefUsd: Number(data.montoRefUsd || 0),
      clasesRestantes: Number(data.clasesRestantes || 0),
      clasesDescontadasMora: Number(data.clasesDescontadasMora || 0),
      clasesEnMoraRestantes: Number(data.clasesEnMoraRestantes || 0),
      moraPerdonada: Boolean(data.moraPerdonada),
      fechaVencimiento: data.fechaVencimiento || '',
      fechaResolucionVet: data.fechaResolucionVet || ''
    };
  } catch (err) {
    const code = err?.name === 'TimeoutError' ? 'SUPABASE_TIMEOUT' : 'SUPABASE_NETWORK_ERROR';
    return { resolved: false, error: code };
  }
}

/**
 * Extiende la fecha de vencimiento del plan de un atleta por reposo o lesión médica (Freeze),
 * invocable exclusivamente desde el Telegram privado del propietario (/pausa).
 */
export async function applyMedicalFreezeInSupabase({
  identificador,
  dias,
  motivo = 'Reposo médico',
  actor = 'telegram_admin',
  supabaseUrl = process.env.SUPABASE_URL,
  supabaseSecretKey = process.env.SUPABASE_SERVICE_ROLE_KEY,
  fetchImpl = globalThis.fetch
}) {
  const baseOrigin = validateSupabaseOrigin(supabaseUrl);
  const rawKey = typeof supabaseSecretKey === 'string' ? supabaseSecretKey.trim() : '';
  const numericDays = Number(dias);

  if (!Number.isInteger(numericDays) || numericDays < 1 || numericDays > 90) {
    return { ok: false, error: 'INVALID_FREEZE_DAYS' };
  }
  if (!baseOrigin || !rawKey) {
    return { ok: false, error: 'MISSING_SUPABASE_CREDENTIALS' };
  }

  const rawId = String(identificador || '').trim();
  const digitsOnly = rawId.replace(/\D/g, '');
  if (digitsOnly.length < 5) {
    return { ok: false, error: 'INVALID_IDENTIFIER' };
  }

  // Si parece un celular venezolano (10–13 dígitos empezando en 04/4/58), normalizar a 584...
  const maybePhone =
    digitsOnly.length >= 10 ? normalizeVenezuelanPhone(rawId) : '';
  const normalizedIdentifier = maybePhone || digitsOnly;

  try {
    const response = await fetchImpl(
      `${baseOrigin}/rest/v1/rpc/apply_athlete_medical_freeze`,
      {
        method: 'POST',
        headers: buildSupabaseHeaders(rawKey),
        body: JSON.stringify({
          p_identificador: normalizedIdentifier,
          p_dias: numericDays,
          p_motivo: String(motivo || 'Reposo médico').trim().slice(0, 140),
          p_actor: String(actor || 'telegram_admin').trim().slice(0, 40)
        }),
        signal: AbortSignal.timeout(SUPABASE_PAYMENTS_TIMEOUT_MS)
      }
    );

    if (!response.ok) {
      return { ok: false, error: `SUPABASE_FREEZE_HTTP_${response.status}` };
    }

    const data = await response.json();
    if (!data?.found) {
      return { ok: true, found: false };
    }

    return {
      ok: true,
      found: true,
      telefono: String(data.telefono || ''),
      nombreCompleto: String(data.nombreCompleto || ''),
      cedula: String(data.cedula || ''),
      clasesRestantes: Number(data.clasesRestantes || 0),
      fechaAnterior: String(data.fechaAnterior || ''),
      fechaNueva: String(data.fechaNueva || ''),
      diasExtendidos: Number(data.diasExtendidos || numericDays),
      motivo: String(data.motivo || motivo)
    };
  } catch (err) {
    const code = err?.name === 'TimeoutError' ? 'SUPABASE_TIMEOUT' : 'SUPABASE_NETWORK_ERROR';
    return { ok: false, error: code };
  }
}

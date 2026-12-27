/**
 * =========================================================================
 * ENERGY BOX C.A. - CONECTOR SERVERLESS SEGURO HACIA SUPABASE (NIVEL 2B+)
 * =========================================================================
 * - Compatible tanto con llaves modernas `sb_secret_...` (cabecera `apikey` pura)
 *   como con llaves legacy JWT `eyJ...` (`apikey` + `Authorization: Bearer`).
 * - Retorna estado conversacional, plan seleccionado y ficha del atleta (si ya
 *   está registrado en public.atletas) en una sola llamada RPC (<40ms).
 */

const SUPABASE_TIMEOUT_MS = 3000;
const DEFAULT_SESSION_TTL_MINUTES = 720; // 12 horas de memoria conversacional

export function buildSupabaseHeaders(secretKey, contentType = 'application/json') {
  const cleanKey = String(secretKey || '').trim();
  const headers = {
    apikey: cleanKey
  };

  if (contentType) {
    headers['Content-Type'] = contentType;
  }

  if (cleanKey.startsWith('eyJ')) {
    headers.Authorization = `Bearer ${cleanKey}`;
  }

  return headers;
}

export function validateSupabaseOrigin(supabaseUrl) {
  const rawUrl = typeof supabaseUrl === 'string' ? supabaseUrl.trim() : '';
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export async function syncLeadWithSupabase({
  telefono,
  nombre = '',
  intent = 'menu',
  messageId = '',
  ultimoMensaje = '',
  sessionTtlMinutes = DEFAULT_SESSION_TTL_MINUTES,
  supabaseUrl = process.env.SUPABASE_URL,
  supabaseSecretKey = process.env.SUPABASE_SERVICE_ROLE_KEY,
  fetchImpl = globalThis.fetch
}) {
  const rawUrl = typeof supabaseUrl === 'string' ? supabaseUrl.trim() : '';
  const rawKey = typeof supabaseSecretKey === 'string' ? supabaseSecretKey.trim() : '';

  if (!rawUrl || !rawKey) {
    return { synced: false, reason: 'MISSING_SUPABASE_CREDENTIALS' };
  }

  const baseOrigin = validateSupabaseOrigin(rawUrl);
  if (!baseOrigin) {
    return { synced: false, error: 'INVALID_SUPABASE_URL' };
  }

  const rpcUrl = `${baseOrigin}/rest/v1/rpc/sync_whatsapp_lead_session`;
  const headers = buildSupabaseHeaders(rawKey);
  const baseParams = {
    p_telefono: String(telefono || '').trim(),
    p_nombre: String(nombre || '').trim(),
    p_intent: String(intent || 'menu').trim(),
    p_message_id: String(messageId || '').trim(),
    p_session_ttl_minutes: sessionTtlMinutes
  };

  try {
    let response = await fetchImpl(rpcUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        ...baseParams,
        p_ultimo_mensaje: String(ultimoMensaje || '').trim()
      }),
      signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS)
    });

    // Fallback retrocompatible si aún está activa la versión de 5 parámetros en Supabase
    if (response.status === 404) {
      response = await fetchImpl(rpcUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(baseParams),
        signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS)
      });
    }

    if (!response.ok) {
      let detailCode = String(response.status);
      try {
        const errBody = await response.json();
        if (errBody?.code) {
          detailCode = `${response.status}:${errBody.code}`;
        }
      } catch {
        // Ignorar cuerpo no JSON
      }
      return { synced: false, error: `SUPABASE_HTTP_${detailCode}` };
    }

    const data = await response.json();
    const athleteRegistered = Boolean(data?.athleteRegistered && data?.athleteCedula);
    return {
      synced: true,
      duplicate: Boolean(data?.duplicate),
      previousState: typeof data?.previousState === 'string' ? data.previousState : null,
      nextState: typeof data?.nextState === 'string' ? data.nextState : 'menu_active',
      selectedPlan: typeof data?.selectedPlan === 'string' ? data.selectedPlan : '',
      hasUnlinkedPendingPayment: Boolean(data?.hasUnlinkedPendingPayment),
      athleteRegistered,
      athlete: athleteRegistered
        ? {
            nombreCompleto: typeof data?.athleteName === 'string' ? data.athleteName : '',
            cedula: typeof data?.athleteCedula === 'string' ? data.athleteCedula : '',
            fichaCompleta: Boolean(data?.athleteFichaCompleta),
            clasesRestantes: Number(data?.athleteClasesRestantes || 0),
            clasesPlan: Number(data?.athleteClasesPlan || 0),
            clasesEnMora: Number(data?.athleteClasesEnMora || 0),
            fechaVencimiento:
              typeof data?.athleteFechaVencimiento === 'string' ? data.athleteFechaVencimiento : ''
          }
        : null
    };
  } catch (err) {
    const code = err?.name === 'TimeoutError' ? 'SUPABASE_TIMEOUT' : 'SUPABASE_NETWORK_ERROR';
    return { synced: false, error: code };
  }
}

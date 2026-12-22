/**
 * =========================================================================
 * ENERGY BOX C.A. - CONECTOR SERVERLESS SEGURO HACIA SUPABASE (NIVEL 2B+)
 * =========================================================================
 * - Compatible tanto con llaves modernas `sb_secret_...` (cabecera `apikey` pura)
 *   como con llaves legacy JWT `eyJ...` (`apikey` + `Authorization: Bearer`).
 * - Guarda `p_ultimo_mensaje` y cuenta con fallback automático a la firma anterior
 *   de 5 parámetros si el código se despliega antes de correr la migración SQL.
 */

const SUPABASE_TIMEOUT_MS = 3000;
const DEFAULT_SESSION_TTL_MINUTES = 720; // 12 horas de memoria conversacional

export function buildSupabaseHeaders(secretKey) {
  const cleanKey = String(secretKey || '').trim();
  const headers = {
    apikey: cleanKey,
    'Content-Type': 'application/json'
  };

  if (cleanKey.startsWith('eyJ')) {
    headers.Authorization = `Bearer ${cleanKey}`;
  }

  return headers;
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

  let baseOrigin;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') {
      throw new Error('INSECURE_SUPABASE_URL');
    }
    baseOrigin = parsed.origin;
  } catch {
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
    return {
      synced: true,
      duplicate: Boolean(data?.duplicate),
      previousState: typeof data?.previousState === 'string' ? data.previousState : null,
      nextState: typeof data?.nextState === 'string' ? data.nextState : 'menu_active'
    };
  } catch (err) {
    const code = err?.name === 'TimeoutError' ? 'SUPABASE_TIMEOUT' : 'SUPABASE_NETWORK_ERROR';
    return { synced: false, error: code };
  }
}

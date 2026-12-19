/**
 * =========================================================================
 * ENERGY BOX C.A. - CONECTOR SERVERLESS SEGURO HACIA SUPABASE (NIVEL 2B)
 * =========================================================================
 * - Compatible tanto con llaves modernas `sb_secret_...` (cabecera `apikey` pura)
 *   como con llaves legacy JWT `eyJ...` (`apikey` + `Authorization: Bearer`).
 * - Opera mediante la función RPC atómica `sync_whatsapp_lead_session` (<40ms)
 *   bajo Row Level Security (RLS) estricto.
 * - Cero PII expuesto en mensajes de error o logs.
 */

const SUPABASE_TIMEOUT_MS = 3000;
const DEFAULT_SESSION_TTL_MINUTES = 720; // 12 horas de memoria conversacional

/**
 * Construye las cabeceras de autenticación correctas según el formato de llave de Supabase.
 * Nota crítica: Las llaves nuevas `sb_secret_...` NO son JWTs y fallan con 401 si se
 * envían en `Authorization: Bearer`; deben viajar únicamente en `apikey`.
 */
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

/**
 * Sincroniza el prospecto y recupera su estado de sesión previo en un solo viaje HTTP.
 */
export async function syncLeadWithSupabase({
  telefono,
  nombre = '',
  intent = 'menu',
  messageId = '',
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

  try {
    const response = await fetchImpl(rpcUrl, {
      method: 'POST',
      headers: buildSupabaseHeaders(rawKey),
      body: JSON.stringify({
        p_telefono: String(telefono || '').trim(),
        p_nombre: String(nombre || '').trim(),
        p_intent: String(intent || 'menu').trim(),
        p_message_id: String(messageId || '').trim(),
        p_session_ttl_minutes: sessionTtlMinutes
      }),
      signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS)
    });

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

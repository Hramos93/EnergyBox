/**
 * =========================================================================
 * ENERGY BOX C.A. - DESCARGA SEGURA DE COMPROBANTES DESDE META GRAPH API
 * =========================================================================
 * Controles de Ciberseguridad (OWASP):
 * 1. Validación estricta de mediaId alfanumérico.
 * 2. Defensa Anti-SSRF: el token Bearer SOLO se envía si la URL temporal de
 *    descarga pertenece a dominios oficiales de Meta (*.fbcdn.net, *.whatsapp.net, *.fbsbx.com)
 *    bajo HTTPS estricto.
 * 3. Lista blanca de MIME types permitidos (JPG, PNG, WEBP, PDF).
 * 4. Tope máximo de 5 MB para prevenir agotamiento de memoria (DoS) en Serverless.
 */

export const MAX_MEDIA_BYTES = 5 * 1024 * 1024; // 5 MB
const MEDIA_ID_REGEX = /^[A-Za-z0-9_.-]{6,96}$/;
const GRAPH_API_VERSION = 'v21.0';
const META_MEDIA_TIMEOUT_MS = 5000;

export const ALLOWED_MEDIA_MIME_TYPES = new Map([
  ['image/jpeg', 'jpg'],
  ['image/jpg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
  ['application/pdf', 'pdf']
]);

const TRUSTED_META_HOST_SUFFIXES = ['.fbcdn.net', '.whatsapp.net', '.fbsbx.com'];

export function isTrustedMetaMediaUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return TRUSTED_META_HOST_SUFFIXES.some(
      (suffix) => host.endsWith(suffix) && host.length > suffix.length
    );
  } catch {
    return false;
  }
}

export function normalizeAllowedMime(rawMime) {
  const clean = String(rawMime || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  const ext = ALLOWED_MEDIA_MIME_TYPES.get(clean);
  if (!ext) return null;
  return {
    mimeType: clean === 'image/jpg' ? 'image/jpeg' : clean,
    ext
  };
}

/**
 * Consulta la URL temporal del archivo en Meta Graph API y descarga sus bytes validados.
 */
export async function downloadWhatsAppMedia({
  mediaId,
  fallbackMimeType = '',
  accessToken = process.env.WHATSAPP_ACCESS_TOKEN,
  fetchImpl = globalThis.fetch
}) {
  const cleanId = typeof mediaId === 'string' ? mediaId.trim() : '';
  const cleanToken = typeof accessToken === 'string' ? accessToken.trim() : '';

  if (!cleanId || !MEDIA_ID_REGEX.test(cleanId)) {
    return { downloaded: false, error: 'INVALID_MEDIA_ID' };
  }
  if (!cleanToken) {
    return { downloaded: false, error: 'MISSING_WHATSAPP_TOKEN' };
  }

  const metadataUrl = `https://graph.facebook.com/${GRAPH_API_VERSION}/${encodeURIComponent(
    cleanId
  )}`;

  try {
    const metaRes = await fetchImpl(metadataUrl, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${cleanToken}`
      },
      signal: AbortSignal.timeout(META_MEDIA_TIMEOUT_MS)
    });

    if (!metaRes.ok) {
      return { downloaded: false, error: `META_METADATA_HTTP_${metaRes.status}` };
    }

    const metaJson = await metaRes.json();
    const downloadUrl = typeof metaJson?.url === 'string' ? metaJson.url.trim() : '';
    const reportedMime = metaJson?.mime_type || fallbackMimeType;
    const reportedSize = Number(metaJson?.file_size || 0);

    const allowed = normalizeAllowedMime(reportedMime);
    if (!allowed) {
      return { downloaded: false, error: 'UNSUPPORTED_MEDIA_MIME' };
    }

    if (reportedSize > MAX_MEDIA_BYTES) {
      return { downloaded: false, error: 'MEDIA_TOO_LARGE' };
    }

    if (!isTrustedMetaMediaUrl(downloadUrl)) {
      return { downloaded: false, error: 'UNTRUSTED_MEDIA_URL' };
    }

    const binRes = await fetchImpl(downloadUrl, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${cleanToken}`
      },
      signal: AbortSignal.timeout(META_MEDIA_TIMEOUT_MS)
    });

    if (!binRes.ok) {
      return { downloaded: false, error: `META_DOWNLOAD_HTTP_${binRes.status}` };
    }

    const arrayBuf = await binRes.arrayBuffer();
    const buffer = Buffer.from(arrayBuf);

    if (buffer.byteLength === 0) {
      return { downloaded: false, error: 'EMPTY_MEDIA_BUFFER' };
    }
    if (buffer.byteLength > MAX_MEDIA_BYTES) {
      return { downloaded: false, error: 'MEDIA_TOO_LARGE' };
    }

    return {
      downloaded: true,
      buffer,
      mimeType: allowed.mimeType,
      ext: allowed.ext,
      byteLength: buffer.byteLength
    };
  } catch (err) {
    const code = err?.name === 'TimeoutError' ? 'META_MEDIA_TIMEOUT' : 'META_MEDIA_NETWORK_ERROR';
    return { downloaded: false, error: code };
  }
}

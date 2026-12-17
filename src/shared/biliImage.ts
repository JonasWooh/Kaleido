/** Longer than any picture address Bilibili gives; past it the value is not one. */
const MAX_LENGTH = 2048

/**
 * The one check for a picture address from Bilibili before it is kept or shown: only its image CDN (a host under
 * `hdslb.com`), always over https, since the window's content security policy (`img-src https://*.hdslb.com`) lets
 * nothing else load. Protocol-relative addresses (`//i0.hdslb.com/…`) are taken as https; anything else (another host,
 * `javascript:`, a relative path, a port or user name, an over-long value) gives undefined, so the caller shows its
 * fallback (the text, an initial, the plain style) instead of a broken picture.
 */
export function biliImage(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value || value.length > MAX_LENGTH) return undefined
  try {
    const url = new URL(value.startsWith('//') ? `https:${value}` : value)
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || !url.hostname.endsWith('.hdslb.com')
      || url.username || url.password || url.port) return undefined
    url.protocol = 'https:'
    return url.href
  } catch { return undefined }
}

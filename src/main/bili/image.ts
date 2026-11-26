/** Only Bilibili's image CDN, always over https (the renderer's CSP allows nothing else). */
export function biliImage(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  try {
    const url = new URL(value.replace(/^\/\//, 'https://'))
    return /(^|\.)hdslb\.com$/.test(url.hostname) && ['http:', 'https:'].includes(url.protocol) ? url.href.replace(/^http:/, 'https:') : undefined
  } catch { return undefined }
}

/** Largest playlist the proxy reads. Bilibili's live playlists are a few hundred bytes to a few kB. */
export const PLAYLIST_LIMIT = 1 << 20

/** Tags that belong to the one segment after them; dropped with it. */
const SEGMENT_TAG = /^#(?:EXTINF|EXT-X-BYTERANGE|EXT-X-DISCONTINUITY|EXT-X-PROGRAM-DATE-TIME|EXT-X-DATERANGE|EXT-X-GAP|EXT-X-BITRATE|EXT-X-PART|EXT-BILI-AUX)(?=:|$)/
/** Bilibili marks a segment that starts on a keyframe `K` in its aux tag (the others `N`). */
const KEYFRAME = /^#EXT-BILI-AUX:[^|]*\|K\|/
const BYTE_RANGE = /^#EXT-X-BYTERANGE:(\d+)(?:@(\d+))?$/

interface Segment { tags: string[]; uri: string }

/** Resolve the first retained segment's implicit offset before removing its predecessors (RFC 8216 §4.3.2.2). */
function retainedRange(segments: Segment[], first: number, length: string): string | undefined {
  const uri = segments[first].uri
  let offset = 0
  for (let index = first - 1; index >= 0 && segments[index].uri === uri; index--) {
    const range = segments[index].tags.map(tag => BYTE_RANGE.exec(tag)).find(Boolean)
    if (!range || Number(range[1]) <= 0) return
    offset += Number(range[1])
    if (range[2] === undefined) continue
    offset += Number(range[2])
    if (Number.isSafeInteger(offset + Number(length))) return `#EXT-X-BYTERANGE:${length}@${offset}`
    return
  }
}

export interface RewriteOptions {
  /**
   * The playlist a player starts with: begin it at the newest segment that starts on a keyframe and say to start there.
   * Bilibili's segments do not all start on one (about one in four does, the GOP being ~4 s against 1 s segments); a
   * player that starts on another gets nothing it can show until the next keyframe (hls.js then loads the same segments
   * again, "append did not increase buffered coverage", seen with room 1907445415 on 2026-11-28).
   */
  start?: boolean
  /** Media sequence the player started at: later playlists never reach back before it. */
  floor?: number
}

/**
 * Rewrites every address in an HLS playlist (segment lines and `URI="…"` attributes such as `#EXT-X-MAP`) through
 * `proxy`, so the page only ever sees `kaleido-stream:` addresses. `#EXT-X-START` is dropped (Bilibili asks to start at
 * the oldest segment, ~7 s behind the live edge; the player keeps its own delay target, see `latencyController.ts`)
 * unless `options.start` moves the start to a keyframe segment. Returns the media sequence of the first segment kept.
 */
export function rewritePlaylist(text: string, proxy: (uri: string) => string, options: RewriteOptions = {}): { text: string; first: number } {
  const lines = text.split(/\r?\n/).map(line => line.trim())
  const sequence = Number(/^#EXT-X-MEDIA-SEQUENCE:(\d+)/m.exec(text)?.[1] ?? 0)
  const multivariant = lines.some(line => /^#EXT-X-(?:STREAM-INF|MEDIA):/.test(line))
  // Each segment with the tag lines before it.
  const segments: Segment[] = []
  let pending: string[] = []
  for (const line of lines) {
    if (!line || line.startsWith('#')) { pending.push(line); continue }
    segments.push({ tags: pending, uri: line }); pending = []
  }
  let drop = 0, start = false
  if (!multivariant && segments.length) {
    if (options.floor !== undefined) drop = Math.min(Math.max(0, options.floor - sequence), segments.length - 1)
    else if (options.start) {
      const keyframe = segments.findLastIndex(segment => segment.tags.some(tag => KEYFRAME.test(tag)))
      if (keyframe >= 0) { drop = keyframe; start = true }
    }
  }
  if (drop) {
    const segment = segments[drop]
    const index = segment.tags.findIndex(tag => BYTE_RANGE.test(tag))
    const range = index === -1 ? null : BYTE_RANGE.exec(segment.tags[index])
    if (range && range[2] === undefined) {
      const explicit = retainedRange(segments, drop, range[1])
      if (explicit) segment.tags[index] = explicit
      else { drop = 0; start = false } // Keep upstream context when an offset cannot be resolved.
    }
  }
  const out: string[] = []
  let discontinuities = 0
  const tag = (line: string): void => {
    if (/^#EXT-X-START\b/.test(line)) return
    if (drop && /^#EXT-X-MEDIA-SEQUENCE:/.test(line)) { out.push(`#EXT-X-MEDIA-SEQUENCE:${sequence + drop}`); return }
    out.push(line.replace(/\bURI="([^"]*)"/g, (_match, uri: string) => `URI="${proxy(uri)}"`))
    if (start && line === '#EXTM3U') out.push('#EXT-X-START:TIME-OFFSET=0')
  }
  segments.forEach((segment, index) => {
    if (index >= drop) { for (const line of segment.tags) tag(line); out.push(proxy(segment.uri)); return }
    // A dropped segment takes its own tags along; playlist tags and the init segment / key in force stay.
    for (const line of segment.tags) {
      if (/^#EXT-X-DISCONTINUITY$/.test(line)) discontinuities++
      else if (!SEGMENT_TAG.test(line)) tag(line)
    }
  })
  for (const line of pending) tag(line)
  if (drop && !out.some(line => /^#EXT-X-MEDIA-SEQUENCE:/.test(line))) out.splice(out.indexOf('#EXTM3U') + (start ? 2 : 1), 0, `#EXT-X-MEDIA-SEQUENCE:${sequence + drop}`)
  if (discontinuities) {
    const at = out.findIndex(line => /^#EXT-X-DISCONTINUITY-SEQUENCE:/.test(line))
    if (at >= 0) out[at] = `#EXT-X-DISCONTINUITY-SEQUENCE:${Number(out[at].split(':')[1]) + discontinuities}`
    else out.splice(Math.max(1, out.findIndex(line => /^#EXT-X-MEDIA-SEQUENCE:/.test(line)) + 1), 0, `#EXT-X-DISCONTINUITY-SEQUENCE:${discontinuities}`)
  }
  return { text: out.join('\n'), first: sequence + drop }
}

export const isPlaylistType = (type: string | null): boolean => /mpegurl/i.test(type ?? '')

/** Reads a whole playlist body, bounded, and checks it is one. `signal` stops the read (the host lost the race). */
export async function readPlaylist(response: Response, signal?: AbortSignal, limit = PLAYLIST_LIMIT, onData?: () => void): Promise<string> {
  if (!response.body) throw new Error('Empty playlist')
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  const onAbort = (): void => { void reader.cancel().catch(() => {}) }
  if (signal?.aborted) onAbort()
  else signal?.addEventListener('abort', onAbort, { once: true })
  try {
    for (;;) {
      const next = await reader.read()
      if (next.done) break
      if (next.value.byteLength) onData?.()
      size += next.value.byteLength
      if (size > limit) throw new Error('Playlist too large')
      chunks.push(next.value)
    }
    if (signal?.aborted) throw signal.reason ?? new Error('Stopped')
  } catch (error) {
    void reader.cancel().catch(() => {})
    throw error
  } finally { signal?.removeEventListener('abort', onAbort) }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
  const text = new TextDecoder().decode(bytes)
  if (!text.replace(/^﻿/, '').trimStart().startsWith('#EXTM3U')) throw new Error('Not an HLS playlist')
  return text
}

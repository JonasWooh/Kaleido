import { readPlaylist } from '../hls-playlist'
import { flvHasPicture, withFlvPrefix } from '../stream-readiness'
import { FlvRemuxer } from './flv'
import { Fmp4Rebase, trackTimescales } from './fmp4'
import { DiskError, PartFile } from './part'

/**
 * How one connection to a stream ended. `failed`: it could not be reached or was not what it should be. `disk`: the
 * file could not be written. `no-picture`: the stream holds sound alone and the caller did not want that; nothing was
 * saved.
 */
export type CaptureEnd = 'ended' | 'stopped' | 'stalled' | 'failed' | 'disk' | 'no-picture'
export interface CaptureResult { end: CaptureEnd; error?: string; /** Milliseconds of picture this connection saved. */ ms: number }

export interface CaptureDeps {
  fetch: (url: string, init: RequestInit) => Promise<Response>
  userAgent: string
  now?: () => number
  /** Makes the path of the next file; called once per file, when its first bytes are there. */
  nextPath: (extension: 'flv' | 'mp4' | 'ts') => string
  /** A new file every this many milliseconds of picture; 0 never splits. */
  splitMs: number
  /** No data for this long ends the connection as `stalled`. */
  stallMs?: number
  connectTimeoutMs?: number
  /**
   * Called as files open and grow: the file being written, the bytes taken for it, its length. A file is told of
   * (`opened`) once its first picture or sound is in it, never before: one that gets only the stream's header is removed
   * on closing, and nothing is said about it at all.
   */
  progress: (state: { path: string; bytes: number; ms: number; opened?: boolean; closed?: PartFile }) => void
  /** Files being closed in the background (after a split); their failures surface when the session ends. */
  closing: (done: Promise<void>) => void
  wait?: (ms: number, signal: AbortSignal) => Promise<void>
}

const CONNECT_TIMEOUT_MS = 10_000
const STALL_MS = 15_000
const headers = (userAgent: string): Record<string, string> =>
  ({ 'User-Agent': userAgent, Referer: 'https://live.bilibili.com/', Origin: 'https://live.bilibili.com', Accept: '*/*' })
const message = (error: unknown): string => error instanceof Error ? error.message : String(error)
const sleep = (ms: number, signal: AbortSignal): Promise<void> => new Promise(resolve => {
  if (signal.aborted) { resolve(); return }
  const done = (): void => { clearTimeout(timer); signal.removeEventListener('abort', done); resolve() }
  const timer = setTimeout(done, ms)
  signal.addEventListener('abort', done, { once: true })
})

/** The first host that answers with a body. Each host gets its own time to connect; the body is not timed here. */
async function connect(urls: readonly string[], deps: CaptureDeps, signal: AbortSignal): Promise<{ response: Response; url: string; abort: AbortController; close: () => void } | undefined> {
  for (const url of urls) {
    if (signal.aborted) return undefined
    const abort = new AbortController()
    const stop = (): void => abort.abort()
    signal.addEventListener('abort', stop, { once: true })
    const timer = setTimeout(stop, deps.connectTimeoutMs ?? CONNECT_TIMEOUT_MS)
    try {
      const response = await deps.fetch(url, { signal: abort.signal, headers: headers(deps.userAgent) })
      clearTimeout(timer)
      if (response.ok && response.body) return { response, url: response.url || url, abort, close: () => {
        signal.removeEventListener('abort', stop)
        abort.abort()
      } }
      void response.body?.cancel().catch(() => {})
    } catch { /* the next host */ }
    clearTimeout(timer)
    signal.removeEventListener('abort', stop)
  }
  return undefined
}

/** A growing FLV file's length and keyframe index are brought up to date this often (108 KB written over the description). */
const PATCH_MS = 10_000

/**
 * Saves one HTTP-FLV connection until it ends, stalls or is stopped. The download is read only as fast as the disk
 * takes it, and a watchdog (one timer, not one per read) ends a connection that has gone silent.
 *
 * With `soundAlone` the stream's start is looked at before any file is begun (`flvHasPicture`: a stream with a picture
 * is not held back by it). One that holds sound alone is asked about: true saves it as it is, false ends the connection
 * as `no-picture` with nothing written, for the caller to save another stream in its place.
 */
export async function captureFlv(urls: readonly string[], deps: CaptureDeps, signal: AbortSignal, soundAlone?: () => boolean): Promise<CaptureResult> {
  const now = deps.now ?? Date.now
  const link = await connect(urls, deps, signal)
  if (!link) return { end: signal.aborted ? 'stopped' : 'failed', error: '所有线路都连接失败', ms: 0 }
  let stream = link.response
  if (soundAlone) {
    let quiet = false
    const timer = setTimeout(() => { quiet = true; link.abort.abort() }, deps.stallMs ?? STALL_MS)
    try { stream = await withFlvPrefix(link.response, link.abort.signal, true) }
    catch (failure) {
      link.close()
      // As the same streams end without the look: stopped, silent, over before it began, or not FLV.
      if (signal.aborted) return { end: 'stopped', ms: 0 }
      if (quiet) return { end: 'stalled', ms: 0 }
      if (message(failure).startsWith('Truncated')) return { end: 'ended', ms: 0 }
      return { end: 'failed', error: '不是 FLV 直播流', ms: 0 }
    } finally { clearTimeout(timer) }
    if (flvHasPicture(stream) === false && !soundAlone()) {
      void stream.body?.cancel().catch(() => {})
      link.close()
      return { end: 'no-picture', ms: 0 }
    }
  }
  const reader = stream.body!.getReader()
  // `shown`: the file whose first picture or sound tag is complete. It is the one told of and the one kept; a file
  // that got only the header and the description before the connection ended is neither.
  let part: PartFile | undefined, shown: PartFile | undefined, saved = 0
  const finish = (file: PartFile): void => {
    const kept = file === shown, length = kept ? remux.ms : 0
    saved += length
    if (kept) deps.progress({ path: file.path, bytes: file.taken, ms: length, closed: file })
    deps.closing(file.close(remux.patches(), kept ? 1 : Infinity))
  }
  const remux: FlvRemuxer = new FlvRemuxer({
    write: bytes => { part ??= new PartFile(deps.nextPath('flv'), now); part.write(bytes) },
    tag: () => {
      if (!part) return
      part.mark()
      if (shown !== part && remux.mediaTags > 0) { shown = part; deps.progress({ path: part.path, bytes: part.taken, ms: remux.ms, opened: true }) }
    },
    split: ms => {
      if (!deps.splitMs || ms < deps.splitMs || !part) return false
      finish(part); part = undefined
      return true
    },
  })
  let lastData = now(), stalled = false, patched: PartFile | undefined, patchedAt = 0
  const watchdog = setInterval(() => { if (now() - lastData > (deps.stallMs ?? STALL_MS)) { stalled = true; link.abort.abort() } }, 1000)
  let end: CaptureEnd = 'ended', error: string | undefined
  try {
    for (;;) {
      const next = await reader.read()
      if (next.done) break
      lastData = now()
      remux.push(next.value)
      if (part?.due) {
        await part.flush()
        // The length and the keyframes so far, written over the description: a file cut short by a crash still has them.
        if (patched !== part || now() - patchedAt >= PATCH_MS) { patched = part; patchedAt = now(); part.patch(remux.patches()) }
        if (part === shown) deps.progress({ path: part.path, bytes: part.taken, ms: remux.ms })
      }
    }
  } catch (failure) {
    if (failure instanceof DiskError) { end = 'disk'; error = failure.message }
    else if (signal.aborted) end = 'stopped'
    else if (stalled) end = 'stalled'
    else { end = 'failed'; error = message(failure) }
  } finally {
    clearInterval(watchdog)
    void reader.cancel().catch(() => {})
    link.close()
    if (part) finish(part)
  }
  return { end, error, ms: saved }
}

export interface MediaPlaylist {
  sequence: number
  /** Seconds a client should wait between reloads at most. */
  target: number
  map?: string
  segments: { uri: string; seconds: number; keyframe: boolean | undefined }[]
  ended: boolean
  /** A list of other playlists instead of segments: the first one's address. */
  variant?: string
  unsupported?: string
}
/** What a recorder needs of a live playlist. Addresses are as written; the caller resolves them. */
export function parseMediaPlaylist(text: string): MediaPlaylist {
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  const list: MediaPlaylist = { sequence: Number(/^#EXT-X-MEDIA-SEQUENCE:(\d+)/m.exec(text)?.[1] ?? 0), target: Number(/^#EXT-X-TARGETDURATION:(\d+)/m.exec(text)?.[1] ?? 1) || 1, segments: [], ended: false }
  let seconds = 0, keyframe: boolean | undefined, stream = false
  for (const line of lines) {
    if (line.startsWith('#EXT-X-STREAM-INF')) stream = true
    else if (line.startsWith('#EXT-X-MAP:')) list.map = /URI="([^"]+)"/.exec(line)?.[1]
    else if (line.startsWith('#EXTINF:')) seconds = Number.parseFloat(line.slice(8)) || 0
    else if (line.startsWith('#EXT-BILI-AUX:')) keyframe = /^#EXT-BILI-AUX:[^|]*\|K\|/.test(line)
    else if (line === '#EXT-X-ENDLIST') list.ended = true
    else if (line.startsWith('#EXT-X-KEY:') && !/METHOD=NONE/.test(line)) list.unsupported = '直播流已加密'
    else if (line.startsWith('#EXT-X-BYTERANGE')) list.unsupported = '不支持按字节范围分段的直播流'
    else if (!line.startsWith('#')) {
      if (stream) { list.variant ??= line; stream = false }
      else list.segments.push({ uri: line, seconds, keyframe })
      seconds = 0; keyframe = undefined
    }
  }
  return list
}

function resolve(uri: string, base: string): string | undefined {
  try {
    const url = new URL(uri, base)
    return url.protocol === 'https:' || (url.protocol === 'http:' && new URL(base).protocol === 'http:') ? url.href : undefined
  } catch { return undefined }
}

const PLAYLIST_FAILURES = 3
/** The largest segment taken (a second of 4K is a few MB); a bigger answer is not one. */
const SEGMENT_LIMIT = 64 << 20

/**
 * Saves an HLS stream: the playlist is asked for again and again, and each segment not yet seen is appended to the
 * file (fragmented MP4 after its init segment, or MPEG-TS). Both play as they are and stay playable when cut off.
 */
export async function captureHls(urls: readonly string[], container: 'fmp4' | 'ts', deps: CaptureDeps, signal: AbortSignal): Promise<CaptureResult> {
  const now = deps.now ?? Date.now, wait = deps.wait ?? sleep, extension = container === 'ts' ? 'ts' : 'mp4'
  let bases = [...urls], part: PartFile | undefined, partMs = 0, saved = 0
  let last: number | undefined, map: string | undefined, init: Uint8Array | undefined, failures = 0, lastNew = now(), started = false
  let rebase: Fmp4Rebase | undefined
  const finish = (): void => {
    if (!part) return
    saved += partMs
    deps.progress({ path: part.path, bytes: part.taken, ms: partMs, closed: part })
    // A file is begun only for a segment that is there to go in it, so every file holds picture and is kept.
    deps.closing(part.close([], 1))
    part = undefined; partMs = 0
  }
  /** A new file, its init segment and `first`, the segment it is begun for; told of once that segment is in it. */
  const begin = (first: Uint8Array): void => {
    const file = part = new PartFile(deps.nextPath(extension), now)
    if (init) { file.write(init); file.mark() }
    rebase?.reset()
    rebase?.apply(first)
    file.write(first); file.mark()
    deps.progress({ path: file.path, bytes: file.taken, ms: 0, opened: true })
  }
  const download = async (uri: string, base: string): Promise<Uint8Array | undefined> => {
    const candidates = [...new Set([base, ...bases].flatMap(from => resolve(uri, from) ?? []))]
    const link = await connect(candidates, deps, signal)
    if (!link) return undefined
    const timer = setTimeout(() => link.abort.abort(), deps.stallMs ?? STALL_MS)
    try {
      const reader = link.response.body!.getReader(), chunks: Uint8Array[] = []
      let size = 0
      for (;;) {
        const next = await reader.read()
        if (next.done) break
        if ((size += next.value.length) > SEGMENT_LIMIT) { void reader.cancel().catch(() => {}); return undefined }
        chunks.push(next.value)
      }
      if (chunks.length === 1) return chunks[0]
      const whole = new Uint8Array(size)
      let at = 0
      for (const chunk of chunks) { whole.set(chunk, at); at += chunk.length }
      return whole
    } catch { return undefined } finally { clearTimeout(timer); link.close() }
  }
  let end: CaptureEnd = 'ended', error: string | undefined
  try {
    for (;;) {
      if (signal.aborted) { end = 'stopped'; break }
      const asked = now()
      const link = await connect(bases, deps, signal)
      let list: MediaPlaylist | undefined, base = ''
      if (link) {
        const timer = setTimeout(() => link.abort.abort(), deps.stallMs ?? STALL_MS)
        try { list = parseMediaPlaylist(await readPlaylist(link.response, link.abort.signal, undefined, () => timer.refresh())); base = link.url }
        catch { /* counted below */ }
        finally { clearTimeout(timer); link.close() }
        // The host that answered is asked first next time.
        const from = bases.find(candidate => { try { return new URL(candidate).host === new URL(link.url).host } catch { return false } })
        if (list && from) bases = [from, ...bases.filter(other => other !== from)]
      }
      if (signal.aborted) { end = 'stopped'; break }
      if (!list) {
        if (++failures >= PLAYLIST_FAILURES) { end = 'failed'; error = '直播流列表读取失败'; break }
        await wait(500, signal)
        continue
      }
      failures = 0
      if (list.unsupported) { end = 'failed'; error = list.unsupported; break }
      if (list.variant) {
        const variant = resolve(list.variant, base)
        if (!variant || started) { end = 'failed'; error = '直播流列表无法识别'; break }
        bases = [variant]; started = true
        continue
      }
      started = true
      if (list.map !== map) {
        // Another init segment: what follows cannot go on in the same file.
        finish()
        map = list.map; init = undefined; rebase = undefined
        if (map !== undefined) {
          init = await download(map, base)
          if (!init) { if (signal.aborted) { end = 'stopped'; break } end = 'failed'; error = '直播流初始化段读取失败'; break }
          if (container === 'fmp4') rebase = new Fmp4Rebase(trackTimescales(init))
        }
      }
      let from = last === undefined ? 0 : Math.max(0, last + 1 - list.sequence)
      // The first file starts on a segment that begins with a keyframe, where the playlist says which do.
      if (last === undefined) { const key = list.segments.findIndex(segment => segment.keyframe === true); if (key > 0) from = key }
      for (let index = from; index < list.segments.length; index++) {
        const segment = list.segments[index]
        const bytes = await download(segment.uri, base)
        if (signal.aborted) break
        // A segment that cannot be had is left out: the next one still plays, with a jump.
        last = list.sequence + index
        if (!bytes) continue
        if (part && deps.splitMs && partMs >= deps.splitMs && segment.keyframe !== false) finish()
        // Each file's picture starts at zero, not at the weeks the encoder has been running.
        if (!part) begin(bytes)
        else { rebase?.apply(bytes); part.write(bytes); part.mark() }
        partMs += Math.round(segment.seconds * 1000)
        lastNew = now()
        if (part!.due) { await part!.flush(); deps.progress({ path: part!.path, bytes: part!.taken, ms: partMs }) }
      }
      if (signal.aborted) { end = 'stopped'; break }
      if (list.ended) break
      if (now() - lastNew > (deps.stallMs ?? STALL_MS)) { end = 'stalled'; break }
      // Half a segment after the last answer, as players do; never a busy loop.
      await wait(Math.max(300, Math.min(list.target * 500, 2000) - (now() - asked)), signal)
    }
  } catch (failure) {
    if (failure instanceof DiskError) { end = 'disk'; error = failure.message }
    else if (signal.aborted) end = 'stopped'
    else { end = 'failed'; error = message(failure) }
  } finally { finish() }
  return { end, error, ms: saved }
}

import { readPlaylist } from '../hls-playlist'
import type { SharedSegments } from '../shared-segments'
import type { LiveTap } from '../live-tap'
import { flvHasPicture, withFlvPrefix } from '../stream-readiness'
import { FlvRemuxer } from './flv'
import { Fmp4Rebase, trackTimescales } from './fmp4'
import { DiskError, PartFile } from './part'
import { ShiftPart } from './shift'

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
  progress: (state: { path: string; bytes: number; ms: number; opened?: boolean; continuous?: boolean; closed?: PartFile }) => void
  /** Files being closed in the background (after a split); their failures surface when the session ends. */
  closing: (done: Promise<void>, path: string, kept?: { file: PartFile; ms: number; shift?: ShiftPart }) => void
  /**
   * 回看: told of each file that is kept, when its first picture or sound is in it, with what is needed to play it
   * again from an earlier place while it grows (see shift.ts): an FLV file's keyframes, a segmented file's segments.
   */
  shift?: (part: ShiftPart) => void
  /**
   * 回到最新: an FLV connection's bytes are also given to this, from the FLV header on, as they arrive (live-tap.ts),
   * and it is ended with the connection. It only reads them.
   */
  tap?: LiveTap
  /** A temporary tape reserves disk space before each write. HLS fragments
   * come from the chosen player's shared request when available. */
  temporary?: { reserve(bytes: number): void; media?: SharedSegments }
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

/**
 * The first host that answers with a body. Each host gets its own time to connect; the body is not timed here. `url`
 * is where the answer came from after redirects; `asked` the address that was asked.
 */
async function connect(urls: readonly string[], deps: CaptureDeps, signal: AbortSignal): Promise<{ response: Response; url: string; asked: string; abort: AbortController; close: () => void } | undefined> {
  for (const url of urls) {
    if (signal.aborted) return undefined
    const abort = new AbortController()
    const stop = (): void => abort.abort()
    signal.addEventListener('abort', stop, { once: true })
    const timer = setTimeout(stop, deps.connectTimeoutMs ?? CONNECT_TIMEOUT_MS)
    try {
      const response = await deps.fetch(url, { signal: abort.signal, headers: headers(deps.userAgent) })
      clearTimeout(timer)
      if (response.ok && response.body) return { response, url: response.url || url, asked: url, abort, close: () => {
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
  // The tap ends with the connection however that ends: before a host answered, while its start was looked at, or later.
  try { return await saveFlv(urls, deps, signal, soundAlone) } finally { deps.tap?.end() }
}

async function saveFlv(urls: readonly string[], deps: CaptureDeps, signal: AbortSignal, soundAlone?: () => boolean): Promise<CaptureResult> {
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
  const tap = deps.tap
  // The host as asked, the way the player's addresses name it: its own connection asks this one first.
  if (tap) { try { tap.host = new URL(link.asked).hostname } catch { /* shown without a host */ } }
  // `shown`: the file whose first picture or sound tag is complete. It is the one told of and the one kept; a file
  // that got only the header and the description before the connection ended is neither.
  let part: PartFile | undefined, shown: PartFile | undefined, saved = 0
  // 回看: the current file's keyframes, and where its zero lies counted from this connection's first picture.
  let shift: ShiftPart | undefined, offset = 0
  const finish = (file: PartFile): void => {
    const kept = file === shown, length = kept ? remux.ms : 0
    saved += length
    if (kept) deps.progress({ path: file.path, bytes: file.taken, ms: length, closed: file })
    const done = file.close(remux.patches(), kept ? 1 : Infinity), told = shift
    shift = undefined
    // Closed for a reader only when its last bytes are on disk: until then it would stop short of the end.
    if (told) { told.ms = length; const closed = (): void => { told.closed = true }; done.then(closed, closed) }
    deps.closing(done, file.path, kept ? { file, ms: length } : undefined)
  }
  const remux: FlvRemuxer = new FlvRemuxer({
    write: bytes => {
      if (!part) { part = new PartFile(deps.nextPath('flv'), now); shift = deps.shift && new ShiftPart(part.path, offset, remux.opening.flags, part) }
      deps.temporary?.reserve(bytes.byteLength)
      part.write(bytes)
    },
    tag: () => {
      if (!part) return
      part.mark(remux.ms)
      if (shift) { shift.ms = remux.ms; shift.endAt = now() }
      if (shown !== part && remux.mediaTags > 0) { shown = part; deps.progress({ path: part.path, bytes: part.taken, ms: remux.ms, opened: true }); if (shift) deps.shift!(shift) }
    },
    split: (ms, at) => {
      if (!deps.splitMs || ms < deps.splitMs || !part) return false
      finish(part); part = undefined; offset += at
      return true
    },
    keyframe: (position, ms) => shift?.note(position, ms, remux.opening),
  }, deps.temporary ? 0 : undefined)
  let lastData = now(), stalled = false, patched: PartFile | undefined, patchedAt = 0
  const watchdog = setInterval(() => { if (now() - lastData > (deps.stallMs ?? STALL_MS)) { stalled = true; link.abort.abort() } }, 1000)
  let end: CaptureEnd = 'ended', error: string | undefined
  try {
    for (;;) {
      const next = await reader.read()
      if (next.done) break
      lastData = now()
      tap?.push(next.value)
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
  segments: { uri: string; seconds: number; keyframe: boolean | undefined; map?: string; discontinuity?: boolean; gap?: boolean }[]
  ended: boolean
  /** A list of other playlists instead of segments: the first one's address. */
  variant?: string
  unsupported?: string
}
/** What a recorder needs of a live playlist. Addresses are as written; the caller resolves them. */
export function parseMediaPlaylist(text: string): MediaPlaylist {
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  const list: MediaPlaylist = { sequence: Number(/^#EXT-X-MEDIA-SEQUENCE:(\d+)/m.exec(text)?.[1] ?? 0), target: Number(/^#EXT-X-TARGETDURATION:(\d+)/m.exec(text)?.[1] ?? 1) || 1, segments: [], ended: false }
  let seconds = 0, keyframe: boolean | undefined, stream = false, discontinuity = false, gap = false
  for (const line of lines) {
    if (line.startsWith('#EXT-X-STREAM-INF')) stream = true
    else if (line.startsWith('#EXT-X-MAP:')) list.map = /URI="([^"]+)"/.exec(line)?.[1]
    else if (line === '#EXT-X-DISCONTINUITY') discontinuity = true
    else if (line === '#EXT-X-GAP') gap = true
    else if (line.startsWith('#EXTINF:')) seconds = Number.parseFloat(line.slice(8)) || 0
    else if (line.startsWith('#EXT-BILI-AUX:')) keyframe = /^#EXT-BILI-AUX:[^|]*\|K\|/.test(line)
    else if (line === '#EXT-X-ENDLIST') list.ended = true
    else if (line.startsWith('#EXT-X-KEY:') && !/METHOD=NONE/.test(line)) list.unsupported = '直播流已加密'
    else if (line.startsWith('#EXT-X-BYTERANGE')) list.unsupported = '不支持按字节范围分段的直播流'
    else if (!line.startsWith('#')) {
      if (stream) { list.variant ??= line; stream = false }
      else list.segments.push({ uri: line, seconds, keyframe, ...(list.map ? { map: list.map } : {}), ...(discontinuity ? { discontinuity } : {}), ...(gap ? { gap } : {}) })
      seconds = 0; keyframe = undefined; discontinuity = false; gap = false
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
  let rebase: Fmp4Rebase | undefined, previousMs = 0
  // 回看: where each segment lies in the current file, and where that file's zero lies counted from this connection's first picture.
  let shift: ShiftPart | undefined, offset = 0
  // A reader can cross a split only once the first independent segment is
  // on disk. A small segment might otherwise sit behind the byte/time batch
  // until two more playlists arrive. Keep batching all later segments.
  const firstEntryPending = (): boolean => !!shift && shift.keyAt.length > 0 && shift.keyAt[0] >= shift.written
  const finish = (): void => {
    if (!part) return
    saved += partMs
    deps.progress({ path: part.path, bytes: part.taken, ms: partMs, closed: part })
    // A file is begun only for a segment that is there to go in it, so every file holds picture and is kept.
    const done = part.close([], 1), told = shift
    // Closed for a reader only when its last bytes are on disk, as in `captureFlv`.
    if (told) { const closed = (): void => { told.closed = true }; done.then(closed, closed) }
    deps.closing(done, part.path, { file: part, ms: partMs, shift: told })
    offset += told?.ms ?? partMs
    part = undefined; partMs = 0; shift = undefined
  }
  /** `bytes`, a whole segment `seconds` long, goes into the current file. */
  const add = (bytes: Uint8Array, seconds: number, keyframe: boolean | undefined): void => {
    const file = part!, at = file.taken, length = Math.round(seconds * 1000)
    deps.temporary?.reserve(bytes.byteLength)
    file.write(bytes); file.mark()
    // A dependent prefix after a reset is still saved to disk. Keep it off the playback clock and out of
    // the playlist: nothing can decode it, and counting it puts every later seek ahead by that much.
    if (shift && (shift.keyAt.length || keyframe !== false)) shift.segment(at, bytes.length, shift.ms, length, keyframe !== false)
    partMs += length; previousMs = length
    if (shift) shift.endAt = now()
  }
  /** A new file, its init segment and `first`, the segment it is begun for; told of once that segment is in it. */
  const begin = (first: Uint8Array, segment: MediaPlaylist['segments'][number], continuous: boolean): void => {
    const file = part = new PartFile(deps.nextPath(extension), now)
    if (init) { deps.temporary?.reserve(init.byteLength); file.write(init); file.mark() }
    if (deps.shift) { shift = new ShiftPart(file.path, offset, 0, file); shift.kind = container; shift.init = init?.length ?? 0 }
    if (shift) { shift.zero = rebase?.taken; shift.scales = rebase?.scales; shift.continuous = continuous }
    add(first, segment.seconds, segment.keyframe)
    deps.progress({ path: file.path, bytes: file.taken, ms: 0, opened: true, continuous })
    if (shift) deps.shift!(shift)
  }
  const download = async (uri: string, base: string): Promise<Uint8Array | undefined> => {
    const candidates = [...new Set([base, ...bases].flatMap(from => resolve(uri, from) ?? []))]
    if (deps.temporary?.media) {
      const part = await deps.temporary.media.read('replay', candidates, signal)
      return part && new Uint8Array(await part.response.arrayBuffer())
    }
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
      let list: MediaPlaylist | undefined, base = ''
      const shared = deps.temporary?.media?.playlist
      if (shared && !shared.signal.aborted) {
        const current = parseMediaPlaylist(shared.text)
        // Wait for the player's refresh through one full target interval and
        // one half-interval retry. While paused or replaying, take over directly.
        if (asked - shared.at < current.target * 1500) {
          list = current
          bases = shared.bases
          base = shared.base
        }
      }
      const link = !list && await connect(bases, deps, signal)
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
      // A restarted encoder can also restart its media sequence under a new init segment.
      const tail = list.sequence + list.segments.length - 1
      if (last !== undefined && tail <= last && list.segments.length && list.segments.at(-1)?.map !== map) last = undefined
      let from = last === undefined ? 0 : Math.max(0, last + 1 - list.sequence)
      // The first file starts on a segment that begins with a keyframe, where the playlist says which do.
      if (last === undefined) {
        // A temporary request is for what comes from now on, not the whole
        // backlog already played. Start with the latest decodable group.
        const key = deps.temporary ? list.segments.findLastIndex(segment => segment.keyframe !== false)
          : list.segments.findIndex(segment => segment.keyframe === true)
        if (key > 0) from = key
      }
      for (let index = from; index < list.segments.length; index++) {
        const segment = list.segments[index], sequence = list.sequence + index
        if (segment.discontinuity || (last !== undefined && sequence !== last + 1)) finish()
        if (segment.map !== map) {
          finish()
          map = segment.map; init = undefined; rebase = undefined
          if (map !== undefined) {
            init = await download(map, base)
            if (!init) { if (signal.aborted) break; throw new Error('直播流初始化段读取失败') }
            if (container === 'fmp4') rebase = new Fmp4Rebase(trackTimescales(init))
          }
        }
        const bytes = segment.gap ? undefined : await download(segment.uri, base)
        if (signal.aborted) break
        last = sequence
        if (!bytes?.length) { finish(); continue }
        // Only a scheduled split on an uninterrupted clock is seamless. A missing segment, a new map or a
        // decoder reset starts a new clock even when the filename, track IDs or quality did not change.
        const split = !!part && deps.splitMs > 0 && partMs >= deps.splitMs && segment.keyframe !== false
        const continuous = container === 'ts' || rebase?.apply(bytes, { split: !part || split, previousMs })
        if (part && (continuous === false || split)) finish()
        if (!part) begin(bytes, segment, split && continuous === true)
        else add(bytes, segment.seconds, segment.keyframe)
        lastNew = now()
        if (part!.due || firstEntryPending()) {
          await part!.flush()
          deps.progress({ path: part!.path, bytes: part!.taken, ms: partMs })
        }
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

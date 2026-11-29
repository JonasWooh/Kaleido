import type { StreamInfo, VideoDecoders } from '../shared/player'
import { DEFAULT_PLAYING_LIMIT, NO_EXTRA_DECODERS, STREAM_SCHEME, validDecoders } from '../shared/player'
import type { StreamSource } from './bili/stream'
import { isPlaylistType, readPlaylist, rewritePlaylist } from './hls-playlist'
import { withFlvPrefix } from './stream-readiness'

/** Signed CDN addresses stay valid much longer; a short cache only avoids a second lookup right after `info`. */
const CACHE_MS = 60_000
/** Default only; user-selected limits apply to new rooms without evicting an existing stream. */
export const MAX_STREAMS = DEFAULT_PLAYING_LIMIT
const CONNECT_TIMEOUT_MS = 10_000
const STAGGER_MS = 250
/** Slow hosts are waited for, but not forever: past this the request fails and the player's normal retries take over. */
const READY_TIMEOUT_MS = 30_000
/** HLS addresses remembered per player. A live playlist lists the last few seconds, so old ones are never asked for. */
const MEDIA_IDS = 256
/**
 * Once an HLS session has a host that answers, its next requests (a playlist reload every second, a segment each) wait
 * this long before asking another host too. Bilibili's hosts take 250–350 ms to answer a playlist, so the start-up
 * stagger would ask both hosts for nearly every request (seen 2026-11-28).
 */
const HLS_STAGGER_MS = 1000
const PLAYLIST_HEADERS = { 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' }
const SINGLE_RANGE = /^bytes=(?:\d+-\d*|-\d+)$/

interface Deps {
  playInfo: (roomId: number, qn: number, decoders: VideoDecoders) => Promise<StreamSource>
  fetch: (url: string, init: RequestInit) => Promise<Response>
  canPlay?: (roomId: number, owner: string) => boolean
  maxStreams?: () => number | null
  userAgent: string
  now?: () => number
  /** How long to wait for a CDN host's response headers before giving up on it. */
  connectTimeoutMs?: number
  /** How long a host may stay silent before the next one is tried in parallel. */
  staggerMs?: number
  /** How long a whole request may go without any host delivering a valid start of the stream. */
  readyTimeoutMs?: number
  /** Internal comparison hook; production selects a host only after a valid FLV prefix. */
  readiness?: 'headers' | 'flv-prefix'
}

interface Active { owner: string; roomId: number; abort: AbortController; stopTimer?: ReturnType<typeof setTimeout> }

/**
 * One player's HLS stream. FLV is one long response; hls.js instead keeps asking for the playlist and for each segment.
 * The session holds the playback slot between those requests and ends the way an FLV stream does: another player takes
 * the room, the room stops, or the player's lease goes (`retainOwners`).
 */
interface HlsSession {
  entry: Active
  /** Cache key of the address it came from, dropped when every host fails (the address may have expired). */
  key: string
  /** The playlist on each CDN host; the host that answered last goes first. */
  bases: string[]
  /** Media sequence the player started at (see `rewritePlaylist`); unset until a playlist has been served. */
  first?: number
  /**
   * Proxy id → address as a playlist wrote it, with the playlist address it is relative to. Ids are keyed by path, not
   * host: every host lists the same segment names, and hls.js stops with "media sequence mismatch" when a reload served
   * by the other host gives a segment it already knows a new address (seen 2026-11-28).
   */
  media: Map<string, { uri: string; base: string }>
  ids: Map<string, string>
  next: number
}

/** Checks a host's response before it may win the race; throws to reject that host. */
type Ready = (response: Response, signal: AbortSignal) => Promise<Response>
/** The winning response, the address it was asked at, and where it ended up after redirects. */
interface Won { response: Response; url: string; final: string }

/**
 * Serves `kaleido-stream://live/<roomId>?qn=<qn>` by fetching the room's stream with the headers the CDN expects and
 * passing the bytes through. The renderer needs no CDN access in its CSP, has no CORS/Referer issues and never sees a
 * signed URL. Each request races the CDN hosts once (see `race`); the player decides whether to reconnect.
 *
 * HTTP-FLV comes back as one endless response. For HLS the same address returns the playlist, rewritten so that each
 * segment is `kaleido-stream://live/<roomId>/m/<id>?owner=…`, an id only this proxy can map back to a CDN address.
 */
export class StreamProxy {
  private readonly cache = new Map<string, { at: number; source: StreamSource }>()
  private readonly sourceEpochs = new Map<number, object>()
  private readonly roundSources = new Map<string, StreamSource>()
  private readonly hls = new Map<string, HlsSession>()
  private readonly active: Active[] = []
  private readonly now: () => number
  private readonly connectTimeoutMs: number
  private readonly staggerMs: number
  private readonly readyTimeoutMs: number
  /** What the page last said this computer decodes; the same for every window on it. */
  private decoders: VideoDecoders = NO_EXTRA_DECODERS

  constructor(private readonly deps: Deps) {
    this.now = deps.now ?? Date.now
    this.connectTimeoutMs = deps.connectTimeoutMs ?? CONNECT_TIMEOUT_MS
    this.staggerMs = deps.staggerMs ?? STAGGER_MS
    this.readyTimeoutMs = deps.readyTimeoutMs ?? READY_TIMEOUT_MS
  }

  async info(roomId: unknown, qn: unknown, decoders?: unknown): Promise<StreamInfo> {
    const room = checkRoom(roomId), quality = checkQn(qn)
    if (decoders !== undefined) this.decoders = validDecoders(decoders)
    const { urls: _urls, ...info } = await this.source(room, quality, true)
    return info
  }

  async handle(request: Request): Promise<Response> {
    let roomId: number, qn = 0, owner: string, media: string | undefined
    try {
      const url = new URL(request.url)
      if (url.protocol !== `${STREAM_SCHEME}:` || url.hostname !== 'live') throw new Error('bad url')
      const path = url.pathname.slice(1).split('/')
      roomId = checkRoom(Number(path[0]))
      owner = url.searchParams.get('owner') || ''
      if (path.length === 3 && path[1] === 'm' && /^\d{1,9}$/.test(path[2])) media = path[2]
      else if (path.length !== 1) throw new Error('bad path')
      else qn = checkQn(Number(url.searchParams.get('qn')))
      if (this.deps.canPlay && !this.deps.canPlay(roomId, owner)) return failure(409, '另一个窗口已接管播放')
    } catch { return failure(400, '无效的直播流地址') }
    if (request.signal.aborted) return failure(502, '直播流已停止')
    if (media !== undefined) return this.hlsMedia(request, roomId, owner, media)
    // hls.js reloads the playlist about once per segment; while its session lives it needs no new lookup.
    const open = this.hls.get(owner)
    if (open && open.entry.roomId === roomId && !open.entry.abort.signal.aborted) return this.hlsPlaylist(request, open)

    const epoch = this.sourceEpochs.get(roomId) ?? {}
    this.sourceEpochs.set(roomId, epoch)
    let source: StreamSource
    try { source = this.roundSources.get(owner) ?? await this.source(roomId, qn, false) }
    catch (err) { return failure(502, err instanceof Error ? err.message : String(err)) }

    if (request.signal.aborted) return failure(502, '直播流已停止')
    if (this.sourceEpochs.get(roomId) !== epoch) return failure(409, '直播流已刷新或停止')
    if (this.deps.canPlay && !this.deps.canPlay(roomId, owner!)) return failure(409, '播放已停止')
    if (this.roundSources.has(owner) && source.roomId !== roomId) return failure(409, '播放房间已改变')
    if (source.format === 'mp4' && owner) this.roundSources.set(owner, source)
    const rooms = new Set(this.active.filter(e => !e.abort.signal.aborted && (!this.deps.canPlay || this.deps.canPlay(e.roomId, e.owner))).map(e => e.roomId))
    const limit = this.deps.maxStreams ? this.deps.maxStreams() : MAX_STREAMS
    if (!rooms.has(roomId) && limit !== null && rooms.size >= limit) return failure(429, `已播放 ${rooms.size} 路，请先暂停一个房间或调整播放上限`)
    // Native MP4 playback (metadata and seek ranges) and hls.js (playlist and segments) make several requests under one lease.
    const shared = source.format === 'mp4' || source.format === 'hls'
    for (const previous of this.active.filter(e => e.roomId === roomId && (!shared || e.owner !== owner))) previous.abort.abort()
    const entry: Active = { owner: owner!, roomId, abort: new AbortController() }
    this.active.push(entry)
    if (source.format === 'hls') return this.hlsPlaylist(request, this.openHls(entry, source, this.key(roomId, qn)))
    const onRequestAbort = (): void => entry.abort.abort()
    const release = (): void => {
      clearTimeout(entry.stopTimer)
      request.signal.removeEventListener('abort', onRequestAbort)
      const index = this.active.indexOf(entry)
      if (index >= 0) this.active.splice(index, 1)
    }
    request.signal.addEventListener('abort', onRequestAbort, { once: true })

    const range = source.format === 'mp4' ? request.headers.get('range') : null
    if (range && !SINGLE_RANGE.test(range)) { release(); return failure(416, '无效的视频范围') }
    const ready: Ready = source.format === 'mp4' ? mp4Ready(range) : (res, signal) => this.deps.readiness === 'headers' ? Promise.resolve(res) : withFlvPrefix(res, signal)
    const res = (await this.race(source.urls, entry.abort.signal, ready, range))?.response
    if (res?.body) {
      const headers: Record<string, string> = { 'Content-Type': source.format === 'mp4' ? 'video/mp4' : 'video/x-flv', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' }
      if (source.format === 'mp4') for (const name of ['content-range', 'content-length', 'accept-ranges']) { const value = res.headers.get(name); if (value) headers[name] = value }
      if (source.format === 'mp4' && res.status === 206) headers['accept-ranges'] = 'bytes'
      return new Response(passThrough(res.body, entry.abort, release), { status: res.status, headers })
    }
    release()
    // Every host failed: the address may have expired, so the next attempt asks Bilibili again.
    if (!entry.abort.signal.aborted) this.cache.delete(this.key(roomId, qn))
    return failure(502, entry.abort.signal.aborted ? '直播流已停止' : '所有线路都连接失败，请稍后重试')
  }

  private openHls(entry: Active, source: StreamSource, key: string): HlsSession {
    const session: HlsSession = { entry, key, bases: [...source.urls], media: new Map(), ids: new Map(), next: 0 }
    this.hls.get(entry.owner)?.entry.abort.abort()
    this.hls.set(entry.owner, session)
    entry.abort.signal.addEventListener('abort', () => {
      clearTimeout(entry.stopTimer)
      const index = this.active.indexOf(entry)
      if (index >= 0) this.active.splice(index, 1)
      if (this.hls.get(entry.owner) === session) this.hls.delete(entry.owner)
    }, { once: true })
    return session
  }

  private async hlsPlaylist(request: Request, session: HlsSession): Promise<Response> {
    const { abort, release } = linked(session.entry.abort.signal, request.signal)
    try {
      const won = await this.race(session.bases, abort.signal, playlistReady, null, session.first === undefined ? this.staggerMs : this.hlsStaggerMs)
      if (!won) {
        const stopped = session.entry.abort.signal.aborted || request.signal.aborted
        if (!stopped) this.cache.delete(session.key)
        return failure(502, stopped ? '直播流已停止' : '所有线路都连接失败，请稍后重试')
      }
      session.bases = [won.url, ...session.bases.filter(base => base !== won.url)]
      const rewritten = rewritePlaylist(await won.response.text(), uri => this.mediaUrl(session, uri, won.final),
        session.first === undefined ? { start: true } : { floor: session.first })
      session.first ??= rewritten.first
      return new Response(rewritten.text, { status: 200, headers: PLAYLIST_HEADERS })
    } finally { release() }
  }

  /** A segment, the init segment (`#EXT-X-MAP`) or, behind a multivariant playlist, a media playlist. */
  private async hlsMedia(request: Request, roomId: number, owner: string, id: string): Promise<Response> {
    const session = this.hls.get(owner)
    const item = session && session.entry.roomId === roomId && !session.entry.abort.signal.aborted ? session.media.get(id) : undefined
    if (!session || !item) return failure(409, '直播流已刷新或停止')
    const range = request.headers.get('range')
    if (range && !SINGLE_RANGE.test(range)) return failure(416, '无效的视频范围')
    const { abort, release } = linked(session.entry.abort.signal, request.signal)
    // Bilibili's segment names are relative and every host serves them, so another host can stand in for a failing one.
    const urls = [...new Set([item.base, ...session.bases].flatMap(base => resolveMedia(item.uri, base)))]
    const won = await this.race(urls, abort.signal, mediaReady(range), range, this.hlsStaggerMs)
    if (!won?.response.body) {
      release()
      return failure(502, abort.signal.aborted ? '直播流已停止' : '直播分段读取失败')
    }
    if (isPlaylistType(won.response.headers.get('content-type'))) {
      const text = await won.response.text()
      release()
      return new Response(rewritePlaylist(text, uri => this.mediaUrl(session, uri, won.final)).text, { status: 200, headers: PLAYLIST_HEADERS })
    }
    const headers = new Headers({
      'Content-Type': won.response.headers.get('content-type') || 'video/mp4', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*',
    })
    if (range) {
      for (const name of ['content-range', 'content-length']) {
        const value = won.response.headers.get(name)
        if (value) headers.set(name, value)
      }
      headers.set('Accept-Ranges', 'bytes')
      headers.set('Access-Control-Expose-Headers', 'Content-Range, Accept-Ranges')
    }
    return new Response(passThrough(won.response.body, abort, release), { status: won.response.status, headers })
  }

  private mediaUrl(session: HlsSession, uri: string, base: string): string {
    const { roomId, owner } = session.entry
    const key = mediaKey(uri, base)
    if (key === undefined) return `${STREAM_SCHEME}://live/${roomId}/m/invalid`
    let id = session.ids.get(key)
    // Listed again: move to the newest end, so only addresses no playlist lists any more are forgotten (the init segment
    // is listed in every playlist and must keep its id for the whole stream).
    const known = id === undefined ? undefined : session.media.get(id)
    if (id !== undefined && known) { session.media.delete(id); session.media.set(id, known) }
    else {
      id = String(session.next++)
      session.ids.set(key, id)
      session.media.set(id, { uri, base })
      if (session.media.size > MEDIA_IDS) {
        const [oldest, old] = session.media.entries().next().value!
        session.media.delete(oldest)
        session.ids.delete(mediaKey(old.uri, old.base)!)
      }
    }
    return `${STREAM_SCHEME}://live/${roomId}/m/${id}?owner=${encodeURIComponent(owner)}`
  }

  private get hlsStaggerMs(): number { return Math.max(this.staggerMs, HLS_STAGGER_MS) }

  private key(roomId: number, qn: number): string {
    return `${roomId}:${qn}:${this.decoders.hevc ? 'h' : ''}${this.decoders.av1 ? 'a' : ''}`
  }

  retainOwners(owners: string[]): void {
    for (const owner of this.roundSources.keys()) if (!owners.includes(owner)) this.roundSources.delete(owner)
    // Give the renderer's lease notification time to pause/destroy its loader before the safety cutoff.
    // An immediate proxy abort races the loader's pending read, turning normal disposal into Early-EOF.
    for (const entry of this.active) if (!owners.includes(entry.owner) && !entry.stopTimer) {
      entry.stopTimer = setTimeout(() => entry.abort.abort(), 100)
    }
  }

  /** Stops every stream of a room, e.g. when its column closes. */
  stop(roomId: number, allowDetach = false): void {
    for (const [owner, source] of this.roundSources) if (source.roomId === roomId) this.roundSources.delete(owner)
    for (const entry of this.active.filter((e) => e.roomId === roomId)) {
      if (allowDetach) entry.stopTimer ??= setTimeout(() => entry.abort.abort(), 100)
      else entry.abort.abort()
    }
    for (const key of [...this.cache.keys()]) if (key.startsWith(`${roomId}:`)) this.cache.delete(key)
    this.sourceEpochs.delete(roomId)
  }

  /** Login changes which qualities are offered. */
  reset(): void { this.cache.clear(); this.sourceEpochs.clear() }

  dispose(): void {
    for (const entry of this.active.splice(0)) { clearTimeout(entry.stopTimer); entry.abort.abort() }
    this.cache.clear()
    this.sourceEpochs.clear()
    this.roundSources.clear()
    this.hls.clear()
  }

  get streams(): number { return this.active.length }

  /**
   * Staggered race over the CDN hosts ("happy eyeballs"): the next host starts when the current one fails or is not
   * ready (`ready`: a valid FLV prefix, a whole playlist…) within `staggerMs`, and the first ready host wins; the rest are
   * cancelled. A slow first host then costs ~staggerMs at start-up instead of the whole connect timeout.
   *
   * Each attempt has its own connect timeout, cleared once headers arrive: the fetch signal also governs the body, so a
   * timeout left running would cut a healthy live stream (it once did, every 10 s).
   */
  private race(urls: readonly string[], stopped: AbortSignal, ready: Ready, range: string | null = null, staggerMs = this.staggerMs): Promise<Won | undefined> {
    return new Promise((resolve) => {
      const attempts: AbortController[] = []
      let next = 0
      let pending = 0
      let done = false
      let stagger: ReturnType<typeof setTimeout> | undefined
      let deadline: ReturnType<typeof setTimeout> | undefined
      const finish = (won: Won | undefined, winner?: AbortController): void => {
        if (done) return
        done = true
        clearTimeout(stagger)
        clearTimeout(deadline)
        stopped.removeEventListener('abort', onStop)
        for (const attempt of attempts) if (attempt !== winner) attempt.abort()
        // The winner's connection still ends with the stream: passThrough cancels its body on `stopped`.
        if (winner) stopped.addEventListener('abort', () => winner.abort(), { once: true })
        resolve(won)
      }
      const onStop = (): void => finish(undefined)
      const failed = (): void => {
        pending--
        if (done) return
        if (next < urls.length) launch()
        else if (pending === 0) finish(undefined)
      }
      const launch = (): void => {
        if (done || next >= urls.length) return
        const url = urls[next++]
        const attempt = new AbortController()
        attempts.push(attempt)
        pending++
        clearTimeout(stagger)
        if (next < urls.length) stagger = setTimeout(launch, staggerMs)
        const connect = setTimeout(() => attempt.abort(), this.connectTimeoutMs)
        this.deps.fetch(url, { signal: attempt.signal, headers: {
          'User-Agent': this.deps.userAgent, Referer: 'https://live.bilibili.com/', Origin: 'https://live.bilibili.com', Accept: '*/*', ...(range ? { Range: range } : {}) } })
          .then(async (res) => {
            clearTimeout(connect)
            if (done || !res.ok || !res.body) { void res.body?.cancel().catch(() => {}); failed(); return }
            const response = await ready(res, attempt.signal)
            if (done) { void response.body?.cancel().catch(() => {}); failed(); return }
            finish({ response, url, final: res.url || url }, attempt)
          }).catch(() => { clearTimeout(connect); attempt.abort(); failed() })
      }
      if (stopped.aborted) { resolve(undefined); return }
      stopped.addEventListener('abort', onStop, { once: true })
      deadline = setTimeout(() => finish(undefined), this.readyTimeoutMs)
      launch()
    })
  }

  private async source(roomId: number, qn: number, fresh: boolean): Promise<StreamSource> {
    const key = this.key(roomId, qn)
    const hit = this.cache.get(key)
    // Each round-play reconnect asks for the current item/position; subsequent range requests reuse that item.
    if (hit && this.now() - hit.at < CACHE_MS && (!fresh || hit.source.format !== 'mp4')) return hit.source
    const epoch = this.sourceEpochs.get(roomId) ?? {}
    this.sourceEpochs.set(roomId, epoch)
    const source = await this.deps.playInfo(roomId, qn, this.decoders)
    // A room refresh/close or login reset must not let an older lookup refill the cleared cache.
    if (this.sourceEpochs.get(roomId) === epoch) this.cache.set(key, { at: this.now(), source })
    return source
  }
}

/** A round-play MP4 host must send media (not an error page) and, for a range, exactly the bytes asked for. */
const mp4Ready = (range: string | null): Ready => async (res) => {
  if (/(?:text\/|application\/json)/i.test(res.headers.get('content-type') ?? '') || (range && !validRangeResponse(range, res))) {
    void res.body?.cancel().catch(() => {})
    throw new Error('Not the requested media')
  }
  return res
}
/** A playlist wins only once it has arrived whole and is one. */
const playlistReady: Ready = async (res, signal) => new Response(await readPlaylist(res, signal), { headers: { 'Content-Type': PLAYLIST_HEADERS['Content-Type'] } })
const mediaReady = (range: string | null): Ready => async (res, signal) => {
  const type = res.headers.get('content-type')
  if (range && (isPlaylistType(type) || !validRangeResponse(range, res, true))) {
    void res.body?.cancel().catch(() => {})
    throw new Error('Not the requested segment range')
  }
  if (isPlaylistType(type)) return playlistReady(res, signal)
  if (/(?:text\/html|application\/json)/i.test(type ?? '')) { void res.body?.cancel().catch(() => {}); throw new Error('Not media') }
  return res
}
/** Path and query of a playlist address: the same segment on every host. */
function mediaKey(uri: string, base: string): string | undefined {
  try { const url = new URL(uri, base); return url.pathname + url.search } catch { return undefined }
}
/** A segment address from a playlist, resolved against one host's playlist; plain http only behind an http playlist (tests). */
function resolveMedia(uri: string, base: string): string[] {
  try {
    const url = new URL(uri, base)
    return url.protocol === 'https:' || (url.protocol === 'http:' && new URL(base).protocol === 'http:') ? [url.href] : []
  } catch { return [] }
}
/** An abort that follows every parent; `release` stops following them. */
function linked(...parents: AbortSignal[]): { abort: AbortController; release: () => void } {
  const abort = new AbortController()
  const onAbort = (): void => abort.abort()
  for (const parent of parents) {
    if (parent.aborted) abort.abort()
    else parent.addEventListener('abort', onAbort, { once: true })
  }
  return { abort, release: () => { for (const parent of parents) parent.removeEventListener('abort', onAbort) } }
}

function validRangeResponse(range: string, response: Response, exact = false): boolean {
  const request = /^bytes=(\d*)-(\d*)$/.exec(range), content = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('content-range') ?? '')
  if (response.status !== 206 || !request || !content) return false
  const [start, end, size] = content.slice(1).map(Number)
  if (![start, end, size].every(Number.isSafeInteger) || start < 0 || end < start || end >= size) return false
  if (exact) {
    const last = request[1] && request[2] ? Math.min(Number(request[2]), size - 1) : size - 1
    const length = response.headers.get('content-length')
    if (end !== last || (length !== null && Number(length) !== end - start + 1)) return false
  }
  return request[1] ? start === Number(request[1]) && (!request[2] || end <= Number(request[2])) : start === Math.max(0, size - Number(request[2]))
}

function checkRoom(value: unknown): number {
  if (!Number.isSafeInteger(value) || (value as number) <= 0) throw new Error('无效的房间号')
  return value as number
}
function checkQn(value: unknown): number {
  if (!Number.isSafeInteger(value) || (value as number) <= 0 || (value as number) > 100_000) throw new Error('无效的清晰度')
  return value as number
}

function failure(status: number, message: string): Response {
  return new Response(message, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Access-Control-Allow-Origin': '*' } })
}

/** Forwards the upstream body; cancelling it (the player stopped) or `abort` (room closed) ends the upstream request. */
function passThrough(body: ReadableStream<Uint8Array>, abort: AbortController, release: () => void): ReadableStream<Uint8Array> {
  const reader = body.getReader()
  let done = false
  const finish = (): void => { if (!done) { done = true; release() } }
  const onAbort = (): void => { void reader.cancel().catch(() => {}); finish() }
  if (abort.signal.aborted) onAbort()
  else abort.signal.addEventListener('abort', onAbort, { once: true })
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const chunk = await reader.read()
        if (chunk.done) { finish(); controller.close() }
        else controller.enqueue(chunk.value)
      } catch (err) { finish(); controller.error(err) }
    },
    cancel() { abort.abort(); finish() },
  })
}

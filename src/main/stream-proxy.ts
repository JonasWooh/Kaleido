import type { StreamInfo } from '../shared/player'
import { DEFAULT_PLAYING_LIMIT, STREAM_SCHEME } from '../shared/player'
import type { StreamSource } from './bili/stream'
import { withFlvPrefix } from './stream-readiness'

/** Signed CDN addresses stay valid much longer; a short cache only avoids a second lookup right after `info`. */
const CACHE_MS = 60_000
/** Default only; user-selected limits apply to new rooms without evicting an existing stream. */
export const MAX_STREAMS = DEFAULT_PLAYING_LIMIT
const CONNECT_TIMEOUT_MS = 10_000
const STAGGER_MS = 250
/** Slow hosts are waited for, but not forever: past this the request fails and the player's normal retries take over. */
const READY_TIMEOUT_MS = 30_000

interface Deps {
  playInfo: (roomId: number, qn: number) => Promise<StreamSource>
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
 * Serves `laplace-stream://live/<roomId>?qn=<qn>` by fetching the room's HTTP-FLV stream with the headers the CDN
 * expects and passing the bytes through. The renderer needs no CDN access in its CSP, has no CORS/Referer issues and
 * never sees the signed URL. Each request races the CDN hosts once (see `race`); the player decides whether to reconnect.
 */
export class StreamProxy {
  private readonly cache = new Map<string, { at: number; source: StreamSource }>()
  private readonly sourceEpochs = new Map<number, object>()
  private readonly roundSources = new Map<string, StreamSource>()
  private readonly active: Active[] = []
  private readonly now: () => number
  private readonly connectTimeoutMs: number
  private readonly staggerMs: number
  private readonly readyTimeoutMs: number

  constructor(private readonly deps: Deps) {
    this.now = deps.now ?? Date.now
    this.connectTimeoutMs = deps.connectTimeoutMs ?? CONNECT_TIMEOUT_MS
    this.staggerMs = deps.staggerMs ?? STAGGER_MS
    this.readyTimeoutMs = deps.readyTimeoutMs ?? READY_TIMEOUT_MS
  }

  async info(roomId: unknown, qn: unknown): Promise<StreamInfo> {
    const { urls: _urls, ...info } = await this.source(checkRoom(roomId), checkQn(qn), true)
    return info
  }

  async handle(request: Request): Promise<Response> {
    let roomId: number, qn: number, owner: string
    try {
      const url = new URL(request.url)
      if (url.protocol !== `${STREAM_SCHEME}:` || url.hostname !== 'live') throw new Error('bad url')
      roomId = checkRoom(Number(url.pathname.slice(1)))
      qn = checkQn(Number(url.searchParams.get('qn')))
      owner = url.searchParams.get('owner') || ''
      if (this.deps.canPlay && !this.deps.canPlay(roomId, owner)) return failure(409, '另一个窗口已接管播放')
    } catch { return failure(400, '无效的直播流地址') }
    if (request.signal.aborted) return failure(502, '直播流已停止')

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
    // Native MP4 playback may read metadata and seek ranges concurrently under the same lease.
    for (const previous of this.active.filter(e => e.roomId === roomId && (source.format !== 'mp4' || e.owner !== owner))) previous.abort.abort()
    const entry: Active = { owner: owner!, roomId, abort: new AbortController() }
    this.active.push(entry)
    const onRequestAbort = (): void => entry.abort.abort()
    const release = (): void => {
      clearTimeout(entry.stopTimer)
      request.signal.removeEventListener('abort', onRequestAbort)
      const index = this.active.indexOf(entry)
      if (index >= 0) this.active.splice(index, 1)
    }
    request.signal.addEventListener('abort', onRequestAbort, { once: true })

    const range = source.format === 'mp4' ? request.headers.get('range') : null
    if (range && !/^bytes=(?:\d+-\d*|-\d+)$/.test(range)) { release(); return failure(416, '无效的视频范围') }
    const res = await this.race(source.urls, entry.abort.signal, source.format === 'mp4', range)
    if (res?.body) {
      const headers: Record<string, string> = { 'Content-Type': source.format === 'mp4' ? 'video/mp4' : 'video/x-flv', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' }
      if (source.format === 'mp4') for (const name of ['content-range', 'content-length', 'accept-ranges']) { const value = res.headers.get(name); if (value) headers[name] = value }
      if (source.format === 'mp4' && res.status === 206) headers['accept-ranges'] = 'bytes'
      return new Response(passThrough(res.body, entry.abort, release), { status: res.status, headers })
    }
    release()
    // Every host failed: the address may have expired, so the next attempt asks Bilibili again.
    if (!entry.abort.signal.aborted) this.cache.delete(`${roomId}:${qn}`)
    return failure(502, entry.abort.signal.aborted ? '直播流已停止' : '所有线路都连接失败，请稍后重试')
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
  }

  get streams(): number { return this.active.length }

  /**
   * Staggered race over the CDN hosts ("happy eyeballs"): the next host starts when the current one fails or has not
   * delivered a valid FLV prefix within `staggerMs`, and the first ready host wins; the rest are cancelled. A slow first host then
   * costs ~staggerMs at start-up instead of the whole connect timeout.
   *
   * Each attempt has its own connect timeout, cleared once headers arrive: the fetch signal also governs the body, so a
   * timeout left running would cut a healthy live stream (it once did, every 10 s).
   */
  private race(urls: readonly string[], stopped: AbortSignal, mp4 = false, range: string | null = null): Promise<Response | undefined> {
    return new Promise((resolve) => {
      const attempts: AbortController[] = []
      let next = 0
      let pending = 0
      let done = false
      let stagger: ReturnType<typeof setTimeout> | undefined
      let deadline: ReturnType<typeof setTimeout> | undefined
      const finish = (res: Response | undefined, winner?: AbortController): void => {
        if (done) return
        done = true
        clearTimeout(stagger)
        clearTimeout(deadline)
        stopped.removeEventListener('abort', onStop)
        for (const attempt of attempts) if (attempt !== winner) attempt.abort()
        // The winner's connection still ends with the stream: passThrough cancels its body on `stopped`.
        if (winner) stopped.addEventListener('abort', () => winner.abort(), { once: true })
        resolve(res)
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
        if (next < urls.length) stagger = setTimeout(launch, this.staggerMs)
        const connect = setTimeout(() => attempt.abort(), this.connectTimeoutMs)
        this.deps.fetch(url, { signal: attempt.signal, headers: {
          'User-Agent': this.deps.userAgent, Referer: 'https://live.bilibili.com/', Origin: 'https://live.bilibili.com', Accept: '*/*', ...(range ? { Range: range } : {}) } })
          .then(async (res) => {
            clearTimeout(connect)
            if (done || !res.ok || !res.body) { void res.body?.cancel().catch(() => {}); failed(); return }
            if (mp4 && (/(?:text\/|application\/json)/i.test(res.headers.get('content-type') ?? '') || (range && !validRangeResponse(range, res)))) { void res.body.cancel().catch(() => {}); failed(); return }
            const ready = mp4 || this.deps.readiness === 'headers' ? res : await withFlvPrefix(res, attempt.signal)
            if (done) { void ready.body?.cancel().catch(() => {}); failed(); return }
            finish(ready, attempt)
          }).catch(() => { clearTimeout(connect); attempt.abort(); failed() })
      }
      if (stopped.aborted) { resolve(undefined); return }
      stopped.addEventListener('abort', onStop, { once: true })
      deadline = setTimeout(() => finish(undefined), this.readyTimeoutMs)
      launch()
    })
  }

  private async source(roomId: number, qn: number, fresh: boolean): Promise<StreamSource> {
    const key = `${roomId}:${qn}`
    const hit = this.cache.get(key)
    // Each round-play reconnect asks for the current item/position; subsequent range requests reuse that item.
    if (hit && this.now() - hit.at < CACHE_MS && (!fresh || hit.source.format !== 'mp4')) return hit.source
    const epoch = this.sourceEpochs.get(roomId) ?? {}
    this.sourceEpochs.set(roomId, epoch)
    const source = await this.deps.playInfo(roomId, qn)
    // A room refresh/close or login reset must not let an older lookup refill the cleared cache.
    if (this.sourceEpochs.get(roomId) === epoch) this.cache.set(key, { at: this.now(), source })
    return source
  }
}

function validRangeResponse(range: string, response: Response): boolean {
  const request = /^bytes=(\d*)-(\d*)$/.exec(range), content = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('content-range') ?? '')
  if (response.status !== 206 || !request || !content) return false
  const [start, end, size] = content.slice(1).map(Number)
  if (![start, end, size].every(Number.isSafeInteger) || start < 0 || end < start || end >= size) return false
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

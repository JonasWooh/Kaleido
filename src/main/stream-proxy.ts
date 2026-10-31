import type { StreamInfo } from '../shared/player'
import { STREAM_SCHEME } from '../shared/player'
import type { StreamSource } from './bili/stream'

/** Signed CDN addresses stay valid much longer; a short cache only avoids a second lookup right after `info`. */
const CACHE_MS = 60_000
/** Each stream is several Mbit/s; the oldest is cut when more are open (the UI plays one at a time by default). */
export const MAX_STREAMS = 3
const CONNECT_TIMEOUT_MS = 10_000
const STAGGER_MS = 250

interface Deps {
  playInfo: (roomId: number, qn: number) => Promise<StreamSource>
  fetch: (url: string, init: RequestInit) => Promise<Response>
  userAgent: string
  now?: () => number
  /** How long to wait for a CDN host's response headers before giving up on it. */
  connectTimeoutMs?: number
  /** How long a host may stay silent before the next one is tried in parallel. */
  staggerMs?: number
}

interface Active { roomId: number; abort: AbortController }

/**
 * Serves `laplace-stream://live/<roomId>?qn=<qn>` by fetching the room's HTTP-FLV stream with the headers the CDN
 * expects and passing the bytes through. The renderer needs no CDN access in its CSP, has no CORS/Referer issues and
 * never sees the signed URL. Each request races the CDN hosts once (see `race`); the player decides whether to reconnect.
 */
export class StreamProxy {
  private readonly cache = new Map<string, { at: number; source: StreamSource }>()
  private readonly active: Active[] = []
  private readonly now: () => number
  private readonly connectTimeoutMs: number
  private readonly staggerMs: number

  constructor(private readonly deps: Deps) {
    this.now = deps.now ?? Date.now
    this.connectTimeoutMs = deps.connectTimeoutMs ?? CONNECT_TIMEOUT_MS
    this.staggerMs = deps.staggerMs ?? STAGGER_MS
  }

  async info(roomId: unknown, qn: unknown): Promise<StreamInfo> {
    const { urls: _urls, ...info } = await this.source(checkRoom(roomId), checkQn(qn), false)
    return info
  }

  async handle(request: Request): Promise<Response> {
    let roomId: number, qn: number
    try {
      const url = new URL(request.url)
      if (url.protocol !== `${STREAM_SCHEME}:` || url.hostname !== 'live') throw new Error('bad url')
      roomId = checkRoom(Number(url.pathname.slice(1)))
      qn = checkQn(Number(url.searchParams.get('qn')))
    } catch { return failure(400, '无效的直播流地址') }

    let source: StreamSource
    try { source = await this.source(roomId, qn, false) }
    catch (err) { return failure(502, err instanceof Error ? err.message : String(err)) }

    const entry: Active = { roomId, abort: new AbortController() }
    this.active.push(entry)
    while (this.active.length > MAX_STREAMS) this.active.shift()!.abort.abort()
    const release = (): void => {
      const index = this.active.indexOf(entry)
      if (index >= 0) this.active.splice(index, 1)
    }
    request.signal?.addEventListener('abort', () => entry.abort.abort(), { once: true })

    const res = await this.race(source.urls, entry.abort.signal)
    if (res?.body) {
      return new Response(passThrough(res.body, entry.abort, release), { status: 200, headers: {
        'Content-Type': 'video/x-flv', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' } })
    }
    release()
    // Every host failed: the address may have expired, so the next attempt asks Bilibili again.
    this.cache.delete(`${roomId}:${qn}`)
    return failure(502, entry.abort.signal.aborted ? '直播流已停止' : '所有线路都连接失败，请稍后重试')
  }

  /** Stops every stream of a room, e.g. when its column closes. */
  stop(roomId: number): void {
    for (const entry of this.active.filter((e) => e.roomId === roomId)) entry.abort.abort()
    for (const key of [...this.cache.keys()]) if (key.startsWith(`${roomId}:`)) this.cache.delete(key)
  }

  /** Login changes which qualities are offered. */
  reset(): void { this.cache.clear() }

  dispose(): void {
    for (const entry of this.active.splice(0)) entry.abort.abort()
    this.cache.clear()
  }

  get streams(): number { return this.active.length }

  /**
   * Staggered race over the CDN hosts ("happy eyeballs"): the next host starts when the current one fails or has not
   * answered within `staggerMs`, and the first to deliver headers wins; the rest are cancelled. A slow first host then
   * costs ~staggerMs at start-up instead of the whole connect timeout.
   *
   * Each attempt has its own connect timeout, cleared once headers arrive: the fetch signal also governs the body, so a
   * timeout left running would cut a healthy live stream (it once did, every 10 s).
   */
  private race(urls: readonly string[], stopped: AbortSignal): Promise<Response | undefined> {
    return new Promise((resolve) => {
      const attempts: AbortController[] = []
      let next = 0
      let pending = 0
      let done = false
      let stagger: ReturnType<typeof setTimeout> | undefined
      const finish = (res: Response | undefined, winner?: AbortController): void => {
        if (done) return
        done = true
        clearTimeout(stagger)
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
          'User-Agent': this.deps.userAgent, Referer: 'https://live.bilibili.com/', Origin: 'https://live.bilibili.com', Accept: '*/*' } })
          .then((res) => {
            clearTimeout(connect)
            if (done || !res.ok || !res.body) { void res.body?.cancel().catch(() => {}); failed(); return }
            finish(res, attempt)
          }, () => { clearTimeout(connect); failed() })
      }
      if (stopped.aborted) { resolve(undefined); return }
      stopped.addEventListener('abort', onStop, { once: true })
      launch()
    })
  }

  private async source(roomId: number, qn: number, fresh: boolean): Promise<StreamSource> {
    const key = `${roomId}:${qn}`
    const hit = this.cache.get(key)
    if (!fresh && hit && this.now() - hit.at < CACHE_MS) return hit.source
    const source = await this.deps.playInfo(roomId, qn)
    this.cache.set(key, { at: this.now(), source })
    return source
  }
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

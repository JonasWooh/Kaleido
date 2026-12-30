import type { StreamAttemptOptions, StreamDiagnostics, StreamDiagnosticEvent, StreamInfoResult, VideoDecoders } from '../shared/player'
import { DEFAULT_PLAYING_LIMIT, EXPIRED_STREAM_STATUS, NO_EXTRA_DECODERS, NO_PICTURE_STATUS, STREAM_SCHEME, validDecoders } from '../shared/player'
import { EmptyLiveStreamError, StreamUnplayableError, type StreamSource } from './bili/stream'
import { isPlaylistType, readPlaylist, rewritePlaylist } from './hls-playlist'
import { SharedFlv } from './shared-flv'
import { SharedSegments } from './shared-segments'
import { stitchLive } from './live-stitch'
import type { LiveTap } from './live-tap'
import { PICTURELESS_MS, flvHasPicture, withFlvPrefix } from './stream-readiness'

/**
 * A playInfo provider can report a live room that has no stream list yet, or one with nothing to play (exported for
 * test fixtures, which load this module bundled on its own).
 */
export { EmptyLiveStreamError, StreamUnplayableError }
export { StreamOfflineError } from './bili/stream'

/** Signed CDN addresses stay valid much longer; a short cache only avoids a second lookup right after `info`. */
const CACHE_MS = 60_000
/**
 * Past `CACHE_MS`, a live address still this far from the time it is signed until (`expires`) is answered at once and
 * looked up anew behind it (2026-12-17): the start does not wait for the lookup (0.28–0.52 s measured). The new one is
 * then what the stream request uses, and an address that fails is asked for again within the same request.
 */
const SIGNED_MARGIN_MS = 120_000
/** An HLS session whose hosts all fail asks for a new address at most this often; between, hls.js and the player retry. */
const HLS_REFRESH_MS = 30_000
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
  /**
   * Production sets this: a stream request is served only after `info(owner)` prepared it. Unit tests leave it off to
   * request a stream on its own, which is then looked up with no extra decoders.
   */
  requirePrepared?: boolean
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
  /**
   * 回到最新: the room's recording connection, while one is open (live-tap.ts). A live FLV start of the same stream is
   * answered from it at once, and goes over to the player's own connection behind it (live-stitch.ts).
   */
  liveTap?: (roomId: number) => LiveTap | undefined
}

export interface ReplayFeed {
  source: StreamSource
  flv?: SharedFlv
  media?: SharedSegments
  release: () => void
}

interface Active { source?: StreamSource; flv?: SharedFlv; owner: string; roomId: number; abort: AbortController; stopTimer?: ReturnType<typeof setTimeout> }
interface Prepared {
  roomId: number
  qn: number
  key: string
  source: StreamSource
  cacheSource: StreamSource
  deferLast: boolean
  /** The player decodes a picture (not 仅听声音). */
  picture: boolean
  /** The player was told this stream is sound alone, and plays it as that. */
  soundOnly: boolean
  /** Names the stream in `pictureless`. */
  pictureKey: string
  /** The decoders the player told `info` of: a lookup made for this start again uses them, and their cache entry. */
  profile: VideoDecoders
  /** 换线路 asked to keep off this host: a connection of the player's own is wanted, not the recording's. */
  avoidHost?: string
  /**
   * `source` is an address older than the cache keeps, answered at once while a new one is looked up (`source`'s
   * `staleOk`): the stream request takes the new one if it has come, and asks again once if the old one fails.
   */
  reused?: boolean
}
interface Diagnostic extends StreamDiagnostics { requestedHost?: string; avoidHost?: string; previousHost?: string }
const hostname = (value: string): string => new URL(value).hostname
/** 换线路: `urls` with the host to keep off moved last (one address of it), or undefined when there is no other host first. */
function deferHost(urls: readonly string[], avoid: string | undefined): string[] | undefined {
  if (!avoid) return undefined
  const hosts = new Set(urls.map(hostname))
  if (hosts.size < 2 || !hosts.has(avoid)) return undefined
  return [...urls.filter(url => hostname(url) !== avoid), ...urls.filter(url => hostname(url) === avoid).slice(0, 1)]
}
const EVENT_LIMIT = 24
const ALTERNATE_LEAD_MS = 1500

/**
 * One player's HLS stream. FLV is one long response; hls.js instead keeps asking for the playlist and for each segment.
 * The session holds the playback slot between those requests and ends the way an FLV stream does: another player takes
 * the room, the room stops, or the player's lease goes (`retainOwners`).
 */
interface HlsSession {
  cacheSource: StreamSource
  deferLast: boolean
  entry: Active
  /** Cache key of the address it came from, dropped when every host fails (the address may have expired). */
  key: string
  /** What a new address is looked up with, and which of its streams is this one, when every host fails (`refreshHls`). */
  qn: number
  profile: VideoDecoders
  /** The quality the site gave (it may differ from `qn`): a new address of another quality is another rendition. */
  delivered: number
  codec?: StreamSource['codec']
  container?: StreamSource['container']
  /** The host 换线路 keeps off, put last again in a new address before the first playlist. */
  avoidHost?: string
  /** When this session last asked for a new address. */
  refreshedAt?: number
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
function signedUntil(url: string): number | undefined {
  try {
    const values = new URL(url).searchParams.getAll('expires')
    if (values.length !== 1 || !/^\d+$/.test(values[0])) return undefined
    const ms = Number(values[0]) * 1000
    return Number.isSafeInteger(ms) && ms > 0 ? ms : undefined
  } catch { return undefined }
}

/** The short info cache cannot extend the lifetime of a signed FLV URL.
 * Keep the normal TTL when even one candidate could still be valid. */
function expiredSet(source: StreamSource, now: number): boolean {
  return source.liveStatus === 1 && source.format === undefined && source.urls.length > 0 &&
    source.urls.every(url => {
      const until = signedUntil(url)
      return until !== undefined && until <= now
    })
}

interface RaceOptions {
  range?: string | null
  staggerMs?: number
  deferLast?: boolean
  onForbidden?: (url: string) => void
}

interface Won { response: Response; url: string; final: string; take?: () => () => void }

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
  private replay?: ReplayFeed & { changed: () => void }

  canReplay(roomId: number): boolean {
    return this.active.some(e => e.roomId === roomId && !e.abort.signal.aborted && e.source?.liveStatus === 1 &&
      (e.flv?.active || this.hls.has(e.owner)))
  }

  /** Only an open video can opt in. No lookup, no separate FLV connection. */
  replayFeed(roomId: number, changed: () => void): ReplayFeed | undefined {
    const current = this.active.findLast(e => e.roomId === roomId && !e.abort.signal.aborted && e.source)
    const source = current?.source
    if (!current || !source || source.liveStatus !== 1 || this.replay) return
    const session = this.hls.get(current.owner)
    if (!current.flv?.active && !session) return
    const media = session && new SharedSegments((urls, signal) => this.race(urls, signal, mediaReady(null), { staggerMs: this.hlsStaggerMs }))
    const feed = this.replay = {
      source: session ? { ...source, urls: [...session.bases] } : source, flv: current.flv, media, changed,
      release: () => { if (this.replay === feed) this.replay = undefined; media?.close() },
    }
    return feed
  }
  private readonly now: () => number
  private readonly connectTimeoutMs: number
  private readonly staggerMs: number
  private readonly readyTimeoutMs: number
  private readonly prepared = new Map<string, Prepared>()
  private readonly diagnosticsByRoom = new Map<number, Diagnostic>()
  private diagnosticRevision = 0
  private readonly lookups = new Map<string, { epoch: object; promise: Promise<StreamSource> }>()
  private readonly emptyReports = new Map<number, { at: number; summary: string }>()
  /** FLV streams found to hold sound alone (`flvHasPicture`), by room, quality asked for and codec, with when. */
  private readonly pictureless = new Map<string, number>()

  constructor(private readonly deps: Deps) {
    this.now = deps.now ?? Date.now
    this.connectTimeoutMs = deps.connectTimeoutMs ?? CONNECT_TIMEOUT_MS
    this.staggerMs = deps.staggerMs ?? STAGGER_MS
    this.readyTimeoutMs = deps.readyTimeoutMs ?? READY_TIMEOUT_MS
  }

  async info(roomId: unknown, qn: unknown, decoders?: unknown, options?: StreamAttemptOptions): Promise<StreamInfoResult> {
    const room = checkRoom(roomId), quality = checkQn(qn)
    const profile = decoders === undefined ? NO_EXTRA_DECODERS : validDecoders(decoders)
    const key = this.key(room, quality, profile)
    const owner = options?.owner
    const codec = options?.codec ?? 'auto'
    if (owner) {
      const previous = this.diagnosticsByRoom.get(room)
      if (this.deps.canPlay && !this.deps.canPlay(room, owner)) throw new Error('播放已停止')
      this.diagnosticsByRoom.set(room, { revision: this.diagnosticRevision, source: owner, codec, codecs: [], canSwitchLine: false, firstFrame: false,
        events: previous?.events ?? [], previousHost: options?.avoidHost ? previous?.host : undefined })
      this.record(room, owner, 'selecting')
    }
    const epoch = this.sourceEpochs.get(room) ?? {}
    this.sourceEpochs.set(room, epoch)
    try {
      // An address older than the cache keeps stands in while a new one is looked up behind it: for 回到最新 from the
      // recording's connection, which needs no address to start, and for a live address still well inside its signature.
      const staleOk = owner && codec === 'auto' && !options?.avoidHost
        ? (stale: StreamSource) => this.tapFor(room, stale, undefined) !== undefined || this.signedAhead(stale) : undefined
      const { source: base, reused } = await this.pick(room, quality, true, profile, staleOk)
      let source = base
      if (codec !== 'auto' && base.codec !== codec && base.liveStatus === 1) {
        const candidate = base.alternatives?.find(item => item.codec === codec)
        if (!candidate) throw new Error('当前画质没有选定编码，请使用自动选择')
        source = { ...base, ...candidate, format: candidate.format, container: candidate.container }
      }
      // A picture is wanted and this quality's FLV is known to hold none: the same quality over HLS stands in for it
      // (the codec asked for, or any when none was). With no such stream the sound plays alone, and the player is told.
      const pictureKey = `${key}:${source.codec ?? ''}`
      let soundOnly = false
      if (owner && !options?.audioOnly && source.liveStatus === 1 && source.format === undefined && this.knownPictureless(pictureKey)) {
        const standIn = base.segmented?.find(item => item.codec === source.codec) ?? (codec === 'auto' ? base.segmented?.[0] : undefined)
        if (standIn) source = { ...source, ...standIn }
        else soundOnly = true
      }
      if (owner) {
        if (this.sourceEpochs.get(room) !== epoch || this.diagnosticsByRoom.get(room)?.source !== owner ||
          this.deps.canPlay && !this.deps.canPlay(room, owner)) throw new Error('直播流已刷新或停止')
        const hosts = new Set(source.urls.map(hostname))
        const avoid = options?.avoidHost
        const deferred = source.liveStatus === 1 ? deferHost(source.urls, avoid) : undefined
        const deferLast = deferred !== undefined
        if (deferred) source = { ...source, urls: deferred }
        this.prepared.set(owner, { roomId: room, qn: quality, key, source, cacheSource: base, deferLast, picture: !options?.audioOnly, soundOnly, pictureKey, profile,
          ...(avoid ? { avoidHost: avoid } : {}), ...(reused && source === base ? { reused: true } : {}) })
        const state = this.diagnosticsByRoom.get(room)!
        state.codecs = base.alternatives?.map(item => item.codec) ?? (base.codec ? [base.codec] : [])
        state.canSwitchLine = base.liveStatus === 1 && hosts.size > 1
        state.revision = ++this.diagnosticRevision
        if (deferLast) state.avoidHost = avoid
      }
      const { urls: _urls, alternatives: _alternatives, segmented: _segmented, ...info } = source
      return soundOnly ? { ...info, soundOnly: true } : info
    } catch (error) {
      if (error instanceof EmptyLiveStreamError) {
        if (owner) this.record(room, owner, 'empty-live')
        return 'empty-live'
      }
      if (owner) this.record(room, owner, 'unavailable')
      // Not retried by the player: told by its type, not its words.
      if (error instanceof StreamUnplayableError) return { stop: error.reason, message: error.message }
      throw error
    }
  }

  diagnostics(roomId: number): StreamDiagnostics | undefined
  diagnostics(roomId: number, knownRevision: number | undefined): StreamDiagnostics | null | undefined
  diagnostics(roomId: number, knownRevision?: number): StreamDiagnostics | null | undefined {
    const state = this.diagnosticsByRoom.get(roomId)
    if (!state) return undefined
    if (state.revision === knownRevision) return null
    const { requestedHost: _requested, avoidHost: _avoid, previousHost: _previous, ...data } = state
    return data
  }

  switchHost(roomId: number, source: string): string | undefined {
    const state = this.diagnosticsByRoom.get(roomId)
    return state?.source === source && state.canSwitchLine && state.firstFrame ? state.requestedHost : undefined
  }

  signal(roomId: number, owner: string, kind: 'first-frame' | 'media-error'): void {
    const state = this.diagnosticsByRoom.get(roomId)
    if (!state || state.source !== owner) return
    if (kind === 'first-frame') {
      if (state.firstFrame) return
      state.firstFrame = true
    }
    this.record(roomId, owner, kind)
  }

  private record(roomId: number, owner: string, kind: StreamDiagnosticEvent['kind']): void {
    const state = this.diagnosticsByRoom.get(roomId)
    if (!state || state.source !== owner || this.deps.canPlay && !this.deps.canPlay(roomId, owner)) return
    state.events = [...state.events.slice(-(EVENT_LIMIT - 1)), { at: this.now(), kind }]
    state.revision = ++this.diagnosticRevision
  }

  private noteRoute(entry: Active, won: Won, segment = false): void {
    const state = this.diagnosticsByRoom.get(entry.roomId)
    if (entry.abort.signal.aborted || !state || state.source !== entry.owner) return
    const host = hostname(won.final)
    if (segment) {
      if (state.segmentHost !== host) { state.segmentHost = host; state.revision = ++this.diagnosticRevision }
      return
    }
    const previous = state.host
    state.requestedHost = hostname(won.url)
    state.host = host
    if (state.lineChanged === undefined && state.avoidHost) {
      state.lineChanged = state.requestedHost !== state.avoidHost && (state.previousHost === undefined || state.previousHost !== host)
      if (previous === host) state.revision = ++this.diagnosticRevision
    }
    if (previous !== host) this.record(entry.roomId, entry.owner, 'connected')
  }

  private knownPictureless(pictureKey: string): boolean {
    const at = this.pictureless.get(pictureKey)
    if (at === undefined) return false
    if (this.now() - at < PICTURELESS_MS) return true
    this.pictureless.delete(pictureKey)
    return false
  }

  private forgetSource(key: string, source: StreamSource): void {
    if (this.cache.get(key)?.source === source) this.cache.delete(key)
  }

  /** A live address every host of which is signed until well past now (see `SIGNED_MARGIN_MS`). */
  private signedAhead(source: StreamSource): boolean {
    if (source.liveStatus !== 1 || source.format === 'mp4' || !source.urls.length) return false
    const cutoff = this.now() + SIGNED_MARGIN_MS
    return source.urls.every(url => {
      const until = signedUntil(url)
      return until !== undefined && until > cutoff
    })
  }

  /** `other` when it is the same live stream as `source` (format, quality and codec), with addresses to try. */
  private sameStream(source: StreamSource, other: StreamSource | undefined): StreamSource | undefined {
    return other && other.liveStatus === 1 && other.format === source.format && other.container === source.container &&
      other.qn === source.qn && other.codec === source.codec && other.urls.length ? other : undefined
  }

  /** 回到最新: the room's recording connection, when it carries the stream this player was given and has something to start from. */
  private tapFor(roomId: number, source: StreamSource, prepared: Prepared | undefined): LiveTap | undefined {
    // A live FLV only: an address kept from the room's round-play (or its HLS) is another stream whatever its quality.
    if (source.liveStatus !== 1 || source.format !== undefined) return undefined
    const tap = this.deps.liveTap?.(roomId)
    const picture = !prepared || (prepared.picture && !prepared.soundOnly)
    if (!tap || !tap.ready(this.now(), picture) || tap.qn !== source.qn || (tap.codec ?? '') !== (source.codec ?? '')) return undefined
    // A player that decodes a picture is not started from a recording of the sound alone.
    if (picture && !tap.picture) return undefined
    return tap
  }

  /**
   * The player's live FLV from the recording's connection, going over to a connection of its own (live-stitch.ts).
   * Undefined when the tap has nothing to start from after all: the caller starts the usual way.
   */
  private stitch(request: Request, entry: Active, tap: LiveTap, source: StreamSource, prepared: Prepared | undefined, key: string, profile: VideoDecoders, qn: number): ReadableStream<Uint8Array> | undefined {
    const { roomId, owner } = entry
    const picky = prepared ? prepared.picture && !prepared.soundOnly : true
    const ready: Ready = (res, signal) => this.deps.readiness === 'headers' ? Promise.resolve(res) : withFlvPrefix(res, signal, picky)
    // The recording's host first: it is at the same place in the stream, so the switch needs no wait.
    const order = (urls: readonly string[]): string[] => [...urls.filter(url => hostname(url) === tap.host), ...urls.filter(url => hostname(url) !== tap.host)]
    const sameStream = (other: StreamSource | undefined): StreamSource | undefined => this.sameStream(source, other)
    let won: Won | undefined
    const onRequestAbort = (): void => entry.abort.abort()
    const body = stitchLive({
      tap,
      stop: entry.abort.signal,
      release: () => {
        clearTimeout(entry.stopTimer)
        request.signal.removeEventListener('abort', onRequestAbort)
        const index = this.active.indexOf(entry)
        if (index >= 0) this.active.splice(index, 1)
      },
      connect: async signal => {
        // A newer address than the one the player was given, if `info` has looked one up behind it.
        const latest = sameStream(this.cache.get(key)?.source) ?? source
        won = await this.race(order(latest.urls), signal, ready)
        if (!won && !signal.aborted) {
          // The address may have run out while the picture was looked back into: asked for again, once.
          this.forgetSource(key, latest)
          const fresh = sameStream(await this.source(roomId, qn, false, profile).catch(() => undefined))
          if (fresh && !signal.aborted) won = await this.race(order(fresh.urls), signal, ready)
          if (fresh && !won && !signal.aborted) this.forgetSource(key, fresh)
        }
        if (!won?.response.body) { if (!signal.aborted) this.record(roomId, owner, 'failed'); return undefined }
        if (picky && flvHasPicture(won.response) === false) { void won.response.body.cancel().catch(() => {}); return undefined }
        return { body: won.response.body, host: hostname(won.final) }
      },
      switched: () => {
        if (won) this.noteRoute(entry, won)
        this.record(roomId, owner, 'own-connection')
      },
      stayed: () => this.record(roomId, owner, 'stay-on-recording'),
    })
    if (!body) return undefined
    request.signal.addEventListener('abort', onRequestAbort, { once: true })
    const state = this.diagnosticsByRoom.get(roomId)
    if (state?.source === owner && tap.host) {
      // The line shown is the recording's, and 换线路 keeps off it: a start asked with `avoidHost` never takes the tap.
      state.requestedHost = tap.host
      if (state.host !== tap.host) { state.host = tap.host; state.revision = ++this.diagnosticRevision }
    }
    this.record(roomId, owner, 'from-recording')
    return body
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

    const prepared = this.prepared.get(owner)
    if (prepared ? prepared.roomId !== roomId || prepared.qn !== qn : this.deps.requirePrepared) return failure(409, '直播流已刷新或停止')
    const profile = prepared?.profile ?? NO_EXTRA_DECODERS
    const key = prepared?.key ?? this.key(roomId, qn, profile)
    const epoch = this.sourceEpochs.get(roomId) ?? {}
    this.sourceEpochs.set(roomId, epoch)
    let source: StreamSource
    try { source = prepared?.source ?? this.roundSources.get(owner) ?? await this.source(roomId, qn, false, profile) }
    catch (err) { return failure(502, err instanceof Error ? err.message : String(err)) }
    let cacheSource = prepared?.cacheSource ?? source
    // `info` answered with an address older than the cache keeps: one looked up behind it since then goes first.
    const newer = prepared?.reused ? this.sameStream(source, this.cache.get(key)?.source) : undefined
    if (newer) source = cacheSource = newer

    if (request.signal.aborted) return failure(502, '直播流已停止')
    if (this.sourceEpochs.get(roomId) !== epoch) return failure(409, '直播流已刷新或停止')
    if (this.deps.canPlay && !this.deps.canPlay(roomId, owner!)) return failure(409, '播放已停止')
    if (this.roundSources.has(owner) && source.roomId !== roomId) return failure(409, '播放房间已改变')
    if (source.format === 'mp4' && owner) this.roundSources.set(owner, source)
    const rooms = new Set(this.active.filter(e => !e.abort.signal.aborted && (!this.deps.canPlay || this.deps.canPlay(e.roomId, e.owner))).map(e => e.roomId))
    const limit = this.deps.maxStreams ? this.deps.maxStreams() : MAX_STREAMS
    if (!rooms.has(roomId) && limit !== null && rooms.size >= limit) return failure(429, `已播放 ${rooms.size} 路，请先暂停其他画面或调高上限`)
    // Native MP4 playback (metadata and seek ranges) and hls.js (playlist and segments) make several requests under one lease.
    const shared = source.format === 'mp4' || source.format === 'hls'
    for (const previous of this.active.filter(e => e.roomId === roomId && (!shared || e.owner !== owner))) previous.abort.abort()
    const entry: Active = { owner: owner!, roomId, abort: new AbortController() }
    this.active.push(entry)
    const replay = this.replay?.source.roomId === roomId ? this.replay : undefined
    const reuse = replay && !prepared?.avoidHost && this.sameStream(replay.source, source) &&
      (source.liveTime === undefined || replay.source.liveTime === undefined || source.liveTime === replay.source.liveTime) &&
      (replay.flv?.ready(!prepared || (prepared.picture && !prepared.soundOnly)) || replay.media)
    if (replay && !reuse) replay.changed()
    if (prepared?.picture && !prepared.soundOnly && source.format === 'hls') entry.source = source
    if (source.format === 'hls') return this.hlsPlaylist(request, this.openHls(entry, source, key, cacheSource, prepared?.deferLast ?? false, qn, profile, prepared?.avoidHost))
    // 回到最新 (and any live start while the room is recorded): from the recording's connection, at once. Not when the
    // player asked to keep off a host (换线路): that asks for a connection of its own.
    const tap = prepared?.avoidHost ? undefined : this.tapFor(roomId, source, prepared)
    const stitched = tap && this.stitch(request, entry, tap, source, prepared, key, profile, qn)
    if (stitched) return new Response(stitched, { status: 200, headers: { 'Content-Type': 'video/x-flv', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' } })
    const onRequestAbort = (): void => entry.abort.abort()
    const release = (): void => {
      clearTimeout(entry.stopTimer)
      request.signal.removeEventListener('abort', onRequestAbort)
      const index = this.active.indexOf(entry)
      if (index >= 0) this.active.splice(index, 1)
    }
    request.signal.addEventListener('abort', onRequestAbort, { once: true })

    if (reuse && replay.flv) {
      entry.source = source
      entry.flv = replay.flv
      return new Response(replay.flv.watch(entry.abort.signal, release), { headers: { 'Content-Type': 'video/x-flv', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' } })
    }
    const range = source.format === 'mp4' ? request.headers.get('range') : null
    if (range && !SINGLE_RANGE.test(range)) { release(); return failure(416, '无效的视频范围') }
    // Only a live FLV on its way to a player that decodes a picture is looked at; 仅听声音 and a stream already known
    // to be sound alone start as ever.
    const picky = source.format === undefined && source.liveStatus === 1 && prepared?.picture && !prepared.soundOnly ? prepared : undefined
    const ready: Ready = source.format === 'mp4' ? mp4Ready(range) : (res, signal) => this.deps.readiness === 'headers' ? Promise.resolve(res) : withFlvPrefix(res, signal, picky !== undefined)
    // A 403 alone can be specific to a single host. Only report an expired
    // stream if every URL was explicitly refused past its signed deadline.
    let expired = 0
    const onForbidden = (url: string): void => {
      const until = signedUntil(url)
      if (until !== undefined && until <= this.now()) expired++
    }
    const checkExpiry = source.format === undefined && source.liveStatus === 1 && !prepared?.reused
    let won = await this.race(source.urls, entry.abort.signal, ready, {
      range, deferLast: prepared?.deferLast, onForbidden: checkExpiry ? onForbidden : undefined,
    })
    if (!won && prepared?.reused && source.format === undefined && !entry.abort.signal.aborted) {
      // The address answered at once may have run out, or be tied to a network this computer has left: asked for
      // again, once, within this request.
      this.forgetSource(key, cacheSource)
      const fresh = this.sameStream(source, await this.source(roomId, qn, false, profile).catch(() => undefined))
      if (fresh && fresh !== source && !entry.abort.signal.aborted && this.sourceEpochs.get(roomId) === epoch) {
        source = cacheSource = fresh
        won = await this.race(source.urls, entry.abort.signal, ready)
      }
    }
    const res = won?.response
    if (res?.body && picky && flvHasPicture(res) === false) {
      // Sound alone, where a picture belongs. A player that waits for a picture would wait for good: it is refused with
      // a status of its own, asks again at once, and `info` then gives it the same quality over HLS, or tells it to
      // play the sound.
      this.pictureless.set(picky.pictureKey, this.now())
      void res.body.cancel().catch(() => {})
      release()
      entry.abort.abort()
      this.record(roomId, owner, 'no-picture')
      return failure(NO_PICTURE_STATUS, '当前直播流仅有声音，没有画面')
    }
    if (res?.body) {
      this.noteRoute(entry, won!)
      const headers: Record<string, string> = { 'Content-Type': source.format === 'mp4' ? 'video/mp4' : 'video/x-flv', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' }
      if (source.format === 'mp4') for (const name of ['content-range', 'content-length', 'accept-ranges']) { const value = res.headers.get(name); if (value) headers[name] = value }
      if (source.format === 'mp4' && res.status === 206) headers['accept-ranges'] = 'bytes'
      if (picky && won?.take && !entry.abort.signal.aborted) {
        entry.source = source
        entry.flv = new SharedFlv(res.body, won.take(), roomId, source.qn, source.codec)
        return new Response(entry.flv.watch(entry.abort.signal, release), { status: res.status, headers })
      }
      return new Response(passThrough(res.body, entry.abort, release), { status: res.status, headers })
    }
    release()
    // Every host failed: the address may have expired, so the next attempt asks Bilibili again.
    if (!entry.abort.signal.aborted) {
      this.forgetSource(key, cacheSource)
      this.record(roomId, owner, 'failed')
      if (expired > 0 && expired === source.urls.length) return failure(EXPIRED_STREAM_STATUS, '播放地址已过期')
    }
    return failure(502, entry.abort.signal.aborted ? '直播流已停止' : '所有线路都连接失败，请稍后重试')
  }

  private openHls(entry: Active, source: StreamSource, key: string, cacheSource: StreamSource, deferLast: boolean, qn: number, profile: VideoDecoders, avoidHost: string | undefined): HlsSession {
    const session: HlsSession = { entry, key, cacheSource, deferLast, qn, profile, delivered: source.qn, codec: source.codec, container: source.container,
      ...(deferLast && avoidHost ? { avoidHost } : {}), bases: [...source.urls], media: new Map(), ids: new Map(), next: 0 }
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
      const initial = session.first === undefined
      let won = await this.race(session.bases, abort.signal, playlistReady, { staggerMs: initial ? this.staggerMs : this.hlsStaggerMs, deferLast: initial && session.deferLast })
      // Every host refused: the signed address may have run out during the session. A new one, asked for within the
      // session, keeps the player going without a reconnect; segment ids go by path, so hls.js sees nothing change.
      if (!won && !abort.signal.aborted) {
        this.forgetSource(session.key, session.cacheSource)
        if (await this.refreshHls(session, abort.signal)) won = await this.race(session.bases, abort.signal, playlistReady, { deferLast: initial && session.deferLast })
      }
      if (!won) {
        const stopped = session.entry.abort.signal.aborted || request.signal.aborted
        if (!stopped) {
          this.forgetSource(session.key, session.cacheSource)
          this.record(session.entry.roomId, session.entry.owner, 'failed')
        }
        return failure(502, stopped ? '直播流已停止' : '所有线路都连接失败，请稍后重试')
      }
      this.noteRoute(session.entry, won)
      session.bases = [won.url, ...session.bases.filter(base => base !== won.url)]
      const text = await won.response.text()
      const shared = this.replay?.source.roomId === session.entry.roomId ? this.replay.media : undefined
      if (shared && text.includes('#EXTINF:')) shared.playlist = { text, base: won.final, bases: session.bases, at: this.now(), signal: session.entry.abort.signal }
      const rewritten = rewritePlaylist(text, uri => this.mediaUrl(session, uri, won.final),
        session.first === undefined ? { start: true } : { floor: session.first })
      session.first ??= rewritten.first
      return new Response(rewritten.text, { status: 200, headers: PLAYLIST_HEADERS })
    } finally { release() }
  }

  /**
   * A new address for an HLS session whose hosts all failed: the same stream (codec and container) of a new lookup, also
   * when it now stands in for an FLV one. At most once per `HLS_REFRESH_MS`, so a host that is down costs no lookup a
   * second. False when there is none, or the session ended meanwhile.
   */
  private async refreshHls(session: HlsSession, signal: AbortSignal): Promise<boolean> {
    const { roomId } = session.entry, at = this.now()
    if (session.refreshedAt !== undefined && at - session.refreshedAt < HLS_REFRESH_MS) return false
    session.refreshedAt = at
    const epoch = this.sourceEpochs.get(roomId)
    const fresh = await this.source(roomId, session.qn, false, session.profile).catch(() => undefined)
    if (!fresh || signal.aborted || session.entry.abort.signal.aborted || this.sourceEpochs.get(roomId) !== epoch || fresh.liveStatus !== 1) return false
    // Another quality is another rendition: its segment names and sequence differ, which hls.js cannot take in place.
    if (fresh.qn !== session.delivered) return false
    const same = (variant: { format?: string; codec?: string; container?: string }): boolean =>
      variant.format === 'hls' && variant.codec === session.codec && variant.container === session.container
    // A codec picked by hand is one of `alternatives`; an HLS stream standing in for FLV is one of `segmented`.
    const variant = same(fresh) ? fresh : fresh.alternatives?.find(same) ?? fresh.segmented?.find(same)
    if (!variant?.urls.length) return false
    // Before the first playlist, a session started by 换线路 still keeps off the host it was asked to.
    const deferred = session.first === undefined && session.deferLast ? deferHost(variant.urls, session.avoidHost) : undefined
    session.deferLast = deferred !== undefined
    session.bases = deferred ?? [...variant.urls]
    session.cacheSource = fresh
    return true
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
    const share = !range && this.replay?.source.roomId === roomId ? this.replay.media : undefined
    const won = share ? await share.read('player', urls, abort.signal)
      : await this.race(urls, abort.signal, mediaReady(range), { range, staggerMs: this.hlsStaggerMs })
    if (!won?.response.body) {
      release()
      return failure(502, abort.signal.aborted ? '直播流已停止' : '直播分段读取失败')
    }
    this.noteRoute(session.entry, won, true)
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

  private key(roomId: number, qn: number, profile: VideoDecoders): string {
    return `${roomId}:${qn}:${profile.hevc ? 'h' : ''}${profile.av1 ? 'a' : ''}`
  }

  retainOwners(owners: string[]): void {
    for (const owner of this.prepared.keys()) if (!owners.includes(owner)) this.prepared.delete(owner)
    for (const owner of this.roundSources.keys()) if (!owners.includes(owner)) this.roundSources.delete(owner)
    // Give the renderer's lease notification time to pause/destroy its loader before the safety cutoff.
    // An immediate proxy abort races the loader's pending read, turning normal disposal into Early-EOF.
    for (const entry of this.active) if (!owners.includes(entry.owner) && !entry.stopTimer) {
      entry.stopTimer = setTimeout(() => entry.abort.abort(), 100)
    }
  }

  /** Stops every stream of a room, e.g. when its column closes. */
  stop(roomId: number, allowDetach = false): void {
    if (this.replay?.source.roomId === roomId) this.replay.changed()
    this.diagnosticsByRoom.delete(roomId)
    this.emptyReports.delete(roomId)
    for (const [owner, prepared] of this.prepared) if (prepared.roomId === roomId) this.prepared.delete(owner)
    for (const [owner, source] of this.roundSources) if (source.roomId === roomId) this.roundSources.delete(owner)
    for (const entry of this.active.filter((e) => e.roomId === roomId)) {
      if (allowDetach) entry.stopTimer ??= setTimeout(() => entry.abort.abort(), 100)
      else entry.abort.abort()
    }
    for (const key of [...this.cache.keys()]) if (key.startsWith(`${roomId}:`)) this.cache.delete(key)
    for (const key of [...this.pictureless.keys()]) if (key.startsWith(`${roomId}:`)) this.pictureless.delete(key)
    this.sourceEpochs.delete(roomId)
  }

  /** Login changes which qualities are offered. */
  reset(): void {
    this.replay?.changed()
    this.cache.clear()
    this.emptyReports.clear()
    this.sourceEpochs.clear()
    this.prepared.clear()
    this.diagnosticsByRoom.clear()
    this.lookups.clear()
    this.pictureless.clear()
  }

  dispose(): void {
    this.replay?.changed()
    for (const entry of this.active.splice(0)) { clearTimeout(entry.stopTimer); entry.abort.abort() }
    this.reset()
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
  private race(urls: readonly string[], stopped: AbortSignal, ready: Ready, options: RaceOptions = {}): Promise<Won | undefined> {
    const { range, staggerMs = this.staggerMs, deferLast } = options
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
        if (winner && won) {
          const stop = (): void => winner.abort()
          stopped.addEventListener('abort', stop, { once: true })
          // A shared FLV outlives its first viewer, until its last reader leaves.
          won.take = () => { stopped.removeEventListener('abort', stop); return stop }
        }
        resolve(won)
      }
      const onStop = (): void => finish(undefined)
      const failed = (): void => {
        pending--
        if (done) return
        if (next < urls.length) {
          if (!deferLast || next !== urls.length - 1 || pending === 0) launch()
        } else if (pending === 0) finish(undefined)
      }
      const launch = (): void => {
        if (done || next >= urls.length) return
        const url = urls[next++]
        const attempt = new AbortController()
        attempts.push(attempt)
        pending++
        clearTimeout(stagger)
        if (next < urls.length) stagger = setTimeout(launch, deferLast && next === urls.length - 1 ? Math.max(ALTERNATE_LEAD_MS, staggerMs) : staggerMs)
        const connect = setTimeout(() => attempt.abort(), this.connectTimeoutMs)
        this.deps.fetch(url, { signal: attempt.signal, headers: {
          'User-Agent': this.deps.userAgent, Referer: 'https://live.bilibili.com/', Origin: 'https://live.bilibili.com', Accept: '*/*', ...(range ? { Range: range } : {}) } })
          .then(async (res) => {
            clearTimeout(connect)
            if (!done && res.status === 403) options.onForbidden?.(url)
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

  /** `staleOk` (`pick`): an address older than the cache keeps is answered at once if this allows it, and looked up anew behind it. */
  private async source(roomId: number, qn: number, fresh: boolean, profile: VideoDecoders): Promise<StreamSource> {
    return (await this.pick(roomId, qn, fresh, profile)).source
  }

  /** As `source`; `reused`: the address is older than the cache keeps, answered because `staleOk` allowed it. */
  private async pick(roomId: number, qn: number, fresh: boolean, profile: VideoDecoders, staleOk?: (source: StreamSource) => boolean): Promise<{ source: StreamSource; reused: boolean }> {
    const key = this.key(roomId, qn, profile)
    const hit = this.cache.get(key)
    // Each round-play reconnect asks for the current item/position; subsequent range requests reuse that item.
    const now = this.now()
    if (hit && now - hit.at < CACHE_MS && (!fresh || hit.source.format !== 'mp4') && !expiredSet(hit.source, now)) {
      return { source: hit.source, reused: false }
    }
    if (hit && staleOk?.(hit.source)) { void this.lookup(roomId, qn, profile, key).catch(() => {}); return { source: hit.source, reused: true } }
    return { source: await this.lookup(roomId, qn, profile, key), reused: false }
  }

  private lookup(roomId: number, qn: number, profile: VideoDecoders, key: string): Promise<StreamSource> {
    const epoch = this.sourceEpochs.get(roomId) ?? {}
    this.sourceEpochs.set(roomId, epoch)
    const current = this.lookups.get(key)
    if (current?.epoch === epoch) return current.promise
    const promise = this.deps.playInfo(roomId, qn, profile).then(source => {
      if (this.sourceEpochs.get(roomId) === epoch) {
        this.emptyReports.delete(roomId)
        this.cache.set(key, { at: this.now(), source })
      }
      return source
    }, error => {
      // Once per lookup, even when several callers share it. Unchanged replies need only an occasional reminder.
      if (error instanceof EmptyLiveStreamError && this.sourceEpochs.get(roomId) === epoch) {
        const summary = `[stream] empty-live room=${roomId} qn=${qn} expected=${error.expectedQn ?? '-'} missing=${error.missing}`
        const previous = this.emptyReports.get(roomId), at = this.now()
        if (previous?.summary !== summary || at - previous.at >= 30_000) {
          console.warn(summary)
          this.emptyReports.set(roomId, { at, summary })
        }
      }
      throw error
    }).finally(() => {
      if (this.lookups.get(key)?.promise === promise) this.lookups.delete(key)
    })
    this.lookups.set(key, { epoch, promise })
    return promise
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

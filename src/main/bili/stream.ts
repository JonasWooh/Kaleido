import { DEFAULT_QN, NO_EXTRA_DECODERS, type StreamCodec, type StreamInfo, type StreamQuality, type StreamStopReason, type VideoDecoders } from '../../shared/player'
import type { LiveStatus } from '@shared/types'
import { biliData } from './http'

const LIVE_API = 'https://api.live.bilibili.com'

interface PlayCodec {
  codec_name?: string
  current_qn?: number
  accept_qn?: number[]
  base_url?: string
  url_info?: { host?: string; extra?: string }[]
}
interface PlayInfoData {
  room_id?: number
  live_status?: number
  is_locked?: boolean
  is_hidden?: boolean
  encrypted?: boolean
  risk_with_delay?: number
  /** When the broadcast began, in seconds. */
  live_time?: number
  playurl_info?: {
    expected_quality?: { qn?: number }
    playurl?: {
      stream?: { protocol_name?: string; format?: { format_name?: string; codec?: PlayCodec[] }[] }[]
      /** `media_base_desc.detail_desc.desc` is the name with the picture's height, `1080P 原画`; not every quality has one. */
      g_qn_desc?: { qn?: number; desc?: string; media_base_desc?: { detail_desc?: { desc?: string } | null } | null }[]
    } | null
  } | null
}

/** Only fixed labels and a checked quality may leave the response. Never retain the raw data or signed URLs. */
export class EmptyLiveStreamError extends Error {
  readonly missing: 'playurl_info' | 'playurl' | 'stream' | 'empty-array'
  readonly expectedQn?: number

  constructor(info: PlayInfoData['playurl_info']) {
    super('暂未收到直播流')
    this.missing = !info ? 'playurl_info' : !info.playurl ? 'playurl' : !info.playurl.stream ? 'stream' : 'empty-array'
    const qn = info?.expected_quality?.qn
    if (qn !== undefined && Number.isSafeInteger(qn) && qn > 0 && qn <= 100_000) this.expectedQn = qn
  }
}

/**
 * The room has nothing this app can play, and asking again soon will not change that: no broadcast, a stream this
 * computer cannot decode, or a room closed to viewers. The player says so and stops retrying (`StreamStop`). Told apart
 * by its type and `reason`, never by its wording.
 */
export class StreamUnplayableError extends Error {
  constructor(readonly reason: StreamStopReason, message: string) { super(message) }
}

/**
 * The site answered the stream read with `live_status: 0`: the room has no broadcast. Told apart from other failures by
 * its type, so a recording can take it as the room's own answer instead of asking the shared status read again.
 */
export class StreamOfflineError extends StreamUnplayableError {
  readonly liveStatus = 0 as const
  constructor() { super('offline', '主播未开播') }
}

/**
 * The room is live, but none of the streams it offers is one this app can take: a format not known here or codecs this
 * computer cannot decode. The player stops on it (`unsupported`); a recording gives up after a minute of such answers
 * instead of asking again every 15 seconds for as long as the broadcast lasts (2026-12-17).
 */
export class UnsupportedStreamError extends StreamUnplayableError {
  constructor(message: string) { super('unsupported', message) }
}

/**
 * The room is live and its streams are ones this app can take, but none has an address it may use. The player retries
 * it like any failure; a recording counts it with `UnsupportedStreamError` (2026-12-17).
 */
export class NoStreamAddressError extends Error {
  constructor() { super('没有可用的直播流地址') }
}

/** Stream info plus the CDN addresses to try in order. */
interface StreamVariant {
  codec: StreamCodec
  urls: string[]
  format?: 'hls'
  container?: 'fmp4' | 'ts'
}
export interface StreamSource extends StreamInfo {
  urls: string[]
  /** When this broadcast began, as the site says it (seconds): what tells one broadcast of a room from its next. */
  liveTime?: number
  /** The stream of each codec at this quality, the chosen one included. */
  alternatives?: StreamVariant[]
  /**
   * The HLS streams at this quality when an FLV one was chosen, best first. An FLV stream can turn out to hold no picture
   * (see `flvHasPicture`); the same quality over HLS then stands in for it.
   */
  segmented?: StreamVariant[]
}

export interface RoundVideo { cid?: number; aid?: number; play_time?: number }
interface ArchivePlayInfo { quality?: number; format?: string; durl?: { url?: string; backup_url?: string[]; length?: number }[] }
/** Deliberately accept one progressive MP4 only; concatenating segmented FLV URLs would skip content. */
export function parseRoundPlay(roomId: number, round: RoundVideo, data: ArchivePlayInfo, syncedAt: number): StreamSource {
  const part = data.durl?.length === 1 ? data.durl[0] : undefined
  if (!part || !data.format?.startsWith('mp4')) throw new Error('轮播视频暂未提供可播放的 MP4 地址')
  const urls = [...new Set([part.url, ...(part.backup_url ?? [])].flatMap(value => {
    try { const url = new URL(value ?? ''); return ['https:', 'http:'].includes(url.protocol) ? [url.href.replace(/^http:/, 'https:')] : [] } catch { return [] }
  }))]
  if (!urls.length) throw new Error('轮播视频暂不可用，请稍后重试')
  const positive = (value: number | undefined) => Number.isFinite(value) ? Math.max(0, value!) : 0
  return { roomId, liveStatus: 2, format: 'mp4', qn: data.quality ?? 64, qualities: [], urls,
    round: { id: round.cid, position: positive(round.play_time), syncedAt, duration: positive(part.length) / 1000 } }
}

/**
 * The streams the app plays, best first when they offer the same quality. HTTP-FLV comes first: one long response, the
 * lowest delay. HLS (short segments in playlists, a second or two further behind) is for rooms that offer nothing else;
 * since 2026 some rooms only offer HLS fMP4. H.264 before H.265 and AV1: it decodes everywhere and is the proven path.
 * hls.js's light build cannot read H.265 in MPEG-TS, so that one is left out.
 */
const KINDS = [
  { protocol: 'http_stream', container: 'flv', codec: 'avc' },
  { protocol: 'http_stream', container: 'flv', codec: 'hevc' },
  { protocol: 'http_hls', container: 'fmp4', codec: 'avc' },
  { protocol: 'http_hls', container: 'fmp4', codec: 'hevc' },
  { protocol: 'http_hls', container: 'ts', codec: 'avc' },
  { protocol: 'http_hls', container: 'fmp4', codec: 'av1' },
] as const satisfies readonly { protocol: string; container: string; codec: StreamCodec }[]
type Kind = (typeof KINDS)[number]
const CODEC_NAMES: Record<string, string> = { avc: 'H.264', hevc: 'H.265', av1: 'AV1' }

/**
 * Picks the stream to play: the quality asked for first (exactly, else the best below it, else the lowest above), then
 * the order of `KINDS`. Codecs this computer cannot decode are skipped; a room offering only those is explained, not
 * guessed. Every https CDN host the server lists becomes a fallback URL. The quality menu lists what any playable
 * stream offers, so picking a quality only H.265 has switches to it.
 */
export function parsePlayInfo(roomId: number, data: PlayInfoData, decoders: VideoDecoders = NO_EXTRA_DECODERS, wanted = DEFAULT_QN): StreamSource {
  const liveStatus = (data.live_status === 1 || data.live_status === 2 ? data.live_status : 0) as LiveStatus
  const playurl = data.playurl_info?.playurl
  if (!playurl?.stream?.length) {
    // A room can be live before the server lists its streams. Never accelerate a restricted or refused request.
    if (liveStatus === 1 && !data.is_locked && !data.is_hidden && !data.encrypted && !data.risk_with_delay &&
      (playurl?.stream == null || Array.isArray(playurl.stream))) throw new EmptyLiveStreamError(data.playurl_info)
    // Only a stated 0 is an answer: a reply without the field says nothing about the broadcast.
    if (data.live_status === 0) throw new StreamOfflineError()
    if (liveStatus === 0) throw new StreamUnplayableError('offline', '主播未开播')
    // A room with a password or closed by the site gives no stream however often it is asked.
    if (liveStatus === 1 && data.encrypted) throw new StreamUnplayableError('restricted', '直播间已加密')
    if (liveStatus === 1 && data.is_locked) throw new StreamUnplayableError('restricted', '直播间已锁定')
    throw new Error('没有取到直播流，请稍后重试')
  }
  const offered: { kind: Kind; order: number; codec: PlayCodec; urls: string[] }[] = []
  const unknown: string[] = []
  for (const stream of playurl.stream) for (const format of stream.format ?? []) for (const codec of format.codec ?? []) {
    const order = KINDS.findIndex(k => k.protocol === stream.protocol_name && k.container === format.format_name && k.codec === codec.codec_name)
    if (order < 0) { unknown.push(`${stream.protocol_name === 'http_hls' ? 'HLS' : stream.protocol_name === 'http_stream' ? 'FLV' : stream.protocol_name ?? '?'}/${format.format_name ?? '?'}/${CODEC_NAMES[codec.codec_name ?? ''] ?? codec.codec_name ?? '?'}`); continue }
    if (codec.base_url) offered.push({ kind: KINDS[order], order, codec, urls: hostUrls(codec) })
  }
  const playable = offered.filter(o => o.kind.codec === 'avc' || decoders[o.kind.codec])
  if (!playable.length) {
    const needs = [...new Set(offered.map(o => CODEC_NAMES[o.kind.codec]))].join(' / ')
    throw new UnsupportedStreamError(needs ? `直播间仅提供 ${needs} 画面，当前显卡不支持解码`
      : `暂不支持该直播间的流格式（${[...new Set(unknown)].join('、') || '未知格式'}）`)
  }
  const reachable = playable.filter(o => o.urls.length)
  if (!reachable.length) throw new NoStreamAddressError()
  const qnOf = (o: { codec: PlayCodec }) => Number.isSafeInteger(o.codec.current_qn) ? o.codec.current_qn! : 0
  const band = (qn: number) => qn === wanted ? 0 : qn < wanted ? 1 : 2
  reachable.sort((a, b) => {
    const qa = qnOf(a), qb = qnOf(b)
    return band(qa) - band(qb) || (band(qa) === 1 ? qb - qa : qa - qb) || a.order - b.order
  })
  const best = reachable[0]
  const names = new Map((playurl.g_qn_desc ?? []).filter((q) => Number.isSafeInteger(q.qn)).map((q) => [q.qn!, qualityName(q.media_base_desc?.detail_desc?.desc) || qualityName(q.desc) || `${q.qn}`]))
  const accepted = [...new Set(reachable.flatMap(o => (o.codec.accept_qn ?? []).filter((qn) => Number.isSafeInteger(qn))))].sort((a, b) => b - a)
  const qualities: StreamQuality[] = accepted.map((qn) => ({ qn, name: names.get(qn) ?? String(qn) }))
  const qn = qnOf(best) || (best.codec.accept_qn ?? []).find(n => Number.isSafeInteger(n)) || 0
  const choices = new Map<StreamCodec, StreamVariant>()
  const segmented: StreamVariant[] = []
  for (const { kind, codec, urls } of reachable) {
    if (qnOf({ codec }) !== qnOf(best)) continue
    const variant: StreamVariant = { urls, codec: kind.codec,
      ...(kind.protocol === 'http_hls' ? { format: 'hls' as const, container: kind.container as 'fmp4' | 'ts' } : {}) }
    if (variant.format === 'hls') segmented.push(variant)
    if (!choices.has(kind.codec)) choices.set(kind.codec, variant)
  }
  const chosen = choices.get(best.kind.codec)!
  return { roomId: data.room_id ?? roomId, liveStatus, qn, qualities, ...chosen, alternatives: [...choices.values()],
    ...(typeof data.live_time === 'number' && data.live_time > 0 ? { liveTime: data.live_time } : {}),
    ...(chosen.format !== 'hls' && segmented.length ? { segmented } : {}) }
}

/** A quality's name as the server words it, kept to one short line: it is shown in a narrow menu. */
function qualityName(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, 16) : ''
}

function hostUrls(codec: PlayCodec): string[] {
  const urls: string[] = []
  for (const info of codec.url_info ?? []) {
    try {
      const url = new URL(`${info.host ?? ''}${codec.base_url}${info.extra ?? ''}`)
      if (url.protocol === 'https:' && !urls.includes(url.href)) urls.push(url.href)
    } catch { /* skip a malformed host */ }
  }
  return urls
}

export async function getPlayInfo(roomId: number, qn: number, request: typeof biliData = biliData, decoders: VideoDecoders = NO_EXTRA_DECODERS): Promise<StreamSource> {
  const query = new URLSearchParams({ room_id: String(roomId), protocol: '0,1', format: '0,1,2', codec: '0,1', qn: String(qn),
    platform: 'web', ptype: '8', dolby: '5', panorama: '1' })
  const data = await request<PlayInfoData>(`${LIVE_API}/xlive/web-room/v2/index/getRoomPlayInfo?${query}`)
  if (data.live_status !== 2) return parsePlayInfo(roomId, data, decoders, qn)
  const round = await request<RoundVideo>(`${LIVE_API}/live/getRoundPlayVideo?room_id=${roomId}&type=flv`)
  const syncedAt = Date.now()
  if (!Number.isSafeInteger(round.cid) || round.cid! <= 0 || !Number.isSafeInteger(round.aid) || round.aid! <= 0) throw new Error('轮播暂未开始或正在切换视频，请稍后重试')
  // The public HTML5 archive path provides a progressive MP4; signed addresses stay in this process.
  const archive = new URLSearchParams({ avid: String(round.aid), cid: String(round.cid), qn: '80', fnval: '0', fnver: '0', fourk: '0', platform: 'html5', high_quality: '1' })
  return parseRoundPlay(roomId, round, await request<ArchivePlayInfo>(`https://api.bilibili.com/x/player/playurl?${archive}`), syncedAt)
}

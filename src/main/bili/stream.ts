import type { StreamInfo, StreamQuality } from '@shared/player'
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
  playurl_info?: {
    playurl?: {
      stream?: { protocol_name?: string; format?: { format_name?: string; codec?: PlayCodec[] }[] }[]
      g_qn_desc?: { qn?: number; desc?: string }[]
    }
  } | null
}

/** Stream info plus the CDN addresses to try in order. */
export interface StreamSource extends StreamInfo { urls: string[] }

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
 * Picks the HTTP-FLV + H.264 stream (what mpegts.js plays everywhere). HLS-only or H.265-only rooms are reported,
 * not guessed. Every CDN host the server lists becomes a fallback URL.
 */
export function parsePlayInfo(roomId: number, data: PlayInfoData): StreamSource {
  const liveStatus = (data.live_status === 1 || data.live_status === 2 ? data.live_status : 0) as LiveStatus
  const playurl = data.playurl_info?.playurl
  if (!playurl?.stream?.length) throw new Error(liveStatus === 0 ? '主播未开播' : '没有取到直播流，请稍后重试')
  const codec = playurl.stream.find((s) => s.protocol_name === 'http_stream')
    ?.format?.find((f) => f.format_name === 'flv')
    ?.codec?.find((c) => c.codec_name === 'avc')
  if (!codec?.base_url) throw new Error('这个直播间目前只提供本应用暂不支持的直播流（HLS 或 H.265）')
  const urls: string[] = []
  for (const info of codec.url_info ?? []) {
    try {
      const url = new URL(`${info.host ?? ''}${codec.base_url}${info.extra ?? ''}`)
      if (url.protocol === 'https:' && !urls.includes(url.href)) urls.push(url.href)
    } catch { /* skip a malformed host */ }
  }
  if (!urls.length) throw new Error('没有可用的直播流地址')
  const names = new Map((playurl.g_qn_desc ?? []).filter((q) => Number.isSafeInteger(q.qn)).map((q) => [q.qn!, q.desc || `${q.qn}`]))
  const accepted = (codec.accept_qn ?? []).filter((qn) => Number.isSafeInteger(qn))
  const qualities: StreamQuality[] = accepted.map((qn) => ({ qn, name: names.get(qn) ?? String(qn) }))
  const qn = Number.isSafeInteger(codec.current_qn) ? codec.current_qn! : accepted[0] ?? 0
  return { roomId: data.room_id ?? roomId, liveStatus, qn, qualities, urls }
}

export async function getPlayInfo(roomId: number, qn: number, request: typeof biliData = biliData): Promise<StreamSource> {
  const query = new URLSearchParams({ room_id: String(roomId), protocol: '0,1', format: '0,1,2', codec: '0,1', qn: String(qn),
    platform: 'web', ptype: '8', dolby: '5', panorama: '1' })
  const data = await request<PlayInfoData>(`${LIVE_API}/xlive/web-room/v2/index/getRoomPlayInfo?${query}`)
  if (data.live_status !== 2) return parsePlayInfo(roomId, data)
  const round = await request<RoundVideo>(`${LIVE_API}/live/getRoundPlayVideo?room_id=${roomId}&type=flv`)
  const syncedAt = Date.now()
  if (!Number.isSafeInteger(round.cid) || round.cid! <= 0 || !Number.isSafeInteger(round.aid) || round.aid! <= 0) throw new Error('轮播暂未开始或正在切换视频，请稍后重试')
  // The public HTML5 archive path provides a progressive MP4; signed addresses stay in this process.
  const archive = new URLSearchParams({ avid: String(round.aid), cid: String(round.cid), qn: '80', fnval: '0', fnver: '0', fourk: '0', platform: 'html5', high_quality: '1' })
  return parseRoundPlay(roomId, round, await request<ArchivePlayInfo>(`https://api.bilibili.com/x/player/playurl?${archive}`), syncedAt)
}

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

export async function getPlayInfo(roomId: number, qn: number): Promise<StreamSource> {
  const query = new URLSearchParams({ room_id: String(roomId), protocol: '0,1', format: '0,1,2', codec: '0,1', qn: String(qn),
    platform: 'web', ptype: '8', dolby: '5', panorama: '1' })
  return parsePlayInfo(roomId, await biliData<PlayInfoData>(`${LIVE_API}/xlive/web-room/v2/index/getRoomPlayInfo?${query}`))
}

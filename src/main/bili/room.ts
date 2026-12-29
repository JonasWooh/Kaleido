import type { ChatEvent, LiveStatus, RoomInfo } from '@shared/types'
import { BiliApiError, biliData } from './http'
import { readRoomBatch } from './room-base'
import { RISK_CODES } from '../reconnect'
import { parseRecentDanmaku, parseSuperChat } from './parse'
import { signWbi } from './wbi'
import { parseRoomInput } from '../../shared/roomInput'
import { biliImage } from '../../shared/biliImage'

const LIVE_API = 'https://api.live.bilibili.com'

interface InfoByRoom {
  dm_reply?: { show_reply?: unknown }
  room_anonymous?: { open_anonymous?: unknown }
  room_info: { room_id: number; short_id: number; uid: number; title: string; live_status: LiveStatus; area_id?: number; parent_area_id?: number }
  anchor_info?: { base_info?: { uname?: string; face?: string } }
  /** Same item shape as SUPER_CHAT_MESSAGE data. */
  super_chat_info?: { message_list?: unknown[] | null; status?: unknown }
  new_switch_info?: Record<string, unknown>
}

interface RoomInit {
  room_id: number
  short_id: number
  uid: number
  live_status: LiveStatus
}

interface DanmuInfo {
  token: string
  host_list: { host: string; wss_port: number }[]
}

export interface DanmuConf {
  address: string
  key: string
}

export function superChatCapability(data: Pick<InfoByRoom, 'super_chat_info' | 'new_switch_info'>): RoomInfo['superChatCapability'] {
  const flag = (value: unknown) => value === 1 || value === '1' || value === true ? 1 : value === 0 || value === '0' || value === false ? 0 : undefined
  const status = flag(data.super_chat_info?.status), roomSwitch = flag(data.new_switch_info?.['room-super-chat'])
  if (status === 1 || roomSwitch === 1) return 'enabled'
  if (status === 0 || roomSwitch === 0) return 'disabled'
  return 'unknown'
}

// The renderer recognises an already open room with the same rule, before asking for it again.
export { parseRoomInput }

/** How long opening a room waits on the batch lookup after the fallback: the fallback often means a slow network. */
const BASE_FILL_TIMEOUT_MS = 4_000

/**
 * `background`: a risk refusal is thrown as it is, without the fallback. `base`: after the fallback, the name and title
 * are filled from the unsigned batch lookup. Only for showing a room (opening, 刷新): payment checks and reservations
 * read without it, so a title they act on always comes from the room's own lookup (a fallback title stays unknown).
 */
export async function resolveRoom(input: string, background = false, options: { base?: boolean } = {}): Promise<RoomInfo> {
  const id = parseRoomInput(input)
  try {
    const query = await signWbi({ room_id: id, web_location: '444.8' })
    const data = await biliData<InfoByRoom>(`${LIVE_API}/xlive/web-room/v1/index/getInfoByRoom?${query}`)
    const room = data.room_info
    return {
      superChatCapability: superChatCapability(data),
      roomId: room.room_id,
      shortId: room.short_id,
      anchorUid: room.uid,
      danmakuReply: data.dm_reply?.show_reply === true && !data.room_anonymous?.open_anonymous,
      anchorName: data.anchor_info?.base_info?.uname ?? '',
      anchorFace: biliImage(data.anchor_info?.base_info?.face),
      title: typeof room.title === 'string' ? room.title : '',
      ...(typeof room.title === 'string' ? {} : { titleUnavailable: true }),
      liveStatus: room.live_status,
      areaId: room.area_id,
      parentAreaId: room.parent_area_id,
      superChats: (Array.isArray(data.super_chat_info?.message_list) ? data.super_chat_info.message_list : [])
        .map((item) => parseSuperChat(room.room_id, item)),
    }
  } catch (err) {
    if (background && err instanceof BiliApiError && RISK_CODES.has(err.code)) throw err
    // room_init is older and carries less, but is rarely risk-controlled. With `base`, the unsigned batch lookup adds the
    // name and title (it shares the batch's pause, so a refused batch costs no request). No pinned SCs: `superChats`
    // stays absent, which tells the window to read the room again later.
    console.warn('[room] getInfoByRoom failed, falling back to room_init', err)
    const data = await biliData<RoomInit>(`${LIVE_API}/room/v1/Room/room_init?id=${id}`)
    const base = options.base
      ? await readRoomBatch([data.room_id], parseRoomBase, { timeoutMs: BASE_FILL_TIMEOUT_MS }).then(found => found.get(data.room_id), () => undefined)
      : undefined
    return {
      roomId: data.room_id,
      shortId: data.short_id,
      anchorUid: data.uid,
      anchorName: base?.anchorName ?? '',
      title: base?.title ?? '',
      ...(base && !base.titleUnavailable ? {} : { titleUnavailable: true }),
      liveStatus: data.live_status,
    }
  }
}

/** room_init's answer for a room number the site does not have (checked 2026-12-19: 「房间不存在」, 「直播间不存在」 for 0). */
export const NO_SUCH_ROOM = 60004

/**
 * The real room number of one typed in (a short one, say), for a list kept by room number. Throws only when the site
 * answered that there is no such room; undefined when it cannot be told now: offline, refused, or the site's own error
 * (HTTP 5xx, -500 and the like), which say nothing about the room.
 */
export function canonicalRoomId(roomId: number): Promise<number | undefined> {
  return resolveRoom(String(roomId)).then(info => info.roomId, error => {
    if (error instanceof BiliApiError && error.code === NO_SUCH_ROOM) throw new Error('没有找到直播间')
    return undefined
  })
}

export async function getDanmuConf(roomId: number): Promise<DanmuConf> {
  const query = await signWbi({ id: roomId, type: 0, web_location: '444.8' })
  const data = await biliData<DanmuInfo>(`${LIVE_API}/xlive/web-room/v1/index/getDanmuInfo?${query}`)
  const host = data.host_list[0]
  return {
    address: host ? `wss://${host.host}:${host.wss_port}/sub` : 'wss://broadcastlv.chat.bilibili.com/sub',
    key: data.token,
  }
}

/** What the reminder poll needs of a room, and all the batch endpoint is read for. */
export type RoomBase = Pick<RoomInfo, 'roomId' | 'anchorName' | 'title' | 'titleUnavailable' | 'liveStatus'>
export { ROOM_BATCH as ROOM_BASE_BATCH } from './room-base'

/**
 * `getRoomBaseInfo` with several `room_ids`: `data.by_room_ids` is keyed by the real room id, each entry with `room_id`,
 * `live_status`, `title` and `uname` (anonymous, unsigned probe 2026-12-04: code 0 for an offline and a live room; a
 * short id came back under its real id). No avatar. Entries that are not a requested room, or whose state is not one
 * of the three known ones, are left out, so the caller falls back to the single lookup for them.
 */
export function parseRoomBase(raw: unknown, requested: readonly number[]): Map<number, RoomBase> {
  const rooms = (raw as { by_room_ids?: unknown } | null)?.by_room_ids, wanted = new Set(requested), found = new Map<number, RoomBase>()
  if (!rooms || typeof rooms !== 'object') return found
  for (const [key, value] of Object.entries(rooms as Record<string, unknown>)) {
    const entry = value as { room_id?: unknown; live_status?: unknown; title?: unknown; uname?: unknown } | null, roomId = Number(key)
    if (!entry || typeof entry !== 'object' || !wanted.has(roomId) || entry.room_id !== roomId) continue
    if (entry.live_status !== 0 && entry.live_status !== 1 && entry.live_status !== 2) continue
    found.set(roomId, { roomId, liveStatus: entry.live_status, title: typeof entry.title === 'string' ? entry.title : '',
      ...(typeof entry.title === 'string' ? {} : { titleUnavailable: true }), anchorName: typeof entry.uname === 'string' ? entry.uname : '' })
  }
  return found
}

/** Up to {@link ROOM_BASE_BATCH} rooms in one unsigned request. */
export async function roomsBaseInfo(roomIds: readonly number[]): Promise<Map<number, RoomBase>> {
  return readRoomBatch(roomIds, parseRoomBase)
}

/**
 * The room's last ten or so danmaku, for a column that would otherwise start empty and for the gap of a short
 * reconnect. Only worth asking with a login: without one the server answers with an empty list, and caches that answer
 * for a few seconds for whoever asks next.
 */
export async function getRecentDanmaku(roomId: number): Promise<ChatEvent[]> {
  const data = await biliData<{ room?: unknown }>(`${LIVE_API}/xlive/web-room/v1/dM/gethistory?roomid=${roomId}&room_type=0`)
  return parseRecentDanmaku(roomId, data?.room)
}

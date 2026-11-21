import type { LiveStatus, RoomInfo } from '@shared/types'
import { biliData } from './http'
import { parseSuperChat } from './parse'
import { signWbi } from './wbi'
import { parseRoomInput } from '../../shared/roomInput'

const LIVE_API = 'https://api.live.bilibili.com'

interface InfoByRoom {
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

export async function resolveRoom(input: string): Promise<RoomInfo> {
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
      anchorName: data.anchor_info?.base_info?.uname ?? '',
      anchorFace: data.anchor_info?.base_info?.face?.replace(/^http:/, 'https:') || undefined,
      title: room.title,
      liveStatus: room.live_status,
      areaId: room.area_id,
      parentAreaId: room.parent_area_id,
      superChats: (Array.isArray(data.super_chat_info?.message_list) ? data.super_chat_info.message_list : [])
        .map((item) => parseSuperChat(room.room_id, item)),
    }
  } catch (err) {
    // room_init is older and carries less, but is rarely risk-controlled.
    console.warn('[room] getInfoByRoom failed, falling back to room_init', err)
    const data = await biliData<RoomInit>(`${LIVE_API}/room/v1/Room/room_init?id=${id}`)
    return {
      roomId: data.room_id,
      shortId: data.short_id,
      anchorUid: data.uid,
      anchorName: '',
      title: '',
      liveStatus: data.live_status,
    }
  }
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

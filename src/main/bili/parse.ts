import type { ChatEvent, LiveStatus, Medal, RoomStatus } from '@shared/types'

export interface ParsedCommand {
  event?: ChatEvent
  status?: Partial<RoomStatus>
}

// Raw payloads are loosely typed on purpose: Bilibili changes fields without notice, so every access is defensive.
type Raw = any

let seq = 0
const nextId = (roomId: number): string => `${roomId}-${Date.now().toString(36)}-${(seq++).toString(36)}`

const system = (roomId: number, text: string): ChatEvent => ({
  kind: 'system',
  id: nextId(roomId),
  roomId,
  ts: Date.now(),
  text,
})

function parseDanmaku(roomId: number, info: Raw[]): ChatEvent | undefined {
  if (!Array.isArray(info)) return undefined
  const meta = Array.isArray(info[0]) ? info[0] : []
  const user = Array.isArray(info[2]) ? info[2] : []
  const medalRaw = Array.isArray(info[3]) ? info[3] : []
  const emote = typeof meta[13] === 'object' && meta[13] ? meta[13] : undefined
  const medal: Medal | undefined =
    medalRaw.length >= 2 && medalRaw[1] ? { level: Number(medalRaw[0]) || 0, name: String(medalRaw[1]) } : undefined

  return {
    kind: 'danmaku',
    id: nextId(roomId),
    roomId,
    ts: typeof meta[4] === 'number' ? meta[4] : Date.now(),
    uid: Number(user[0]) || 0,
    uname: String(meta[15]?.user?.base?.name ?? user[1] ?? ''),
    text: String(info[1] ?? ''),
    medal,
    guardLevel: Number(info[7]) || 0,
    isAdmin: user[2] === 1,
    emoteUrl: typeof emote?.url === 'string' ? emote.url.replace(/^http:/, 'https:') : undefined,
  }
}

export function parseCommand(roomId: number, raw: Raw): ParsedCommand {
  const cmd: string = typeof raw?.cmd === 'string' ? raw.cmd : ''
  const data = raw?.data

  // Variants like "DANMU_MSG:4:0:2:2:2:0" carry the same payload. DANMU_MSG_MIRROR comes from other rooms.
  if (cmd === 'DANMU_MSG' || cmd.startsWith('DANMU_MSG:')) {
    return { event: parseDanmaku(roomId, raw.info) }
  }

  switch (cmd) {
    case 'SEND_GIFT':
      return {
        event: {
          kind: 'gift',
          id: nextId(roomId),
          roomId,
          ts: Number(raw.send_time) || Date.now(),
          uid: Number(data?.uid) || 0,
          uname: String(data?.uname ?? ''),
          action: String(data?.action ?? '投喂'),
          giftName: String(data?.giftName ?? ''),
          num: Number(data?.num) || 1,
          coinType: data?.coin_type === 'gold' ? 'gold' : 'silver',
          totalCoin: Number(data?.total_coin) || 0,
        },
      }

    case 'SUPER_CHAT_MESSAGE':
      return {
        event: {
          kind: 'superchat',
          // The SC id lets the room connection drop the duplicate copy logged-in users receive.
          id: `sc-${data?.id ?? nextId(roomId)}`,
          roomId,
          ts: Number(raw.send_time) || Date.now(),
          uid: Number(data?.uid) || 0,
          uname: String(data?.user_info?.uname ?? ''),
          text: String(data?.message ?? ''),
          price: Number(data?.price) || 0,
        },
      }

    case 'USER_TOAST_MSG_V2':
      return {
        event: {
          kind: 'guard',
          id: nextId(roomId),
          roomId,
          ts: Date.now(),
          uid: Number(data?.sender_uinfo?.uid) || 0,
          uname: String(data?.sender_uinfo?.base?.name ?? ''),
          guardLevel: Number(data?.guard_info?.guard_level) || 3,
          num: Number(data?.pay_info?.num) || 1,
          unit: String(data?.pay_info?.unit ?? '月'),
          price: Number(data?.pay_info?.price) || 0,
        },
      }

    case 'LIVE':
      return { status: { liveStatus: 1 }, event: system(roomId, '直播开始了') }

    case 'PREPARING':
      return { status: { liveStatus: 0 as LiveStatus }, event: system(roomId, '直播结束了') }

    case 'ROOM_CHANGE':
      return { status: { title: String(data?.title ?? '') } }

    case 'WATCHED_CHANGE':
      return { status: { watched: Number(data?.num) || 0 } }

    case 'WARNING':
      return { event: system(roomId, `直播间被警告：${raw.msg ?? ''}`) }

    case 'CUT_OFF':
      return { status: { liveStatus: 0 as LiveStatus }, event: system(roomId, `直播被切断：${raw.msg ?? ''}`) }

    case 'ROOM_SILENT_ON':
      return { event: system(roomId, '主播开启了房间禁言') }

    case 'ROOM_SILENT_OFF':
      return { event: system(roomId, '主播取消了房间禁言') }

    default:
      return {}
  }
}

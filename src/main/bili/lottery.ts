import type { LotteryUpdate, RoomLottery } from '@shared/lottery'
import { biliData } from './http'
import { signWbi } from './wbi'

type Raw = any
const https = (url: unknown): string | undefined =>
  typeof url === 'string' && /^(https?:)?\/\//.test(url) ? url.replace(/^(https?:)?\/\//, 'https://') : undefined
const short = (value: unknown, limit = 80): string => typeof value === 'string' ? value.trim().slice(0, limit) : ''

/** Field names follow the live page's `filterAnchorLottery`; `time` is the seconds left. */
export function parseAnchorLottery(roomId: number, data: Raw, now = Date.now()): RoomLottery | undefined {
  const id = Number(data?.id), seconds = Number(data?.time)
  if (!Number.isSafeInteger(id) || id <= 0 || !(seconds > 0) || (data?.status !== undefined && Number(data.status) !== 1)) return undefined
  const award = short(data?.award_name), count = Number(data?.award_num)
  const gift = short(data?.gift_name), giftCount = Number(data?.gift_num)
  const conditions = [short(data?.require_text), gift ? `赠送 ${gift}${giftCount > 1 ? ` ×${giftCount}` : ''}` : ''].filter(Boolean)
  return { kind: 'anchor', id, roomId, endsAt: now + seconds * 1000, icon: https(data?.asset_icon_webp) ?? https(data?.asset_icon),
    title: award ? `天选时刻：${award}${count > 1 ? ` ×${count}` : ''}` : '天选时刻',
    ...(conditions.length ? { requirement: conditions.join(' · ') } : {}) }
}

/** `current_time` is the server's clock, so only the difference is used. */
export function parseRedPocket(roomId: number, data: Raw, now = Date.now()): RoomLottery | undefined {
  const id = Number(data?.lot_id), end = Number(data?.end_time), current = Number(data?.current_time) || Math.floor(now / 1000)
  const status = data?.lot_status === undefined ? 1 : Number(data.lot_status)
  if (!Number.isSafeInteger(id) || id <= 0 || !(end > current) || status !== 1) return undefined
  const sender = short(data?.sender_name, 40)
  return { kind: 'red', id, roomId, endsAt: now + (end - current) * 1000, icon: https(data?.icon_web) ?? https(data?.icon_url),
    title: sender ? `人气红包：来自 ${sender}` : '人气红包' }
}

export function parseLotteryCommand(roomId: number, cmd: string, data: Raw, now = Date.now()): LotteryUpdate | undefined {
  switch (cmd) {
    case 'ANCHOR_LOT_START': {
      const lottery = parseAnchorLottery(roomId, data, now)
      return lottery ? { op: 'start', lottery } : { op: 'reread' }
    }
    case 'ANCHOR_LOT_CHECKSTATUS':
      return Number(data?.status) === 1 ? { op: 'reread' } : { op: 'end', kind: 'anchor', ...(Number(data?.id) > 0 ? { id: Number(data.id) } : {}) }
    case 'ANCHOR_LOT_END':
    case 'ANCHOR_LOT_AWARD':
      return { op: 'end', kind: 'anchor', ...(Number(data?.id) > 0 ? { id: Number(data.id) } : {}) }
    case 'POPULARITY_RED_POCKET_V2_START':
    case 'POPULARITY_RED_POCKET_V2_NEW': {
      const lottery = parseRedPocket(roomId, data, now)
      return lottery ? { op: 'start', lottery } : { op: 'reread' }
    }
    case 'POPULARITY_RED_POCKET_V2_WINNER_LIST':
      return { op: 'end', kind: 'red', ...(Number(data?.lot_id) > 0 ? { id: Number(data.lot_id) } : {}) }
    default:
      return undefined
  }
}

/** The room's current lotteries, from `/xlive/lottery-interface/v1/lottery/getLotteryInfoWeb`. */
export function parseLotteryInfo(roomId: number, data: Raw, now = Date.now()): RoomLottery[] {
  const anchor = parseAnchorLottery(roomId, data?.anchor, now)
  const red = (Array.isArray(data?.popularity_red_pocket) ? data.popularity_red_pocket : []).slice(0, 5)
    .map((item: Raw) => parseRedPocket(roomId, item, now)).filter(Boolean) as RoomLottery[]
  return [...(anchor ? [anchor] : []), ...red]
}

/** The live page's HTTP middleware signs this request just like the other room reads. */
export async function getRoomLotteries(roomId: number): Promise<RoomLottery[]> {
  const query = await signWbi({ roomid: roomId, need_guard: 'true', web_location: '444.8' })
  const data = await biliData(`https://api.live.bilibili.com/xlive/lottery-interface/v1/lottery/getLotteryInfoWeb?${query}`, {
    referer: `https://live.bilibili.com/${roomId}`,
  })
  return parseLotteryInfo(roomId, data)
}

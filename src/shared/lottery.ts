/** A lottery running in a room, as shown next to the picture. Taking part happens on Bilibili's own page. */
export interface RoomLottery {
  /** `anchor`: 天选时刻; `red`: 人气红包. */
  kind: 'anchor' | 'red'
  id: number
  roomId: number
  /** Local clock, so the countdown does not depend on the server's. */
  endsAt: number
  /** Bilibili's own icon when the data carries one. */
  icon?: string
  title: string
  /** Conditions in Bilibili's words, e.g. 关注主播 or 粉丝团成员：10级及以上. */
  requirement?: string
}

export type LotteryUpdate =
  | { op: 'start'; lottery: RoomLottery }
  | { op: 'end'; kind: RoomLottery['kind']; id?: number }
  /** The push did not carry enough to show it; the room's lottery state has to be read again. */
  | { op: 'reread' }

export interface LotteryState {
  roomId: number
  lotteries: RoomLottery[]
  /** Local preferences, so every window showing the picture follows the same choice. */
  icon: boolean
  popup: boolean
}

export const lotteryKey = (lottery: Pick<RoomLottery, 'kind' | 'id' | 'roomId'>): string => `${lottery.roomId}:${lottery.kind}:${lottery.id}`
export const formatCountdown = (ms: number): string => {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const hours = Math.floor(total / 3600), minutes = Math.floor(total / 60) % 60, seconds = total % 60
  return `${hours ? `${hours}:${String(minutes).padStart(2, '0')}` : minutes}:${String(seconds).padStart(2, '0')}`
}

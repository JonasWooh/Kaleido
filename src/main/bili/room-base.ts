import { RISK_CODES } from '../reconnect'
import { BiliApiError, biliData } from './http'

export const ROOM_BATCH = 20
export const ROOM_PAUSE_MS = 10 * 60_000

// Live status, recording and favorite identity lookups all read this endpoint. One refusal applies to all of them.
let resumeAt = 0
let refusal: BiliApiError | undefined
/** Until when every read is refused without asking, after the site refused one; nothing when reads go out. */
export const roomBatchPausedUntil = (): number | undefined => refusal && Date.now() < resumeAt ? resumeAt : undefined
export async function readRoomBatch<T>(roomIds: readonly number[], parse: (raw: unknown, ids: readonly number[]) => Map<number, T>,
  options: { timeoutMs?: number } = {}): Promise<Map<number, T>> {
  const ids = roomIds.filter(id => Number.isSafeInteger(id) && id > 0).slice(0, ROOM_BATCH)
  if (!ids.length) return new Map()
  if (refusal && Date.now() < resumeAt) throw refusal
  const query = `${ids.map(id => `room_ids=${id}`).join('&')}&req_biz=web_room_componet`
  try {
    return parse(await biliData(`https://api.live.bilibili.com/xlive/web-room/v1/index/getRoomBaseInfo?${query}`, options.timeoutMs ? { timeoutMs: options.timeoutMs } : undefined), ids)
  } catch (error) {
    if (error instanceof BiliApiError && RISK_CODES.has(error.code)) {
      resumeAt = Date.now() + ROOM_PAUSE_MS
      refusal = error
    }
    throw error
  }
}

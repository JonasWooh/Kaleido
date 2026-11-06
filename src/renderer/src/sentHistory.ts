import { SENT_HISTORY_LIMIT } from '../../shared/community'

let limit: number = SENT_HISTORY_LIMIT.fallback
const sent = new Map<number, string[]>()
/** Changing the preference trims every room immediately, including rooms whose input is not mounted. */
export function configureSentHistory(value: number): void {
  limit = Number.isInteger(value) && value >= SENT_HISTORY_LIMIT.min && value <= SENT_HISTORY_LIMIT.max ? value : SENT_HISTORY_LIMIT.fallback
  for (const [roomId, list] of sent) if (list.length > limit) sent.set(roomId, list.slice(-limit))
}
/** Newest last, duplicates move to the end. Contents stay in memory for this run only. */
export function rememberSent(roomId: number, text: string): void {
  text = text.trim()
  if (!text) return
  const list = (sent.get(roomId) ?? []).filter(item => item !== text)
  list.push(text)
  sent.set(roomId, list.slice(-limit))
}
export const sentHistory = (roomId: number): readonly string[] => sent.get(roomId) ?? []

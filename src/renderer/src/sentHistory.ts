import { SENT_HISTORY_LIMIT } from '../../shared/community'

let limit: number = SENT_HISTORY_LIMIT.fallback
/**
 * By account and room (`uid:roomId`), like drafts.ts: after switching accounts, ↑ and 最近发送 must not offer what the
 * other account sent.
 */
const sent = new Map<string, string[]>()
const keyOf = (uid: number, roomId: number): string => `${uid}:${roomId}`
/** Changing the preference trims every room immediately, including rooms whose input is not mounted. */
export function configureSentHistory(value: number): void {
  limit = Number.isInteger(value) && value >= SENT_HISTORY_LIMIT.min && value <= SENT_HISTORY_LIMIT.max ? value : SENT_HISTORY_LIMIT.fallback
  for (const [key, list] of sent) if (list.length > limit) sent.set(key, list.slice(-limit))
}
/** Newest last, duplicates move to the end. Contents stay in memory for this run only. */
export function rememberSent(uid: number, roomId: number, text: string): void {
  text = text.trim()
  if (!text) return
  const key = keyOf(uid, roomId)
  const list = (sent.get(key) ?? []).filter(item => item !== text)
  list.push(text)
  sent.set(key, list.slice(-limit))
}
export const sentHistory = (uid: number, roomId: number): readonly string[] => sent.get(keyOf(uid, roomId)) ?? []

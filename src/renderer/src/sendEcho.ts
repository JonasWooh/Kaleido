import type { ChatEvent } from '@shared/types'

/** Bilibili normally echoes a sent danmaku within a second or two; past this, something is off. */
export const ECHO_TIMEOUT_MS = 6000

export type EchoMatch = { text: string } | { emoteId: string }

/** Whether a received message is the account's own copy of what was sent. Hidden identities echo with uid 0. */
export function isEcho(event: ChatEvent, selfUid: number, match: EchoMatch): boolean {
  if (event.kind !== 'danmaku' || (event.uid !== selfUid && event.uid !== 0)) return false
  return 'emoteId' in match ? event.emoteId === match.emoteId : event.text.trim() === match.text.trim()
}

interface Waiter { selfUid: number; match: EchoMatch; done: (seen: boolean) => void; timer: ReturnType<typeof setTimeout> }
const waiters = new Map<number, Set<Waiter>>()
let unsubscribe: (() => void) | undefined

/** Resolves true when the message comes back over the room's connection, false when it has not in time. */
export function waitForEcho(roomId: number, selfUid: number, match: EchoMatch, timeout = ECHO_TIMEOUT_MS): Promise<boolean> {
  return new Promise(resolve => {
    const room = waiters.get(roomId) ?? new Set<Waiter>()
    waiters.set(roomId, room)
    const finish = (seen: boolean): void => {
      clearTimeout(waiter.timer)
      room.delete(waiter)
      if (!room.size && waiters.get(roomId) === room) waiters.delete(roomId)
      if (!waiters.size) { unsubscribe?.(); unsubscribe = undefined }
      resolve(seen)
    }
    const waiter: Waiter = { selfUid, match, done: finish, timer: setTimeout(() => finish(false), timeout) }
    room.add(waiter)
    unsubscribe ??= window.api.rooms.onEvents(batches => {
      for (const batch of batches) {
        const targets = waiters.get(batch.roomId)
        if (!targets) continue
        for (const target of [...targets]) if (batch.events.some(event => isEcho(event, target.selfUid, target.match))) target.done(true)
      }
    })
  })
}

const MAX_SENT = 30
const sent = new Map<number, string[]>()
/** Recent messages by room for ↑ / ↓ in the input, newest last. Kept for this run only. */
export function rememberSent(roomId: number, text: string): void {
  const list = (sent.get(roomId) ?? []).filter(item => item !== text)
  list.push(text)
  sent.set(roomId, list.slice(-MAX_SENT))
}
export const sentHistory = (roomId: number): readonly string[] => sent.get(roomId) ?? []

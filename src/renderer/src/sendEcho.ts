import type { ChatEvent } from '@shared/types'
import { onRoomEvents } from './roomEvents'

/** Bilibili normally echoes a sent danmaku within a second or two; past this, something is off. */
export const ECHO_TIMEOUT_MS = 6000
/** A warning or error about one send describes the past, so it must not outlive that send by much. Long enough to read a sentence. */
export const SEND_PROBLEM_MS = 8000

export type EchoMatch = { text: string } | { emoteId: string }

/** Whether a received message is the account's own copy of what was sent. Hidden identities echo with uid 0. */
export function isEcho(event: ChatEvent, selfUid: number, match: EchoMatch): boolean {
  if (event.kind !== 'danmaku' || (event.uid !== selfUid && event.uid !== 0)) return false
  return 'emoteId' in match ? event.emoteId === match.emoteId : event.text.trim() === match.text.trim()
}

/** Resolves true when the message comes back over the room's connection, false when it has not in time. */
export function waitForEcho(roomId: number, selfUid: number, match: EchoMatch, timeout = ECHO_TIMEOUT_MS): Promise<boolean> {
  return new Promise(resolve => {
    const finish = (seen: boolean): void => {
      clearTimeout(timer)
      off()
      resolve(seen)
    }
    const off = onRoomEvents(({ events }) => {
      if (events.some(event => isEcho(event, selfUid, match))) finish(true)
    }, roomId)
    const timer = setTimeout(() => finish(false), timeout)
  })
}

export { rememberSent, sentHistory } from './sentHistory'

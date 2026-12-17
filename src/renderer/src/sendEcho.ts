import type { ChatEvent } from '@shared/types'
import { onRoomEvents } from './roomEvents'

/** Bilibili normally echoes a sent danmaku within a second or two; past this, something is off. */
export const ECHO_TIMEOUT_MS = 6000
/** A warning or error about one send describes the past, so it must not outlive that send by much. Long enough to read a sentence. */
export const SEND_PROBLEM_MS = 8000

/** The request reached B 站 with no answer (`SendDanmakuResult.unconfirmed`): the echo is the only way to tell. */
export const UNCONFIRMED_WAIT = '未收到回执，核对回显中…'
export const UNCONFIRMED = '未收到回执和回显，请核对后再发'

export type EchoMatch = { text: string } | { emoteId: string }

/** Whether a received message is the account's own copy of what was sent. Hidden identities echo with uid 0. */
export function isEcho(event: ChatEvent, selfUid: number, match: EchoMatch): boolean {
  if (event.kind !== 'danmaku' || (event.uid !== selfUid && event.uid !== 0)) return false
  return 'emoteId' in match ? event.emoteId === match.emoteId : event.text.trim() === match.text.trim()
}

/** Only a guard against a send whose answer never comes: every caller ends the watch through `answered` or `stop`. */
const ECHO_WATCH_LIMIT_MS = 60_000

export interface EchoWatch {
  /** True when the copy came back over the room's connection (at any point since the watch began), false otherwise. */
  readonly seen: Promise<boolean>
  /** The send has its answer: the copy has `timeout` more to arrive. A slow answer (a lost reply takes the full request timeout) still leaves the whole wait. */
  answered(timeout?: number): void
  /** Nothing will read the result (the send failed): stop listening now. */
  stop(): void
}

/** Start listening before sending: the copy can arrive while the send request is still returning. */
export function watchForEcho(roomId: number, selfUid: number, match: EchoMatch): EchoWatch {
  let done = false, resolveSeen!: (seen: boolean) => void
  const seen = new Promise<boolean>(resolve => { resolveSeen = resolve })
  const finish = (value: boolean): void => {
    if (done) return
    done = true
    clearTimeout(timer)
    off()
    resolveSeen(value)
  }
  const off = onRoomEvents(({ events }) => {
    if (events.some(event => isEcho(event, selfUid, match))) finish(true)
  }, roomId)
  let timer = setTimeout(() => finish(false), ECHO_WATCH_LIMIT_MS)
  return {
    seen,
    answered: (timeout = ECHO_TIMEOUT_MS) => {
      if (done) return
      clearTimeout(timer)
      timer = setTimeout(() => finish(false), timeout)
    },
    stop: () => finish(false),
  }
}

export { rememberSent, sentHistory } from './sentHistory'

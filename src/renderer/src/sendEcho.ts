import type { ChatEvent } from '@shared/types'
import { onRoomEvents } from './roomEvents'
import { currentSelfName } from './selfName'

/** Bilibili normally echoes a sent danmaku within a second or two; past this, something is off. */
export const ECHO_TIMEOUT_MS = 6000
/** A warning or error about one send describes the past, so it must not outlive that send by much. Long enough to read a sentence. */
export const SEND_PROBLEM_MS = 8000

/** The request reached B 站 with no answer (`SendDanmakuResult.unconfirmed`): the echo is the only way to tell. */
export const UNCONFIRMED_WAIT = '未收到回执，核对回显中…'
export const UNCONFIRMED = '未收到回执和回显，请核对后再发'

/** No answer to the send, and only a hidden sender's copy came back (EchoSeen 'same'). */
export const UNCONFIRMED_SAME = '未收到回执，直播间有同样内容，请核对'

export type EchoMatch = { text: string; replyUid?: number } | { emoteId: string }
/**
 * How a sent message came back. `own`: under this account's uid. `same`: the same words from a hidden sender (uid 0),
 * which is how a hidden identity's own copy arrives, but also anyone else hidden saying the same, as a +1 of a line the
 * room is repeating often is. Only `own` is said to be 「已出现在直播间」. `false`: nothing came back in time.
 */
export type EchoSeen = 'own' | 'same' | false

/** Whether a received message is the account's copy of what was sent, and how sure that is (EchoSeen). */
export function isEcho(event: ChatEvent, selfUid: number, match: EchoMatch, selfName = ''): EchoSeen {
  if (event.kind !== 'danmaku' || (event.uid !== selfUid && event.uid !== 0)) return false
  if (event.replyTo?.uid !== ('text' in match ? match.replyUid : undefined)) return false
  if (!('emoteId' in match ? event.emoteId === match.emoteId : event.text.trim() === match.text.trim())) return false
  // A hidden sender that still shows this account's name is this account. B 站 currently blanks hidden senders' names
  // ('' or 「神秘观众」, tests/parse.test.ts), so today this does not match and a hidden copy stays `same`.
  const name = selfName.trim()
  return event.uid !== 0 || (name !== '' && event.uname.trim() === name) ? 'own' : 'same'
}

/** Only a guard against a send whose answer never comes: every caller ends the watch through `answered` or `stop`. */
const ECHO_WATCH_LIMIT_MS = 60_000

/** After a hidden sender's copy (`same`), how long this account's own copy may still come before `same` is the answer. */
export const SAME_GRACE_MS = 1000

export interface EchoWatch {
  /** How the copy came back over the room's connection (at any point since the watch began), false when it did not. */
  readonly seen: Promise<EchoSeen>
  /** The send has its answer: the copy has `timeout` more to arrive. A slow answer (a lost reply takes the full request timeout) still leaves the whole wait. */
  answered(timeout?: number): void
  /** Nothing will read the result (the send failed): stop listening now. */
  stop(): void
}

/** Start listening before sending: the copy can arrive while the send request is still returning. */
export function watchForEcho(roomId: number, selfUid: number, match: EchoMatch): EchoWatch {
  let done = false, same = false, resolveSeen!: (seen: EchoSeen) => void
  /** When the wait ends, once the send has its answer. */
  let deadline: number | undefined
  const seen = new Promise<EchoSeen>(resolve => { resolveSeen = resolve })
  const finish = (value: EchoSeen): void => {
    if (done) return
    done = true
    clearTimeout(timer)
    off()
    resolveSeen(value)
  }
  const waitFor = (ms: number): void => {
    clearTimeout(timer)
    timer = setTimeout(() => finish(same ? 'same' : false), Math.max(0, ms))
  }
  const off = onRoomEvents(({ events }) => {
    const name = currentSelfName()
    for (const event of events) {
      const found = isEcho(event, selfUid, match, name)
      if (found === 'own') { finish('own'); return }
      // The account's own copy usually follows within a moment when this one was someone else's.
      if (found === 'same' && !same) { same = true; if (deadline !== undefined) waitFor(Math.min(SAME_GRACE_MS, deadline - Date.now())) }
    }
  }, roomId)
  let timer = setTimeout(() => finish(same ? 'same' : false), ECHO_WATCH_LIMIT_MS)
  return {
    seen,
    answered: (timeout = ECHO_TIMEOUT_MS) => {
      if (done) return
      deadline = Date.now() + timeout
      waitFor(same ? Math.min(SAME_GRACE_MS, timeout) : timeout)
    },
    stop: () => finish(false),
  }
}

export { rememberSent, sentHistory } from './sentHistory'

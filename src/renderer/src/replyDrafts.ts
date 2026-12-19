/**
 * Unsent comments, per account and dynamic, for this window's lifetime (memory only, never written to disk). Leaving the
 * comments page by Esc, 返回, ✕ or a click outside the drawer keeps what was typed; opening the same dynamic again with
 * the same account brings it back with the comment it answered. Another account never sees it, like the danmaku drafts
 * (drafts.ts). A comment that was published, or a composer emptied by hand, leaves nothing.
 *
 * A comment still being sent is marked too: a page opened again before the reply comes back shows it as sending (so
 * it cannot be sent twice) and hears how it ended.
 */
export interface ReplyDraft { text: string; answer?: { root: string; parent: string; name: string } }

/** The oldest beyond this many are dropped. */
export const MAX_REPLY_DRAFTS = 50
const drafts = new Map<string, ReplyDraft>()
type SentListener = (sent: boolean, what: ReplyDraft) => void
/** What went out, and the pages waiting to hear how it ends. */
const sending = new Map<string, { what: ReplyDraft; listeners: Set<SentListener> }>()
const keyOf = (uid: number, id: string): string => `${uid}:${id}`

export const readDraft = (uid: number, id: string): ReplyDraft | undefined => drafts.get(keyOf(uid, id))

/** Empty text removes the draft; anything else becomes the newest one. */
export function keepDraft(uid: number, id: string, draft: ReplyDraft): void {
  const key = keyOf(uid, id)
  drafts.delete(key)
  if (!draft.text) return
  drafts.set(key, draft)
  if (drafts.size > MAX_REPLY_DRAFTS) drafts.delete(drafts.keys().next().value!)
}

export function dropDraft(uid: number, id: string): void { drafts.delete(keyOf(uid, id)) }

/**
 * The composer once `sent` is published. Untouched since: emptied, keeping only a comment picked to answer meanwhile.
 * Typed on while it was being sent: left as it is, with the comment it answers, so nothing written is lost.
 */
export function afterSent(now: ReplyDraft, sent: ReplyDraft): ReplyDraft {
  if (now.text !== sent.text) return now
  return now.answer && now.answer.parent !== sent.answer?.parent ? { text: '', answer: now.answer } : { text: '' }
}

export const isSending = (uid: number, id: string): boolean => sending.has(keyOf(uid, id))

/** Before the request goes out, with the composer as it was sent. */
export function startSending(uid: number, id: string, what: ReplyDraft): void {
  const key = keyOf(uid, id)
  if (!sending.has(key)) sending.set(key, { what, listeners: new Set() })
}

/**
 * When the request settles: a published comment leaves no draft unless more was typed meanwhile (afterSent); a failed
 * one keeps it. Listeners hear either way, with what was sent.
 */
export function endSending(uid: number, id: string, sent: boolean): void {
  const key = keyOf(uid, id), entry = sending.get(key)
  sending.delete(key)
  if (!entry) return
  const draft = drafts.get(key)
  if (sent && draft && !afterSent(draft, entry.what).text) drafts.delete(key)
  entry.listeners.forEach(listener => listener(sent, entry.what))
}

/** Hears how the comment being sent for `id` ends; nothing when none is. Returns the unsubscribe. */
export function onSendEnd(uid: number, id: string, listener: SentListener): () => void {
  const listeners = sending.get(keyOf(uid, id))?.listeners
  if (!listeners) return () => {}
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

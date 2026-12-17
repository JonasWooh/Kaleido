/**
 * Unsent comments, per dynamic, for this window's lifetime (memory only, never written to disk). Leaving the comments
 * page by Esc, 返回, ✕ or a click outside the drawer keeps what was typed; opening the same dynamic again brings it
 * back with the comment it answered. A comment that was published, or a composer emptied by hand, leaves nothing.
 *
 * A comment still being sent is marked too: a page opened again before the reply comes back shows it as sending (so
 * it cannot be sent twice) and hears how it ended.
 */
export interface ReplyDraft { text: string; answer?: { root: string; parent: string; name: string } }

/** The oldest beyond this many are dropped. */
export const MAX_REPLY_DRAFTS = 50
const drafts = new Map<string, ReplyDraft>()
type SentListener = (sent: boolean) => void
const sending = new Map<string, Set<SentListener>>()

export const readDraft = (id: string): ReplyDraft | undefined => drafts.get(id)

/** Empty text removes the draft; anything else becomes the newest one. */
export function keepDraft(id: string, draft: ReplyDraft): void {
  drafts.delete(id)
  if (!draft.text) return
  drafts.set(id, draft)
  if (drafts.size > MAX_REPLY_DRAFTS) drafts.delete(drafts.keys().next().value!)
}

export function dropDraft(id: string): void { drafts.delete(id) }

export const isSending = (id: string): boolean => sending.has(id)

/** Before the request goes out. */
export function startSending(id: string): void { if (!sending.has(id)) sending.set(id, new Set()) }

/** When the request settles: a published comment leaves no draft; a failed one keeps it. Listeners hear either way. */
export function endSending(id: string, sent: boolean): void {
  const listeners = sending.get(id)
  sending.delete(id)
  if (sent) drafts.delete(id)
  listeners?.forEach(listener => listener(sent))
}

/** Hears how the comment being sent for `id` ends; nothing when none is. Returns the unsubscribe. */
export function onSendEnd(id: string, listener: SentListener): () => void {
  const listeners = sending.get(id)
  if (!listeners) return () => {}
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

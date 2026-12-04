/**
 * "Show this saved record in its column": asked from the search panel, carried out by the room's own message list.
 * The app brings the column into view (opening the room when needed); the list then loads the records around the hit
 * into its reading window. The two meet here, so neither needs handlers passed down through the columns.
 */
type Show = (seq: number) => void
const lists = new Map<number, Show>()
const waiting = new Map<number, { seq: number; timer: ReturnType<typeof setTimeout> }>()
let openRoom: ((roomId: number) => Promise<unknown>) | undefined
/** A request for a room whose list never appears (the room went to the wall, opening failed) is dropped after this. */
const WAIT_MS = 10_000

export function hostHistoryJump(open: (roomId: number) => Promise<unknown>): () => void {
  openRoom = open
  return () => { if (openRoom === open) openRoom = undefined }
}

/** The message list of an open column. A request that was waiting for it is delivered at once. */
export function onHistoryJump(roomId: number, show: Show): () => void {
  lists.set(roomId, show)
  const pending = waiting.get(roomId)
  // Delivered to whichever list is registered once this commit is over: in development React mounts every effect
  // twice, and the list that saw the request first is already gone by then.
  if (pending) { clearTimeout(pending.timer); waiting.delete(roomId); queueMicrotask(() => lists.get(roomId)?.(pending.seq)) }
  return () => { if (lists.get(roomId) === show) lists.delete(roomId) }
}

export async function showInColumn(roomId: number, seq: number): Promise<void> {
  const earlier = waiting.get(roomId)
  if (earlier) clearTimeout(earlier.timer)
  waiting.set(roomId, { seq, timer: setTimeout(() => waiting.delete(roomId), WAIT_MS) })
  await openRoom?.(roomId)
  const pending = waiting.get(roomId), show = lists.get(roomId)
  if (!pending || pending.seq !== seq || !show) return
  clearTimeout(pending.timer); waiting.delete(roomId)
  show(seq)
}
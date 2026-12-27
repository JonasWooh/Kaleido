/**
 * A reload (Ctrl+R, or 重新加载界面 after a crash) keeps the rooms connected: the new page restores its saved list and
 * asks for them again, finding them open. The saved list covers the usual paths: a room asked for is saved before the
 * request goes out, and a failed restore the user removes is closed by the page (`letGo` in useRooms). This is the
 * backstop for a room open in the main process that the saved list does not have, so the new page never asks for it
 * and it would stay connected, saving messages and counting as opened, until the app quits: a save that failed, or a
 * join the old page sent that only finished after the page was replaced (a wall-only one most of all, as the wall-only
 * rooms are closed on a reload before it lands).
 *
 * So the rooms open when the page is replaced are noted, each one the new page asks for is taken off the note, a join
 * of the old page that finishes later is added to it, and once the new page has restored its rooms it says which it
 * keeps: the rest of the note is closed. Only rooms the old page had are ever closed here, and never one the new page
 * has asked for, so a room opened in the new page meanwhile (by a short number not known yet, say) cannot be caught.
 */
export interface RoomReconciler {
  /** Which page is current: a join notes it before it starts, to tell afterwards whether the page it came from is gone. */
  page(): number
  /** The page is being replaced: every room open now was the old page's. */
  pageReplaced(): void
  /** Still open from the previous page, before this page has claimed it or finished its restore. */
  inherited(roomId: number): boolean
  /** The current page asked for this room: it is its own now. */
  claimed(roomId: number): void
  /**
   * A join the old page sent finished after the page was replaced. Left alone if the new page has asked for the room
   * too; noted with the old page's rooms if the new page has not reported yet; otherwise closed now (true), as the
   * report would have. A room paying is never closed.
   */
  orphaned(roomId: number): boolean
  /** The new page has restored its rooms and keeps `keep` (columns, failed restores still listed, wall rooms). */
  reconcile(keep: readonly number[]): number[]
}

export function createRoomReconciler(deps: {
  openRooms: () => Iterable<number>
  close: (roomId: number) => void
  /** A payment for the room is under way: the room stays, as a close from the page would be refused. */
  busy: (roomId: number) => boolean
}): RoomReconciler {
  let inherited = new Set<number>(), asked = new Set<number>(), page = 0, reported = false
  return {
    page: () => page,
    pageReplaced() {
      page++
      inherited = new Set(deps.openRooms())
      asked = new Set()
      reported = false
    },
    inherited: roomId => inherited.has(roomId),
    claimed(roomId) {
      inherited.delete(roomId)
      asked.add(roomId)
    },
    orphaned(roomId) {
      if (asked.has(roomId)) return false
      if (!reported) { inherited.add(roomId); return false }
      if (deps.busy(roomId)) return false
      deps.close(roomId)
      return true
    },
    reconcile(keep) {
      const kept = new Set(keep), open = new Set(deps.openRooms()), closed: number[] = []
      // Once per page: later reports (a second restore pass, a page that reports twice) find nothing left.
      const candidates = [...inherited]
      inherited = new Set()
      reported = true
      for (const roomId of candidates) {
        if (kept.has(roomId) || !open.has(roomId) || deps.busy(roomId)) continue
        deps.close(roomId)
        closed.push(roomId)
      }
      return closed
    },
  }
}

/** The page's list, checked: room numbers only, and no more than a page can hold. */
export function keptRooms(value: unknown): number[] {
  if (!Array.isArray(value) || value.length > 1000 || !value.every(id => Number.isSafeInteger(id) && id > 0)) throw new Error('无效的直播间列表')
  return value as number[]
}

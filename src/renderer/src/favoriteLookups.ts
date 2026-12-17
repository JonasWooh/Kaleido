import type { RoomInfo } from '@shared/types'

/** What a favorite's card shows of its room: the batch read has no avatar, and keeps the title when it has none. */
export type DirectoryStatus = Partial<Pick<RoomInfo, 'title' | 'liveStatus' | 'anchorFace'>>

/** How long a favorite's own lookup (signed, one room each) stands before it is asked again, unless 刷新 is pressed. */
export const LOOKUP_RETRY_MS = 10 * 60_000

interface Lookup {
  /** When it was last asked for. */
  at: number
  /** Its last answer; unset when that failed. */
  status?: DirectoryStatus
  /** The avatar it last found: an avatar does not go out of date with the state, so a failed lookup keeps it. */
  face?: string
  /** Asked for and not answered yet (by either copy of the list). */
  pending?: boolean
}

export interface LookupPlan {
  /** Rooms to look up one by one now. */
  single: number[]
  /** Rooms the batch did not answer whose own lookup is recent enough to show again: unset status, it failed. */
  reuse: { roomId: number; status?: DirectoryStatus; at: number }[]
}

/**
 * The favorites page's lookups of single rooms, kept outside the page: the 直播列表 is mounted only while it is open,
 * in the toolbox drawer and in the focus navigation each, so a limit kept by one mounted copy started again every time
 * the drawer was opened (2026-12-17: a hundred signed lookups on each reopen with 开播提醒 off).
 */
export function createFavoriteLookups() {
  const lookups = new Map<number, Lookup>()
  return {
    /** The avatars found so far, to show at once when the list is opened again. */
    faces(): Record<number, DirectoryStatus> {
      const known: Record<number, DirectoryStatus> = {}
      for (const [roomId, { face }] of lookups) if (face) known[roomId] = { anchorFace: face }
      return known
    },
    /**
     * Which of `ids` get a lookup of their own after the batch read: a room the batch did not answer, and once for an
     * avatar nothing here knows yet. At most every ten minutes per room, unless `forced`; meanwhile a room the batch
     * did not answer shows its last answer again. A room in `failed` is not asked again one by one.
     */
    plan({ ids, read, failed, hasFace, forced, now }: {
      ids: readonly number[]; read: ReadonlySet<number>; failed: ReadonlySet<number>
      hasFace: (roomId: number) => boolean; forced: boolean; now: number
    }): LookupPlan {
      const single: number[] = [], reuse: LookupPlan['reuse'] = []
      for (const roomId of ids) {
        if (failed.has(roomId)) continue
        const last = lookups.get(roomId)
        // Already on its way for the other copy: its answer reaches this one at the next read.
        if (last?.pending) continue
        const due = forced || !last || now - last.at >= LOOKUP_RETRY_MS
        if (!read.has(roomId)) {
          if (due) single.push(roomId)
          else reuse.push({ roomId, status: last!.status, at: last!.at })
        } else if (due && !hasFace(roomId) && !last?.face) single.push(roomId)
      }
      return { single, reuse }
    },
    /** Marked when asked, so a second copy of the list opened meanwhile does not ask for the same room. */
    started(roomId: number, now: number): void {
      lookups.set(roomId, { ...lookups.get(roomId), at: now, pending: true })
    },
    /** Recorded whether or not the list that asked is still open. Unset `status`: the lookup failed. */
    finished(roomId: number, status?: DirectoryStatus): void {
      const last = lookups.get(roomId)
      lookups.set(roomId, { at: last?.at ?? 0, status, face: status?.anchorFace || last?.face })
    },
  }
}

/**
 * A round of answers laid over what the cards show. Unset patch: the read failed, and the card keeps what it had (the
 * list marks it 状态获取失败). Until 2026-12-17 a failure cleared the title and the state, so a short network drop or a
 * risk-control refusal on the 60-second refresh turned every card into 「—」 with an empty title.
 */
export function mergeDirectoryStatuses(previous: Readonly<Record<number, DirectoryStatus | undefined>>,
  answers: Iterable<readonly [number, DirectoryStatus | undefined]>): Record<number, DirectoryStatus | undefined> {
  const next = { ...previous }
  for (const [roomId, patch] of answers) if (patch) next[roomId] = { ...previous[roomId], ...patch }
  return next
}

/** The one the page uses: shared by both copies of the list, and kept while it is closed. */
export const favoriteLookups = createFavoriteLookups()

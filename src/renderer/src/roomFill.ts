import type { RoomInfo } from '@shared/types'
import type { RoomView } from './useRooms'
import { mergeSuperChats } from './superChats'

/** A room opened without its pinned SCs is read once more this long after it opened, plus up to `FILL_JITTER_MS`. */
export const FILL_DELAY_MS = 30_000
export const FILL_JITTER_MS = 15_000

/**
 * The room was read with the fallback lookup (`room_init`, when the signed one was refused or failed): it has no
 * pinned SCs, and may lack the avatar and the SC switch. The full lookup always gives `superChats`, empty or not.
 */
export const lacksPinned = (info: RoomInfo): boolean => info.superChats === undefined

/**
 * What a later full read adds to a room opened from the fallback: the pinned SCs, and only the details still missing.
 * The live state and a title the room already has are left alone: pushes keep them, and may be newer than the read.
 */
export function fillRoomView(room: RoomView, fresh: RoomInfo): RoomView {
  const { info } = room
  if (info.roomId !== fresh.roomId) return room
  const next: RoomInfo = { ...info }
  let changed = false
  const take = <K extends keyof RoomInfo>(key: K, missing: boolean): void => {
    if (missing && fresh[key] !== undefined && fresh[key] !== info[key]) { next[key] = fresh[key]; changed = true }
  }
  take('anchorName', !info.anchorName)
  take('anchorFace', !info.anchorFace)
  take('superChatCapability', info.superChatCapability === undefined)
  take('areaId', info.areaId === undefined)
  take('parentAreaId', info.parentAreaId === undefined)
  if (info.titleUnavailable && !fresh.titleUnavailable) { next.title = fresh.title; next.titleUnavailable = false; changed = true }
  const superChats = mergeSuperChats(room.superChats, fresh.superChats ?? [])
  if (!changed && superChats === room.superChats) return room
  return { ...room, info: changed ? next : info, superChats }
}

/**
 * What a 刷新 read replaces. It may come from the fallback lookup too, whose name is empty and which has no avatar: a
 * name or avatar already shown stays, as in `fillRoomView`. The rest is newer than what the room had, so it replaces it.
 */
export function refreshedRoomInfo(info: RoomInfo, fresh: Omit<RoomInfo, 'superChats'>): RoomInfo {
  return { ...info, ...fresh, anchorName: fresh.anchorName || info.anchorName, ...(fresh.anchorFace || !info.anchorFace ? {} : { anchorFace: info.anchorFace }) }
}

type Timer = ReturnType<typeof setTimeout>

/**
 * Reads each open room that lacks its pinned SCs once more, a while after it opened: the refusal behind the fallback is
 * usually brief, and the rooms opened together (a restore) are spread out. One read per opening; a failed one is left
 * to 刷新. A room closed before its read, or while it runs, gets nothing; opened again, it starts over.
 */
export class RoomFiller {
  private readonly rooms = new Map<number, { timer?: Timer }>()

  constructor(private readonly deps: {
    read: (roomId: number) => Promise<RoomInfo>
    apply: (info: RoomInfo) => void
    delay?: () => number
    setTimer?: (run: () => void, ms: number) => Timer
    clearTimer?: (timer: Timer) => void
  }) {}

  /** With the open rooms, each time they change. */
  sync(open: readonly RoomInfo[]): void {
    const ids = new Set<number>()
    for (const info of open) {
      ids.add(info.roomId)
      if (this.rooms.has(info.roomId) || !lacksPinned(info)) continue
      const entry: { timer?: Timer } = {}
      const { roomId } = info
      const delay = this.deps.delay?.() ?? FILL_DELAY_MS + Math.random() * FILL_JITTER_MS
      entry.timer = (this.deps.setTimer ?? setTimeout)(() => { entry.timer = undefined; this.read(roomId, entry) }, delay) as Timer
      this.rooms.set(roomId, entry)
    }
    for (const [roomId, entry] of this.rooms) if (!ids.has(roomId)) this.forget(roomId, entry)
  }

  /**
   * The room has its pinned SCs now (a 刷新 read them): its read is dropped, waiting or running. The room stays known,
   * so it is not read again while it is open; the next `sync` forgets it if it is not open.
   */
  done(roomId: number): void {
    const entry = this.rooms.get(roomId)
    if (entry?.timer !== undefined) (this.deps.clearTimer ?? clearTimeout)(entry.timer)
    this.rooms.set(roomId, {})
  }

  dispose(): void { for (const [roomId, entry] of this.rooms) this.forget(roomId, entry) }

  private forget(roomId: number, entry: { timer?: Timer }): void {
    if (entry.timer !== undefined) (this.deps.clearTimer ?? clearTimeout)(entry.timer)
    this.rooms.delete(roomId)
  }

  private read(roomId: number, entry: { timer?: Timer }): void {
    this.deps.read(roomId).then(info => {
      if (this.rooms.get(roomId) === entry && info?.roomId === roomId) this.deps.apply(info)
    }, () => { /* the room works without them */ })
  }
}

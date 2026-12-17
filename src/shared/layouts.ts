/** A saved set of rooms, in column order, with their widths. Local UI preference only (like favorites). */
export interface SavedLayout {
  id: string
  name: string
  rooms: LayoutRoom[]
  /** Custom column widths by room ID. Other rooms use the default width. */
  widths: Record<string, number>
  /** Rooms whose picture was open when saved; absent on layouts saved by older versions. */
  players?: number[]
  updatedAt: number
}
export interface LayoutRoom { roomId: number; label: string }

export const MAX_LAYOUTS = 20
export const MAX_LAYOUT_NAME = 30
export const MAX_LAYOUT_ROOMS = 30

const validRoomId = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0

/** Drops anything malformed; widths outside `validWidth` are dropped, not clamped. */
export function normalizeLayouts(value: unknown, validWidth: (width: number) => boolean): SavedLayout[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const layouts: SavedLayout[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const v = item as Partial<SavedLayout>
    const name = typeof v.name === 'string' ? v.name.trim().slice(0, MAX_LAYOUT_NAME) : ''
    if (typeof v.id !== 'string' || !v.id || seen.has(v.id) || !name || !Array.isArray(v.rooms)) continue
    const ids = new Set<number>()
    const rooms: LayoutRoom[] = []
    for (const room of v.rooms) {
      if (!room || !validRoomId(room.roomId) || ids.has(room.roomId)) continue
      ids.add(room.roomId)
      rooms.push({ roomId: room.roomId, label: typeof room.label === 'string' && room.label ? room.label.slice(0, 60) : `直播间 ${room.roomId}` })
    }
    if (!rooms.length) continue
    const widths: Record<string, number> = {}
    if (v.widths && typeof v.widths === 'object') {
      for (const [id, width] of Object.entries(v.widths)) {
        if (ids.has(Number(id)) && typeof width === 'number' && Number.isFinite(width) && validWidth(width)) widths[id] = Math.round(width)
      }
    }
    seen.add(v.id)
    layouts.push({ id: v.id, name, rooms: rooms.slice(0, MAX_LAYOUT_ROOMS), widths,
      ...(Array.isArray(v.players) ? { players: v.players.filter(id => ids.has(id)) } : {}),
      updatedAt: Number.isFinite(v.updatedAt) ? v.updatedAt! : 0 })
    if (layouts.length >= MAX_LAYOUTS) break
  }
  return layouts
}

/** What switching from the open rooms to a layout does: rooms to close and rooms to open (in layout order). */
export function layoutPlan(open: readonly number[], layout: Pick<SavedLayout, 'rooms'>): { close: number[]; open: LayoutRoom[] } {
  const target = new Set(layout.rooms.map((room) => room.roomId))
  return { close: open.filter((id) => !target.has(id)), open: layout.rooms.filter((room) => !open.includes(room.roomId)) }
}

/**
 * The open columns are the layout: same rooms, same order, same widths (a width set to `defaultWidth` counts as none
 * set) and, for layouts that saved them, the same pictures open.
 */
export function isCurrentLayout(open: readonly number[], layout: SavedLayout, widths: Readonly<Record<string, number>>,
  playerOpen: (roomId: number) => boolean, defaultWidth?: number): boolean {
  return open.length === layout.rooms.length && layout.rooms.every(({ roomId }, i) =>
    roomId === open[i] && (widths[roomId] ?? defaultWidth) === (layout.widths[roomId] ?? defaultWidth) &&
    (layout.players === undefined || playerOpen(roomId) === layout.players.includes(roomId)))
}


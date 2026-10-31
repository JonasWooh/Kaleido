import { useCallback, useEffect, useRef, useState } from 'react'

/** A saved set of rooms, in column order, with their widths. Local UI preference only (like favorites). */
export interface SavedLayout {
  id: string
  name: string
  rooms: LayoutRoom[]
  /** Column widths by room ID; rooms without one share the row as usual. */
  widths: Record<string, number>
  updatedAt: number
}
export interface LayoutRoom { roomId: number; label: string }

export const MAX_LAYOUTS = 20
export const MAX_LAYOUT_NAME = 30
export const MAX_LAYOUT_ROOMS = 30
const KEY = 'layouts.v1'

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
        if (ids.has(Number(id)) && typeof width === 'number' && Number.isFinite(width) && validWidth(width)) widths[id] = width
      }
    }
    seen.add(v.id)
    layouts.push({ id: v.id, name, rooms: rooms.slice(0, MAX_LAYOUT_ROOMS), widths,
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

export function isCurrentLayout(open: readonly number[], layout: Pick<SavedLayout, 'rooms'>): boolean {
  return open.length === layout.rooms.length && layout.rooms.every((room, i) => room.roomId === open[i])
}

/** Saved layouts plus edits; every edit is written to localStorage. */
export function useLayouts(validWidth: (width: number) => boolean) {
  const [layouts, setLayouts] = useState<SavedLayout[]>(() => {
    try { return normalizeLayouts(JSON.parse(localStorage.getItem(KEY) ?? '[]'), validWidth) } catch { return [] }
  })
  // Validation reads the latest list synchronously, so errors can be thrown to the caller.
  const latest = useRef(layouts)
  latest.current = layouts
  useEffect(() => {
    try { localStorage.setItem(KEY, JSON.stringify(layouts)) } catch { /* a convenience only */ }
  }, [layouts])

  const save = useCallback((name: string, rooms: LayoutRoom[], widths: Record<string, number>): SavedLayout => {
    const trimmed = name.trim().slice(0, MAX_LAYOUT_NAME)
    if (!trimmed) throw new Error('请输入方案名称')
    if (!rooms.length) throw new Error('先打开至少一个直播间')
    if (rooms.length > MAX_LAYOUT_ROOMS) throw new Error(`一个方案最多 ${MAX_LAYOUT_ROOMS} 个直播间`)
    if (latest.current.length >= MAX_LAYOUTS) throw new Error(`最多保存 ${MAX_LAYOUTS} 个方案`)
    if (latest.current.some((item) => item.name === trimmed)) throw new Error('已有同名方案，请换个名字或覆盖它')
    const layout: SavedLayout = { id: crypto.randomUUID(), name: trimmed, rooms, widths, updatedAt: Date.now() }
    latest.current = [...latest.current, layout]
    setLayouts(latest.current)
    return layout
  }, [])
  const overwrite = useCallback((id: string, rooms: LayoutRoom[], widths: Record<string, number>) => {
    if (!rooms.length) throw new Error('先打开至少一个直播间')
    setLayouts((current) => current.map((item) => item.id === id ? { ...item, rooms: rooms.slice(0, MAX_LAYOUT_ROOMS), widths, updatedAt: Date.now() } : item))
  }, [])
  const rename = useCallback((id: string, name: string) => {
    const trimmed = name.trim().slice(0, MAX_LAYOUT_NAME)
    if (!trimmed) throw new Error('请输入方案名称')
    if (latest.current.some((item) => item.id !== id && item.name === trimmed)) throw new Error('已有同名方案')
    setLayouts((current) => current.map((item) => item.id === id ? { ...item, name: trimmed } : item))
  }, [])
  const remove = useCallback((id: string) => setLayouts((current) => current.filter((item) => item.id !== id)), [])
  return { layouts, save, overwrite, rename, remove }
}

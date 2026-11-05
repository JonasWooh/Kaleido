import { useCallback, useEffect, useRef, useState } from 'react'
import { normalizeLayouts, MAX_LAYOUTS, MAX_LAYOUT_NAME, MAX_LAYOUT_ROOMS, type SavedLayout, type LayoutRoom } from '../../shared/layouts'
import { STORAGE_KEYS } from '../../shared/storageKeys'
export { normalizeLayouts, layoutPlan, isCurrentLayout, MAX_LAYOUTS, MAX_LAYOUT_NAME, MAX_LAYOUT_ROOMS, type SavedLayout, type LayoutRoom } from '../../shared/layouts'
const KEY = STORAGE_KEYS.layouts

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
  useEffect(() => {
    const read = (event: StorageEvent) => {
      if (event.key !== KEY && event.key !== null) return
      try { const next = normalizeLayouts(JSON.parse(localStorage.getItem(KEY) ?? '[]'), validWidth); latest.current = next; setLayouts(next) } catch { /* Keep the last valid list. */ }
    }
    window.addEventListener('storage', read)
    return () => window.removeEventListener('storage', read)
  }, [validWidth])

  const save = useCallback((name: string, rooms: LayoutRoom[], widths: Record<string, number>, players: number[] = []): SavedLayout => {
    const trimmed = name.trim().slice(0, MAX_LAYOUT_NAME)
    if (!trimmed) throw new Error('请输入方案名称')
    if (!rooms.length) throw new Error('先打开至少一个直播间')
    if (rooms.length > MAX_LAYOUT_ROOMS) throw new Error(`一个方案最多 ${MAX_LAYOUT_ROOMS} 个直播间`)
    if (latest.current.length >= MAX_LAYOUTS) throw new Error(`最多保存 ${MAX_LAYOUTS} 个方案`)
    if (latest.current.some((item) => item.name === trimmed)) throw new Error('已有同名方案，请换个名字或覆盖它')
    const layout: SavedLayout = { id: crypto.randomUUID(), name: trimmed, rooms, widths, players, updatedAt: Date.now() }
    latest.current = [...latest.current, layout]
    setLayouts(latest.current)
    return layout
  }, [])
  const overwrite = useCallback((id: string, rooms: LayoutRoom[], widths: Record<string, number>, players: number[] = []) => {
    if (!rooms.length) throw new Error('先打开至少一个直播间')
    setLayouts((current) => current.map((item) => item.id === id ? { ...item, rooms: rooms.slice(0, MAX_LAYOUT_ROOMS), widths, players, updatedAt: Date.now() } : item))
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

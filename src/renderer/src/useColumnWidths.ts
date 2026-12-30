import { useCallback, useEffect, useLayoutEffect, useState, type RefObject } from 'react'

export const MIN_COLUMN_WIDTH = 340
export const MAX_COLUMN_WIDTH = 1400
export const DEFAULT_COLUMN_WIDTH = 500
const STORAGE_KEY = 'columnWidths'
type Widths = Record<string, number>

/** Whole pixels, so columns sharing a width line up exactly. */
export const clampColumnWidth = (width: number): number => Math.round(Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, width)))
export const validColumnWidth = (width: number): boolean => width >= MIN_COLUMN_WIDTH && width <= MAX_COLUMN_WIDTH

function readWidths(): Widths {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Widths
    // Older versions could save fractional widths; a layout saved from one would carry it along.
    return Object.fromEntries(Object.entries(saved).filter(([, value]) =>
      Number.isFinite(value) && value >= MIN_COLUMN_WIDTH && value <= MAX_COLUMN_WIDTH).map(([id, value]) => [id, clampColumnWidth(value)]))
  } catch { return {} }
}

export function useColumnWidths(row: RefObject<HTMLElement | null>, columnsVisible: boolean) {
  // Only the default adapts. Keep explicit widths and saved layouts intact, and
  // give keyboard and pointer resizing the same visible starting width.
  const [defaultWidth, setDefaultWidth] = useState(DEFAULT_COLUMN_WIDTH)
  useLayoutEffect(() => {
    const element = row.current
    if (!columnsVisible || !element) return
    // The row spans the window. Measure only in column view, including when
    // returning from the wall after a resize. A hidden row has no layout box.
    const measure = (): void => {
      const style = getComputedStyle(element)
      const available = element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      setDefaultWidth(Math.max(MIN_COLUMN_WIDTH, Math.min(DEFAULT_COLUMN_WIDTH, Math.floor(available))))
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [row, columnsVisible])

  const [widths, setWidths] = useState<Widths>(readWidths)
  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(widths)) } catch { /* optional preference */ }
  }, [widths])

  const setWidth = useCallback((roomId: number, width: number | undefined) => {
    setWidths((current) => {
      const next = { ...current }
      if (width === undefined) delete next[roomId]
      else next[roomId] = clampColumnWidth(width)
      return next
    })
  }, [])
  /** Applies a layout's widths: `roomIds` lose their current width unless `layout` has one for them. */
  const assign = useCallback((roomIds: readonly number[], layout: Readonly<Widths>) => {
    setWidths((current) => {
      const next = { ...current }
      for (const id of roomIds) {
        const width = layout[id]
        if (width === undefined) delete next[id]
        else next[id] = clampColumnWidth(width)
      }
      return next
    })
  }, [])
  return { widths, setWidth, assign, defaultWidth }
}

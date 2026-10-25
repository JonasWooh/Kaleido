import { type RefObject, useCallback, useEffect, useState } from 'react'

export const MIN_COLUMN_WIDTH = 340
export const MAX_COLUMN_WIDTH = 1400
const STORAGE_KEY = 'columnWidths'
type Widths = Record<string, number>

/** Whole pixels, so columns sharing a width line up exactly. */
export const clampColumnWidth = (width: number): number => Math.round(Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, width)))

function readWidths(): Widths {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Widths
    return Object.fromEntries(Object.entries(saved).filter(([, value]) =>
      Number.isFinite(value) && value >= MIN_COLUMN_WIDTH && value <= MAX_COLUMN_WIDTH))
  } catch { return {} }
}

/** Keep neighbours still while a right-hand handle moves the chosen column's right edge. */
export function useColumnWidths(container: RefObject<HTMLElement | null>) {
  const [widths, setWidths] = useState<Widths>(readWidths)
  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(widths)) } catch { /* optional preference */ }
  }, [widths])

  const freeze = useCallback(() => {
    const measured: Widths = {}
    container.current?.querySelectorAll<HTMLElement>('.room-slot').forEach((slot) => {
      // Snapshot every width before React changes flex sizing. No sibling gives up space to this drag.
      measured[slot.dataset.roomId!] = clampColumnWidth(slot.getBoundingClientRect().width)
    })
    setWidths((current) => ({ ...current, ...measured }))
  }, [container])

  const setWidth = useCallback((roomId: number, width: number | undefined) => {
    setWidths((current) => {
      const next = { ...current }
      if (width === undefined) delete next[roomId]
      else next[roomId] = clampColumnWidth(width)
      return next
    })
  }, [])
  /**
   * Width for open columns without their own. Once any open column has a width (a drag records every column's), an
   * unsized one would otherwise take all the remaining space; it uses the average of the sized ones instead.
   * With no sized columns, unsized ones keep sharing the row equally.
   */
  const fallbackWidth = useCallback((openIds: readonly number[]): number | undefined => {
    const sized = openIds.map((id) => widths[id]).filter((w): w is number => w !== undefined)
    return sized.length ? clampColumnWidth(Math.round(sized.reduce((sum, w) => sum + w, 0) / sized.length)) : undefined
  }, [widths])
  return { widths, freeze, setWidth, fallbackWidth }
}

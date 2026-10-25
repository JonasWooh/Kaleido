import { type RefObject, useCallback, useEffect, useState } from 'react'

export const MIN_COLUMN_WIDTH = 340
export const MAX_COLUMN_WIDTH = 1400
const STORAGE_KEY = 'columnWidths'
type Widths = Record<string, number>

export const clampColumnWidth = (width: number): number => Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, width))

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
      measured[slot.dataset.roomId!] = slot.getBoundingClientRect().width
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
  return { widths, freeze, setWidth }
}

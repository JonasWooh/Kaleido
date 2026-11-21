import type { ChatEvent } from '@shared/types'
import { startTransition, useEffect, useMemo, useRef, useState } from 'react'

/** More unseen arrivals than this in one render are mounted in steps instead of all at once. */
export const STAGE_BACKLOG = 240
/** The newest rows shown first: about two screens, enough for the column to look complete. */
export const STAGE_FIRST = 80
export const STAGE_STEP = 200

/**
 * A column that slept (hidden by focus mode, scrolled out of the row, window minimized) wakes with up to a full window
 * of new rows. Mounting them in one commit freezes the whole window for a moment. While the list follows the latest
 * message, this returns the rows already on screen plus the newest few, then lets the rest in over the next frames at
 * low priority. Nothing is dropped or reordered; rows above the visible end simply appear a few frames later.
 */
export function useStagedRows(rows: ChatEvent[], received: number, following: boolean): ChatEvent[] {
  const committed = useRef({ rows, received })
  /** How many of the newest rows may mount; `undefined` means all of them. */
  const [budget, setBudget] = useState<number>()
  // Derived during render: the wake-up render itself must already be the small one.
  if (budget === undefined && following && received - committed.current.received > STAGE_BACKLOG && rows.length > STAGE_FIRST) setBudget(STAGE_FIRST)
  const staging = budget !== undefined && following && budget < rows.length
  const shown = useMemo(() => {
    if (!staging) return rows
    const known = new Set<string>()
    for (const event of committed.current.rows) known.add(event.id)
    const from = rows.length - budget
    return rows.filter((event, index) => index >= from || known.has(event.id))
  }, [rows, staging, budget])
  useEffect(() => { committed.current = { rows: shown, received } })
  useEffect(() => {
    if (budget === undefined) return
    if (!staging) { setBudget(undefined); return }
    startTransition(() => setBudget(budget + STAGE_STEP))
  }, [budget, staging])
  return shown
}

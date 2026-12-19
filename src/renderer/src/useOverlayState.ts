import type { OverlayState } from '@shared/overlay'
import { useEffect, useState } from 'react'

// One subscription per renderer, started by the first reader.
let state: OverlayState | undefined
let started = false
let pushed = false
const listeners = new Set<(value: OverlayState | undefined) => void>()
const emit = (): void => { for (const listener of listeners) listener(state) }

function start(): void {
  if (started) return
  started = true
  window.api.overlay.onChanged((next) => { pushed = true; state = next; emit() })
  window.api.overlay.state().then((next) => { if (!pushed) { state = next; emit() } }).catch(() => {})
}

/** What the main window's buttons and picture slots show of the overlay. */
export interface OverlaySummary { open: boolean; roomId?: number; locked: boolean; showVideo: boolean }

export const overlaySummary = (value: OverlayState | undefined, previous?: OverlaySummary): OverlaySummary | undefined => {
  if (!value) return undefined
  const next = { open: value.open, roomId: value.roomId, locked: value.locked, showVideo: value.preferences.showVideo }
  return previous && previous.open === next.open && previous.roomId === next.roomId && previous.locked === next.locked &&
    previous.showVideo === next.showVideo ? previous : next
}

/**
 * Only the summary: a column's button re-renders when the window opens, moves to another room, locks or takes the
 * picture, not for every step of a drag in it (a full state each time) or a change of its look.
 */
export function useOverlaySummary(): OverlaySummary | undefined {
  const [value, setValue] = useState(() => overlaySummary(state))
  useEffect(() => {
    start()
    const listener = (next: OverlayState | undefined): void => setValue(previous => overlaySummary(next, previous))
    listeners.add(listener)
    listener(state)
    return () => { listeners.delete(listener) }
  }, [])
  return value
}

/** The whole state, for the overlay's picture (DomPlayers.tsx): its background and where the picture sits. */
export function useOverlayState(): OverlayState | undefined {
  const [value, setValue] = useState(state)
  useEffect(() => {
    start()
    listeners.add(setValue)
    setValue(state)
    return () => { listeners.delete(setValue) }
  }, [])
  return value
}

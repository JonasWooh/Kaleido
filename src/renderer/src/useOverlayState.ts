import type { OverlayState } from '@shared/overlay'
import { useEffect, useState } from 'react'

// One subscription for the whole main window; the main process pushes the overlay state on every change.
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

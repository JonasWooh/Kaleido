import type { OverlayState } from '@shared/overlay'
import { useEffect, useState } from 'react'

// One subscription per renderer; the decoder only consumes it while hosted in the overlay.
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

export function useOverlayState(enabled = true): OverlayState | undefined {
  const [value, setValue] = useState(state)
  useEffect(() => {
    if (!enabled) return
    start()
    listeners.add(setValue)
    setValue(state)
    return () => { listeners.delete(setValue) }
  }, [enabled])
  return enabled ? value : undefined
}

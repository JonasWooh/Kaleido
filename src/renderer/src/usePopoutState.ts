import type { PopoutState } from '@shared/player'
import { useEffect, useState } from 'react'

// One subscription per window; the main process pushes the picture window's state on every change.
let state: PopoutState | undefined
let started = false
let pushed = false
const listeners = new Set<(value: PopoutState | undefined) => void>()
const emit = (): void => { for (const listener of listeners) listener(state) }

function start(): void {
  if (started) return
  started = true
  window.api.popout.onChanged((next) => { pushed = true; state = next; emit() })
  window.api.popout.state().then((next) => { if (!pushed) { state = next; emit() } }).catch(() => {})
}

export function usePopoutState(): PopoutState | undefined {
  const [value, setValue] = useState(state)
  useEffect(() => {
    start()
    listeners.add(setValue)
    setValue(state)
    return () => { listeners.delete(setValue) }
  }, [])
  return value
}

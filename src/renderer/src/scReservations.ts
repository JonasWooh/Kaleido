import type { ScReservation } from '@shared/scReservation'
import { useEffect, useState } from 'react'

// One subscription for the whole renderer; the main process pushes the full list on every change.
let list: ScReservation[] = []
let started = false
let pushed = false
const listeners = new Set<(value: ScReservation[]) => void>()
const emit = (): void => { for (const listener of listeners) listener(list) }

function start(): void {
  if (started) return
  started = true
  window.api.scReservations.onChanged((next) => { pushed = true; list = next; emit() })
  // A push that arrives first is newer than this read.
  window.api.scReservations.list().then((next) => { if (!pushed) { list = next; emit() } }).catch(() => {})
}

export function useScReservations(): ScReservation[] {
  const [value, setValue] = useState(list)
  useEffect(() => {
    start()
    listeners.add(setValue)
    setValue(list)
    return () => { listeners.delete(setValue) }
  }, [])
  return value
}

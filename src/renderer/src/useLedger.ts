import type { LedgerSnapshot } from '@shared/ledger'
import { useEffect, useState } from 'react'

// One subscription for the whole renderer; the main process pushes the full ledger on every change.
let snapshot: LedgerSnapshot | undefined
let started = false
let pushed = false
const listeners = new Set<(value: LedgerSnapshot | undefined) => void>()
const emit = (): void => { for (const listener of listeners) listener(snapshot) }

function start(): void {
  if (started) return
  started = true
  window.api.ledger.onChanged((next) => { pushed = true; snapshot = next; emit() })
  // A push that arrives first is newer than this read.
  window.api.ledger.get().then((next) => { if (!pushed) { snapshot = next; emit() } }).catch(() => {})
}

/** Undefined until the first read arrives. */
export function useLedger(): LedgerSnapshot | undefined {
  const [value, setValue] = useState(snapshot)
  useEffect(() => {
    start()
    listeners.add(setValue)
    setValue(snapshot)
    return () => { listeners.delete(setValue) }
  }, [])
  return value
}

/** Lets an action's own result update the store before (or without) a push. */
export function setLedgerSnapshot(next: LedgerSnapshot): void {
  pushed = true
  snapshot = next
  emit()
}

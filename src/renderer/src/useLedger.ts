import { applyLedgerUpdate, type LedgerSnapshot, type LedgerUpdate } from '@shared/ledger'
import { useEffect, useState } from 'react'

let snapshot: LedgerSnapshot | undefined
let started = false
let pending: LedgerUpdate[] = []
const listeners = new Set<(value: LedgerSnapshot | undefined) => void>()
const emit = (): void => { for (const listener of listeners) listener(snapshot) }
function accept(next: LedgerSnapshot): void {
  if (snapshot && next.revision !== undefined && (snapshot.revision ?? 0) > next.revision) return
  snapshot = next
  for (const update of pending) snapshot = applyLedgerUpdate(snapshot, update)
  pending = []
  emit()
}
function start(): void {
  if (started) return
  started = true
  window.api.ledger.onChanged(accept)
  window.api.ledger.onUpdate(update => {
    if (!snapshot) { pending.push(update); return }
    snapshot = applyLedgerUpdate(snapshot, update); emit()
  })
  window.api.ledger.get().then(accept).catch(() => {})
}
export function useLedger(): LedgerSnapshot | undefined {
  const [value, setValue] = useState(snapshot)
  useEffect(() => { start(); listeners.add(setValue); setValue(snapshot); return () => { listeners.delete(setValue) } }, [])
  return value
}
export function setLedgerSnapshot(next: LedgerSnapshot): void { accept(next) }

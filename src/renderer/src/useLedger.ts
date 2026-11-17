import { errorMessage } from './errorText'
import { applyLedgerUpdate, type LedgerSnapshot, type LedgerUpdate } from '@shared/ledger'
import { useEffect, useSyncExternalStore } from 'react'

type State = { snapshot?: LedgerSnapshot; error?: string }
let state: State = {}
let subscribed = false
let read: { updates: LedgerUpdate[]; droppedRevision: number } | undefined
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
const publish = (next: State): void => { state = next; for (const listener of listeners) listener() }
const getState = (): State => state

export function readLedger(): void {
  if (read || state.snapshot) return
  if (!subscribed) {
    window.api.ledger.onUpdate(update => {
      if (state.snapshot) {
        const snapshot = applyLedgerUpdate(state.snapshot, update)
        if (snapshot !== state.snapshot) publish({ snapshot })
      } else if (read) {
        if (read.updates.length >= 256) {
          read.droppedRevision = Math.max(read.droppedRevision, update.revision)
        } else read.updates.push(update)
      }
    })
    subscribed = true
  }
  const request = { updates: [] as LedgerUpdate[], droppedRevision: 0 }
  read = request
  publish({})
  void window.api.ledger.get().then(next => {
    // A fresh read covers anything received between attempts. Never publish a snapshot missing a revision.
    const base = state.snapshot && (state.snapshot.revision ?? 0) > (next.revision ?? 0) ? state.snapshot : next
    if (request.droppedRevision > (base.revision ?? 0)) throw Error('读取期间账本更新过多，请重新读取')
    const snapshot = request.updates.sort((a, b) => a.revision - b.revision).reduce(applyLedgerUpdate, base)
    read = undefined
    setLedgerSnapshot(snapshot)
  }).catch(error => {
    read = undefined
    if (!state.snapshot) publish({ error: errorMessage(error) })
  })
}

export function useLedger(): State {
  const value = useSyncExternalStore(subscribe, getState)
  useEffect(readLedger, [])
  return value
}
export function setLedgerSnapshot(next: LedgerSnapshot): void {
  if (state.snapshot && (state.snapshot.revision ?? 0) > (next.revision ?? 0)) return
  publish({ snapshot: next })
}

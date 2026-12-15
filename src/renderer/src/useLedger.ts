import { errorMessage } from './errorText'
import { applyLedgerUpdate, type LedgerSnapshot, type LedgerUpdate } from '@shared/ledger'
import { useEffect, useState } from 'react'

type State = { snapshot?: LedgerSnapshot; error?: string }

/** Keep payment details only while the panel is open for this account. */
export function useLedger(uid: number) {
  const [state, setState] = useState<State>({})
  const [attempt, retry] = useState(0)
  useEffect(() => {
    let disposed = false
    let reading = true
    const updates: LedgerUpdate[] = []
    let droppedRevision = 0
    setState({})
    const unsubscribe = window.api.ledger.onUpdate(update => {
      if (disposed || update.uid !== uid) return
      if (reading) {
        if (updates.length >= 256) droppedRevision = Math.max(droppedRevision, update.revision)
        else updates.push(update)
      } else {
        setState(current => current.snapshot ? { snapshot: applyLedgerUpdate(current.snapshot, update) } : current)
      }
    })
    const read = async (): Promise<void> => {
      // Let a closed panel or StrictMode's first mount cancel before requesting any private data.
      await Promise.resolve()
      if (disposed) return
      const base = await window.api.ledger.get()
      if (disposed) return
      reading = false
      if (base.uid !== uid) throw Error('账号已切换，请重新读取')
      if (droppedRevision > (base.revision ?? 0)) throw Error('读取期间账本更新过多，请重新读取')
      const snapshot = updates.sort((a, b) => a.revision - b.revision).reduce(applyLedgerUpdate, base)
      setState({ snapshot })
    }
    void read().catch(error => {
      if (!disposed) setState({ error: errorMessage(error) })
    }).finally(() => { reading = false; updates.length = 0 })
    return () => { disposed = true; unsubscribe() }
  }, [uid, attempt])
  const setLedgerSnapshot = (snapshot: LedgerSnapshot): void => {
    if (snapshot.uid !== uid) return
    setState(current => (current.snapshot?.revision ?? 0) > (snapshot.revision ?? 0) ? current : { snapshot })
  }
  return { ...state, readLedger: () => retry(n => n + 1), setLedgerSnapshot }
}

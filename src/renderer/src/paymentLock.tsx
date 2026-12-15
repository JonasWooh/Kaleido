import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { PAYMENT_UNLOCK, type PaymentConfirmations } from '@shared/payments'
import { LockKeyhole } from '@icons'
import { Modal, type ModalHandle } from './Modal'
import { errorMessage, toast } from './toasts'

/**
 * The payment lock as the window sees it. The main process holds the real one (payment-consent.ts) and checks it
 * before every payment; this only decides what the buttons look like and when to ask.
 */
export interface PaymentLock {
  /** The signed-in account, 0 when signed out. */
  uid: number
  /** This account's state has been read. */
  known: boolean
  /** Payments are on for this account. False until its state has been read. */
  enabled: boolean
  /** When they were switched on. */
  enabledAt: number | null
  /** Undefined until this account's choices have been read. Never assume an opt-out. */
  confirmations?: PaymentConfirmations
  setConfirmations(value: PaymentConfirmations): Promise<void>
  /** Asks with the risk confirmation; resolves true once payments are on (at once if they already are). */
  requestUnlock(): Promise<boolean>
  /** Switches payments off for this account; its reserved SCs are cancelled. */
  lock(): Promise<void>
}

const LOCKED: PaymentLock = { uid: 0, known: true, enabled: false, enabledAt: null, requestUnlock: async () => false, lock: async () => {}, setConfirmations: async () => {} }
const PaymentLockContext = createContext<PaymentLock>(LOCKED)
export const usePaymentLock = (): PaymentLock => useContext(PaymentLockContext)
/**
 * Draw the buttons locked: signed in as `uid`, and that account is known not to have switched payments on. While its
 * state is still being read (a few ms at startup) they look as usual, so an enabled account never flashes a lock;
 * a click in that moment still waits for the answer (`requestUnlock`).
 */
export const paymentsLocked = (lock: PaymentLock, uid: number): boolean => uid !== 0 && lock.uid === uid && lock.known && !lock.enabled
/** Payments may go ahead for `uid` without asking. */
export const paymentsOpen = (lock: PaymentLock, uid: number): boolean => uid !== 0 && lock.uid === uid && lock.enabled

interface Asking { id: number; uid: number; resolve: (on: boolean) => void; promise: Promise<boolean> }

export function PaymentLockProvider({ uid, children }: { uid: number; children: ReactNode }) {
  const [state, setState] = useState<{ uid: number; at: number | null; confirmations?: PaymentConfirmations }>()
  const known = !uid || state?.uid === uid
  const enabledAt = uid && state?.uid === uid ? state.at : null
  const [asking, setAsking] = useState<Asking>()
  const latest = useRef({ uid, known, enabledAt, asking })
  latest.current = { uid, known, enabledAt, asking }
  const reading = useRef<{ uid: number; at: Promise<number | null> }>(undefined)
  const opens = useRef(0)

  useEffect(() => {
    let live = true
    reading.current = undefined
    if (!uid) { setState(undefined); return }
    const at = window.api.payments.get(uid).catch(err => { toast(`读取付款设置失败：${errorMessage(err)}`); return null })
    reading.current = { uid, at }
    void at.then(value => { if (live) setState({ uid, at: value }) })
    return () => { live = false }
  }, [uid])
  const confirmations = enabledAt !== null ? state?.confirmations : undefined
  useEffect(() => {
    if (enabledAt === null) return
    let live = true
    void window.api.payments.confirmations(uid).then(value => {
      if (live) setState(current => current?.uid === uid && current.at === enabledAt ? { ...current, confirmations: value } : current)
    }).catch(err => { if (live) toast(`读取付款设置失败：${errorMessage(err)}`) })
    return () => { live = false }
  }, [uid, enabledAt])
  const setConfirmations = useCallback(async (next: PaymentConfirmations) => {
    if (enabledAt === null || !confirmations) return
    const saved = await window.api.payments.setConfirmations(uid, next)
    setState(current => current?.uid === uid && current.at === enabledAt ? { ...current, confirmations: saved } : current)
  }, [uid, enabledAt, confirmations])
  // A question asked for the previous account is no longer one to answer.
  useEffect(() => {
    if (!asking || asking.uid === uid) return
    asking.resolve(false)
    setAsking(undefined)
  }, [uid, asking])

  const requestUnlock = useCallback(async (): Promise<boolean> => {
    const account = latest.current.uid
    if (!account) return false
    const at = latest.current.known ? latest.current.enabledAt : reading.current?.uid === account ? await reading.current.at : null
    if (latest.current.uid !== account) return false
    if (at !== null) return true
    const open = latest.current.asking
    if (open) return open.promise
    let resolve!: (on: boolean) => void
    const promise = new Promise<boolean>(done => { resolve = done })
    const next = { id: ++opens.current, uid: account, resolve, promise }
    latest.current.asking = next
    setAsking(next)
    return promise
  }, [])
  const lock = useCallback(async (): Promise<void> => {
    const account = latest.current.uid
    if (!account) return
    try { await window.api.payments.set(account, false) }
    // The main process locks before it saves, so even a failed save leaves this run locked.
    finally { setState(current => current?.uid === account ? { uid: account, at: null } : current) }
  }, [])
  const finish = useCallback((ask: Asking, at: number | null) => {
    ask.resolve(at !== null)
    setAsking(current => current === ask ? undefined : current)
  }, [])

  const value = useMemo<PaymentLock>(() => ({ uid, known, enabled: enabledAt !== null, enabledAt, confirmations, setConfirmations, requestUnlock, lock }),
    [uid, known, enabledAt, confirmations, setConfirmations, requestUnlock, lock])
  return <PaymentLockContext.Provider value={value}>
    {children}
    {asking && asking.uid === uid && <PaymentUnlockDialog key={asking.id} uid={asking.uid}
      onEnabled={at => setState({ uid: asking.uid, at })} onDone={at => finish(asking, at)}/>}
  </PaymentLockContext.Provider>
}

/** The confirmation agreed with the user: nothing but ticking the box and the button switches payments on. */
function PaymentUnlockDialog({ uid, onEnabled, onDone }: { uid: number; onEnabled: (at: number) => void; onDone: (at: number | null) => void }) {
  const modal = useRef<ModalHandle>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const title = useId(), agreeId = useId()
  const [agreed, setAgreed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const busyRef = useRef(busy)
  busyRef.current = busy
  // On 取消, as on every payment confirmation: Enter never switches payments on.
  useEffect(() => { cancel.current?.focus() }, [])
  const confirm = async (): Promise<void> => {
    if (!agreed || busyRef.current) return
    setBusy(true); setError(undefined)
    try {
      const at = await window.api.payments.set(uid, true)
      if (at === null) throw new Error('付款功能未能启用，请重试')
      // The buttons unlock right away; the panel asked for opens once this dialog has left and focus is back.
      onEnabled(at)
      busyRef.current = false
      modal.current?.close(() => onDone(at))
    } catch (err) { setError(errorMessage(err)); setBusy(false) }
  }
  return <Modal ref={modal} className="modal payment-unlock" labelledBy={title} canClose={() => !busyRef.current} onClose={() => onDone(null)}>
    <h2 id={title}><span className="payment-unlock-icon" aria-hidden><LockKeyhole size={18}/></span>{PAYMENT_UNLOCK.title}</h2>
    <p>{PAYMENT_UNLOCK.intro}</p>
    <ul className="payment-unlock-points">{PAYMENT_UNLOCK.points.map(point => <li key={point}>{point}</li>)}</ul>
    <label className="payment-unlock-agree" htmlFor={agreeId}>
      <input id={agreeId} type="checkbox" checked={agreed} disabled={busy} onChange={event => setAgreed(event.target.checked)}/>
      <span>{PAYMENT_UNLOCK.agree}</span>
    </label>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="modal-actions">
      <button type="button" ref={cancel} disabled={busy} onClick={() => modal.current?.close()}>取消</button>
      <button type="button" className="primary" disabled={!agreed || busy} onClick={() => void confirm()}>{busy ? '正在启用…' : PAYMENT_UNLOCK.confirm}</button>
    </div>
  </Modal>
}

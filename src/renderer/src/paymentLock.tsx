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
  readFailed: boolean
  reload(): void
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

const LOCKED: PaymentLock = { uid: 0, known: true, readFailed: false, reload: () => {}, enabled: false, enabledAt: null, requestUnlock: async () => false, lock: async () => {}, setConfirmations: async () => {} }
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
  const [state, setState] = useState<{ uid: number; at?: number | null; confirmations?: PaymentConfirmations }>()
  const readFailed = state?.uid === uid && state.at === undefined
  const known = !uid || (state?.uid === uid && !readFailed)
  const enabledAt = uid && state?.uid === uid ? state.at ?? null : null
  const [asking, setAsking] = useState<Asking>()
  const latest = useRef({ uid, known, enabledAt, asking })
  latest.current = { uid, known, enabledAt, asking }
  const reading = useRef<{ uid: number; at: Promise<number | null | undefined> }>(undefined)
  const opens = useRef(0)

  // null is an authoritative "off". No answer is a separate state and must never look like a successful lock.
  const read = useCallback((account: number) => {
    if (reading.current?.uid === account) return reading.current.at
    setState(undefined)
    const at = window.api.payments.get(account).catch(err => {
      if (reading.current?.at === at) toast(`读取付款设置失败：${errorMessage(err)}`)
      return undefined
    })
    reading.current = { uid: account, at }
    void at.then(value => {
      if (reading.current?.at !== at) return
      reading.current = undefined
      setState({ uid: account, at: value })
    })
    return at
  }, [])
  useEffect(() => {
    if (uid) void read(uid)
    else setState(undefined)
    return () => { reading.current = undefined }
  }, [uid, read])
  const confirmations = enabledAt !== null ? state?.confirmations : undefined
  useEffect(() => {
    if (enabledAt === null || confirmations) return
    let live = true
    void window.api.payments.confirmations(uid).then(value => {
      if (live) setState(current => current?.uid === uid && current.at === enabledAt ? { ...current, confirmations: value } : current)
    }).catch(err => { if (live) toast(`读取付款设置失败：${errorMessage(err)}`) })
    return () => { live = false }
  }, [uid, enabledAt, confirmations])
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
    const at = latest.current.known ? latest.current.enabledAt : await read(account)
    if (latest.current.uid !== account || at === undefined) return false
    if (at !== null) return true
    const open = latest.current.asking
    if (open) return open.promise
    let resolve!: (on: boolean) => void
    const promise = new Promise<boolean>(done => { resolve = done })
    const next = { id: ++opens.current, uid: account, resolve, promise }
    latest.current.asking = next
    setAsking(next)
    return promise
  }, [read])
  const lock = useCallback(async (): Promise<void> => {
    if (!uid || latest.current.uid !== uid) return
    try {
      const at = await window.api.payments.set(uid, false)
      if (at !== null) throw new Error('付款未关闭，请重试。')
      if (latest.current.uid === uid) setState({ uid, at })
    } catch (err) {
      // A rejected IPC call may precede the change, or follow a successful in-memory lock but failed disk write.
      if (latest.current.uid === uid) await read(uid)
      throw err
    }
  }, [uid, read])
  const finish = useCallback((ask: Asking, at: number | null) => {
    ask.resolve(at !== null)
    setAsking(current => current === ask ? undefined : current)
  }, [])

  const value = useMemo<PaymentLock>(() => ({ uid, known, readFailed, reload: () => { if (uid) void read(uid) },
    enabled: enabledAt !== null, enabledAt, confirmations, setConfirmations, requestUnlock, lock }),
    [uid, known, readFailed, read, enabledAt, confirmations, setConfirmations, requestUnlock, lock])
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

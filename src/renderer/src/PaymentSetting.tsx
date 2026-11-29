import { useState } from 'react'
import { isActiveReservation } from '@shared/scReservation'
import { LockKeyhole } from '@icons'
import { usePaymentLock } from './paymentLock'
import { errorMessage } from './toasts'

const two = (n: number): string => String(n).padStart(2, '0')
const when = (ms: number): string => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`
}

/**
 * Settings → 弹幕与礼物 → 付款功能. Applies at once, apart from the dialog's 保存: switching on is the risk
 * confirmation itself, and switching off must not wait for anything.
 */
export function PaymentSetting({ disabled }: { disabled: boolean }) {
  const payments = usePaymentLock()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  /** Reserved SCs of this account that switching off would cancel, while that is being asked. */
  const [asking, setAsking] = useState<number>()
  const lockNow = async (): Promise<void> => {
    setAsking(undefined); setBusy(true)
    try { await payments.lock() } catch (err) { setError(errorMessage(err)) } finally { setBusy(false) }
  }
  const toggle = async (on: boolean): Promise<void> => {
    setError(undefined); setAsking(undefined)
    if (on) { void payments.requestUnlock(); return }
    const uid = payments.uid
    const list = await window.api.scReservations.list().catch(() => [])
    const reserved = list.filter(item => item.action === 'superchat' && item.uid === uid && isActiveReservation(item) && item.phase !== 'sending').length
    if (reserved) setAsking(reserved)
    else await lockNow()
  }
  const status = !payments.uid ? '登录后可以为当前账号设置'
    : !payments.known ? '正在读取…'
    : payments.enabledAt !== null ? `已于 ${when(payments.enabledAt)} 启用`
    : '未启用，赠送礼物和发送 SC 按钮处于锁定状态'
  return <section className="settings-group settings-payments">
    <h4>付款功能</h4>
    <label className="entry-setting"><span className="entry-setting-icon"><LockKeyhole size={19}/></span>
      <span><strong>允许赠送礼物和发送 SC</strong><small>{status}</small></span>
      <input type="checkbox" aria-label="允许赠送礼物和发送 SC" checked={payments.enabled} disabled={disabled || busy || !payments.uid || !payments.known}
        onChange={event => void toggle(event.target.checked)}/>
    </label>
    {asking !== undefined && <div className="payment-lock-confirm" role="alert">
      <p>关闭后，这个账号的 {asking} 个预约 SC 会被取消，不会发送。</p>
      <div><button type="button" disabled={busy} onClick={() => setAsking(undefined)}>保留</button>
        <button type="button" className="payment-danger" disabled={busy} onClick={() => void lockNow()}>关闭并取消预约</button></div>
    </div>}
    {error && <p className="error" role="alert">{error}</p>}
    <p className="hint">只对当前登录的账号生效，换账号需要分别启用。这个开关立即生效，不需要点保存。</p>
  </section>
}

import { useState } from 'react'
import { isActiveReservation } from '@shared/scReservation'
import { DEFAULT_PAYMENT_CONFIRMATIONS, type PaymentConfirmations } from '@shared/payments'
import { HIGH_VALUE_GOLD, yuan } from '@shared/money'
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
  const checks = payments.confirmations ?? DEFAULT_PAYMENT_CONFIRMATIONS
  const checksDisabled = disabled || busy || !payments.confirmations
  const changeCheck = async (key: keyof PaymentConfirmations, on: boolean): Promise<void> => {
    setError(undefined); setBusy(true)
    try { await payments.setConfirmations({ ...checks, [key]: on }) }
    catch (err) { setError(errorMessage(err)) }
    finally { setBusy(false) }
  }
  /** Reserved SCs of this account that switching off would cancel, while that is being asked. */
  const [asking, setAsking] = useState<number>()
  const lockNow = async (): Promise<void> => {
    setAsking(undefined); setBusy(true)
    try { await payments.lock() } catch (err) { setError(errorMessage(err)) } finally { setBusy(false) }
  }
  const toggle = async (on: boolean): Promise<void> => {
    setError(undefined); setAsking(undefined)
    if (on) { void payments.requestUnlock(); return }
    setBusy(true)
    try {
      const list = await window.api.scReservations.list().catch(() => [])
      const reserved = list.filter(item => item.action === 'superchat' && item.uid === payments.uid && isActiveReservation(item) && item.phase !== 'sending').length
      if (reserved) setAsking(reserved)
      else await lockNow()
    } finally { setBusy(false) }
  }
  const status = !payments.uid ? '登录后可以为当前账号设置'
    : payments.readFailed ? '付款状态未知，可能仍可付款'
    : !payments.known ? '正在读取…'
    : payments.enabledAt !== null ? `已于 ${when(payments.enabledAt)} 启用`
    : '未启用，送礼和 SC 按钮已锁定'
  return <section className="settings-group settings-payments">
    <h4>付款功能</h4>
    <label className="entry-setting">
      <span><strong>允许赠送礼物和发送 SC</strong><small>{status}</small></span>
      <input type="checkbox" aria-label="允许赠送礼物和发送 SC" checked={payments.enabled} disabled={disabled || busy || !payments.uid || !payments.known}
        ref={input => { if (input) input.indeterminate = !payments.known }}
        onChange={event => void toggle(event.target.checked)}/>
    </label>
    {payments.readFailed && <button type="button" disabled={disabled || busy}
      onClick={() => { setError(undefined); payments.reload() }}>重新读取</button>}
    {asking !== undefined && <div className="payment-lock-confirm" role="alert">
      <p>关闭后，当前账号的 {asking} 个预约 SC 会被取消。</p>
      <div><button type="button" disabled={busy} onClick={() => setAsking(undefined)}>保留</button>
        <button type="button" className="payment-danger" disabled={busy} onClick={() => void lockNow()}>关闭并取消预约</button></div>
    </div>}
    <label className="entry-setting">
      <span><strong>赠送前核对订单</strong><small>关闭后，送礼和发 SC 可直接付款，背包礼物直接送出。</small></span>
      <input type="checkbox" aria-label="赠送前核对订单" checked={checks.review} disabled={checksDisabled}
        onChange={event => void changeCheck('review', event.target.checked)}/>
    </label>
    <label className="entry-setting">
      <span><strong>大额付款时输入金额</strong><small>单笔满 ¥{yuan(HIGH_VALUE_GOLD)} 时，即使跳过核对也要输入金额。</small></span>
      <input type="checkbox" aria-label="大额付款时输入金额" checked={checks.highValue} disabled={checksDisabled}
        onChange={event => void changeCheck('highValue', event.target.checked)}/>
    </label>
    {error && <p className="error" role="alert">{error}</p>}
    <p className="hint">修改立即生效，仅限当前账号。预约 SC 仍需输入金额。</p>
  </section>
}

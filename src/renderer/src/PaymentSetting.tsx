import { useEffect, useState } from 'react'
import { isActiveReservation } from '@shared/scReservation'
import { FlaskConical, LockKeyhole } from '@icons'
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
  /** Experimental: an SC amount typed in by hand need not be a multiple of ten 电池. Undefined until read. */
  const [anyAmount, setAnyAmount] = useState<boolean>()
  useEffect(() => { void window.api.settings.get().then(value => setAnyAmount(value.scAnyAmount === true)).catch(() => {}) }, [])
  const toggleAnyAmount = async (on: boolean): Promise<void> => {
    setError(undefined); setAnyAmount(on)
    try { await window.api.settings.update({ scAnyAmount: on }) } catch (err) { setAnyAmount(!on); setError(errorMessage(err)) }
  }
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
    <label className="entry-setting"><span className="entry-setting-icon"><FlaskConical size={19}/></span>
      <span><strong>实验：SC 自定义金额不限整十</strong><small>发送 SC 时「其他金额」可以填任意整数电池（比如 301）。B 站网页端只允许整十，服务器会拒绝、照此扣款还是按别的金额处理，目前不知道。</small></span>
      <input type="checkbox" aria-label="实验：SC 自定义金额不限整十" checked={anyAmount === true} disabled={disabled || anyAmount === undefined}
        onChange={event => void toggleAnyAmount(event.target.checked)}/>
    </label>
    <p className="hint">关闭时「其他金额」和网页端一样只接受整十的电池数量。开着时，这样的订单确认前必须手动输入金额，结果请到 B 站核对。立即生效。</p>
  </section>
}

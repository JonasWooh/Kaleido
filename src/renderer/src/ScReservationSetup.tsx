import { amountMatches, formatGold, yuan } from '@shared/money'
import { Yen } from './Yen'
import {
  describeTrigger, isActiveReservation, MAX_ACTIVE_SC_RESERVATIONS, normalizeScReservationRequest, SC_RESERVATION_COUNTDOWN_MS,
} from '@shared/scReservation'
import { SUPER_CHAT_CLOSED } from '@shared/superChatEligibility'
import type { RoomInfo, SuperChatTier } from '@shared/types'
import { useRef, useState } from 'react'
import { useReservationTrigger } from './ReservationTrigger'
import { useScReservations } from './scReservations'
import { superChatTierStyle } from './superChats'
import { toast } from './toasts'

const message = (error: unknown): string => error instanceof Error ? error.message : String(error)

interface Props {
  room: RoomInfo
  tier: SuperChatTier
  text: string
  profile?: { uname: string }
  uid: number
  /** Current balance in gold, for the summary only; the main process re-reads it. */
  balance: number
  onBack: () => void
  onDone: () => void
  onBusyChange: (busy: boolean) => void
  /** The room refused with SUPER_CHAT_CLOSED: this setup is left, and the panel reads the SC page again. */
  onClosed: (refusal: string) => void
}

/** Confirms a reserved SC: the typed amount here is the payment confirmation for the later, click-free send. */
export function ScReservationSetup({ room, tier, text, profile, uid, balance, onBack, onDone, onClosed, onBusyChange }: Props) {
  const live = room.liveStatus === 1
  const baselineTitle = room.titleUnavailable ? undefined : room.title
  const { trigger, blocked, render } = useReservationTrigger(live, baselineTitle)
  const [id] = useState(() => crypto.randomUUID())
  const request = { action: 'superchat' as const, roomId: room.roomId, tierId: tier.id, text, trigger,
    confirmation: { id, uid, anchorUid: room.anchorUid, tier, baselineTitle } }
  const submitting = useRef(false)
  const [amount, setAmount] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const active = useScReservations().filter((item) => isActiveReservation(item) && item.action === 'superchat')
  const totalGold = tier.price * 1000
  const otherGold = active.reduce((sum, item) => sum + item.totalGold, 0)
  const full = active.length >= MAX_ACTIVE_SC_RESERVATIONS

  let problem: string | undefined
  try { normalizeScReservationRequest({ ...request, amountText: '-' }, Date.now()) }
  catch (err) { problem = message(err) }
  const amountOk = amountMatches(amount, totalGold)
  const canSubmit = !busy && !problem && amountOk && !full && !blocked

  const submit = async () => {
    if (!canSubmit || submitting.current) return
    submitting.current = true
    onBusyChange(true)
    setBusy(true)
    setError(undefined)
    try {
      await window.api.scReservations.create({ ...request, amountText: amount })
    } catch (err) {
      submitting.current = false
      onBusyChange(false)
      const refusal = message(err)
      // SC closed since the page was read: handed back, so the panel ends on its plain closed notice and not red here.
      if (refusal === SUPER_CHAT_CLOSED) { onClosed(refusal); return }
      setError(refusal)
      setBusy(false)
      return
    }
    onBusyChange(false)
    toast(`已预约 ${room.anchorName || `直播间 ${room.roomId}`} 的 ¥${tier.price} SC：${describeTrigger(trigger)}`, 'ok', { duration: 5000 })
    onDone()
  }

  return <div className="sc-reserve-setup">
    <blockquote className="sc-preview" style={superChatTierStyle(tier.price)}>
      <span className="sc-preview-head">{profile?.uname ?? `UID ${uid}`}<b><Yen/>{tier.price}</b></span>
      <span className="sc-preview-body">{text}</span>
    </blockquote>

    {render(busy)}

    <dl className="revenue-summary">
      <dt>付款账号</dt><dd>UID {uid}</dd>
      <dt>收件主播</dt><dd><b className="revenue-payee">{room.anchorName || '主播'}</b>（UID {room.anchorUid}）</dd>
      <dt>直播间</dt><dd>{room.roomId}</dd>
      <dt>预约金额</dt><dd className="revenue-amount">{formatGold(totalGold)}</dd>
      <dt>当前余额</dt><dd>{formatGold(balance)}</dd>
      {active.length > 0 && <><dt>其他 SC 预约</dt><dd>{active.length} 个，共 ¥{yuan(otherGold)}</dd></>}
    </dl>
    <ul className="sc-reserve-rules">
      <li>倒计时 {SC_RESERVATION_COUNTDOWN_MS / 1000} 秒后核对档位和余额，付款前可取消。</li>
      <li>窗口最小化时不倒计时，约 5 分钟内未看到完整倒计时则不付款。</li>
      <li>只发送一次，失败或结果不确定都不会重试。</li>
      <li>退出、刷新或切换账号会取消预约，重启不补发。</li>
    </ul>
    <label className="revenue-field">输入金额 {yuan(totalGold)} 以确认预约
      <input value={amount} inputMode="decimal" autoComplete="off" aria-label="输入金额以确认预约" placeholder="请手动输入金额" disabled={busy} onChange={(e) => setAmount(e.target.value)}/>
    </label>
    {problem && <p className="hint sc-reserve-problem">{problem}</p>}
    {full && <p className="revenue-warning">最多同时保留 {MAX_ACTIVE_SC_RESERVATIONS} 个 SC 预约，请先取消一个。</p>}
    {error && <p className="error" role="alert">{error}</p>}
    <div className="modal-actions">
      <button type="button" disabled={busy} onClick={onBack}>返回修改</button>
      <button type="button" className="primary" data-payment="true" disabled={!canSubmit} onClick={() => void submit()}>
        {busy ? '设置中…' : `确认预约 ¥${tier.price}`}
      </button>
    </div>
  </div>
}

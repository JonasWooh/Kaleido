import { amountMatches, formatGold, yuan } from '@shared/money'
import {
  DEFAULT_RESERVATION_DELAY_SECONDS, DEFAULT_RESERVATION_POLL_SECONDS, describeTrigger, isActiveReservation,
  MAX_ACTIVE_SC_RESERVATIONS, MAX_RESERVATION_DELAY_SECONDS, MAX_RESERVATION_POLL_SECONDS, MIN_RESERVATION_LEAD_MS,
  MIN_RESERVATION_POLL_SECONDS, normalizeScReservationRequest, RESERVATION_VALID_HOURS, SC_RESERVATION_COUNTDOWN_MS,
  type ScReservationTrigger,
} from '@shared/scReservation'
import type { RoomInfo, SuperChatTier } from '@shared/types'
import { useState } from 'react'
import { useScReservations } from './scReservations'
import { superChatTierStyle } from './superChats'
import { toast } from './toasts'

const message = (error: unknown): string => error instanceof Error ? error.message : String(error)
const pad = (n: number): string => String(n).padStart(2, '0')
/** `datetime-local` works in local time without seconds. */
const localInput = (ms: number): string => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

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
}

/** Confirms a reservation: the typed amount here is the payment confirmation for the later, click-free send. */
export function ScReservationSetup({ room, tier, text, profile, uid, balance, onBack, onDone }: Props) {
  const live = room.liveStatus === 1
  const [kind, setKind] = useState<'live' | 'time'>(live ? 'time' : 'live')
  const [delay, setDelay] = useState(String(DEFAULT_RESERVATION_DELAY_SECONDS))
  const [validHours, setValidHours] = useState<number>(24)
  const [poll, setPoll] = useState(String(DEFAULT_RESERVATION_POLL_SECONDS))
  const [at, setAt] = useState(() => localInput(Date.now() + 10 * 60_000))
  const [requireLive, setRequireLive] = useState(true)
  const [amount, setAmount] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const active = useScReservations().filter(isActiveReservation)
  const totalGold = tier.price * 1000
  const otherGold = active.reduce((sum, item) => sum + item.totalGold, 0)
  const full = active.length >= MAX_ACTIVE_SC_RESERVATIONS

  const trigger: ScReservationTrigger = kind === 'live'
    ? { kind, delaySeconds: Number(delay), pollSeconds: Number(poll), validHours }
    : { kind, at: new Date(at).getTime(), requireLive }
  let problem: string | undefined
  try { normalizeScReservationRequest({ roomId: room.roomId, tierId: tier.id, text, trigger, amountText: '-' }, Date.now()) }
  catch (err) { problem = message(err) }
  const amountOk = amountMatches(amount, totalGold)
  const canSubmit = !busy && !problem && amountOk && !full && !(kind === 'live' && live)

  const submit = async () => {
    if (!canSubmit) return
    setBusy(true)
    setError(undefined)
    try {
      await window.api.scReservations.create({ roomId: room.roomId, tierId: tier.id, text, trigger, amountText: amount })
      toast(`已预约 ${room.anchorName || `直播间 ${room.roomId}`} 的 ¥${tier.price} SC：${describeTrigger(trigger)}`, 'ok', { duration: 5000 })
      onDone()
    } catch (err) {
      setError(message(err))
      setBusy(false)
    }
  }

  return <div className="sc-reserve-setup">
    <blockquote className="sc-preview" style={superChatTierStyle(tier.price)}>
      <span className="sc-preview-head">{profile?.uname ?? `UID ${uid}`}<b>¥{tier.price}</b></span>
      <span className="sc-preview-body">{text}</span>
    </blockquote>

    <div className="revenue-tabs sc-trigger-tabs" role="group" aria-label="触发方式">
      <button type="button" aria-pressed={kind === 'live'} disabled={busy || live} onClick={() => setKind('live')}>开播时发送</button>
      <button type="button" aria-pressed={kind === 'time'} disabled={busy} onClick={() => setKind('time')}>定时发送</button>
    </div>
    {live && <p className="revenue-warning">主播正在直播。「开播时发送」需要在未开播时设置，现在可以直接发送或改用定时。</p>}

    {kind === 'live' ? <>
      <div className="sc-reserve-fields">
        <label className="revenue-field">开播后延迟（秒）
          <input type="number" aria-label="开播后延迟（秒）" min={0} max={MAX_RESERVATION_DELAY_SECONDS} step={1} value={delay} disabled={busy} onChange={(e) => setDelay(e.target.value)}/>
        </label>
        <label className="revenue-field">有效期
          <select aria-label="预约有效期" value={validHours} disabled={busy} onChange={(e) => setValidHours(Number(e.target.value))}>
            {RESERVATION_VALID_HOURS.map((hours) => <option key={hours} value={hours}>{hours} 小时</option>)}
          </select>
        </label>
        <label className="revenue-field">备用检测间隔（秒）
          <input type="number" aria-label="备用检测间隔（秒）" min={MIN_RESERVATION_POLL_SECONDS} max={MAX_RESERVATION_POLL_SECONDS} step={1} value={poll} disabled={busy} onChange={(e) => setPoll(e.target.value)}/>
        </label>
      </div>
      <p className="hint">预约期间在后台保持这个直播间的实时连接，开播推送通常 1–2 秒内到达；另按上面的间隔查询一次直播状态作为备用。</p>
    </> : <div className="sc-reserve-fields">
      <label className="revenue-field">发送时间
        <input type="datetime-local" aria-label="发送时间" value={at} min={localInput(Date.now() + MIN_RESERVATION_LEAD_MS)} disabled={busy} onChange={(e) => setAt(e.target.value)}/>
      </label>
      <label className="settings-toggle"><input type="checkbox" checked={requireLive} disabled={busy} onChange={(e) => setRequireLive(e.target.checked)}/>仅在主播直播中才发送</label>
    </div>}

    <dl className="revenue-summary">
      <dt>收件主播</dt><dd>{room.anchorName || '主播'}（UID {room.anchorUid}）</dd>
      <dt>直播间</dt><dd>{room.roomId}</dd>
      <dt>预约金额</dt><dd className="revenue-amount">{formatGold(totalGold)}</dd>
      <dt>当前余额</dt><dd>{formatGold(balance)}</dd>
      {active.length > 0 && <><dt>其他预约</dt><dd>{active.length} 个，共 ¥{yuan(otherGold)}</dd></>}
    </dl>
    <ul className="sc-reserve-rules">
      <li>触发后先重新核对直播间、档位、资格和余额，再倒计时 {SC_RESERVATION_COUNTDOWN_MS / 1000} 秒才付款，期间可以取消。</li>
      <li>只发送一次；失败或结果不确定都不会重试。</li>
      <li>需要保持应用运行。退出、刷新界面或切换账号都会取消预约，重启后不会补发。</li>
    </ul>
    <label className="revenue-field">输入金额 {yuan(totalGold)} 以确认预约
      <input value={amount} inputMode="decimal" autoComplete="off" aria-label="输入金额以确认预约" placeholder="请手动输入金额" disabled={busy} onChange={(e) => setAmount(e.target.value)}/>
    </label>
    {problem && <p className="hint sc-reserve-problem">{problem}</p>}
    {full && <p className="revenue-warning">最多同时保留 {MAX_ACTIVE_SC_RESERVATIONS} 个预约，请先取消一个。</p>}
    {error && <p className="error" role="alert">{error}</p>}
    <div className="modal-actions">
      <button type="button" disabled={busy} onClick={onBack}>返回修改</button>
      <button type="button" className="primary" data-payment="true" disabled={!canSubmit} onClick={() => void submit()}>
        {busy ? '设置中…' : `确认预约 ¥${tier.price}`}
      </button>
    </div>
  </div>
}

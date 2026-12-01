import { formatCountdown, lotteryKey, type LotteryState, type RoomLottery } from '@shared/lottery'
import { ExternalLink, Gift, Info } from '@icons'
import { memo, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { errorMessage, toast } from './toasts'

// One subscription per window; every placement of a room's badge follows the same state.
const states = new Map<number, LotteryState>()
const listeners = new Map<number, Set<(state: LotteryState) => void>>()
let unsubscribe: (() => void) | undefined
function watch(roomId: number, listener: (state: LotteryState) => void): () => void {
  let room = listeners.get(roomId)
  if (!room) listeners.set(roomId, room = new Set())
  room.add(listener)
  unsubscribe ??= window.api.lottery.onChanged(state => {
    states.set(state.roomId, state)
    listeners.get(state.roomId)?.forEach(fn => fn(state))
  })
  return () => {
    room.delete(listener)
    if (!room.size && listeners.get(roomId) === room) { listeners.delete(roomId); states.delete(roomId) }
    if (!listeners.size) { unsubscribe?.(); unsubscribe = undefined }
  }
}

/** Each lottery announces itself once per window, however many surfaces or remounts show it. */
const announced = new Set<string>()
const POPUP_MS = 6000
const opening = new Set<string>()

// Active badge placements share one countdown timer in this renderer.
const clockListeners = new Set<() => void>()
let now = Date.now()
let clock: ReturnType<typeof setInterval> | undefined
const readClock = (): number => now
function watchClock(listener: () => void): () => void {
  clockListeners.add(listener)
  if (clock === undefined) {
    now = Date.now()
    clock = setInterval(() => {
      now = Date.now()
      clockListeners.forEach(notify => notify())
    }, 1000)
  }
  return () => {
    clockListeners.delete(listener)
    if (clockListeners.size) return
    clearInterval(clock)
    clock = undefined
  }
}

function Badge({ lottery, now, popup }: { lottery: RoomLottery; now: number; popup: boolean }) {
  const key = lotteryKey(lottery)
  const [fresh] = useState(() => !announced.has(key))
  const [speaking, setSpeaking] = useState(() => fresh && popup)
  const [failed, setFailed] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const detailsId = useId()
  const details = useRef<HTMLDivElement>(null)
  const openOfficial = (clickCount: number): void => {
    if (clickCount > 1 || Date.now() >= lottery.endsAt || opening.has(key)) return
    opening.add(key)
    void window.api.appWindow.openRoomPage(lottery.roomId)
      .catch(err => toast(`无法打开浏览器：${errorMessage(err)}`))
      .finally(() => opening.delete(key))
  }
  const positionDetails = (button: HTMLButtonElement): void => {
    const view = button.ownerDocument.defaultView
    if (!view || !details.current) return
    const rect = button.getBoundingClientRect()
    const above = view.innerHeight - rect.bottom < 250 && rect.top > view.innerHeight - rect.bottom
    Object.assign(details.current.style, {
      right: `${Math.max(8, view.innerWidth - rect.right)}px`,
      top: above ? 'auto' : `${rect.bottom + 6}px`,
      bottom: above ? `${view.innerHeight - rect.top + 6}px` : 'auto',
    })
  }
  useEffect(() => {
    announced.add(key)
    if (!speaking) return
    const timer = setTimeout(() => setSpeaking(false), POPUP_MS)
    return () => clearTimeout(timer)
  }, [key])
  const left = lottery.endsAt - now
  const countdown = formatCountdown(left)
  const kindName = lottery.kind === 'anchor' ? '天选时刻' : '人气红包'
  // Titles read "天选时刻：奖品 ×2" or "人气红包：来自 某人"; the part after the colon is what this one is about.
  const subject = lottery.title.startsWith(kindName + '：') ? lottery.title.slice(kindName.length + 1) : lottery.title === kindName ? '' : lottery.title
  const icon = <span className="lottery-icon">{lottery.icon && !failed
    ? <img src={lottery.icon} alt="" draggable={false} onError={() => setFailed(true)}/>
    : <Gift size={16} aria-hidden/>}</span>
  return <div className="lottery-badge-row">
    {speaking && <span className="lottery-popup" role="status">当前有一个新的抽奖可以参与</span>}
    {/* One pill, two targets: the countdown opens Bilibili, the ⓘ opens the details here. */}
    <div className="lottery-pill">
      <button type="button" className={`lottery-badge kind-${lottery.kind}${fresh ? ' is-new' : ''}`} aria-label={`${lottery.title}，剩余 ${countdown}，在 B 站打开`}
        title={[lottery.title, lottery.requirement && `条件：${lottery.requirement}`, '点击在 B 站直播间参与'].filter(Boolean).join('\n')}
        disabled={left <= 0} onClick={event => openOfficial(event.detail)}>
        {icon}<span className="lottery-time">{countdown}</span>
      </button>
      <button type="button" className="lottery-details-button" popoverTarget={detailsId} aria-label={`查看${lottery.title}详情`}
        title="查看抽奖详情" onClick={event => positionDetails(event.currentTarget)}><Info size={13}/></button>
    </div>
    <div id={detailsId} ref={details} popover="auto" className={`lottery-details kind-${lottery.kind}`} aria-label="抽奖详情"
      onBeforeToggle={event => setExpanded(event.newState === 'open')}>
      {expanded && <>
        <header>{icon}<div><small>{kindName}</small><strong>{subject || (lottery.kind === 'anchor' ? '奖品见 B 站页面' : '直播间红包')}</strong></div></header>
        <dl>
          <div><dt>{left > 0 ? '剩余时间' : '状态'}</dt><dd className="lottery-countdown" data-ended={left <= 0 || undefined}>{left > 0 ? countdown : '已结束'}</dd></div>
          <div><dt>参与条件</dt><dd>{lottery.requirement
            ? <ul>{lottery.requirement.split(' · ').map((item, index) => <li key={index}>{item}</li>)}</ul>
            : '以 B 站页面为准'}</dd></div>
        </dl>
        <button type="button" className="primary" disabled={left <= 0} onClick={event => openOfficial(event.detail)}><ExternalLink size={14} aria-hidden/>去 B 站参与</button>
        <p>参与和开奖都在 B 站完成，这里只提醒。</p>
      </>}
    </div>
  </div>
}

/** Display only. Taking part happens on Bilibili's own page, where its conditions and any payment are shown. */
export const LotteryBadges = memo(function LotteryBadges({ roomId, placement }: { roomId: number; placement: 'picture' | 'chat' }) {
  const [state, setState] = useState<LotteryState | undefined>(() => states.get(roomId))
  const pushed = useRef(false)
  useEffect(() => {
    let alive = true
    setState(states.get(roomId))
    pushed.current = false
    const off = watch(roomId, next => { pushed.current = true; setState(next) })
    window.api.lottery.state(roomId).then(next => { if (alive && !pushed.current) { states.set(roomId, next); setState(next) } }).catch(() => {})
    return () => { alive = false; off() }
  }, [roomId])
  if (state?.roomId !== roomId || !state.icon || !state.lotteries.length) return null
  return <ActiveBadges lotteries={state.lotteries} popup={state.popup} placement={placement}/>
})

function ActiveBadges({ lotteries, popup, placement }: { lotteries: RoomLottery[]; popup: boolean; placement: 'picture' | 'chat' }) {
  const now = useSyncExternalStore(watchClock, readClock)
  return <div className={'lottery-badges placement-' + placement}>
    {lotteries.map(lottery => <Badge key={lotteryKey(lottery)} lottery={lottery} now={now} popup={popup}/>)}
  </div>
}

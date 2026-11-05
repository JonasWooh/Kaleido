import { formatCountdown, lotteryKey, type LotteryState, type RoomLottery } from '@shared/lottery'
import { Gift } from '@icons'
import { memo, useEffect, useRef, useState } from 'react'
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

function Badge({ lottery, now, popup }: { lottery: RoomLottery; now: number; popup: boolean }) {
  const key = lotteryKey(lottery)
  const [fresh] = useState(() => !announced.has(key))
  const [speaking, setSpeaking] = useState(() => fresh && popup)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    announced.add(key)
    if (!speaking) return
    const timer = setTimeout(() => setSpeaking(false), POPUP_MS)
    return () => clearTimeout(timer)
  }, [key])
  const left = lottery.endsAt - now
  return <div className="lottery-badge-row">
    {speaking && <span className="lottery-popup" role="status">当前有一个新的抽奖可以参与</span>}
    <button type="button" className={`lottery-badge kind-${lottery.kind}${fresh ? ' is-new' : ''}`} aria-label={`${lottery.title}，剩余 ${formatCountdown(left)}，在 B 站打开`}
      title={[lottery.title, lottery.requirement && `条件：${lottery.requirement}`, '点击在 B 站直播间参与'].filter(Boolean).join('\n')}
      onClick={() => void window.api.appWindow.openRoomPage(lottery.roomId).catch(err => toast(`无法打开浏览器：${errorMessage(err)}`))}>
      <span className="lottery-icon">{lottery.icon && !failed
        ? <img src={lottery.icon} alt="" draggable={false} onError={() => setFailed(true)}/>
        : <Gift size={16} aria-hidden/>}</span>
      <span className="lottery-time">{formatCountdown(left)}</span>
    </button>
  </div>
}

/** Display only. Taking part happens on Bilibili's own page, where its conditions and any payment are shown. */
export const LotteryBadges = memo(function LotteryBadges({ roomId, placement }: { roomId: number; placement: 'picture' | 'chat' }) {
  const [state, setState] = useState<LotteryState | undefined>(() => states.get(roomId))
  const [now, setNow] = useState(Date.now)
  const pushed = useRef(false)
  useEffect(() => {
    let alive = true
    pushed.current = false
    const off = watch(roomId, next => { pushed.current = true; setState(next) })
    window.api.lottery.state(roomId).then(next => { if (alive && !pushed.current) { states.set(roomId, next); setState(next) } }).catch(() => {})
    return () => { alive = false; off() }
  }, [roomId])
  const lotteries = state?.icon ? state.lotteries : []
  const running = lotteries.length > 0
  useEffect(() => {
    if (!running) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [running])
  if (!running) return null
  return <div className={`lottery-badges placement-${placement}`}>
    {lotteries.map(lottery => <Badge key={lotteryKey(lottery)} lottery={lottery} now={now} popup={state!.popup}/>)}
  </div>
})

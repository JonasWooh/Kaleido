import { ACTIVE_RESERVATION_PHASES, describeTrigger, isActiveReservation, type ScReservation, type ScReservationPhase } from '@shared/scReservation'
import { Yen } from './Yen'
import { AlarmClock, X } from '@icons'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useScReservations } from './scReservations'
import { superChatTierStyle } from './superChats'
import { errorMessage, toast, type ToastTone } from './toasts'
import { useDismissable } from './dismissStack'
import { POPOVER_EXIT_MS, useLingering, usePresence } from './usePresence'

const PHASE_LABEL: Record<ScReservationPhase, string> = {
  waiting: '等待中', checking: '核对中', countdown: '即将发送', sending: '提交中', sent: '已发送', pending: '待派发',
  unknown: '结果待核实', failed: '未发送', cancelled: '已取消', expired: '已过期',
}
const RESULT_TONE: Partial<Record<ScReservationPhase, ToastTone>> = { sent: 'ok', failed: 'error', unknown: 'error' }

const clock = (ms: number): string => new Date(ms).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
const seconds = (ms: number): number => Math.max(0, Math.ceil(ms / 1000))
function remaining(ms: number): string {
  const total = seconds(ms), h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60
  return h ? `${h} 小时 ${m} 分` : m ? `${m} 分 ${s} 秒` : `${s} 秒`
}

const kindLabel = (item: ScReservation): string => item.action === 'superchat' ? `¥${item.price} 预约 SC` : '预约弹幕'

function statusText(item: ScReservation, now: number): string {
  const trigger = item.trigger
  switch (item.phase) {
    case 'waiting': {
      const what = trigger.kind === 'anchor' ? '主播发送弹幕' : trigger.kind === 'live' ? '开播' : trigger.kind === 'title' ? `改标题${trigger.orLive ? '或开播' : ''}` : ''
      const base = trigger.kind === 'time'
        ? `将于 ${clock(trigger.at)} 发送，还有 ${remaining(trigger.at - now)}`
        : `等待${what} · ${item.watch === 'connected' ? '实时监听中' : '连接中'}${trigger.kind === 'anchor' ? '' : ` · 备用轮询 ${trigger.pollSeconds}s`} · 有效至 ${clock(item.expiresAt)}`
      return item.message ? `${item.message}。${base}` : base
    }
    case 'checking':
      return item.fireAt && item.fireAt > now ? `${item.message ?? '已检测到变化'}，${seconds(item.fireAt - now)} 秒后复核` : item.message ?? '正在核对'
    // Without fireAt it waits for its banner to be seen (window restored, no system dialog): the countdown has not started.
    case 'countdown': return item.fireAt ? `${seconds(item.fireAt - now)} 秒后付款` : item.message ?? '等待倒计时'
    case 'sending': return item.action === 'superchat' ? '正在提交订单，请勿重复付款…' : '正在发送弹幕…'
    default: return `${item.message ?? PHASE_LABEL[item.phase]}${item.orderId ? `（订单号 ${item.orderId}）` : ''}`
  }
}

function bannerHost(): Element {
  // A native modal makes the rest of the document inert, even elements with a higher z-index.
  return [...document.querySelectorAll('dialog:modal')].at(-1) ?? document.fullscreenElement ?? document.body
}

function CountdownBanner({ items, leaving, now, cancel }: {
  items: ScReservation[]; leaving: boolean; now: number; cancel: (id: string) => void
}) {
  const [host, setHost] = useState(bannerHost)
  const root = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const move = () => setHost(bannerHost())
    const observer = new MutationObserver(move)
    observer.observe(document.body, { attributes: true, attributeFilter: ['open'], childList: true, subtree: true })
    document.addEventListener('fullscreenchange', move)
    move()
    return () => { observer.disconnect(); document.removeEventListener('fullscreenchange', move) }
  }, [])

  useEffect(() => {
    const report = () => {
      const ids: string[] = []
      if (!document.hidden && root.current && !root.current.inert) {
        for (const button of root.current.querySelectorAll<HTMLButtonElement>('button[data-reservation]')) {
          const box = button.getBoundingClientRect()
          const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
          if (box.width && box.height && box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth &&
            button.contains(hit) && button.checkVisibility({ opacityProperty: true, visibilityProperty: true })) ids.push(button.dataset.reservation!)
        }
      }
      void window.api.scReservations.visible(ids).catch(() => {})
    }
    const timer = setInterval(report, 350)
    document.addEventListener('visibilitychange', report)
    report()
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', report)
      void window.api.scReservations.visible([]).catch(() => {})
    }
  }, [])

  return createPortal(<div ref={root} className="reserve-banner" role="alert" data-leaving={leaving || undefined} inert={leaving}>
    {items.map((item) => <div key={item.id} className="reserve-banner-item" style={superChatTierStyle(item.price)}>
      <AlarmClock size={16} aria-hidden/>
      <span>{item.phase === 'sending' ? <>正在提交 <b>{item.anchorName}</b> 的 ¥{item.price} 预约 SC…</>
        : item.phase === 'checking' ? <>正在核对 <b>{item.anchorName}</b> 的 ¥{item.price} 预约 SC</>
        : item.fireAt === undefined ? <>即将向 <b>{item.anchorName}</b> 发送 ¥{item.price} 预约 SC</>
        : <><b>{seconds(item.fireAt - now)}</b> 秒后向 <b>{item.anchorName}</b> 发送 ¥{item.price} 预约 SC</>}</span>
      {item.phase !== 'sending' && <button type="button" data-reservation={item.id} className="payment-danger" onClick={() => cancel(item.id)}>取消发送</button>}
    </div>)}
  </div>, host)
}

/** Topbar entry for reserved SCs, plus a banner during the last-chance countdown. Renders nothing without reservations. */
export function ScReservationCenter() {
  const list = useScReservations()
  const active = list.filter(isActiveReservation)
  // Only paid work gets the banner: a danmaku is sent right away and cannot be cancelled in a countdown.
  const urgent = active.filter((item) => item.action === 'superchat' &&
    (item.phase === 'countdown' || item.phase === 'sending' || (item.phase === 'checking' && item.countdownAt !== undefined)))
  const [open, setOpen] = useState(false)
  const [, redrawClock] = useState(0)
  const now = Date.now()
  let nextTick = Infinity
  for (const item of open ? active : urgent) {
    const time = item.phase === 'waiting' && item.trigger.kind === 'time' ? item.trigger.at
      : item.phase === 'checking' || item.phase === 'countdown' ? item.fireAt : undefined
    const left = (time ?? now) - now
    if (left <= 0) continue
    const resolution = item.phase === 'waiting' && seconds(left) > 3600 ? 60_000 : 1000
    nextTick = Math.min(nextTick, (left - 1) % resolution + 1)
  }
  const root = useRef<HTMLDivElement>(null)
  const phases = useRef(new Map<string, ScReservationPhase>())

  useEffect(() => {
    if (!Number.isFinite(nextTick)) return
    const timer = setTimeout(() => redrawClock(n => n + 1), nextTick)
    return () => clearTimeout(timer)
  }, [now, nextTick])

  // Results are announced once, when a reservation leaves an active phase while this window is open.
  useEffect(() => {
    const next = new Map<string, ScReservationPhase>()
    for (const item of list) {
      const before = phases.current.get(item.id)
      next.set(item.id, item.phase)
      if (!before || before === item.phase || isActiveReservation(item) || !ACTIVE_RESERVATION_PHASES.includes(before)) continue
      if (item.phase === 'cancelled' && item.message?.startsWith('已手动取消')) continue
      toast(`${kindLabel(item)}（${item.anchorName}）：${statusText(item, Date.now())}`, RESULT_TONE[item.phase] ?? 'info', { duration: 6000 })
    }
    phases.current = next
  }, [list])

  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent): void => { if (!root.current?.contains(event.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])
  useEffect(() => { if (!list.length) setOpen(false) }, [list.length])
  useDismissable(open, () => setOpen(false))
  const presence = usePresence(open, POPOVER_EXIT_MS)
  // The countdown banner fades out with its last line once nothing is about to be sent.
  const banner = useLingering(urgent.length ? urgent : undefined)

  const cancel = (id: string): void => {
    window.api.scReservations.cancel(id).catch((err) => toast(`取消预约失败：${errorMessage(err)}`))
  }
  const dismiss = (id: string): void => { window.api.scReservations.dismiss(id).catch(() => {}) }

  if (!list.length) return null
  return <>
    <div className="reserve-center" ref={root} onKeyDown={(event) => { if (event.key === 'Escape' && open) { event.stopPropagation(); setOpen(false) } }}>
      <button type="button" className={`chip reserve-chip${urgent.length ? ' is-urgent' : ''}${active.length ? '' : ' is-idle'}`}
        aria-expanded={open} aria-label={`预约：${active.length} 个进行中`} title="预约的弹幕和 SC" onClick={() => setOpen((value) => !value)}>
        <AlarmClock size={14} aria-hidden/><span><span className="task-label">预约 </span>{active.length}</span>
      </button>
      {presence.mounted && <div className="reserve-popover" role="dialog" aria-label="预约列表" data-closing={presence.closing || undefined} inert={presence.closing}>
        <div className="reserve-popover-head"><strong>预约</strong><span>弹幕和 SC · 保持应用运行时有效</span></div>
        <ul className="reserve-list">
          {list.map((item) => <li key={item.id} className={`reserve-item phase-${item.phase} action-${item.action}`}
            style={item.action === 'superchat' ? superChatTierStyle(item.price) : undefined}>
            <div className="reserve-item-head">
              <span className="reserve-price">{item.action === 'superchat' ? <><Yen/>{item.price}</> : '弹幕'}</span>
              <span className="reserve-target">{item.anchorName}<small>{describeTrigger(item.trigger)}</small></span>
              {isActiveReservation(item)
                ? item.phase !== 'sending' && <button type="button" className="reserve-cancel" onClick={() => cancel(item.id)}>取消预约</button>
                : <button type="button" className="icon-btn" aria-label="移除这条记录" onClick={() => dismiss(item.id)}><X size={14}/></button>}
            </div>
            <p className="reserve-text">{item.text}</p>
            <p className="reserve-status"><span className="reserve-phase">{PHASE_LABEL[item.phase]}</span>{statusText(item, now)}</p>
          </li>)}
        </ul>
      </div>}
    </div>
    {banner.value && <CountdownBanner items={banner.value} leaving={banner.leaving} now={now} cancel={cancel}/>}
  </>
}

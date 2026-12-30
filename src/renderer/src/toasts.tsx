import { CircleAlert, CircleCheck, Info, X } from '@icons'
import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { DEFAULT_LIVE_REMINDERS, type LiveReminderPosition } from '@shared/live'
import { watchToastPosition } from './toastPosition'
import { fitToasts } from './toastLimits'

export type ToastTone = 'error' | 'info' | 'ok'
interface ToastAction { label: string; run: () => void }
/** Reminders. 开播 and 动态 appear at the corner chosen for live reminders; 高亮 and everything else at the bottom right. */
export type ToastKind = 'live' | 'dynamic' | 'highlight'
const atReminderCorner = (kind: ToastKind | undefined): boolean => kind === 'live' || kind === 'dynamic'
interface Toast { id: number; tone: ToastTone; text: string; leaving?: boolean; action?: ToastAction; kind?: ToastKind; duration: number }

const AUTO_DISMISS_MS = 3200
const ERROR_DISMISS_MS = 12_000
/** Matches the toast-out animation in styles.css. */
const EXIT_MS = 160

let toasts: Toast[] = []
let sequence = 0
const listeners = new Set<(list: Toast[]) => void>()
const emit = (): void => { for (const listener of listeners) listener(toasts) }

/**
 * App-wide notices. Errors stay longer than the rest, and hovering holds any of them. Messages that belong to
 * one column (a failed send, a refresh error) stay in that column instead. Reminders (anything with a `kind`) and
 * the rest are limited apart, see toastLimits.ts.
 */
export function toast(text: string, tone: ToastTone = 'error', options: { duration?: number; action?: ToastAction; kind?: ToastKind } = {}): void {
  const id = ++sequence
  // The same message again replaces the old one instead of stacking.
  const duration = options.duration ?? (tone === 'error' ? ERROR_DISMISS_MS : AUTO_DISMISS_MS)
  toasts = fitToasts([...toasts.filter((item) => item.text !== text), { id, tone, text, action: options.action, kind: options.kind, duration }])
  for (const [id, clock] of clocks) {
    if (!toasts.some(item => item.id === id)) { clearTimeout(clock.timer); clocks.delete(id) }
  }
  startTimer(id, { remaining: duration })
  emit()
}

type ToastClock = { remaining: number; started?: number; timer?: ReturnType<typeof setTimeout>; hover?: boolean; focus?: boolean }
const clocks = new Map<number, ToastClock>()
function startTimer(id: number, clock: ToastClock): void {
  clocks.set(id, clock)
  clock.started = Date.now()
  clock.timer = setTimeout(() => dismissToast(id), clock.remaining)
}
function holdToast(id: number, reason: 'hover' | 'focus', held: boolean): void {
  const clock = clocks.get(id)
  if (!clock) return
  const wasHeld = clock.hover || clock.focus
  clock[reason] = held
  if (clock.hover || clock.focus) {
    if (wasHeld) return
    clearTimeout(clock.timer)
    clock.remaining = Math.max(0, clock.remaining - (Date.now() - clock.started!))
  } else if (wasHeld) startTimer(id, clock)
}

export function dismissToast(id: number): void {
  clearTimeout(clocks.get(id)?.timer)
  clocks.delete(id)
  if (!toasts.some((item) => item.id === id && !item.leaving)) return
  toasts = toasts.map((item) => item.id === id ? { ...item, leaving: true } : item)
  emit()
  const remove = (): void => { toasts = toasts.filter((item) => item.id !== id); emit() }
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) remove()
  else setTimeout(remove, EXIT_MS)
}

export { errorMessage } from './errorText'

const ICONS = { error: CircleAlert, info: Info, ok: CircleCheck }

export function Toaster({ livePosition = DEFAULT_LIVE_REMINDERS.position }: { livePosition?: LiveReminderPosition }) {
  const [list, setList] = useState(toasts)
  useEffect(() => { listeners.add(setList); setList(toasts); return () => { listeners.delete(setList) } }, [])
  const region = useRef<HTMLDivElement>(null)
  const avoidComposer = list.some(item => !atReminderCorner(item.kind))
  const visible = list.length > 0
  useLayoutEffect(() => {
    if (region.current) return watchToastPosition(region.current, avoidComposer)
  }, [visible, avoidComposer])
  if (!visible) return null
  // Combine notices at a shared corner so independent stacks cannot cover each other.
  const positions: LiveReminderPosition[] = livePosition === 'bottom-right' ? ['bottom-right'] : ['bottom-right', livePosition]
  return <div ref={region} className="toast-region" data-app-notice={avoidComposer || undefined}>{positions.map(position => {
    const items = list.filter(item => (atReminderCorner(item.kind) ? livePosition : 'bottom-right') === position)
    if (!items.length) return null
    return <div key={position} className="toast-stack" data-position={position} aria-label="通知">
      <div className="toast-list">
        {items.map((item) => {
          const Icon = ICONS[item.tone]
          return (
            <div key={item.id} className={`toast toast-${item.tone} ${item.leaving ? 'is-leaving' : ''}`} role={item.tone === 'error' ? 'alert' : 'status'}
              style={{ '--toast-life': `${item.duration}ms` } as CSSProperties}
              onPointerEnter={() => holdToast(item.id, 'hover', true)} onPointerLeave={() => holdToast(item.id, 'hover', false)}
              onFocus={event => {
                holdToast(item.id, 'focus', true)
                if (event.target.matches(':focus-visible')) event.currentTarget.scrollIntoView({ block: 'nearest', behavior: 'instant' })
              }} onBlur={event => {
                if (!event.currentTarget.contains(event.relatedTarget)) holdToast(item.id, 'focus', false)
              }}>
              <i className="toast-life" aria-hidden/>
              <Icon size={16} aria-hidden />
              <span><span className="toast-text">{item.text}</span>{item.action && <button type="button" className="toast-action" onClick={() => { item.action?.run(); dismissToast(item.id) }}>{item.action.label}</button>}</span>
              <button type="button" className="icon-btn" aria-label="关闭通知" onClick={() => dismissToast(item.id)}><X size={14} /></button>
            </div>
          )
        })}
      </div>
    </div>
  })}</div>
}

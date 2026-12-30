import { X } from '@icons'
import { type PointerEvent as ReactPointerEvent, type ReactNode, type Ref, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ModalHandle } from './Modal'
import { anchoredPosition, besidePosition, type PanelPosition as Position, type SavedPosition } from './panelPosition'

export interface FloatingPanelHandle extends ModalHandle {
  /** Start moving the keyboard at dismissal. Only the unmount waits for the exit transition. */
  close(after?: () => void, focusNext?: () => void): void
}

export interface FloatingActions {
  /** Moves the panel off something the user was just sent to look at. Where they dropped the panel stays remembered. */
  avoid(target: { left: number; right: number }): void
}

/** Matches the exit transition in styles.css. */
const EXIT_MS = 160
const MARGIN = 8
/** How much of the panel must stay inside the window, so its title bar can always be grabbed. */
const MIN_VISIBLE = 120
/** Panels opened while others are open step down-right so they do not stack exactly. */
const CASCADE = 28
let openPanels = 0

/** Open panels, topmost last, so Esc pressed with focus elsewhere still closes the right one first. */
const panelStack: { host: HTMLElement; close: () => void }[] = []
export function closeTopPanel(): boolean {
  const top = panelStack.at(-1)
  if (!top) return false
  top.close()
  return true
}

function readPosition(key: string): SavedPosition | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null') as Partial<SavedPosition> | null
    return value && Number.isFinite(value.x) && Number.isFinite(value.y) ? { x: value.x!, y: value.y! } : undefined
  } catch { return undefined }
}

function savePosition(key: string, position: SavedPosition): void {
  try { localStorage.setItem(key, JSON.stringify(position)) } catch { /* Position memory is a convenience only. */ }
}

/**
 * A non-modal window inside the app: the page behind stays usable, the title bar drags it, and it closes from its
 * close button (or Esc while focus is inside). It shares `ModalHandle` so content can close it the same way as a Modal.
 */
export function FloatingPanel({ ref, actions, className, title, subtitle, titleId, storageKey, anchor, minVisible = MIN_VISIBLE, canClose = () => true, closeDisabled, onClose, children }: {
  ref?: Ref<FloatingPanelHandle>
  actions?: Ref<FloatingActions>
  /** Classes of the scrolling body (for example `revenue-modal`). */
  className: string
  title: ReactNode
  subtitle?: ReactNode
  titleId: string
  /** Remembers where the user last dropped this kind of panel. */
  storageKey: string
  /** The button that opened it; used until the user has dropped this panel somewhere. Without it the panel centers. */
  anchor?: DOMRect
  /** Space to keep in view on drag and resize, including the bottom margin. */
  minVisible?: number
  /** For example `false` while a payment is in flight. */
  canClose?: () => boolean
  closeDisabled?: boolean
  onClose: () => void
  children: ReactNode
}) {
  // Each panel owns its portal container, so bringing it to the front is just moving that container last.
  const [host] = useState(() => document.createElement('div'))
  const panel = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<Position>()
  const [origin, setOrigin] = useState<string>()
  const positionRef = useRef<Position | undefined>(undefined)
  const [closing, setClosing] = useState(false)
  const [dragging, setDragging] = useState(false)
  const drag = useRef<{ id: number; dx: number; dy: number; width: number; baseX: number; baseY: number; x: number; y: number; moved: boolean }>(undefined)
  const frame = useRef(0)
  const closingRef = useRef(false)
  const mounted = useRef(true)
  const opener = useRef<Element | null>(null)
  const latest = useRef({ onClose, canClose })
  latest.current = { onClose, canClose }

  const clamp = useCallback((value: Position, width = panel.current?.offsetWidth ?? 0): Position => {
    const x = Math.round(Math.min(Math.max(MARGIN, value.x), Math.max(MARGIN, innerWidth - width - MARGIN)))
    return 'y' in value
      ? { x, y: Math.round(Math.min(Math.max(MARGIN, value.y), Math.max(MARGIN, innerHeight - minVisible))) }
      : { x, bottom: Math.round(Math.min(Math.max(MARGIN, value.bottom), Math.max(MARGIN, innerHeight - minVisible))) }
  }, [minVisible])
  const place = useCallback((value: Position) => {
    positionRef.current = value
    setPosition(value)
  }, [])

  useLayoutEffect(() => {
    mounted.current = true
    host.className = 'floating-host'
    document.body.appendChild(host)
    opener.current = document.activeElement
    const width = panel.current?.offsetWidth ?? 0
    const step = CASCADE * openPanels++
    const saved = readPosition(storageKey)
    if (saved) place(clamp({ x: saved.x + step, y: saved.y + step }))
    else if (anchor) {
      const next = clamp(anchoredPosition(anchor, width, innerHeight))
      place(next)
      // The entrance animation grows out of the button.
      setOrigin(`${Math.round((anchor.left + anchor.right) / 2 - next.x)}px ${'y' in next ? '0' : '100%'}`)
    } else place(clamp({ x: (innerWidth - width) / 2 + step, y: Math.max(MARGIN, innerHeight * 0.1) + step }))
    return () => { mounted.current = false; cancelAnimationFrame(frame.current); openPanels--; host.remove() }
    // `anchor` only decides the first placement of this instance, so it is not a dependency.
  }, [host, storageKey, clamp, place])

  useEffect(() => {
    const keepInside = (): void => { if (!drag.current && positionRef.current) place(clamp(positionRef.current)) }
    addEventListener('resize', keepInside)
    return () => removeEventListener('resize', keepInside)
  }, [clamp, place])

  const close = useCallback((after?: () => void, focusNext?: () => void) => {
    if (closingRef.current) return
    closingRef.current = true
    // A command that transfers focus owns the keyboard immediately. Restoring an old
    // composer during the fade would send the first few keystrokes to the wrong room.
    const back = opener.current
    if (focusNext) focusNext()
    else if (panel.current?.contains(document.activeElement) && back instanceof HTMLElement && back.isConnected) back.focus({ preventScroll: true })
    setClosing(true)
    const done = after ?? latest.current.onClose
    const run = (): void => { if (mounted.current) done() }
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) run()
    else setTimeout(run, EXIT_MS)
  }, [])
  useImperativeHandle(ref, () => ({ close }), [close])
  useImperativeHandle(actions, () => ({ avoid: target => {
    const current = positionRef.current, width = panel.current?.offsetWidth ?? 0
    if (!current || drag.current || !width) return
    const x = besidePosition({ x: current.x, width }, target, innerWidth, MARGIN)
    if (x !== undefined) place({ ...current, x })
  } }), [place])

  const requestClose = useCallback((): void => { if (latest.current.canClose()) close() }, [close])
  useEffect(() => {
    const entry = { host, close: requestClose }
    panelStack.push(entry)
    // Only if still there: `splice(-1, 1)` would drop the topmost panel instead.
    return () => { const at = panelStack.indexOf(entry); if (at >= 0) panelStack.splice(at, 1) }
  }, [host, requestClose])
  const raise = (): void => {
    if (host.nextSibling) document.body.appendChild(host)
    const at = panelStack.findIndex(entry => entry.host === host)
    if (at >= 0 && at < panelStack.length - 1) panelStack.push(...panelStack.splice(at, 1))
  }

  const startDrag = (event: ReactPointerEvent<HTMLElement>): void => {
    const element = panel.current
    if (event.button !== 0 || drag.current || (event.target as Element).closest('button') || !element) return
    const opening = element.getAnimations().find(animation => animation instanceof CSSAnimation && animation.animationName === 'pop-in')
    if (opening?.playState === 'running') opening.finish()
    const rect = element.getBoundingClientRect()
    drag.current = { id: event.pointerId, dx: event.clientX - rect.left, dy: event.clientY - rect.top,
      width: element.offsetWidth, baseX: element.offsetLeft, baseY: element.offsetTop,
      x: event.clientX, y: event.clientY, moved: false }
    event.currentTarget.setPointerCapture(event.pointerId)
    setDragging(true)
  }
  const dragPosition = (current: NonNullable<typeof drag.current>) =>
    clamp({ x: current.x - current.dx, y: current.y - current.dy }, current.width) as SavedPosition
  const moveDrag = (event: ReactPointerEvent<HTMLElement>): void => {
    const current = drag.current
    if (current?.id !== event.pointerId) return
    current.moved ||= event.clientX !== current.x || event.clientY !== current.y
    current.x = event.clientX; current.y = event.clientY
    if (frame.current || !current.moved) return
    frame.current = requestAnimationFrame(() => {
      frame.current = 0
      if (!panel.current || drag.current !== current) return
      const { x, y } = dragPosition(current)
      panel.current.style.translate = `${x - current.baseX}px ${y - current.baseY}px`
    })
  }
  const endDrag = (event: ReactPointerEvent<HTMLElement>, save: boolean): void => {
    const current = drag.current
    if (current?.id !== event.pointerId) return
    drag.current = undefined
    cancelAnimationFrame(frame.current); frame.current = 0
    if (panel.current) panel.current.style.translate = ''
    setDragging(false)
    if (save && (current.moved || event.clientX !== current.x || event.clientY !== current.y)) {
      current.x = event.clientX; current.y = event.clientY
      const next = dragPosition(current)
      place(next)
      savePosition(storageKey, next)
    } else if (positionRef.current) place(clamp(positionRef.current))
  }

  const vertical = position && 'bottom' in position
    ? { top: 'auto', bottom: position.bottom, maxHeight: `calc(100vh - ${position.bottom + MARGIN}px)` }
    : { top: position?.y ?? 0, maxHeight: `calc(100vh - ${(position?.y ?? 0) + MARGIN}px)` }
  const bounds = { ...vertical, '--panel-max-height': vertical.maxHeight }
  return createPortal(
    <div ref={panel} role="dialog" inert={closing} aria-modal="false" aria-labelledby={titleId}
      className={`floating-panel${closing ? ' closing' : ''}${dragging ? ' dragging' : ''}`}
      style={{ left: position?.x ?? 0, visibility: position ? undefined : 'hidden', transformOrigin: origin, ...bounds }}
      onPointerDownCapture={raise} onFocusCapture={raise}
      onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); requestClose() } }}>
      <header className="floating-head" onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={event => endDrag(event, true)}
        onPointerCancel={event => endDrag(event, false)} onLostPointerCapture={event => endDrag(event, false)}>
        <div className="floating-title">
          <h2 id={titleId}>{title}</h2>
          {subtitle && <p>{subtitle}</p>}
        </div>
        <button type="button" className="icon-btn floating-close" aria-label="关闭" disabled={closeDisabled} onClick={requestClose}><X size={16} aria-hidden/></button>
      </header>
      <div className={`floating-body ${className}`}>{children}</div>
    </div>,
    host,
  )
}

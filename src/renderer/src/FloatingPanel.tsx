import { X } from 'lucide-react'
import { type PointerEvent as ReactPointerEvent, type ReactNode, type Ref, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ModalHandle } from './Modal'

/** Matches the exit transition in styles.css. */
const EXIT_MS = 160
const MARGIN = 8
/** How much of the panel must stay inside the window, so its title bar can always be grabbed. */
const MIN_VISIBLE = 120
/** Panels opened while others are open step down-right so they do not stack exactly. */
const CASCADE = 28
let openPanels = 0

interface Position { x: number; y: number }

function readPosition(key: string): Position | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null') as Partial<Position> | null
    return value && Number.isFinite(value.x) && Number.isFinite(value.y) ? { x: value.x!, y: value.y! } : undefined
  } catch { return undefined }
}

function savePosition(key: string, position: Position): void {
  try { localStorage.setItem(key, JSON.stringify(position)) } catch { /* Position memory is a convenience only. */ }
}

/**
 * A non-modal window inside the app: the page behind stays usable, the title bar drags it, and it closes from its
 * close button (or Esc while focus is inside). It shares `ModalHandle` so content can close it the same way as a Modal.
 */
export function FloatingPanel({ ref, className, title, subtitle, titleId, storageKey, canClose = () => true, onClose, children }: {
  ref?: Ref<ModalHandle>
  /** Classes of the scrolling body (for example `revenue-modal`). */
  className: string
  title: ReactNode
  subtitle?: ReactNode
  titleId: string
  /** Remembers where the user last dropped this kind of panel. */
  storageKey: string
  /** For example `false` while a payment is in flight. */
  canClose?: () => boolean
  onClose: () => void
  children: ReactNode
}) {
  // Each panel owns its portal container, so bringing it to the front is just moving that container last.
  const [host] = useState(() => document.createElement('div'))
  const panel = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<Position>()
  const positionRef = useRef<Position | undefined>(undefined)
  const [closing, setClosing] = useState(false)
  const [dragging, setDragging] = useState(false)
  const drag = useRef<{ dx: number; dy: number } | undefined>(undefined)
  const closingRef = useRef(false)
  const mounted = useRef(true)
  const opener = useRef<Element | null>(null)
  const latest = useRef({ onClose, canClose })
  latest.current = { onClose, canClose }

  const clamp = useCallback((value: Position): Position => {
    const width = panel.current?.offsetWidth ?? 0
    return {
      x: Math.round(Math.min(Math.max(MARGIN, value.x), Math.max(MARGIN, innerWidth - width - MARGIN))),
      y: Math.round(Math.min(Math.max(MARGIN, value.y), Math.max(MARGIN, innerHeight - MIN_VISIBLE))),
    }
  }, [])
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
    place(clamp(saved
      ? { x: saved.x + step, y: saved.y + step }
      : { x: (innerWidth - width) / 2 + step, y: Math.max(MARGIN, innerHeight * 0.1) + step }))
    return () => { mounted.current = false; openPanels--; host.remove() }
  }, [host, storageKey, clamp, place])

  useEffect(() => {
    const keepInside = (): void => { if (positionRef.current) place(clamp(positionRef.current)) }
    addEventListener('resize', keepInside)
    return () => removeEventListener('resize', keepInside)
  }, [clamp, place])

  const close = useCallback((after?: () => void) => {
    if (closingRef.current) return
    closingRef.current = true
    // Return focus to the button that opened the panel, as a dialog would.
    const back = opener.current
    if (panel.current?.contains(document.activeElement) && back instanceof HTMLElement && back.isConnected) back.focus({ preventScroll: true })
    setClosing(true)
    const done = after ?? latest.current.onClose
    const run = (): void => { if (mounted.current) done() }
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) run()
    else setTimeout(run, EXIT_MS)
  }, [])
  useImperativeHandle(ref, () => ({ close }), [close])

  const raise = (): void => { if (host.nextSibling) document.body.appendChild(host) }
  const requestClose = (): void => { if (latest.current.canClose()) close() }

  const startDrag = (event: ReactPointerEvent<HTMLElement>): void => {
    if (event.button !== 0 || (event.target as Element).closest('button') || !panel.current) return
    const rect = panel.current.getBoundingClientRect()
    drag.current = { dx: event.clientX - rect.left, dy: event.clientY - rect.top }
    event.currentTarget.setPointerCapture(event.pointerId)
    setDragging(true)
  }
  const moveDrag = (event: ReactPointerEvent<HTMLElement>): void => {
    if (drag.current) place(clamp({ x: event.clientX - drag.current.dx, y: event.clientY - drag.current.dy }))
  }
  const endDrag = (): void => {
    if (!drag.current) return
    drag.current = undefined
    setDragging(false)
    if (positionRef.current) savePosition(storageKey, positionRef.current)
  }

  return createPortal(
    <div ref={panel} role="dialog" aria-modal="false" aria-labelledby={titleId}
      className={`floating-panel${closing ? ' closing' : ''}${dragging ? ' dragging' : ''}`}
      style={{ left: position?.x ?? 0, top: position?.y ?? 0, visibility: position ? undefined : 'hidden',
        maxHeight: `calc(100vh - ${(position?.y ?? 0) + MARGIN}px)` }}
      onPointerDownCapture={raise} onFocusCapture={raise}
      onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); requestClose() } }}>
      <header className="floating-head" onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag}>
        <div className="floating-title">
          <h2 id={titleId}>{title}</h2>
          {subtitle && <p>{subtitle}</p>}
        </div>
        <button type="button" className="icon-btn floating-close" aria-label="关闭" onClick={requestClose}><X size={16} aria-hidden/></button>
      </header>
      <div className={`floating-body ${className}`}>{children}</div>
    </div>,
    host,
  )
}

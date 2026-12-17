import { usePlayerPresentation } from './playerPresentation'
import { type ReactNode, type Ref, useCallback, useImperativeHandle, useLayoutEffect, useRef } from 'react'

/** Matches the exit transition in styles.css. */
const EXIT_MS = 180

export interface ModalHandle {
  /** Plays the exit transition, then calls `after` (default: `onClose`). Ignored while one is already running. */
  close(after?: () => void): void
}

/**
 * A native modal `<dialog>`: the browser keeps it in the top layer, makes the page behind it inert, traps Tab and
 * restores focus when it closes. Closing first plays the exit transition, then the parent unmounts it.
 */
export function Modal({ ref, className, label, labelledBy, canClose = () => true, onClose, children }: {
  ref?: Ref<ModalHandle>
  /** Classes of the visible panel (for example `modal settings-modal`). */
  className: string
  label?: string
  labelledBy?: string
  /**
   * Evaluated when Esc or the backdrop asks to close; for example `false` while a payment is in flight, or `false`
   * after putting up a question in place (settings with unsaved changes).
   */
  canClose?: () => boolean
  onClose: () => void
  children: ReactNode
}) {
  usePlayerPresentation('conceal')
  const dialog = useRef<HTMLDialogElement>(null)
  const closing = useRef(false)
  const latest = useRef({ onClose, canClose })
  latest.current = { onClose, canClose }

  const mounted = useRef(true)
  useLayoutEffect(() => {
    const element = dialog.current!
    mounted.current = true
    if (!element.open) {
      // Opened from a control (the gear, a name in the chat): the panel grows out of it instead of out of the middle
      // of the window. Keyboard shortcuts and anything without such a control keep the plain entrance.
      const opener = document.activeElement
      const from = opener instanceof HTMLElement && !element.contains(opener) && opener.matches('button, a, [role="button"]') ? opener.getBoundingClientRect() : undefined
      if (from?.width) element.dataset.origin = ''
      element.showModal()
      const panel = element.firstElementChild
      if (from?.width && panel instanceof HTMLElement) {
        // Layout offsets, not the bounding box: the panel is already scaled for its entrance.
        const box = element.getBoundingClientRect()
        panel.style.transformOrigin = `${Math.round(from.left + from.width / 2 - box.left - panel.offsetLeft)}px ${Math.round(from.top + from.height / 2 - box.top - panel.offsetTop)}px`
      }
    }
    return () => { mounted.current = false; if (element.open) element.close() }
  }, [])

  const finish = useCallback((done: () => void) => {
    const run = (): void => { if (mounted.current) done() }
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) run()
    else setTimeout(run, EXIT_MS)
  }, [])
  const close = useCallback((after?: () => void) => {
    const element = dialog.current
    if (!element || closing.current) return
    closing.current = true
    element.close()
    finish(after ?? latest.current.onClose)
  }, [finish])
  useImperativeHandle(ref, () => ({ close }), [close])

  // Without a recent click or key press the browser's Esc cannot be refused: the dialog closes anyway and is opened
  // again below. `refused` keeps that from asking canClose twice; `lastFocus` puts focus back where it was, read once
  // the refusal has rendered (a question in place may have taken focus) and before the browser closes the dialog.
  // Esc pressed inside the dialog is taken at keydown instead, so it never gets that far; this is the fallback for
  // Esc with focus outside it (on the page body) or with a menu open over it.
  const refused = useRef(false)
  const lastFocus = useRef<Element | null>(null)

  return (
    <dialog ref={dialog} className="modal-dialog" aria-label={label} aria-labelledby={labelledBy}
      // A prevented Escape keydown never becomes the browser's close request, so refusing here keeps the dialog open
      // (no close and reopen, no second entrance). Keys something inside already handled, IME input and open
      // popovers (which close before the dialog) keep the browser's order.
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.isDefaultPrevented() || event.nativeEvent.isComposing) return
        if (document.querySelector(':popover-open:not(.app-tooltip)')) return
        event.preventDefault()
        if (latest.current.canClose()) close()
      }}
      onCancel={(event) => {
        event.preventDefault()
        if (latest.current.canClose()) close()
        else if (!event.cancelable) {
          refused.current = true
          queueMicrotask(() => { lastFocus.current = document.activeElement })
        }
      }}
      // `close` is queued: StrictMode cleanup can close this element and reopen it before the event arrives.
      // Only handle an element that is still closed, never dismiss a newer opening because of that stale event.
      // Genuine browser closes still respect canClose (a payment in flight must keep its result visible).
      onClose={(event) => {
        const kept = refused.current
        refused.current = false
        if (closing.current || !mounted.current || event.currentTarget.open) return
        if (!kept && latest.current.canClose()) { closing.current = true; finish(latest.current.onClose); return }
        const element = event.currentTarget, back = lastFocus.current
        lastFocus.current = null
        element.showModal()
        if (back instanceof HTMLElement && back.isConnected && element.contains(back)) back.focus()
      }}
      // The panel fills the dialog box, so a click whose target is the dialog itself landed on the backdrop.
      onClick={(event) => { if (event.target === event.currentTarget && latest.current.canClose()) close() }}>
      <div className={className}>{children}</div>
    </dialog>
  )
}

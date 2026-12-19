import { useLayoutEffect, useRef } from 'react'

/** How long after the question appears a pointer press on the confirming button does not count. */
const GUARD_MS = 500

/** Keep both choices at the point of action. A repeated Enter must never accept a new question. */
export function ConfirmActions({ action, cancel = '取消', label, onConfirm, onCancel, tone = 'danger' }: {
  action: string
  /** The way back, when 取消 would read as the other choice (for example 继续编辑 beside 放弃修改). */
  cancel?: string
  label: string
  /** `danger` for what cannot be taken back; `primary` when the choice only goes on with something already set up. */
  tone?: 'danger' | 'primary'
  onConfirm: () => void
  onCancel: () => void
}) {
  // The confirming button comes up where the button that asked was, under the pointer: the second press of a double
  // click, or a press begun before the question could be read, must not answer it (as on the payment review).
  const after = useRef(0), pressed = useRef(false)
  useLayoutEffect(() => { after.current = performance.now() + GUARD_MS }, [])
  return <div className="confirm-actions" role="group" aria-label={label}
    // Focus leaving answers 取消; a dialog closing under the question (and opened again, see Modal.tsx) does not.
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget) && event.currentTarget.closest('dialog')?.open !== false) onCancel() }}
    onKeyDown={event => {
      if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      onCancel()
    }}>
    <button type="button" autoFocus onClick={onCancel}>{cancel}</button>
    <button type="button" className={tone} onPointerDown={() => { pressed.current = performance.now() >= after.current }}
      onClick={event => { if (event.detail <= 1 && (event.detail === 0 || pressed.current)) onConfirm() }}>{action}</button>
  </div>
}

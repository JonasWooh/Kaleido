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
    <button type="button" className={tone} onClick={onConfirm}>{action}</button>
  </div>
}

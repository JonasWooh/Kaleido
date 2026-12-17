/** Keep both choices at the point of action. A repeated Enter must never accept a new question. */
export function ConfirmActions({ action, label, onConfirm, onCancel, tone = 'danger' }: {
  action: string
  label: string
  /** `danger` for what cannot be taken back; `primary` when the choice only goes on with something already set up. */
  tone?: 'danger' | 'primary'
  onConfirm: () => void
  onCancel: () => void
}) {
  return <div className="confirm-actions" role="group" aria-label={label}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) onCancel() }}
    onKeyDown={event => {
      if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      onCancel()
    }}>
    <button type="button" autoFocus onClick={onCancel}>取消</button>
    <button type="button" className={tone} onClick={onConfirm}>{action}</button>
  </div>
}

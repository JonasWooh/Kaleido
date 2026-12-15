/** Keep both choices at the point of action. A repeated Enter must never accept a new question. */
export function ConfirmActions({ action, label, onConfirm, onCancel }: {
  action: string
  label: string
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
    <button type="button" className="danger" onClick={onConfirm}>{action}</button>
  </div>
}

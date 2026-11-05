import { type CSSProperties, type KeyboardEvent, type ReactNode, useId, useRef, useState } from 'react'

export interface PopMenuItem {
  label: string
  icon?: ReactNode
  /** Toggle items show their state. */
  checked?: boolean
  danger?: boolean
  disabled?: boolean
  note?: string
  ariaLabel?: string
  onSelect: () => void
}

/**
 * A small menu in the browser's top layer, so a narrow column or the video cannot clip it. Native popovers bring light
 * dismiss and Esc; the entrance and exit animations live in styles.css.
 */
export function PopMenu({ className, label, title, pressed, expandedLabel, children, items, onTriggerClick }: {
  className: string; label: string; title?: string; pressed?: boolean; expandedLabel?: string; children: ReactNode; items: PopMenuItem[]
  /** Return true when the click was handled and the menu should stay shut. */
  onTriggerClick?: () => boolean
}) {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<CSSProperties>()
  const [open, setOpen] = useState(false)
  // Pressing the trigger while open light-dismisses the menu before `click` fires, so `click` alone cannot tell it was open.
  const openAtPress = useRef(false)
  const moveFocus = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const buttons = [...(panel.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])]
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
    buttons[(at + (event.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length]?.focus()
  }
  return <>
    <button type="button" ref={trigger} className={className} aria-label={label} title={title} aria-pressed={pressed} aria-haspopup="menu" aria-expanded={open}
      onPointerDown={() => { openAtPress.current = panel.current?.matches(':popover-open') ?? false }}
      onClick={event => {
        // `detail` is 0 for a keyboard click, which has no press: an old press dragged off the button must not count.
        const wasOpen = event.detail > 0 && openAtPress.current
        openAtPress.current = false
        if (wasOpen) { if (panel.current?.matches(':popover-open')) panel.current.hidePopover(); return }
        if (!onTriggerClick?.()) panel.current?.togglePopover()
      }}>{children}</button>
    <div id={id} ref={panel} popover="auto" role="menu" aria-label={expandedLabel ?? label} className="pop-menu" style={position} onKeyDown={moveFocus}
      onBeforeToggle={event => {
        if (event.newState !== 'open' || !trigger.current) return
        const r = trigger.current.getBoundingClientRect(), width = 220, height = 44 + items.length * 36
        const above = r.bottom + height + 8 > innerHeight && r.top - height - 8 > 0
        setPosition({ left: Math.max(8, Math.min(innerWidth - width - 8, r.right - width)), top: above ? r.top - height - 6 : r.bottom + 6, transformOrigin: above ? 'bottom right' : 'top right' })
      }}
      onToggle={event => {
        const nowOpen = event.newState === 'open'
        setOpen(nowOpen)
        if (nowOpen) panel.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
      }}>
      {items.map((item, index) => <button type="button" role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'} aria-checked={item.checked} aria-label={item.ariaLabel}
        key={item.label} disabled={item.disabled} className={item.danger ? 'is-danger' : undefined} style={{ '--n': index } as CSSProperties}
        onClick={() => { if (panel.current?.matches(':popover-open')) panel.current.hidePopover(); item.onSelect() }}>
        {item.icon}<span>{item.label}{item.note && <small>{item.note}</small>}</span>
        {item.checked !== undefined && <i className={`pop-menu-switch${item.checked ? ' is-on' : ''}`} aria-hidden/>}
      </button>)}
    </div>
  </>
}

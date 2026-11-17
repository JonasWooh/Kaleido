import { type CSSProperties, type KeyboardEvent, type ReactNode, useCallback, useId, useLayoutEffect, useRef, useState } from 'react'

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
  const [open, setOpen] = useState(false)
  // Pressing the trigger while open light-dismisses the menu before `click` fires, so `click` alone cannot tell it was open.
  const openAtPress = useRef(false)
  const positionMenu = useCallback((): void => {
    const menu = panel.current, anchor = trigger.current
    if (!menu?.matches(':popover-open') || !anchor) return
    const rect = anchor.getBoundingClientRect()
    const width = menu.offsetWidth, height = menu.scrollHeight + menu.offsetHeight - menu.clientHeight
    const above = Math.max(0, rect.top - 14), below = Math.max(0, innerHeight - rect.bottom - 14)
    const placeAbove = height > below && above > below
    const available = placeAbove ? above : below
    menu.style.left = `${Math.max(8, Math.min(innerWidth - width - 8, rect.right - width))}px`
    menu.style.top = `${Math.max(8, placeAbove ? rect.top - 6 - Math.min(height, available) : Math.min(rect.bottom + 6, innerHeight - 8))}px`
    menu.style.maxHeight = `${available}px`
    menu.style.transformOrigin = placeAbove ? 'bottom right' : 'top right'
    menu.dataset.positioned = ''
  }, [])
  useLayoutEffect(() => {
    if (!open) return
    positionMenu()
    panel.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true })
    window.addEventListener('resize', positionMenu)
    window.addEventListener('scroll', positionMenu, { capture: true, passive: true })
    return () => { window.removeEventListener('resize', positionMenu); window.removeEventListener('scroll', positionMenu, true) }
  }, [open, positionMenu])
  useLayoutEffect(() => { if (open) positionMenu() }, [open, items.length, positionMenu])
  const moveFocus = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const buttons = [...(panel.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])]
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const next = at < 0 ? (event.key === 'ArrowDown' ? 0 : buttons.length - 1) : (at + (event.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length
    buttons[next]?.focus()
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
    <div id={id} ref={panel} popover="auto" role="menu" aria-label={expandedLabel ?? label} className="pop-menu anchored-pop-menu" onKeyDown={moveFocus}
      onToggle={event => {
        if (event.newState === 'closed') delete event.currentTarget.dataset.positioned
        setOpen(event.newState === 'open')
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

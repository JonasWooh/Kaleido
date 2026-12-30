import { POPOVER_EXIT_MS, usePresence } from './usePresence'
import { Fragment, type KeyboardEvent, type ReactNode, useCallback, useId, useLayoutEffect, useRef, useState } from 'react'

export interface PopMenuItem {
  label: string
  group?: string
  id?: string
  title?: string
  icon?: ReactNode
  /** Toggle items show their state. */
  checked?: boolean
  /** Leave the menu open for related switches in the same group. */
  keepOpen?: boolean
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
export function PopMenu({ className, label, title, pressed, disabled, expandedLabel, heading, children, items, onTriggerClick }: {
  className: string; label: string; title?: string; pressed?: boolean; disabled?: boolean; expandedLabel?: string; heading?: string; children: ReactNode; items: PopMenuItem[] | (() => PopMenuItem[])
  /** Return true when the click was handled and the menu should stay shut. */
  onTriggerClick?: () => boolean
}) {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  // A directory may have a hundred bells. Mount their options only while visible.
  const { mounted, closing } = usePresence(open, POPOVER_EXIT_MS)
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
    const left = Math.max(8, Math.min(innerWidth - width - 8, rect.right - width))
    menu.style.left = `${left}px`
    menu.style.top = `${Math.max(8, placeAbove ? rect.top - 6 - Math.min(height, available) : Math.min(rect.bottom + 6, innerHeight - 8))}px`
    menu.style.maxHeight = `${available}px`
    const center = Math.max(0, Math.min(width, rect.left + rect.width / 2 - left))
    menu.style.transformOrigin = `${center}px ${placeAbove ? 'bottom' : 'top'}`
    menu.dataset.positioned = ''
  }, [])
  useLayoutEffect(() => { if (open) positionMenu() }, [open, items, positionMenu])
  useLayoutEffect(() => {
    if (!open) return
    panel.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true })
    window.addEventListener('resize', positionMenu)
    window.addEventListener('scroll', positionMenu, { capture: true, passive: true })
    return () => { window.removeEventListener('resize', positionMenu); window.removeEventListener('scroll', positionMenu, true) }
  }, [open, positionMenu])
  const moveFocus = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      event.currentTarget.dataset.instant = ''
      event.currentTarget.hidePopover()
      trigger.current?.focus({ preventScroll: true })
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const buttons = [...(panel.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])]
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const next = at < 0 ? (event.key === 'ArrowDown' ? 0 : buttons.length - 1) : (at + (event.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length
    buttons[next]?.focus()
  }
  return <>
    <button type="button" ref={trigger} className={className} disabled={disabled} aria-controls={id} aria-label={label} title={title} aria-pressed={pressed} aria-haspopup="menu" aria-expanded={open}
      onPointerDown={() => { openAtPress.current = panel.current?.matches(':popover-open') ?? false }}
      onClick={event => {
        // `detail` is 0 for a keyboard click, which has no press: an old press dragged off the button must not count.
        const wasOpen = event.detail > 0 && openAtPress.current
        openAtPress.current = false
        if (wasOpen) { if (panel.current?.matches(':popover-open')) panel.current.hidePopover(); return }
        if (onTriggerClick?.() || !panel.current) return
        panel.current.toggleAttribute('data-instant', event.detail === 0)
        panel.current.togglePopover()
      }}>{children}</button>
    <div id={id} ref={panel} popover="auto" role="menu" inert={closing} aria-label={expandedLabel ?? label} className="pop-menu anchored-pop-menu" onKeyDown={moveFocus}
      onToggle={event => {
        if (event.newState === 'closed') delete event.currentTarget.dataset.positioned
        setOpen(event.newState === 'open')
      }}>
      {mounted && heading && <div className="pop-menu-heading" role="presentation" title={heading}>{heading}</div>}
      {mounted && (typeof items === 'function' ? items() : items).map(item => <Fragment key={item.id ?? item.label}>
        {item.group && <div className="pop-menu-heading menu-section" role="presentation">{item.group}</div>}
        <button type="button" role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'} aria-checked={item.checked} aria-label={item.ariaLabel}
          title={item.title} disabled={item.disabled} className={item.danger ? 'is-danger' : undefined}
          onClick={() => { if (!item.keepOpen && panel.current?.matches(':popover-open')) panel.current.hidePopover(); item.onSelect() }}>
          {item.icon}<span>{item.label}{item.note && <small>{item.note}</small>}</span>
          {item.checked !== undefined && <i className={`pop-menu-switch${item.checked ? ' is-on' : ''}`} aria-hidden/>}
        </button>
      </Fragment>)}
    </div>
  </>
}

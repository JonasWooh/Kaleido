import { type KeyboardEvent, type ReactNode, useEffect, useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'

export interface ContextMenuItem { label: string; icon: ReactNode; run: () => void; danger?: boolean; disabled?: boolean }

/**
 * Opens a menu and says where it goes: at the pointer, toward the side with room, inside the window. It is opened
 * before it is measured: a closed popover has no size, so measured first it always opened down and to the right, and
 * near the window's lower or right edge its last items were cut off. The size is the laid-out one, which the opening
 * animation's scale does not change.
 */
function placeAtPointer(menu: HTMLElement, x: number, y: number): void {
  if (!menu.matches(':popover-open')) menu.showPopover()
  const width = menu.offsetWidth, height = menu.offsetHeight
  const left = x + width + 8 > innerWidth ? Math.max(8, x - width) : x
  const top = y + height + 8 > innerHeight ? Math.max(8, y - height) : y
  menu.style.left = `${left}px`
  menu.style.top = `${top}px`
  menu.style.transformOrigin = `${left < x ? 'right' : 'left'} ${top < y ? 'bottom' : 'top'}`
  // Reveal before handing over the keyboard. A button inside a visibility:hidden menu cannot take focus.
  menu.dataset.positioned = ''
}

/** A menu at the pointer, kept inside the window. Pressing elsewhere, Escape, scrolling or leaving the window closes it. */
export function ContextMenu({ x, y, label, items, onClose }: { x: number; y: number; label: string; items: ContextMenuItem[]; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const menu = box.current!
    placeAtPointer(menu, x, y)
    menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true })
  }, [x, y])
  useEffect(() => {
    const close = (): void => onClose()
    // A short window can make the menu itself scroll. Only scrolling outside it dismisses it.
    const wheel = (event: WheelEvent): void => { if (!(event.target instanceof Node && box.current?.contains(event.target))) onClose() }
    window.addEventListener('wheel', wheel, { capture: true, passive: true })
    window.addEventListener('blur', close)
    return () => { window.removeEventListener('wheel', wheel, { capture: true }); window.removeEventListener('blur', close) }
  }, [onClose])
  const move = (keyboard: KeyboardEvent<HTMLDivElement>): void => {
    if (keyboard.key !== 'ArrowDown' && keyboard.key !== 'ArrowUp') return
    keyboard.preventDefault()
    const buttons = [...box.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
    buttons[(at + (keyboard.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length]?.focus()
  }
  return createPortal(<div ref={box} popover="auto" role="menu" aria-label={label} className="pop-menu message-menu" onKeyDown={move}
    onToggle={toggle => { if (toggle.newState === 'closed') onClose() }}>
    {items.map(item => <button type="button" role="menuitem" key={item.label} disabled={item.disabled} className={item.danger ? 'is-danger' : undefined}
      onClick={() => { box.current?.hidePopover(); item.run() }}>{item.icon}<span>{item.label}</span></button>)}
  </div>, document.body)
}

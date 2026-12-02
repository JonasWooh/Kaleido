import { type CSSProperties, type KeyboardEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

export interface ContextMenuItem { label: string; icon: ReactNode; run: () => void; danger?: boolean; disabled?: boolean }

/** A menu at the pointer, kept inside the window. Pressing elsewhere, Escape, scrolling or leaving the window closes it. */
export function ContextMenu({ x, y, label, items, onClose }: { x: number; y: number; label: string; items: ContextMenuItem[]; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<CSSProperties>({ left: x, top: y, visibility: 'hidden' })
  useLayoutEffect(() => {
    const r = box.current!.getBoundingClientRect()
    const left = x + r.width + 8 > innerWidth ? Math.max(8, x - r.width) : x
    const top = y + r.height + 8 > innerHeight ? Math.max(8, y - r.height) : y
    setPlace({ left, top, transformOrigin: `${left < x ? 'right' : 'left'} ${top < y ? 'bottom' : 'top'}` })
    box.current!.showPopover()
    box.current!.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true })
  }, [x, y])
  useEffect(() => {
    const close = (): void => onClose()
    window.addEventListener('wheel', close, { capture: true, passive: true })
    window.addEventListener('blur', close)
    return () => { window.removeEventListener('wheel', close, { capture: true }); window.removeEventListener('blur', close) }
  }, [onClose])
  const move = (keyboard: KeyboardEvent<HTMLDivElement>): void => {
    if (keyboard.key !== 'ArrowDown' && keyboard.key !== 'ArrowUp') return
    keyboard.preventDefault()
    const buttons = [...box.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
    buttons[(at + (keyboard.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length]?.focus()
  }
  return createPortal(<div ref={box} popover="auto" role="menu" aria-label={label} className="pop-menu message-menu" style={place} onKeyDown={move}
    onToggle={toggle => { if (toggle.newState === 'closed') onClose() }}>
    {items.map((item, index) => <button type="button" role="menuitem" key={item.label} disabled={item.disabled} className={item.danger ? 'is-danger' : undefined} style={{ '--n': index } as CSSProperties}
      onClick={() => { box.current?.hidePopover(); item.run() }}>{item.icon}<span>{item.label}</span></button>)}
  </div>, document.body)
}

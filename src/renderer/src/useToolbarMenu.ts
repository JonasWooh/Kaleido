import { useEffect, useId, useRef, useState } from 'react'
import { useDismissable } from './dismissStack'
import { POPOVER_EXIT_MS, usePresence } from './usePresence'

/** The layout and task lists keep their trigger in the tab order. Leaving
 * for another control closes the list. Only Escape takes focus back. */
export function useToolbarMenu(stepBack?: () => void) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const presence = usePresence(open, POPOVER_EXIT_MS)
  const close = (): void => setOpen(false)
  useDismissable(open, stepBack ?? (() => {
    if (root.current?.contains(document.activeElement)) trigger.current?.focus({ preventScroll: true })
    close()
  }), close)
  useEffect(() => {
    if (!open) return
    const outside = (event: Event): void => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
    }
  }, [open])

  const button = {
    ref: trigger, 'aria-haspopup': 'dialog' as const, 'aria-expanded': open,
    'aria-controls': presence.mounted ? id : undefined,
  }
  return { open, setOpen, root, id, button, presence }
}

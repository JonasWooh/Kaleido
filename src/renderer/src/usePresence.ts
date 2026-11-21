import { useEffect, useState } from 'react'

/** Matches the `pop-out` animation of the top bar pop-ups in styles/motion-settings.css. */
export const POPOVER_EXIT_MS = 140

/**
 * Keeps a closing element mounted for its exit animation: `closing` is true from the moment `open` turns false until
 * `exitMs` (the CSS duration) has passed. Reduced motion unmounts right away.
 */
export function usePresence(open: boolean, exitMs: number): { mounted: boolean; closing: boolean } {
  const [shown, setShown] = useState(open)
  // Reopening during the exit shows it again in the same render.
  if (open && !shown) setShown(true)
  useEffect(() => {
    if (open || !shown) return
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { setShown(false); return }
    const timer = setTimeout(() => setShown(false), exitMs)
    return () => clearTimeout(timer)
  }, [open, shown, exitMs])
  return { mounted: open || shown, closing: !open && shown }
}

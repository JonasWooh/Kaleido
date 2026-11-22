import { useEffect, useRef, useState } from 'react'

/** Matches the `pop-out` animation of the top bar pop-ups in styles/motion-settings.css. */
export const POPOVER_EXIT_MS = 140
/** Matches the `[data-leaving]` exits in styles/motion-settings.css. */
export const FADE_EXIT_MS = 130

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

/**
 * For an element that shows a value and disappears with it (a warning, a status label): hands back the last value
 * while the element fades out, so it does not leave as an empty box. Empty strings and `false` count as absent.
 */
export function useLingering<T>(value: T | undefined | null | false | '', exitMs = FADE_EXIT_MS): { value: T | undefined; leaving: boolean } {
  const present = value !== undefined && value !== null && value !== false && value !== ''
  const last = useRef<T | undefined>(undefined)
  if (present) last.current = value as T
  const { closing } = usePresence(present, exitMs)
  return { value: present ? value as T : closing ? last.current : undefined, leaving: closing }
}

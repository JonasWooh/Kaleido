const SELECTOR = 'button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),a[href],[tabindex]:not([tabindex="-1"]):not(:disabled)'

interface Candidate { getClientRects(): { length: number }; closest(selector: string): unknown; tabIndex: number }

/** What Tab can reach inside `root`: laid out, not hidden, not inert (comments open over a drawer make the rest inert). */
export function tabStops<T extends Candidate>(candidates: Iterable<T>): T[] {
  return [...candidates].filter(item => item.tabIndex >= 0 && item.getClientRects().length > 0 && !item.closest('[hidden],[inert]'))
}

/**
 * Where Tab goes instead of the browser's choice, or undefined to leave it to the browser. From the last stop Tab
 * wraps to the first and Shift+Tab from the first to the last; from anything that is not a stop (focus outside, on
 * the page under a dialog, or on something inert) it enters at the first or the last.
 */
export function wrapIndex(count: number, at: number, back: boolean): number | undefined {
  if (!count) return undefined
  if (at < 0) return back ? count - 1 : 0
  if (back) return at === 0 ? count - 1 : undefined
  return at === count - 1 ? 0 : undefined
}

/** Plain Tab or Shift+Tab; Ctrl+Tab and the like belong to shortcuts. */
export const isTabKey = (event: { key: string; ctrlKey: boolean; altKey: boolean; metaKey: boolean }): boolean =>
  event.key === 'Tab' && !event.ctrlKey && !event.altKey && !event.metaKey

/** Keeps Tab and Shift+Tab inside `root` (a modal dialog). Call on keydown. */
export function trapTab(event: { key: string; shiftKey: boolean; ctrlKey: boolean; altKey: boolean; metaKey: boolean; preventDefault(): void }, root: HTMLElement | null): void {
  if (!isTabKey(event) || !root) return
  const stops = tabStops(root.querySelectorAll<HTMLElement>(SELECTOR))
  if (!stops.length) { event.preventDefault(); return }
  const active = document.activeElement as HTMLElement | null, at = stops.indexOf(active as HTMLElement)
  // Inside and reachable but not a stop itself (a roving group's other item): the browser's order works from there.
  if (at < 0 && active && root.contains(active) && !active.closest('[inert]')) return
  const next = wrapIndex(stops.length, at, event.shiftKey)
  if (next === undefined) return
  event.preventDefault()
  stops[next].focus()
}

export interface SavedPosition { x: number; y: number }
/** `bottom` keeps the edge next to the button fixed while the content loads, so the panel grows away from it. */
export type PanelPosition = SavedPosition | { x: number; bottom: number }

/** Gap between a panel and the button it opened from. */
const ANCHOR_GAP = 8

/** Centered on the button, on whichever side of it has more room. */
export function anchoredPosition(anchor: { left: number; right: number; top: number; bottom: number }, width: number, viewportHeight: number): PanelPosition {
  const x = (anchor.left + anchor.right) / 2 - width / 2
  return anchor.top >= viewportHeight - anchor.bottom
    ? { x, bottom: viewportHeight - anchor.top + ANCHOR_GAP }
    : { x, y: anchor.bottom + ANCHOR_GAP }
}

/**
 * Where a panel that covers `target` goes to leave it visible: beside it, on the side that takes the shorter move and
 * still fits in the window; when neither side fits, against the window edge farther from the target, which covers the
 * least of it. `undefined` when the panel is not over the target.
 */
export function besidePosition(panel: { x: number; width: number }, target: { left: number; right: number }, viewportWidth: number, margin = 8): number | undefined {
  if (panel.x >= target.right || panel.x + panel.width <= target.left) return undefined
  const min = margin, max = Math.max(margin, viewportWidth - panel.width - margin)
  const sides = [target.left - panel.width - margin, target.right + margin].filter(x => x >= min && x <= max)
  if (sides.length) return sides.reduce((best, x) => Math.abs(x - panel.x) < Math.abs(best - panel.x) ? x : best)
  return target.left - min >= viewportWidth - margin - target.right ? min : max
}

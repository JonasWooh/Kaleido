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

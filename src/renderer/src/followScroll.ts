/**
 * The rules by which the chat list tells the user moving it from everything else that moves it (useRoomTimeline).
 * Pure, so they can be checked without a page.
 */

/** Where a list stands: its scroll position, and the two sizes whose change means layout moved it. */
export interface ListBox { top: number; height: number; client: number }

export const boxOf = (list: Element): ListBox => ({ top: list.scrollTop, height: list.scrollHeight, client: list.clientHeight })

/** Pixels between the scroll position and the end of its range. */
export const fromEnd = (box: ListBox): number => box.height - box.client - box.top

/**
 * Pixels from the end that still count as the end. At fractional display scaling (125 %, 150 %) the scroll position
 * stands on device pixels while `scrollHeight` and `clientHeight` are rounded to CSS pixels, so the end of the list can
 * read as up to about a pixel either side of zero.
 */
export const AT_END_PX = 2

/**
 * Smaller movements are not counted as anyone's. At fractional scaling the list's height can change by a fraction of a
 * pixel without either rounded size changing (the column's picture follows 16:9 of the column width, so dragging the
 * column's edge does this every few pixels), and the browser may then move the scroll position by one device pixel
 * (0.8 px at 125 %; seen with software rendering). Small movements add up until they reach this.
 */
export const MIN_USER_SCROLL_PX = 2

/** `layout`: a size changed; `up` / `down`: the position moved by at least MIN_USER_SCROLL_PX; `still`: neither. */
export type ScrollChange = 'layout' | 'up' | 'down' | 'still'

export function scrollChange(before: ListBox, after: ListBox): ScrollChange {
  if (after.height !== before.height || after.client !== before.client) return 'layout'
  const movement = after.top - before.top
  return movement <= -MIN_USER_SCROLL_PX ? 'up' : movement >= MIN_USER_SCROLL_PX ? 'down' : 'still'
}

/** How long the glide back to the latest message takes; it lands on time however many rows arrive meanwhile. */
export const GLIDE_MS = 320

/**
 * How far the glide moves in one frame: it eases out towards the end as it is now, so rows that arrive during the glide
 * move its target and it still reaches the latest message at `duration`. `remaining`: pixels to the end now; `elapsed`
 * and `previous`: milliseconds since the glide began, at this frame and at the last.
 */
export function glideStep(remaining: number, elapsed: number, previous: number, duration = GLIDE_MS): number {
  if (remaining <= 0) return 0
  if (elapsed >= duration) return remaining
  // Cubic ease-out: the share of the way still to go at time t is (1 - t / duration)³.
  const left = (t: number): number => (1 - Math.min(1, Math.max(0, t) / duration)) ** 3
  return remaining * (1 - left(elapsed) / left(previous))
}

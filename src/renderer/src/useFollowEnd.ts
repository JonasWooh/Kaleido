import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { boxOf, MIN_USER_SCROLL_PX, type ListBox } from './followScroll'
import { atEnd, HOLD_SETTLE_MS, watchListScroll } from './listScroll'

/**
 * A list that stays on its newest row until the user moves it up, and goes back to following when they scroll down to
 * the end or ask for it: the rules of a room's own list (listScroll.ts), for a list with no earlier pages and no frozen
 * window. `content`: what the list shows; it is kept at the end whenever that changes.
 *
 * An upward wheel or key stops the following in its own task, before the browser scrolls and before the next arrival
 * can pull the list back. Until the list has moved up for it the pause is only held: `reading` stays false, and a
 * gesture that never moves the list (a touchpad delta under a pixel, a wheel latched to another scroller) gives the
 * hold back. If every scroll coincides with a change in list height, track the same row across arrivals.
 */
export function useFollowEnd<T extends HTMLElement>(content: unknown): {
  listRef: RefObject<T | null>
  /** The user has moved away from the newest row. */
  reading: boolean
  followLatest: () => void
} {
  const listRef = useRef<T>(null)
  const baseline = useRef<ListBox>({ top: 0, height: 0, client: 0 })
  const following = useRef(true), holding = useRef(false)
  const anchor = useRef<{ row: Element; top: number; client: number } | null>(null)
  const holdTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const [reading, setReading] = useState(false)
  const keepAtEnd = (): void => {
    const el = listRef.current
    if (!el || !following.current) return
    el.scrollTop = el.scrollHeight
    baseline.current = boxOf(el)
  }
  const followLatest = (): void => {
    clearTimeout(holdTimer.current)
    anchor.current = null
    holding.current = false
    following.current = true
    setReading(false)
    keepAtEnd()
  }
  /** The list moved up: the pause stands. */
  const endHold = (): void => {
    clearTimeout(holdTimer.current)
    if (!holding.current) return
    anchor.current = null
    holding.current = false
    setReading(true)
  }
  // The preview drops old rows as it appends new ones. A larger distance from the end alone
  // proves nothing, but scrolling up moves the previously visible row down in the viewport.
  const checkAnchor = (): void => {
    const el = listRef.current, saved = anchor.current
    if (!el || !saved || el.clientHeight !== saved.client || !el.contains(saved.row)) return
    const top = saved.row.getBoundingClientRect().top - el.getBoundingClientRect().top
    if (top - saved.top >= MIN_USER_SCROLL_PX) endHold()
  }
  const pauseFollowing = (): void => {
    following.current = false
    setReading(true)
  }
  const holdForGesture = (): void => {
    if (following.current) {
      following.current = false
      // Away from the end already (a row grew and the list has not been put back yet): there is nothing to wait for.
      const el = listRef.current
      if (el && !atEnd(el)) { setReading(true); return }
      holding.current = true
      const row = el?.lastElementChild
      if (el && row) anchor.current = { row, top: row.getBoundingClientRect().top - el.getBoundingClientRect().top, client: el.clientHeight }
    }
    if (!holding.current) return
    clearTimeout(holdTimer.current)
    // Still held by then: no scroll event moved the list up.
    holdTimer.current = setTimeout(() => {
      checkAnchor()
      if (holding.current) followLatest()
    }, HOLD_SETTLE_MS)
  }
  useEffect(() => {
    const el = listRef.current
    if (!el) return
    const stop = watchListScroll(el, baseline, { following: () => following.current, holdForGesture, pauseFollowing, endHold, reachEnd: followLatest, keepAtEnd })
    return () => { stop(); clearTimeout(holdTimer.current) }
  }, [])
  useLayoutEffect(() => {
    checkAnchor()
    keepAtEnd()
  }, [content])
  return { listRef, reading, followLatest }
}

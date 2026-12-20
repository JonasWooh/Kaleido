import { AT_END_PX, boxOf, fromEnd, scrollChange, type ListBox } from './followScroll'

/**
 * What the user does to a list that follows its newest row, told apart from everything else that moves it. A room's own
 * list (useRoomTimeline) and the focus panel's preview (useFollowEnd) both listen through here, so the two cannot come
 * to tell it differently: the preview once went by its distance from the end alone, and a touchpad's small steps never
 * got it out of reach of the next arrival (2026-12-19).
 */

/** Pixels from the bottom within which scrolling down returns to following new messages. */
const STICK_THRESHOLD = 48
/** Pixels from the top at which a user scroll loads the next history page. */
const HISTORY_TRIGGER_PX = 80
/** An upward wheel or key that has not moved the list this long after the last one gives its hold back. */
export const HOLD_SETTLE_MS = 250

/** At the end of its scroll range, within the rounding of fractional display scaling (followScroll.ts). */
export const atEnd = (list: Element): boolean => fromEnd(boxOf(list)) < AT_END_PX

/** Which way a key press scrolls: -1 up, 1 down, 0 for a key that does not scroll. */
function scrollKeyDirection(event: KeyboardEvent): -1 | 0 | 1 {
  if (event.altKey || event.metaKey) return 0
  switch (event.key) {
    case 'Home': return -1
    case 'End': return 1
    case 'ArrowUp': case 'PageUp': return event.ctrlKey ? 0 : -1
    case 'ArrowDown': case 'PageDown': return event.ctrlKey ? 0 : 1
    // Space presses a focused button or link instead of scrolling.
    case ' ': return event.ctrlKey || (event.target instanceof Element && event.target.closest('button, a, input, textarea, select, summary, [contenteditable]')) ? 0 : event.shiftKey ? -1 : 1
    default: return 0
  }
}

/** What the list does about each thing the listeners make out. Read at every event, so they may change between events. */
export interface ListScrollActions {
  /** The list follows its newest row now. */
  following(): boolean
  /** An upward wheel or key on a list that can move up, in its own task: before the browser scrolls for it. */
  holdForGesture(): void
  /** While it followed, the user moved the list up with a held pointer or a finger. */
  pauseFollowing(): void
  /** The list moved up while it was not following: the pause of a held gesture stands. */
  endHold(): void
  /** Scrolling down reached the end, or went on past the end of a list with nowhere left to scroll. */
  reachEnd(): void
  /** Something else moved the list or changed a size: while following, it goes back to its newest row. */
  keepAtEnd(): void
  /** The earlier page of a list that has one. `more`: there is one to ask for; `load` is asked whenever the user reaches the top. */
  earlier?: { more(): boolean; load(): void }
}

/**
 * Listens on `el` until the returned function is called. `baseline` is where the list stood when last looked at; the
 * caller moves it along with every scroll of its own, so a scroll it caused never reads as the user's.
 */
export function watchListScroll(el: HTMLElement, baseline: { current: ListBox }, actions: ListScrollActions): () => void {
  // Each scroll is compared with the baseline (where the list stood when last looked at). A scroll whose scrollHeight or
  // clientHeight differs from it came from layout: the rank drawer, SC board or composer folding, a chunk of rows
  // leaving the top, rows or images reaching their real height. Those never change whether the list follows. When the
  // user starts a scroll, a layout shift that has not reached a scroll event yet is taken into the baseline, so the
  // scroll that follows is not read as layout. A position that moved with neither size changing is not layout but a
  // scroll whose event is still to come, and stays for the scroll listener to count: a wheel event reaches the page
  // after the list has already moved for the one before it (every one of them on a trackpad), so taking the position
  // in here left nothing for the listener to see, and a held gesture stood for as long as the fingers kept moving.
  const look = (): void => { baseline.current = boxOf(el) }
  const lookAtLayout = (): void => { if (scrollChange(baseline.current, boxOf(el)) === 'layout') look() }
  look()
  let wheelDirection = 0
  /** The last press was in this list: with nothing focused, the keyboard scrolls it. */
  let pressedHere = false
  /**
   * A pointer is held on the list (dragging its scrollbar, selecting text towards its top edge) or a finger is on it:
   * the ways the user moves it without a wheel or key. A middle-button press starts the browser's autoscroll, which
   * lasts until the next press.
   */
  let pressing = false, autoscroll = false, touching = false
  /** The earlier page an upward wheel or key at the top asks for, if there is one. */
  const earlierPage = (): ListScrollActions['earlier'] => el.scrollTop <= HISTORY_TRIGGER_PX && actions.earlier?.more() ? actions.earlier : undefined
  const onWheel = (event: WheelEvent): void => {
    if (event.ctrlKey || !event.deltaY) return
    lookAtLayout()
    wheelDirection = Math.sign(event.deltaY)
    if (event.deltaY > 0) {
      // At the end of a frozen window the browser has nowhere to scroll and no scroll event follows: scrolling on
      // past the end is what returns to the latest message.
      if (!actions.following() && atEnd(el)) actions.reachEnd()
      return
    }
    const earlier = earlierPage()
    if (el.scrollTop > 0 || earlier) actions.holdForGesture()
    if (earlier) {
      // An initially short list has no native scroll range. Cancel that wheel so Chromium does not
      // latch the gesture to an outer container while the asynchronous history page creates one.
      if (el.scrollHeight <= el.clientHeight + 1) event.preventDefault()
      earlier.load()
    }
  }
  const onPress = (event: PointerEvent): void => {
    pressedHere = event.target instanceof Node && el.contains(event.target)
    pressing = pressedHere
    autoscroll = pressedHere && event.button === 1
    if (pressedHere) { lookAtLayout(); wheelDirection = 0 }
  }
  const onRelease = (): void => { pressing = autoscroll }
  const onBlur = (): void => { pressing = autoscroll = false }
  const onTouch = (event: TouchEvent): void => {
    touching = [...event.touches].some(touch => touch.target instanceof Node && el.contains(touch.target))
  }
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || event.isComposing) return
    const direction = scrollKeyDirection(event), target = event.target
    if (!direction || !(target instanceof Node)) return
    // Keys scroll this list when focus is inside it, or when nothing has focus and it was the last thing pressed.
    if (!el.contains(target) && !(pressedHere && (target === document.body || target === document.documentElement))) return
    lookAtLayout()
    wheelDirection = 0
    if (direction > 0) { if (!actions.following() && atEnd(el)) actions.reachEnd(); return }
    const earlier = earlierPage()
    if (el.scrollTop > 0 || earlier) actions.holdForGesture()
    earlier?.load()
  }
  const onScroll = (): void => {
    const now = boxOf(el), change = scrollChange(baseline.current, now)
    // Under a few pixels (a position snapping to a device pixel) nothing is counted yet. The baseline stays, so a slow
    // drag still adds up.
    if (change === 'still') return
    baseline.current = now
    if (change === 'up') {
      if (actions.following()) {
        // A wheel or key pauses the list before it moves, so while it follows only a held pointer or a finger moves it
        // up as the user. Anything else moving it up (the browser keeping its scroll anchor, say) is put back.
        if (!pressing && !touching) { actions.keepAtEnd(); return }
        actions.pauseFollowing()
      } else actions.endHold() // A held gesture's pause stands.
      // Any way of reaching the top (scrollbar drag, keyboard, wheel) loads the next page.
      if (now.top <= HISTORY_TRIGGER_PX) actions.earlier?.load()
    } else if (change === 'down' && !actions.following() && fromEnd(now) < STICK_THRESHOLD && wheelDirection >= 0) actions.reachEnd()
    else actions.keepAtEnd()
  }
  // While following, stay on the latest message whenever the list or anything in it changes size: the SC board or
  // composer folding, a row reaching its real height, an image loading after its row arrived.
  const sizes = new ResizeObserver(() => actions.keepAtEnd())
  const watched = new Set<Element>()
  const watchRows = (): void => {
    for (const child of el.children) if (!watched.has(child)) { watched.add(child); sizes.observe(child) }
    for (const child of watched) if (child.parentNode !== el) { watched.delete(child); sizes.unobserve(child) }
  }
  const rows = new MutationObserver(watchRows)
  sizes.observe(el)
  watchRows()
  rows.observe(el, { childList: true })
  el.addEventListener('wheel', onWheel, { passive: false })
  el.addEventListener('scroll', onScroll, { passive: true })
  document.addEventListener('pointerdown', onPress, true)
  document.addEventListener('pointerup', onRelease, true)
  document.addEventListener('pointercancel', onRelease, true)
  window.addEventListener('blur', onBlur)
  el.addEventListener('touchstart', onTouch, { passive: true })
  document.addEventListener('touchend', onTouch, { capture: true, passive: true })
  document.addEventListener('touchcancel', onTouch, { capture: true, passive: true })
  document.addEventListener('keydown', onKeyDown)
  return () => {
    el.removeEventListener('wheel', onWheel)
    el.removeEventListener('scroll', onScroll)
    document.removeEventListener('pointerdown', onPress, true)
    document.removeEventListener('pointerup', onRelease, true)
    document.removeEventListener('pointercancel', onRelease, true)
    window.removeEventListener('blur', onBlur)
    el.removeEventListener('touchstart', onTouch)
    document.removeEventListener('touchend', onTouch, true)
    document.removeEventListener('touchcancel', onTouch, true)
    document.removeEventListener('keydown', onKeyDown)
    rows.disconnect()
    sizes.disconnect()
  }
}

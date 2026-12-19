import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { DisplayPreferences } from '@shared/community'
import { LIVE_RENDER_LIMIT } from '@shared/messageMemory'
import { isGiftTimelineEvent } from '@shared/giftDisplay'
import type { RoomView } from './useRooms'
import { displayFilter, giftsHidden } from './displayPreferences'
import { appendHistory, bufferedPage, historyWindowIds, liveWindow, prependBuffered, prependHistory, type ReadingWindow } from './chatWindow'
import { errorMessage } from './toasts'
import { settleArrival } from './MessageRows'
import { isThemeTransitionActive } from './theme'
import { useStagedRows } from './useStagedRows'
import { onHistoryJump } from './historyJump'
import { deletedSuperChatIds } from './superChats'
import { AT_END_PX, boxOf, fromEnd, GLIDE_MS, glideStep, scrollChange, type ListBox } from './followScroll'

/** Pixels from the bottom within which scrolling down returns to following new messages. */
const STICK_THRESHOLD = 48
/** Pixels from the top at which a user scroll loads the next history page. */
const HISTORY_TRIGGER_PX = 80
/** Only small arrivals animate row by row; larger bursts appear at once. */
const MAX_ANIMATED_ARRIVALS = 8
/**
 * A column that received more messages than this within the last second shows new rows at once. Each row's entrance
 * plays for a fifth of a second, so in a busy column some row is always animating: every frame then has style, paint and
 * layers to redo, the list is moving anyway, and the entrance of one row among many cannot be told apart. With the CPU
 * slowed four times, four columns at 20 messages a second each drew 70 frames a second with the entrances and 110
 * without (2026-12-01, docs/low-frames-2026-12-01.md). A quiet room keeps them.
 */
const MAX_ANIMATED_PER_SECOND = 10
/**
 * The danmaku read from the server on joining a room (`recent`) arrive as one batch, with whatever was pushed while
 * they were on their way. They come in one after another (see `.ev-cascade`) instead of all at once: up to this many
 * rows, which is more than the list holds plus a second of pushes in any room quiet enough to tell rows apart.
 */
export const MAX_CASCADE_ARRIVALS = 24
const EMPTY_ARRIVALS: ReadonlySet<string> = new Set()
/** How long the "以下是新消息" divider stays (it fades out at the end; see styles.css). */
const NEW_DIVIDER_MS = 4000
/** Records loaded on each side of a search hit shown in the column. */
const SHOWN_AROUND = 50
/** An upward wheel or key that has not moved the list this long after the last one gives its hold back (holdForGesture). */
const HOLD_SETTLE_MS = 250

type Anchor = { id?: string; top: number; height: number; scroll: number }
function readAnchor(list: HTMLUListElement): Anchor {
  const top = list.getBoundingClientRect().top
  const row = firstRowBelow(list, top)
  return { id: row?.dataset.eventId, top: row?.getBoundingClientRect().top ?? top, height: list.scrollHeight, scroll: list.scrollTop }
}
/** The first message row whose bottom is below `top`, inside chunks of rows (MessageRows) as well. */
export function firstRowBelow(container: Element, top: number): HTMLElement | undefined {
  const rows = container.children
  // Rows, chunks and separators flow in vertical order. The loading skeleton is positioned over the list.
  let low = rows[0]?.classList.contains('history-skeleton') ? 1 : 0, high = rows.length
  while (low < high) {
    const mid = (low + high) >>> 1
    if (rows[mid].getBoundingClientRect().bottom > top) high = mid
    else low = mid + 1
  }
  for (let item = rows[low] as HTMLElement | null; item; item = item.nextElementSibling as HTMLElement | null) {
    if (item.dataset.eventId) return item
    const inner = item.classList.contains('event-chunk') && item.firstElementChild ? firstRowBelow(item.firstElementChild, top) : undefined
    if (inner) return inner
  }
  return undefined
}
/** At the end of its scroll range, within the rounding of fractional display scaling (followScroll.ts). */
const atEnd = (list: Element): boolean => fromEnd(boxOf(list)) < AT_END_PX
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
/**
 * Owns the frozen reading window, history paging, scroll anchoring and unread arrivals.
 *
 * Whether the list follows new messages is decided by what the user does, never guessed from timing or from the list's
 * position alone. It pauses on an upward wheel or key, or when the user drags it up (its scrollbar, a selection reaching
 * its top edge, a finger); scrolling down to the end, or on past the end of a frozen window (wheel, End, PageDown),
 * resumes it. Nothing else moving the list counts: our own scrolling, layout (a scroll whose scrollHeight or clientHeight
 * changed), the browser keeping its scroll anchor, or a position snapping by a device pixel at fractional scaling.
 */
export function useRoomTimeline(room: RoomView, selfUid: number, preferences: DisplayPreferences) {
  const { info, events } = room
  const listRef = useRef<HTMLUListElement>(null)
  const [stuck, setStuck] = useState(true)
  const [unseen, setUnseen] = useState(0)
  const [reading, setReading] = useState<ReadingWindow | null>(null)
  const readingRef = useRef(reading)
  const eventsRef = useRef(events)
  eventsRef.current = events
  const receivedRef = useRef(room.received)
  receivedRef.current = room.received
  const [historyMore, setHistoryMore] = useState(info.historyBefore !== 1)
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyError, setHistoryError] = useState<string>()
  const initialFirst = useRef(events[0]?.id)
  if (!initialFirst.current && events.length) initialFirst.current=events[0].id
  const clearedBase = useRef(false)
  const emptyAt = useRef<string|undefined>(undefined)
  const earliest = () => eventsRef.current[0]?.id ?? '@empty'
  // A hidden column or a large first batch can miss the original first id. The monotonic arrival count still
  // proves messages have left the live buffer, so allow a disk lookup even when the join-time database was empty.
  const droppedLiveMessages = room.received > events.length
  const hasBufferedEarlier = events.length > LIVE_RENDER_LIMIT
  const diskMayHaveEarlier = () => emptyAt.current!==earliest() && ((!clearedBase.current && info.historyBefore!==1) || droppedLiveMessages || Boolean(initialFirst.current && eventsRef.current[0]?.id!==initialFirst.current))
  const canReadEarlier = () => hasBufferedEarlier || diskMayHaveEarlier()
  const historyBefore = useRef<number | undefined>(undefined)
  const historyLock = useRef(false)
  /** Who holds `historyLock`: only the read that took it last gives it back, whatever happens meanwhile. */
  const lockOwner = useRef(0)
  /**
   * Set while the reading window is a stretch of saved records opened on one of them (`showRecord`), not the live
   * list frozen and paged back. Such a window can be read on downwards too; `end`: its last row is the newest record.
   */
  const recordWindow = useRef<{ end: boolean } | undefined>(undefined)
  const historyGeneration = useRef(0)
  const anchor = useRef<Anchor>(undefined)
  const latestWindow = useMemo(() => liveWindow(events), [events])
  const displayed = reading?.events ?? latestWindow
  const { giftDisplayMode, giftInlineMinGold } = preferences
  const hideOthers = giftsHidden(preferences, room.info.roomId)
  const giftRules = useMemo(() => ({ giftDisplayMode, giftInlineMinGold, hideOthers }), [giftDisplayMode, giftInlineMinGold, hideOthers])
  const visibilityRules = useMemo(() => JSON.stringify([selfUid, giftRules, preferences.blockedKeywords, preferences.blockedUsers.map(user => user.uid)]), [selfUid, giftRules, preferences])
  // Keyed by the rules themselves: other preference changes must not re-filter (and so re-render) every row.
  const filter = useMemo(() => displayFilter(preferences), [visibilityRules])
  const lastVisibilityRules = useRef(visibilityRules)
  const visibleSuperChats = useMemo(() => room.superChats.filter(sc=>filter.event(sc.event)), [room.superChats,filter])
  const deletedSuperChats = useMemo(() => deletedSuperChatIds(room.superChats), [room.superChats])
  const historicalCount = reading?.historicalCount ?? 0
  // Each message's place in the room's stream: the newest one received is `received - 1`. While reading, the places
  // stay those of when reading began, counted on backwards through the pages added above (saved history included),
  // and the window's newest place moves back when its newest rows leave it. MessageRows groups rows into chunks by it,
  // which therefore keep their rows as the window slides, pages are added or the bounded window drops rows.
  const lastOrdinal = reading ? reading.lastOrdinal ?? room.received - 1 : room.received - 1
  const ordinals = useMemo(() => {
    const places = new Map<string, number>()
    const first = lastOrdinal - (displayed.length - 1)
    for (let index = 0; index < displayed.length; index++) places.set(displayed[index].id, first + index)
    return places
  }, [displayed, lastOrdinal])
  const { visible, visibleHistory } = useMemo(() => {
    const allowed = (e: typeof events[number]) => filter.event(e) && isGiftTimelineEvent(e, selfUid, giftRules)
    return { visibleHistory: displayed.slice(0, historicalCount).filter(allowed), visible: displayed.slice(historicalCount).filter(allowed) }
  }, [displayed, historicalCount, selfUid, filter, giftRules])
  const received = room.received
  // A column waking with a large backlog mounts its newest rows first and the rest over the following frames.
  const shownVisible = useStagedRows(visible, received, stuck && !reading)
  const seenCount = useRef(received)
  const readingFrom = useRef(received)
  const stuckRef = useRef(true)
  // Only rows that just arrived while following the latest message animate in. History pages, restores, filter
  // changes, large bursts and theme reveals show them at once. Other renders never cut an animation short.
  const fresh = useRef<{ received: number; ids: ReadonlySet<string> }>({ received, ids: EMPTY_ARRIVALS })
  /** What arrived in the last second, for MAX_ANIMATED_PER_SECOND. */
  const arrivals = useRef<{ at: number; count: number }[]>([])
  const visibleArrivals = (since: number, source = events) => {
    const added = received - since
    return added > 0 ? source.slice(-added).filter(e => filter.event(e) && isGiftTimelineEvent(e, selfUid, giftRules)) : []
  }
  if (fresh.current.received !== received) {
    const now = performance.now()
    arrivals.current = [...arrivals.current.filter(item => now - item.at < 1000), { at: now, count: received - fresh.current.received }]
    const busy = arrivals.current.reduce((sum, item) => sum + item.count, 0) > MAX_ANIMATED_PER_SECOND
    const following = stuckRef.current && !reading && !isThemeTransitionActive()
    const count = received - fresh.current.received
    // Joining happens once a connection, so it is not held to the limits that keep a busy column cheap.
    const joined = following && count > 0 && count <= 64 && latestWindow.slice(-count).some(event => event.kind === 'danmaku' && event.recent)
    const added = following && (joined || !busy) ? visibleArrivals(fresh.current.received, latestWindow) : []
    fresh.current = { received, ids: joined ? new Set(added.slice(0, MAX_CASCADE_ARRIVALS).map(e => e.id))
      : added.length > 0 && added.length <= MAX_ANIMATED_ARRIVALS ? new Set(added.map(e => e.id)) : EMPTY_ARRIVALS }
  }
  /**
   * Where the list stood when last looked at: each scroll event is compared with it (see the scroll listener). Our own
   * scrolling moves it along, so a scroll we caused never reads as the user's.
   */
  const baseline = useRef<ListBox>({ top: 0, height: 0, client: 0 })
  const place = (top: number): void => {
    const el = listRef.current
    if (!el) return
    el.scrollTop = top
    baseline.current = boxOf(el)
  }
  /** The glide back to the latest message (startGlide); while it runs, it alone moves the list. */
  const glide = useRef<{ frame: number; start: number; last: number }>(undefined)
  /** Glide once the frozen window has been swapped for the live list (jumpToLatest). */
  const glideNext = useRef(false)
  const stopGlide = (): void => {
    if (glide.current) cancelAnimationFrame(glide.current.frame)
    glide.current = undefined
  }
  /** While following, the list stays on the latest message. */
  const keepAtEnd = (): void => {
    const el = listRef.current
    if (el && stuckRef.current && !glide.current) place(el.scrollHeight)
  }
  // Each frame covers part of the way to the end as it is then, so rows arriving meanwhile move the target and the glide
  // still lands on the newest one after GLIDE_MS. Any way the user pauses the list stops it (pauseFollowing).
  const startGlide = (): void => {
    stopGlide()
    const el = listRef.current
    if (!el || atEnd(el)) return
    const run = { frame: 0, start: performance.now(), last: 0 }
    const step = (time: number): void => {
      if (glide.current !== run) return
      const list = listRef.current, elapsed = Math.max(0, time - run.start)
      if (!list || !stuckRef.current) { glide.current = undefined; return }
      if (elapsed >= GLIDE_MS || atEnd(list)) { glide.current = undefined; place(list.scrollHeight); return }
      place(list.scrollTop + glideStep(fromEnd(boxOf(list)), elapsed, run.last))
      run.last = elapsed
      run.frame = requestAnimationFrame(step)
    }
    glide.current = run
    run.frame = requestAnimationFrame(step)
  }
  /**
   * Whether the list follows: the ref the listeners read, the state the render reads, and `data-following` on the list,
   * which the styles read (messages.css): with it, the rows of the chunks just outside the list are skipped, and a chunk
   * that was never on screen stands at a placeholder height.
   *
   * The attribute is written here and not by the render. It goes in the task of the wheel or key that pauses, before
   * the browser scrolls for it, and the list is laid out there and then: the chunks next to the screen take their real
   * heights while they are still above it, where the browser's scroll anchoring keeps what is being read in place. Left
   * for the next render, or for the end of a held gesture, the list would already be moving into such a chunk as it
   * grows, and the rows on screen would be pushed down by the difference: several hundred pixels at once (2026-12-19).
   */
  const setFollowing = (following: boolean): void => {
    stuckRef.current = following
    setStuck(following)
    const el = listRef.current
    if (!el || el.hasAttribute('data-following') === following) return
    el.toggleAttribute('data-following', following)
    // Reading the list's box lays it out now. The baseline moves with it: this was layout, not the user.
    baseline.current = boxOf(el)
  }
  useLayoutEffect(() => { listRef.current?.toggleAttribute('data-following', stuckRef.current) }, [])
  /** An upward wheel or key has frozen the window, but the list has not moved up yet (see holdForGesture). */
  const holdingRef = useRef(false)
  const [holding, setHolding] = useState(false)
  const holdTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const holdReading = (): void => {
    if (readingRef.current) return
    readingFrom.current = seenCount.current
    const snapshot = { events: liveWindow(eventsRef.current).slice(), historicalCount: 0, lastOrdinal: receivedRef.current - 1 }
    readingRef.current = snapshot
    setReading(snapshot)
  }
  const pauseFollowing = (): void => {
    // A glide under way stops where it is.
    stopGlide()
    setFollowing(false)
    holdReading()
  }
  /** The pause of a held gesture stands (the list moved up, or a history page came in). */
  const endHold = (): void => {
    clearTimeout(holdTimer.current)
    if (!holdingRef.current) return
    holdingRef.current = false
    setHolding(false)
  }
  // An upward wheel or key freezes the window before the browser scrolls, so arrivals cannot pull the gesture back to
  // the bottom. At the end of the list the pause is only held until the list actually moves up: the 「回到最新」
  // button stays away, and a gesture that never moves the list (a tiny touchpad delta, a wheel latched to another
  // scroller, an empty history page) gives the hold back and the list follows again.
  const holdForGesture = (): void => {
    if (stuckRef.current) {
      pauseFollowing()
      // Away from the end already (a glide under way), the gesture has nothing to prove: it is a pause.
      const el = listRef.current
      if (el && !atEnd(el)) return
      holdingRef.current = true
      setHolding(true)
    }
    if (!holdingRef.current) return
    clearTimeout(holdTimer.current)
    holdTimer.current = setTimeout(() => scrollActions.current.settleHold(), HOLD_SETTLE_MS)
  }
  const settleHold = (): void => {
    if (!holdingRef.current) return
    // A history page asked for by this gesture is still on its way; it decides.
    if (historyLock.current) { holdTimer.current = setTimeout(() => scrollActions.current.settleHold(), 100); return }
    const el = listRef.current
    if (el && atEnd(el)) followLatest()
    else endHold()
  }
  const followLatest = (): void => {
    endHold()
    setFollowing(true)
    historyGeneration.current++
    // Read from the ref: the records being cleared elsewhere calls this from a listener set up once (resetHistory).
    seenCount.current = receivedRef.current
    readingRef.current = null
    setReading(null)
    recordWindow.current = undefined
    historyBefore.current = undefined
    setHistoryMore(canReadEarlier())
  }

  const loadHistory = async (): Promise<void> => {
    const el = listRef.current
    if (!el || historyLock.current || !historyMore) return
    historyLock.current = true
    const owner = ++lockOwner.current
    const generation = historyGeneration.current
    setHistoryLoading(true)
    setHistoryError(undefined)
    const snapshot=readingRef.current ?? {events:liveWindow(eventsRef.current).slice(),historicalCount:0,lastOrdinal:receivedRef.current-1}
    const requestedFirst=earliest()
    try {
      // The first page is located from the window itself (plus anything newer received since it was frozen), so
      // stored messages between the join and the window are not skipped when some of the window was never saved.
      const memory = historyBefore.current === undefined ? bufferedPage(snapshot, eventsRef.current) : []
      const fromMemory = memory.length > 0
      const page = fromMemory ? { events: memory, before: 0, hasMore: true } : await window.api.history.page(info.roomId, {
        // Without a known end (the records did not answer in time when the room opened) an empty window reads from the
        // newest record: nothing of this room was received yet, so all of them are older.
        before: historyBefore.current ?? info.historyBefore ?? Number.MAX_SAFE_INTEGER,
        // A stretch of records that has been read on downwards may have dropped its oldest rows: continue from the
        // row that is first now, not from where the last page up ended.
        ...(recordWindow.current && snapshot.events.length ? { beforeId: snapshot.events[0].id } : {}),
        windowIds: historyBefore.current === undefined
          ? historyWindowIds(snapshot, eventsRef.current) : undefined,
      })
      if (generation !== historyGeneration.current) return
      if (!page.events.length) {
        if (!snapshot.historicalCount) emptyAt.current=requestedFirst
        setHistoryMore(false)
        return
      }
      anchor.current = readAnchor(el)
      if (!fromMemory) historyBefore.current = page.before
      const next = fromMemory ? prependBuffered(snapshot, page.events) : prependHistory(snapshot, page.events)
      setFollowing(false)
      if (!readingRef.current) readingFrom.current = seenCount.current
      readingRef.current = next
      setReading(next)
      // The page is what an upward gesture was for: its pause stands.
      endHold()
      setHistoryMore(fromMemory ? bufferedPage(next, eventsRef.current).length > 0 || diskMayHaveEarlier() : page.hasMore)
    } catch (err) { if (generation === historyGeneration.current) setHistoryError(`读取记录失败：${errorMessage(err)}`) }
    finally {
      if (lockOwner.current === owner) { historyLock.current = false; setHistoryLoading(false) }
      // An empty or failed page leaves a held gesture with nothing to show for it.
      if (holdingRef.current) { clearTimeout(holdTimer.current); holdTimer.current = setTimeout(() => scrollActions.current.settleHold(), 0) }
    }
  }

  /**
   * Shows one saved record (a search hit) in this list: the reading window becomes the records around it, all of them
   * history. Paging further up continues from there; 「回到最新」, or scrolling on past the end, returns to the live
   * list as from any other reading position. What lies between the hit and now is not loaded.
   */
  const showAt = useRef<string | undefined>(undefined)
  const showRecord = async (seq: number): Promise<void> => {
    const generation = ++historyGeneration.current
    historyLock.current = true
    const owner = ++lockOwner.current
    setHistoryLoading(true); setHistoryError(undefined)
    try {
      const found = await window.api.history.context(info.roomId, seq, SHOWN_AROUND)
      if (generation !== historyGeneration.current) return
      if (!found.hitId) { setHistoryError('这条记录已经不在本地记录里了'); return }
      stopGlide(); endHold()
      setFollowing(false)
      if (!readingRef.current) readingFrom.current = seenCount.current
      const next = { events: found.events, historicalCount: found.events.length, lastOrdinal: receivedRef.current - 1 }
      readingRef.current = next
      setReading(next)
      recordWindow.current = { end: false }
      historyBefore.current = found.before
      setHistoryMore(found.before > 1)
      showAt.current = found.hitId
    } catch (err) { if (generation === historyGeneration.current) setHistoryError(`读取记录失败：${errorMessage(err)}`) }
    // Given back by whoever took it last: `回到最新` pressed while this read was out must not leave it taken.
    finally { if (lockOwner.current === owner) { historyLock.current = false; setHistoryLoading(false) } }
  }

  /**
   * The next records after a stretch opened on a saved record, when the list is scrolled to its end. Once the newest
   * saved record is in the window, scrolling on returns to the live list as from any other reading position.
   */
  const loadNewer = async (): Promise<void> => {
    const el = listRef.current, shown = readingRef.current, mode = recordWindow.current
    if (!el || !shown?.events.length || !mode || mode.end || historyLock.current) return
    historyLock.current = true
    const owner = ++lockOwner.current, generation = historyGeneration.current
    setHistoryLoading(true); setHistoryError(undefined)
    try {
      const page = await window.api.history.page(info.roomId, { before: 1, afterId: shown.events.at(-1)!.id })
      if (generation !== historyGeneration.current || recordWindow.current !== mode) return
      if (!page.hasMore) mode.end = true
      const current = readingRef.current
      if (!page.events.length || !current) return
      // What is on screen stays where it is: rows are added below, and a full window gives up rows above.
      anchor.current = readAnchor(el)
      const next = appendHistory(current, page.events)
      readingRef.current = next
      setReading(next)
      if (next.events[0]?.id !== current.events[0]?.id) setHistoryMore(true)
    } catch (err) { if (generation === historyGeneration.current) setHistoryError(`读取记录失败：${errorMessage(err)}`) }
    finally { if (lockOwner.current === owner) { historyLock.current = false; setHistoryLoading(false) } }
  }
  /** The list is at its end and the user scrolls on. */
  const reachEnd = (): void => {
    if (recordWindow.current && !recordWindow.current.end) void loadNewer()
    else followLatest()
  }
  const showRecordRef = useRef(showRecord)
  showRecordRef.current = showRecord
  useEffect(() => onHistoryJump(info.roomId, seq => void showRecordRef.current(seq)), [info.roomId])

  const loadHistoryRef = useRef(loadHistory)
  loadHistoryRef.current = loadHistory
  const scrollActions = useRef({ pauseFollowing, followLatest, reachEnd, holdForGesture, settleHold, endHold, keepAtEnd, historyMore })
  scrollActions.current = { pauseFollowing, followLatest, reachEnd, holdForGesture, settleHold, endHold, keepAtEnd, historyMore }

  // Returning to the latest message: a short distance glides there (what is on screen stays put while the frozen
  // reading window is swapped for the live list); a long one jumps with a brief fade. Messages that arrived while
  // reading are marked by a divider for a few seconds.
  const [newBefore, setNewBefore] = useState<string>()
  useEffect(() => {
    if (!newBefore) return
    const timer = setTimeout(() => setNewBefore(undefined), NEW_DIVIDER_MS)
    return () => clearTimeout(timer)
  }, [newBefore])
  useEffect(() => () => { stopGlide(); clearTimeout(holdTimer.current) }, [])
  const jumpToLatest = (): void => {
    const el = listRef.current
    if (unseen > 0) setNewBefore(visibleArrivals(readingFrom.current, latestWindow)[0]?.id)
    // The live list replaces the frozen window in the next render, which then goes to its end (the layout effect).
    if (el && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      if (fromEnd(boxOf(el)) < el.clientHeight * 2) {
        anchor.current = readAnchor(el)
        glideNext.current = true
      } else el.animate([{ opacity: 0.35 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' })
    }
    followLatest()
  }

  /** The room's records were cleared (本地记录工具 → 管理): nothing on disk is earlier than what the list holds now. */
  const resetHistory = (): void => {
    clearedBase.current=true;initialFirst.current=eventsRef.current[0]?.id;emptyAt.current=earliest()
    followLatest();setHistoryMore(eventsRef.current.length > LIVE_RENDER_LIMIT);setHistoryError(undefined)
  }
  // Through a ref, like showRecord: the listener is set up once, and the reset must see this render's state, not the first one's.
  const resetHistoryRef = useRef(resetHistory)
  resetHistoryRef.current = resetHistory
  useEffect(() => window.api.history.onCleared(roomId => { if (roomId === info.roomId) resetHistoryRef.current() }), [info.roomId])
  useEffect(() => { if (!readingRef.current) setHistoryMore(canReadEarlier()) }, [events[0]?.id, droppedLiveMessages, hasBufferedEarlier])
  useEffect(() => () => { historyGeneration.current++ }, [])

  useLayoutEffect(() => {
    const el = listRef.current
    if (!el) return
    if (showAt.current) {
      // The hit goes to the middle of the list and is tinted for a moment. Rows above it may still take their real
      // height (off-screen chunks are sized by estimate), so it is centred once more in the next frame.
      const id = showAt.current
      showAt.current = undefined
      anchor.current = undefined
      const centre = (): HTMLElement | null => {
        const list = listRef.current, row = list?.querySelector<HTMLElement>(`[data-event-id="${CSS.escape(id)}"]`)
        if (!list || !row) return null
        const box = row.getBoundingClientRect()
        place(list.scrollTop + box.top - list.getBoundingClientRect().top - (list.clientHeight - box.height) / 2)
        return row
      }
      const row = centre()
      requestAnimationFrame(() => { if (!stuckRef.current) centre() })
      if (row && !matchMedia('(prefers-reduced-motion: reduce)').matches) row.animate(
        [{ backgroundColor: 'color-mix(in srgb, var(--accent) 30%, transparent)' }, { backgroundColor: 'color-mix(in srgb, var(--accent) 30%, transparent)', offset: 0.6 }, { backgroundColor: 'transparent' }],
        { duration: 2200, easing: 'ease-out' })
    } else if (anchor.current) {
      const saved = anchor.current
      const item = saved.id && el.querySelector<HTMLElement>(`[data-event-id="${CSS.escape(saved.id)}"]`)
      place(item ? el.scrollTop + item.getBoundingClientRect().top - saved.top : saved.scroll + el.scrollHeight - saved.height)
      anchor.current = undefined
      if (glideNext.current) { glideNext.current = false; startGlide() }
    } else keepAtEnd()
  }, [displayed, shownVisible, historicalCount, selfUid, stuck, preferences])

  // Count messages that arrive while the user is reading history.
  useEffect(() => {
    if (stuck) setUnseen(0)
    else if (visibilityRules !== lastVisibilityRules.current) setUnseen(visibleArrivals(readingFrom.current).length)
    else {
      const delta = visibleArrivals(seenCount.current).length
      if (delta) setUnseen(count => count + delta)
    }
    lastVisibilityRules.current = visibilityRules
    seenCount.current = received
  }, [received, stuck, visibilityRules])

  useEffect(() => {
    const el = listRef.current
    if (!el) return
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
    const onWheel = (event: WheelEvent): void => {
      if (event.ctrlKey || !event.deltaY) return
      lookAtLayout()
      wheelDirection = Math.sign(event.deltaY)
      const actions = scrollActions.current
      if (event.deltaY > 0) {
        // At the end of a frozen window the browser has nowhere to scroll and no scroll event follows: scrolling on
        // past the end is what returns to the latest message.
        if (!stuckRef.current && atEnd(el)) actions.reachEnd()
        return
      }
      const loads = el.scrollTop <= HISTORY_TRIGGER_PX && actions.historyMore
      if (el.scrollTop > 0 || loads) actions.holdForGesture()
      if (loads) {
        // An initially short list has no native scroll range. Cancel that wheel so Chromium does not
        // latch the gesture to an outer container while the asynchronous history page creates one.
        if (el.scrollHeight <= el.clientHeight + 1) event.preventDefault()
        void loadHistoryRef.current()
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
      const actions = scrollActions.current
      if (direction > 0) { if (!stuckRef.current && atEnd(el)) actions.reachEnd(); return }
      const loads = el.scrollTop <= HISTORY_TRIGGER_PX && actions.historyMore
      if (el.scrollTop > 0 || loads) actions.holdForGesture()
      if (loads) void loadHistoryRef.current()
    }
    const onScroll = (): void => {
      const now = boxOf(el), change = scrollChange(baseline.current, now)
      // Under a few pixels (a position snapping to a device pixel) nothing is counted yet. The baseline stays, so a slow
      // drag still adds up.
      if (change === 'still') return
      baseline.current = now
      const actions = scrollActions.current
      if (change === 'up') {
        if (stuckRef.current) {
          // A wheel or key pauses the list before it moves, so while it follows only a held pointer or a finger moves it
          // up as the user. Anything else moving it up (the browser keeping its scroll anchor, say) is put back.
          if (!pressing && !touching) { actions.keepAtEnd(); return }
          actions.pauseFollowing()
        } else actions.endHold() // A held gesture's pause stands.
        // Any way of reaching the top (scrollbar drag, keyboard, wheel) loads the next page.
        if (now.top <= HISTORY_TRIGGER_PX) void loadHistoryRef.current()
      } else if (change === 'down' && !stuckRef.current && fromEnd(now) < STICK_THRESHOLD && wheelDirection >= 0) actions.reachEnd()
      else actions.keepAtEnd()
    }
    // While following, stay on the latest message whenever the list or anything in it changes size: the SC board or
    // composer folding, a row reaching its real height, an image loading after its row arrived.
    const sizes = new ResizeObserver(() => scrollActions.current.keepAtEnd())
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
    el.addEventListener('animationend', settleArrival)
    el.addEventListener('animationcancel', settleArrival)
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
      el.removeEventListener('animationend', settleArrival)
      el.removeEventListener('animationcancel', settleArrival)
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
  }, [])

  // A held gesture keeps the 「回到最新」 button away until its pause stands.
  return { listRef, visible: shownVisible, visibleHistory, visibleSuperChats, freshIds: fresh.current.ids, newBefore, ordinals,
    stuck: stuck || holding, unseen, historyMore, historyLoading, historyError, deletedSuperChats, loadHistory, jumpToLatest }
}

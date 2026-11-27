import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { DisplayPreferences } from '@shared/community'
import { LIVE_RENDER_LIMIT } from '@shared/messageMemory'
import { isListedEvent, type RoomView } from './useRooms'
import { displayFilter } from './displayPreferences'
import { bufferedPage, historyWindowIds, liveWindow, prependBuffered, prependHistory, type ReadingWindow } from './chatWindow'
import { errorMessage } from './toasts'
import { settleArrival } from './MessageRows'
import { useStagedRows } from './useStagedRows'

/** Pixels from the bottom within which the list keeps following new messages. */
const STICK_THRESHOLD = 48
/** Pixels from the top at which a user scroll loads the next history page. */
const HISTORY_TRIGGER_PX = 80
/** Only small arrivals animate row by row; larger bursts appear at once. */
const MAX_ANIMATED_ARRIVALS = 8
const EMPTY_ARRIVALS: ReadonlySet<string> = new Set()
/** How long the "以下是新消息" divider stays (it fades out at the end; see styles.css). */
const NEW_DIVIDER_MS = 4000
/** Upper bound for a smooth scroll to the bottom; during it the list does not snap to the bottom. */
const SMOOTH_FOLLOW_MS = 700

type Anchor = { id?: string; top: number; height: number; scroll: number }
function readAnchor(list: HTMLUListElement): Anchor {
  const top = list.getBoundingClientRect().top
  const row = firstRowBelow(list, top)
  return { id: row?.dataset.eventId, top: row?.getBoundingClientRect().top ?? top, height: list.scrollHeight, scroll: list.scrollTop }
}
/** The first message row whose bottom is below `top`, inside chunks of rows (MessageRows) as well. */
function firstRowBelow(container: Element, top: number): HTMLElement | undefined {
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
/** Owns the frozen reading window, history paging, scroll anchoring and unread arrivals. */
export function useRoomTimeline(room: RoomView, selfUid: number, preferences: DisplayPreferences, userScrollUntil: RefObject<number>) {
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
  const [clearAsked, setClearAsked] = useState(false)
  const [clearing, setClearing] = useState(false)
  const clearLock = useRef(false)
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
  const historyGeneration = useRef(0)
  const anchor = useRef<Anchor>(undefined)
  const latestWindow = useMemo(() => liveWindow(events), [events])
  const displayed = reading?.events ?? latestWindow
  const visibilityRules = useMemo(() => JSON.stringify([selfUid, preferences.blockedKeywords, preferences.blockedUsers.map(user => user.uid)]), [selfUid, preferences])
  // Keyed by the rules themselves: other preference changes must not re-filter (and so re-render) every row.
  const filter = useMemo(() => displayFilter(preferences), [visibilityRules])
  const lastVisibilityRules = useRef(visibilityRules)
  const visibleSuperChats = useMemo(() => room.superChats.filter(sc=>filter.event(sc.event)), [room.superChats,filter])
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
    // Saved history also holds other viewers' gifts; they stay out of the list there too.
    const allowed = (e: typeof events[number]) => filter.event(e) && isListedEvent(e, selfUid)
    return { visibleHistory: displayed.slice(0, historicalCount).filter(allowed), visible: displayed.slice(historicalCount).filter(allowed) }
  }, [displayed, historicalCount, selfUid, filter])
  const received = room.received
  // A column waking with a large backlog mounts its newest rows first and the rest over the following frames.
  const shownVisible = useStagedRows(visible, received, stuck && !reading)
  const seenCount = useRef(received)
  const readingFrom = useRef(received)
  const stuckRef = useRef(true)
  // Only rows that just arrived while following the latest message animate in. History pages, restores, filter
  // changes and large bursts do not. Recomputed only when lines arrive, so other renders never cut an animation short.
  const fresh = useRef<{ received: number; ids: ReadonlySet<string> }>({ received, ids: EMPTY_ARRIVALS })
  const visibleArrivals = (since: number, source = events) => {
    const added = received - since
    return added > 0 ? source.slice(-added).filter(e => filter.event(e) && isListedEvent(e, selfUid)) : []
  }
  if (fresh.current.received !== received) {
    const following = stuckRef.current && !reading
    const added = following ? visibleArrivals(fresh.current.received, latestWindow) : []
    fresh.current = { received, ids: added.length > 0 && added.length <= MAX_ANIMATED_ARRIVALS ? new Set(added.map(e => e.id)) : EMPTY_ARRIVALS }
  }
  const smoothFollow = useRef(false)
  const smoothUntil = useRef(0)
  const smoothTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const holdReading = (): void => {
    if (readingRef.current) return
    readingFrom.current = seenCount.current
    const snapshot = { events: liveWindow(eventsRef.current).slice(), historicalCount: 0, lastOrdinal: receivedRef.current - 1 }
    readingRef.current = snapshot
    setReading(snapshot)
  }
  const pauseFollowing = (): void => {
    if (smoothUntil.current) {
      const el = listRef.current
      smoothUntil.current = 0
      clearTimeout(smoothTimer.current)
      el?.scrollTo({ top: el.scrollTop, behavior: 'instant' })
    }
    stuckRef.current = false
    setStuck(false)
    holdReading()
  }
  const followLatest = (): void => {
    // Swapping a tall history window for a short live list generates its own upward scroll event.
    // That layout change must not be mistaken for another user gesture and freeze the list again.
    userScrollUntil.current = 0
    stuckRef.current = true
    setStuck(true)
    historyGeneration.current++
    seenCount.current = received
    readingRef.current = null
    setReading(null)
    historyBefore.current = undefined
    setHistoryMore(canReadEarlier())
  }

  const loadHistory = async (): Promise<void> => {
    const el = listRef.current
    if (!el || historyLock.current || !historyMore) return
    historyLock.current = true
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
        before: historyBefore.current ?? info.historyBefore ?? 1,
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
      userScrollUntil.current = 0
      stuckRef.current = false
      setStuck(false)
      if (!readingRef.current) readingFrom.current = seenCount.current
      readingRef.current = next
      setReading(next)
      setHistoryMore(fromMemory ? bufferedPage(next, eventsRef.current).length > 0 || diskMayHaveEarlier() : page.hasMore)
    } catch (err) { if (generation === historyGeneration.current) setHistoryError(`读取记录失败：${errorMessage(err)}`) }
    finally { historyLock.current = false; setHistoryLoading(false) }
  }

  const loadHistoryRef = useRef(loadHistory)
  loadHistoryRef.current = loadHistory
  const scrollActions = useRef({ pauseFollowing, followLatest, historyMore })
  scrollActions.current = { pauseFollowing, followLatest, historyMore }

  // Returning to the latest message: a short distance glides there (what is on screen stays put while the frozen
  // reading window is swapped for the live list); a long one jumps with a brief fade. Messages that arrived while
  // reading are marked by a divider for a few seconds.
  const [newBefore, setNewBefore] = useState<string>()
  useEffect(() => {
    if (!newBefore) return
    const timer = setTimeout(() => setNewBefore(undefined), NEW_DIVIDER_MS)
    return () => clearTimeout(timer)
  }, [newBefore])
  useEffect(() => () => clearTimeout(smoothTimer.current), [])
  const jumpToLatest = (): void => {
    const el = listRef.current
    if (unseen > 0) setNewBefore(visibleArrivals(readingFrom.current, latestWindow)[0]?.id)
    if (el) {
      const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
      if (!reduced && el.scrollHeight - el.scrollTop - el.clientHeight < el.clientHeight * 2) {
        anchor.current = readAnchor(el)
        smoothFollow.current = true
      } else {
        el.scrollTop = el.scrollHeight
        if (!reduced) el.animate([{ opacity: 0.35 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' })
      }
    }
    followLatest()
  }

  const clearHistory = async (): Promise<void> => {
    if (!clearAsked) { setClearAsked(true); return }
    if (clearLock.current) return
    clearLock.current=true;setClearing(true)
    historyGeneration.current++
    try {
      await window.api.history.clear(info.roomId)
      resetHistory()
    } catch (err) { setHistoryError(`清空失败：${errorMessage(err)}`) }
    finally { clearLock.current=false;setClearing(false);setClearAsked(false) }
  }
  const resetHistory = (): void => {
    clearedBase.current=true;initialFirst.current=eventsRef.current[0]?.id;emptyAt.current=earliest()
    followLatest();setHistoryMore(eventsRef.current.length > LIVE_RENDER_LIMIT);setHistoryError(undefined);setClearAsked(false)
  }
  useEffect(() => window.api.history.onCleared(roomId=>{if(roomId===info.roomId)resetHistory()}), [])
  useEffect(() => { if (!readingRef.current) setHistoryMore(canReadEarlier()) }, [events[0]?.id, droppedLiveMessages, hasBufferedEarlier])
  useEffect(() => () => { historyGeneration.current++ }, [])

  useLayoutEffect(() => {
    const el = listRef.current
    if (!el) return
    if (anchor.current) {
      const saved = anchor.current
      const item = saved.id && el.querySelector<HTMLElement>(`[data-event-id="${CSS.escape(saved.id)}"]`)
      el.scrollTop = item ? el.scrollTop + item.getBoundingClientRect().top - saved.top : saved.scroll + el.scrollHeight - saved.height
      anchor.current = undefined
      if (smoothFollow.current) {
        smoothFollow.current = false
        smoothUntil.current = performance.now() + SMOOTH_FOLLOW_MS
        el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
        clearTimeout(smoothTimer.current)
        smoothTimer.current = setTimeout(() => {
          smoothUntil.current = 0
          if (stuckRef.current) el.scrollTop = el.scrollHeight
        }, SMOOTH_FOLLOW_MS)
      }
    } else if (stuckRef.current && performance.now() >= smoothUntil.current) el.scrollTop = el.scrollHeight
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
    let previousScroll = el.scrollTop
    let wheelDirection = 0
    const onWheel = (event: WheelEvent): void => {
      if (event.ctrlKey || !event.deltaY) return
      userScrollUntil.current = performance.now() + 1000
      wheelDirection = Math.sign(event.deltaY)
      previousScroll = el.scrollTop
      if (event.deltaY >= 0) return
      // Detach before the browser scrolls, including small deltas within the bottom threshold.
      // New arrivals and resize callbacks must not pull an upward gesture back to the bottom.
      if (el.scrollHeight > el.clientHeight || scrollActions.current.historyMore) scrollActions.current.pauseFollowing()
      if (el.scrollTop <= HISTORY_TRIGGER_PX && scrollActions.current.historyMore) {
        // An initially short list has no native scroll range. Cancel that wheel so Chromium does not
        // latch the gesture to an outer container while the asynchronous history page creates one.
        if (el.scrollHeight <= el.clientHeight + 1) event.preventDefault()
        void loadHistoryRef.current()
      }
    }
    const resetWheelDirection = (): void => { wheelDirection = 0; previousScroll = el.scrollTop }
    const onScroll = (): void => {
      const movement = el.scrollTop - previousScroll
      previousScroll = el.scrollTop
      const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_THRESHOLD
      const byUser = performance.now() < userScrollUntil.current
      if (atBottom && movement > 0 && wheelDirection >= 0 && !historyLock.current && byUser) scrollActions.current.followLatest()
      else if (byUser && (!atBottom || movement < 0 || wheelDirection < 0)) {
        scrollActions.current.pauseFollowing()
        // Any way of reaching the top (scrollbar drag, keyboard, wheel) loads the next page.
        if (el.scrollTop <= HISTORY_TRIGGER_PX) void loadHistoryRef.current()
      } else if (stuckRef.current && performance.now() > smoothUntil.current) el.scrollTop = el.scrollHeight
    }
    // The list shrinks when the SC board or its history opens; stay on the latest message if we were there.
    const observer = new ResizeObserver(() => { if (stuckRef.current && performance.now() > smoothUntil.current) el.scrollTop = el.scrollHeight })
    el.addEventListener('wheel', onWheel, { passive: false })
    el.addEventListener('pointerdown', resetWheelDirection)
    el.addEventListener('keydown', resetWheelDirection)
    el.addEventListener('scroll', onScroll, { passive: true })
    el.addEventListener('animationend', settleArrival)
    el.addEventListener('animationcancel', settleArrival)
    observer.observe(el)
    return () => {
      el.removeEventListener('animationend', settleArrival)
      el.removeEventListener('animationcancel', settleArrival)
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('pointerdown', resetWheelDirection)
      el.removeEventListener('keydown', resetWheelDirection)
      el.removeEventListener('scroll', onScroll)
      observer.disconnect()
    }
  }, [])

  return { listRef, visible: shownVisible, visibleHistory, visibleSuperChats, freshIds: fresh.current.ids, newBefore, ordinals,
    stuck, unseen, historyMore, historyLoading, historyError, clearAsked, clearing,
    loadHistory, clearHistory, cancelClear: () => setClearAsked(false), jumpToLatest }
}

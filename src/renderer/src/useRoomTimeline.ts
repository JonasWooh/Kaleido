import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { DisplayPreferences } from '@shared/community'
import { LIVE_RENDER_LIMIT } from '@shared/messageMemory'
import { isListedEvent, type RoomView } from './useRooms'
import { displayFilter } from './displayPreferences'
import { bufferedPage, historyWindowIds, liveWindow, prependBuffered, prependHistory, type ReadingWindow } from './chatWindow'
import { errorMessage } from './toasts'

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
  const anchor = useRef<{ id?: string; top: number; height: number; scroll: number }>(undefined)
  const latestWindow = useMemo(() => liveWindow(events), [events])
  const displayed = reading?.events ?? latestWindow
  const filter = useMemo(() => displayFilter(preferences), [preferences])
  const visibleSuperChats = useMemo(() => room.superChats.filter(sc=>filter.event(sc.event)), [room.superChats,filter])
  const historicalCount = reading?.historicalCount ?? 0
  const { visible, visibleHistory } = useMemo(() => {
    // Saved history also holds other viewers' gifts; they stay out of the list there too.
    const allowed = (e: typeof events[number]) => filter.event(e) && isListedEvent(e, selfUid)
    return { visibleHistory: displayed.slice(0, historicalCount).filter(allowed), visible: displayed.slice(historicalCount).filter(allowed) }
  }, [displayed, historicalCount, selfUid, filter])
  const received = room.received
  const seenCount = useRef(received)
  const stuckRef = useRef(true)
  // Only rows that just arrived while following the latest message animate in. History pages, restores, filter
  // changes and large bursts do not. Recomputed only when lines arrive, so other renders never cut an animation short.
  const fresh = useRef<{ received: number; ids: ReadonlySet<string> }>({ received: room.received, ids: EMPTY_ARRIVALS })
  if (fresh.current.received !== room.received) {
    const added = room.received - fresh.current.received
    const following = stuckRef.current && !reading
    fresh.current = { received: room.received,
      ids: following && added > 0 && added <= MAX_ANIMATED_ARRIVALS ? new Set(visible.slice(-added).map((e) => e.id)) : EMPTY_ARRIVALS }
  }
  const holdReading = (): void => {
    if (readingRef.current) return
    const snapshot = { events: liveWindow(eventsRef.current).slice(), historicalCount: 0 }
    readingRef.current = snapshot
    setReading(snapshot)
  }
  const followLatest = (): void => {
    stuckRef.current = true
    setStuck(true)
    historyGeneration.current++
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
    const snapshot=readingRef.current ?? {events:liveWindow(eventsRef.current).slice(),historicalCount:0}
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
      const top = el.getBoundingClientRect().top
      const first = [...el.querySelectorAll<HTMLElement>('[data-event-id]')].find((item) => item.getBoundingClientRect().bottom > top)
      anchor.current = { id: first?.dataset.eventId, top: first?.getBoundingClientRect().top ?? top,
        height: el.scrollHeight, scroll: el.scrollTop }
      if (!fromMemory) historyBefore.current = page.before
      const next = fromMemory ? prependBuffered(snapshot, page.events) : prependHistory(snapshot, page.events)
      userScrollUntil.current = 0
      stuckRef.current = false
      setStuck(false)
      readingRef.current = next
      setReading(next)
      setHistoryMore(fromMemory ? bufferedPage(next, eventsRef.current).length > 0 || diskMayHaveEarlier() : page.hasMore)
    } catch (err) { if (generation === historyGeneration.current) setHistoryError(`读取记录失败：${errorMessage(err)}`) }
    finally { historyLock.current = false; setHistoryLoading(false) }
  }

  const loadHistoryRef = useRef(loadHistory)
  loadHistoryRef.current = loadHistory

  // Returning to the latest message: a short distance glides there (what is on screen stays put while the frozen
  // reading window is swapped for the live list); a long one jumps with a brief fade. Messages that arrived while
  // reading are marked by a divider for a few seconds.
  const [newAfter, setNewAfter] = useState<string>()
  const smoothFollow = useRef(false)
  const smoothUntil = useRef(0)
  useEffect(() => {
    if (!newAfter) return
    const timer = setTimeout(() => setNewAfter(undefined), NEW_DIVIDER_MS)
    return () => clearTimeout(timer)
  }, [newAfter])
  const jumpToLatest = (): void => {
    const el = listRef.current
    const lastSeen = readingRef.current?.events.at(-1)?.id
    const live = eventsRef.current
    if (unseen > 0 && lastSeen && live.at(-1)?.id !== lastSeen && live.some((e) => e.id === lastSeen)) setNewAfter(lastSeen)
    if (el) {
      const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
      if (!reduced && el.scrollHeight - el.scrollTop - el.clientHeight < el.clientHeight * 2) {
        const top = el.getBoundingClientRect().top
        const first = [...el.querySelectorAll<HTMLElement>('[data-event-id]')].find((item) => item.getBoundingClientRect().bottom > top)
        anchor.current = { id: first?.dataset.eventId, top: first?.getBoundingClientRect().top ?? top, height: el.scrollHeight, scroll: el.scrollTop }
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
      const item = [...el.querySelectorAll<HTMLElement>('[data-event-id]')].find((node) => node.dataset.eventId === saved.id)
      el.scrollTop = item ? el.scrollTop + item.getBoundingClientRect().top - saved.top : saved.scroll + el.scrollHeight - saved.height
      anchor.current = undefined
      if (smoothFollow.current) {
        smoothFollow.current = false
        smoothUntil.current = performance.now() + SMOOTH_FOLLOW_MS
        el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
      }
    } else if (stuckRef.current) el.scrollTop = el.scrollHeight
  }, [displayed, historicalCount, selfUid, stuck, preferences])

  // Count messages that arrive while the user is reading history.
  useEffect(() => {
    const delta = received - seenCount.current
    if (stuck) setUnseen(0)
    else if (delta > 0) setUnseen((n) => n + delta)
    seenCount.current = received
  }, [received, stuck])

  useEffect(() => {
    const el = listRef.current
    if (!el) return
    const onScroll = (): void => {
      const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_THRESHOLD
      const byUser = performance.now() < userScrollUntil.current
      if (atBottom && !historyLock.current && byUser) followLatest()
      else if (!atBottom && byUser) {
        stuckRef.current = false
        setStuck(false)
        holdReading()
        // Any way of reaching the top (scrollbar drag, keyboard, wheel) loads the next page.
        if (el.scrollTop <= HISTORY_TRIGGER_PX) void loadHistoryRef.current()
      } else if (stuckRef.current && performance.now() > smoothUntil.current) el.scrollTop = el.scrollHeight
    }
    // The list shrinks when the SC board or its history opens; stay on the latest message if we were there.
    const observer = new ResizeObserver(() => { if (stuckRef.current && performance.now() > smoothUntil.current) el.scrollTop = el.scrollHeight })
    el.addEventListener('scroll', onScroll, { passive: true })
    observer.observe(el)
    return () => {
      el.removeEventListener('scroll', onScroll)
      observer.disconnect()
    }
  }, [])

  return { listRef, visible, visibleHistory, visibleSuperChats, freshIds: fresh.current.ids, newAfter,
    stuck, unseen, historyMore, historyLoading, historyError, clearAsked, clearing,
    loadHistory, clearHistory, cancelClear: () => setClearAsked(false), jumpToLatest }
}

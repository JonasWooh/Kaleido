import { isListedEvent, useRoomSnapshot } from './useRooms'
import { GiftTicker } from './GiftTicker'
import { LotteryBadges } from './LotteryBadges'
import { SessionRankPanel } from './SessionRankPanel'
import { LIVE_RENDER_LIMIT } from '@shared/messageMemory'
import type { ConnState, RevenueSource } from '@shared/types'
import { ArrowDown, ChevronDown, ExternalLink, Eye, Gift, GripVertical, History, Maximize2, Minimize2, MonitorPlay, RefreshCw, ShieldCheck, Trash2, Trophy, X, Zap } from '@icons'
import type { DisplayPreferences } from '@shared/community'
import { bubbleTextColor, displayFilter } from './displayPreferences'
import { AutoSendControl } from './AutoSendControl'
import { DanmakuReservationButton } from './DanmakuReservation'
import { ListenButton } from './ListenButton'
import { EntryHint } from './EntryHint'
import { lazy, Suspense, type CSSProperties, type Dispatch, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type SetStateAction, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { MessageRows } from './MessageRows'
import type { RepeatMessage } from './ChatItem'
import { markSent } from './sendCooldown'
import { useTransient } from './useTransient'
import { errorMessage } from './toasts'
import { MessageMenu, type MessageMenuState } from './MessageMenu'
import { OverlayControl } from './OverlayControl'
import { setPlayerOpen, usePlayerOpen } from './playerOpen'
import { waitForEcho } from './sendEcho'
import { bufferedPage, historyWindowIds, liveWindow, prependBuffered, prependHistory, type ReadingWindow } from './chatWindow'
import { DanmakuInput } from './DanmakuInput'
import { RevenuePanel, preloadRevenuePanel, type RevenuePanelHandle } from './RevenuePanel'
import { RevenueCatalogCache, warmCatalogs, type CachedCatalog } from './revenueCatalog'
import { SuperChatBoard } from './SuperChatBoard'
import type { RoomView } from './useRooms'
import { clampColumnWidth as clampWidth, MAX_COLUMN_WIDTH as MAX_WIDTH, MIN_COLUMN_WIDTH as MIN_WIDTH } from './useColumnWidths'

const RoomPlayer = lazy(() => import('./RoomPlayer').then(module => ({ default: module.RoomPlayer })))

const CONN_TEXT: Record<ConnState, string> = {
  connecting: '连接中',
  connected: '已连接',
  reconnecting: '重连中',
  closed: '已断开',
}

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
/** Matches the drawer's transition in styles.css. */
const FOLD_CLOSE_MS = 200

const compactCount = (value: number): string =>
  value >= 1e8 ? `${(value / 1e8).toFixed(1)}亿` : value >= 1e4 ? `${(value / 1e4).toFixed(1)}万` : value.toLocaleString('zh-CN')

interface Props {
  room: RoomView
  /** Closing: the slot folds away before the room is removed. */
  leaving: boolean
  /** Logged-in uid (0 when anonymous); own danmaku are highlighted. */
  selfUid: number
  recording?: boolean
  /** Name and avatar for the SC composer preview. */
  selfProfile?: { uname: string; face?: string }
  preferences: DisplayPreferences
  onDisplayChange: Dispatch<SetStateAction<DisplayPreferences>>
  onUserCard: (roomId: number, uid: number) => void
  onFilters: () => void
  width: number | undefined
  /** Used when this column has no width of its own but other columns do. */
  fallbackWidth: number | undefined
  onResizeStart: () => void
  onWidthChange: (roomId: number, width: number | undefined) => void
  onClose: () => void
  /** Force a fresh connection (and re-read room info). */
  onRefresh: () => Promise<void>
  dragging: boolean
  canReorder: boolean
  onReorderStart: (event: ReactPointerEvent<HTMLElement>) => void
  onReorderKey: (event: KeyboardEvent<HTMLElement>) => void
  /** Focus mode: this room fills the window, picture on the left, this column as the chat on the right. */
  inactive?: boolean
  focused: boolean
  onFocusChange: (focused: boolean) => void
  focusNavigation?: ReactNode
}

export function RoomColumn({ room: initialRoom, inactive, leaving, selfUid, recording, selfProfile, preferences, onDisplayChange, onUserCard, onFilters, width, fallbackWidth, onResizeStart, onWidthChange, onClose, onRefresh, dragging: reordering, canReorder, onReorderStart, onReorderKey, focused, onFocusChange, focusNavigation }: Props) {
  const [refreshing, setRefreshing] = useState(false)
  const [refreshError, setRefreshError] = useState<string>()
  const refresh = async (): Promise<void> => {
    if (refreshing) return
    setRefreshing(true)
    setRefreshError(undefined)
    const started = Date.now()
    try {
      await onRefresh()
    } catch (err) {
      setRefreshError(`重新连接失败：${errorMessage(err)}`)
    } finally {
      // Keep the spinner visible briefly so the click registers even when the reconnect is instant.
      setTimeout(() => setRefreshing(false), Math.max(0, 600 - (Date.now() - started)))
    }
  }
  const room = useRoomSnapshot(initialRoom.info.roomId, initialRoom, inactive)
  const { info, status, events } = room
  const listRef = useRef<HTMLUListElement>(null)
  const [stuck, setStuck] = useState(true)
  const [unseen, setUnseen] = useState(0)
  /** The two folds share one row and one panel; only one opens at a time. */
  const [fold, setFold] = useState<'history' | 'rank' | null>(null)
  // The content stays until the drawer has finished closing.
  const [foldContent, setFoldContent] = useState<'history' | 'rank' | null>(null)
  useEffect(() => {
    if (fold) { setFoldContent(fold); return }
    const timer = setTimeout(() => setFoldContent(null), FOLD_CLOSE_MS)
    return () => clearTimeout(timer)
  }, [fold])
  // Each open is a new dialog instance, so reopening during the previous one's exit transition is never swallowed.
  const [revenue, setRevenue] = useState<{ source: RevenueSource; id: number; uid: number; read: Promise<CachedCatalog | undefined>; anchor?: DOMRect }>()
  const revenueOpens = useRef(0)
  const revenuePanel = useRef<RevenuePanelHandle>(null)
  const [revenueSource, setRevenueSource] = useState<RevenueSource>('gold')
  const activeRevenue = revenue?.uid === selfUid ? revenueSource : undefined
  const revenueCache = useMemo(() => new RevenueCatalogCache((source, fresh) => window.api.revenue.catalog(info.roomId, source, fresh)), [info.roomId, selfUid])
  const warmRevenue = (source: RevenueSource): void => {
    if (!selfUid || leaving) return
    preloadRevenuePanel()
    if (!revenueCache.fresh(source)) void revenueCache.read(source).catch(() => {})
  }
  const openRevenue = (source: RevenueSource, trigger?: HTMLElement): void => {
    if (!selfUid || leaving) return
    if (revenue?.uid === selfUid) {
      if (!revenuePanel.current?.canClose()) return
      if ((revenueSource === 'superchat' ? 'superchat' : 'gold') === source) { revenuePanel.current.close(); return }
    }
    preloadRevenuePanel()
    const read = revenueCache.read(source)
    void read.catch(() => {}) // The content reports errors, including if its code chunk has not arrived yet.
    setRevenueSource(source)
    setRevenue({ source, id: ++revenueOpens.current, uid: selfUid, read, anchor: trigger?.getBoundingClientRect() })
  }
  const [faceFailed, setFaceFailed] = useState(false)
  // Opening the picture is what starts pulling a stream; see playerOpen.ts for what is remembered.
  const showPlayer = usePlayerOpen(info.roomId)
  const [messageMenu, setMessageMenu] = useState<MessageMenuState>()
  const closeMessageMenu = useCallback(() => setMessageMenu(undefined), [])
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
  const [repeating, setRepeating] = useState(false)
  const repeatLock = useRef(false)
  const repeatSeq = useRef(0)
  useEffect(() => () => { repeatSeq.current++ }, [selfUid])
  // Successes fade on their own; errors stay until the next +1.
  const [repeatFeedback, setRepeatFeedback] = useTransient<{ tone: 'ok' | 'warn' | 'error'; text: string }>(2400)
  const repeat = useCallback(async ({ text, emoteId }: RepeatMessage) => {
    if (repeatLock.current || !selfUid) return
    repeatLock.current = true
    const seq = ++repeatSeq.current
    setRepeating(true)
    setRepeatFeedback(undefined)
    try {
      // Stickers go through the emoticon sender, which re-checks that this account may use them.
      // Listen before sending: the copy can arrive while the send request is still returning.
      const echoed = waitForEcho(info.roomId, selfUid, emoteId ? { emoteId } : { text })
      const result = emoteId ? await window.api.rooms.sendEmoticon(info.roomId, emoteId) : await window.api.rooms.sendDanmaku(info.roomId, text)
      markSent(info.roomId)
      if (result.warning) setRepeatFeedback({ tone: 'warn', text: result.warning }, true)
      else {
        setRepeatFeedback({ tone: 'ok', text: '已发送 +1，等待回显…' }, true)
        void echoed.then(seen => {
          if (seq === repeatSeq.current) setRepeatFeedback(seen ? { tone: 'ok', text: '+1 已出现在直播间' } : { tone: 'warn', text: '发送成功，但几秒内没有收到回显，可能被屏蔽或有延迟' }, !seen)
        })
      }
    } catch (err) { setRepeatFeedback({ tone: 'error', text: err instanceof Error ? err.message : String(err) }, true) }
    finally { repeatLock.current = false; setRepeating(false) }
  }, [info.roomId, selfUid, setRepeatFeedback])
  const slotRef = useRef<HTMLDivElement>(null)
  const columnRef = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!selfUid || inactive || leaving) return
    let alive = true
    const active = () => {
      const rect = columnRef.current?.getBoundingClientRect()
      return alive && !document.hidden && !!rect && rect.width > 0 && rect.right > 0 && rect.left < innerWidth
    }
    const timer = setTimeout(() => { if (active()) { preloadRevenuePanel(); warmCatalogs(revenueCache, active) } }, 800)
    return () => { alive = false; clearTimeout(timer) }
  }, [revenueCache, selfUid, inactive, leaving])

  // While the slot folds, the column keeps its width and is clipped, so its messages are not re-laid out per frame.
  useLayoutEffect(() => {
    const column = columnRef.current
    if (!leaving || !column) return
    column.style.flex = 'none'
    column.style.width = `${column.getBoundingClientRect().width}px`
  }, [leaving])
  const [dragging, setDragging] = useState(false)
  const stopResize = useRef<(() => void) | undefined>(undefined)
  useEffect(() => () => stopResize.current?.(), [])
  useEffect(() => setRevenue(undefined), [selfUid])

  const applyWidth = (next: number | undefined): void => {
    onWidthChange(info.roomId, next)
  }

  const startResize = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const slot = slotRef.current
    if (!slot || event.button !== 0) return
    event.preventDefault()
    userScrollUntil.current = 0
    const handle = event.currentTarget
    const startX = event.clientX
    const startWidth = slot.getBoundingClientRect().width
    const rooms = slot.parentElement
    onResizeStart()
    handle.setPointerCapture(event.pointerId)
    setDragging(true)
    rooms?.classList.add('resizing')
    let latest = startWidth
    let frame = 0
    const paint = (): void => {
      frame = 0
      slot.style.flex = `0 0 ${latest}px`
      slot.style.width = `${latest}px`
    }
    const move = (e: PointerEvent): void => {
      latest = clampWidth(startWidth + e.clientX - startX)
      if (!frame) frame = requestAnimationFrame(paint)
    }
    const end = (): void => {
      cancelAnimationFrame(frame)
      paint()
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', end)
      handle.removeEventListener('pointercancel', end)
      handle.removeEventListener('lostpointercapture', end)
      window.removeEventListener('blur', end)
      rooms?.classList.remove('resizing')
      setDragging(false)
      onWidthChange(info.roomId, latest)
      stopResize.current = undefined
    }
    stopResize.current = end
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', end)
    handle.addEventListener('pointercancel', end)
    handle.addEventListener('lostpointercapture', end)
    window.addEventListener('blur', end)
  }

  const resizeByKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    const current = width ?? slotRef.current?.getBoundingClientRect().width ?? MIN_WIDTH
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      onResizeStart()
      applyWidth(clampWidth(current + (event.key === 'ArrowRight' ? 40 : -40)))
    } else if (event.key === 'Home') {
      event.preventDefault()
      applyWidth(undefined)
    }
  }

  const appliedWidth = width ?? fallbackWidth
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
  const userScrollUntil = useRef(0)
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

  const live = status.liveStatus === 1
  const title = info.anchorName || `直播间 ${info.roomId}`
  const roomUrl = `https://live.bilibili.com/${info.shortId || info.roomId}`

  return (
    // The slot owns the width so the resize handle can live in the gap next to the column, clear of its scrollbars.
    <div ref={slotRef} className={`room-slot ${reordering ? 'is-dragging' : ''} ${leaving ? 'is-leaving' : ''} ${focused ? 'is-focused' : ''}`} data-room-id={info.roomId}
      style={appliedWidth && !focused ? { flex: `0 0 ${appliedWidth}px`, width: appliedWidth } : undefined} inert={leaving}>
    {/* A stable slot before the column, so entering focus never remounts the column (its list, scroll and drafts). */}
    {focused && <Suspense fallback={<div className="focus-stage" aria-busy="true" />}><RoomPlayer focus={{ info, status, title, uid: selfUid, onRevenue: openRevenue, onRevenueIntent: warmRevenue, revenueSource: activeRevenue,
      onRefresh: () => void refresh(), refreshing, onExit: () => onFocusChange(false), navigation: focusNavigation }}/></Suspense>}
    <section ref={columnRef} className={`room-column ${live ? 'is-live' : ''}${preferences.chatCompact ? ' density-compact' : ''}${preferences.showMessageTime ? '' : ' hide-message-time'}`} data-custom-self-bubble={preferences.selfBubbleColor ? '' : undefined}
      style={{ '--chat-font': `${preferences.chatFontSize}px`, ...(preferences.selfBubbleColor ? { '--self-bubble-bg': preferences.selfBubbleColor, '--self-bubble-fg': bubbleTextColor(preferences.selfBubbleColor) } : {}) } as CSSProperties} onClick={event=>{
      const button=(event.target as HTMLElement).closest<HTMLButtonElement>('button[data-user-uid]')
      const uid=Number(button?.dataset.userUid)
      if(button && Number.isSafeInteger(uid) && uid>0)onUserCard(info.roomId,uid)
    }}>
      <header className="room-header" onDoubleClick={(event) => {
        // Double-clicking the header's empty space (not a button, link or the drag grip) toggles focus mode.
        if ((event.target as HTMLElement).closest('button, a, input, select')) return
        onFocusChange(!focused)
      }}>
        <div className="room-identity">
          {canReorder && (
            <button type="button" className="icon-btn drag-grip" aria-label="拖动调整直播间顺序"
              title="拖动调整顺序（也可聚焦后按 ← / →）" onPointerDown={onReorderStart} onKeyDown={onReorderKey}>
              <GripVertical size={16} />
            </button>
          )}
          <div className="room-avatar">
            {info.anchorFace && !faceFailed
              ? <img src={info.anchorFace} alt="" draggable={false} onError={() => setFaceFailed(true)} />
              : <span className="room-avatar-fallback">{title.slice(0, 1)}</span>}
            {live && <span className="live-badge">直播中</span>}
          </div>
          <div className="room-heading">
            <div className="room-name-row">
              <span className="room-name" title={`${title} · 房间 ${info.shortId || info.roomId}`}>{title}</span>
              <a className="room-open-web" href={roomUrl} target="_blank" rel="noreferrer" title="在浏览器中打开" aria-label="在浏览器中打开"><ExternalLink size={13}/></a>
            </div>
            <div className="room-sub" title={info.title}>{info.title || (live ? '直播中' : '未开播')}</div>
          </div>
          <div className="room-actions">
            <button type="button" className="icon-btn focus-toggle" aria-pressed={focused} onClick={() => onFocusChange(!focused)}
              title={focused ? '退出聚焦（Esc）' : '聚焦：画面在左、弹幕在右，占满窗口（Alt+F，或双击标题栏）'} aria-label={focused ? '退出聚焦' : '聚焦这个直播间'}>
              {focused ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
            </button>
            <button type="button" className="icon-btn player-toggle" aria-pressed={showPlayer} onClick={() => setPlayerOpen(info.roomId, !showPlayer)}
              title={showPlayer ? '收起直播画面（停止拉流）' : '显示直播画面'} aria-label={showPlayer ? '收起直播画面' : '显示直播画面'}>
              <MonitorPlay size={16} />
            </button>
            <OverlayControl roomId={info.roomId} className="icon-btn"/>
            <button type="button" className="icon-btn" onClick={() => void refresh()} disabled={refreshing}
              title="重新连接（Alt+R）" aria-label="刷新直播间连接">
              <RefreshCw size={16} className={refreshing ? 'spin' : undefined} />
            </button>
            <button type="button" className="icon-btn danger" onClick={onClose} title="关闭直播间" aria-label="关闭直播间">
              <X size={16} />
            </button>
          </div>
        </div>
        <div className="room-meta">
          {/* Being connected is the normal case and says nothing; only trouble takes up room here. */}
          {status.state !== 'connected' && <span className={`chip conn conn-${status.state}`}><span className="dot" />{CONN_TEXT[status.state]}</span>}
          {!focused && <ListenButton roomId={info.roomId}/>}
          {status.watched !== undefined && (
            <span className="chip" title={`${status.watched.toLocaleString('zh-CN')} 人看过`}><Eye size={12} aria-hidden />{compactCount(status.watched)}</span>
          )}
          <button type="button" className="chip chip-toggle gift-ticker-toggle" aria-pressed={preferences.giftTicker} onClick={() => onDisplayChange({ ...preferences, giftTicker: !preferences.giftTicker })}
            title={preferences.giftTicker ? '弹幕上方正在显示他人赠送的礼物，点击关闭（所有直播间）' : '点击在弹幕上方显示他人赠送的礼物（所有直播间）'}>
            <Gift size={12} aria-hidden />{preferences.giftTicker ? '礼物提示：开' : '礼物提示：关'}
          </button>
          <button type="button" className="chip chip-toggle display-filter-trigger" aria-label="打开显示设置" onClick={onFilters} aria-pressed={preferences.blockedKeywords.length+preferences.blockedUsers.length>0} title="关键词和用户屏蔽"><ShieldCheck size={12}/>{preferences.blockedKeywords.length+preferences.blockedUsers.length>0?`屏蔽 ${preferences.blockedKeywords.length+preferences.blockedUsers.length}`:'显示设置'}</button>
        </div>
        {(refreshError ?? status.message) && <div className="room-warn" role="status">{refreshError ?? status.message}</div>}
      </header>

      {showPlayer && !leaving && !focused && <Suspense fallback={<div className="live-player-stage" aria-busy="true" />}><RoomPlayer column={{ roomId: info.roomId, liveStatus: status.liveStatus ?? info.liveStatus, title, subtitle: info.title }} /></Suspense>}
      <SuperChatBoard superChats={visibleSuperChats} historySort={preferences.scHistorySort} onHistorySort={order => onDisplayChange(current => ({ ...current, scHistorySort: order }))} />
      <div className="room-folds">
        <div className="room-fold-bar">
          <button type="button" className="room-fold-toggle" aria-expanded={fold === 'history'} onClick={() => setFold(current => current === 'history' ? null : 'history')}>
            <History size={13} aria-hidden/><span>本地记录</span>
            {recording === false && <span className="room-fold-flag" title={`保存已暂停，内存最多保留 ${room.limit.toLocaleString()} 条`}>未保存</span>}
            <ChevronDown size={13} className="chevron" aria-hidden/>
          </button>
          <button type="button" className="room-fold-toggle" aria-expanded={fold === 'rank'} onClick={() => setFold(current => current === 'rank' ? null : 'rank')}>
            <Trophy size={13} aria-hidden/><span>本场排行</span><ChevronDown size={13} className="chevron" aria-hidden/>
          </button>
        </div>
        <div className="room-fold-drawer" data-open={fold !== null || undefined}><div className="room-fold-clip">
        {foldContent === 'history' && <div className="room-fold-panel" key="history">
        <p className="hint">{recording === false ? `顶部“本地记录”开关已关闭。每房间最多缓存 ${room.limit.toLocaleString()} 条，可在设置中调整；未保存且已移出缓存的消息无法从本地找回。` : '只记录房间实际收到的消息；软件未连接、电脑休眠或保存关闭期间的弹幕不会自动补齐。'} 上滑先读取内存缓存，再读取已保存的磁盘记录。</p>
        <div className="history-actions">
          <button type="button" disabled={historyLoading || !historyMore || clearing} onClick={() => void loadHistory()}>{historyLoading?'加载中…':'加载更早记录'}</button>
          <button type="button" className="history-clear" disabled={historyLoading || clearing} onClick={() => void clearHistory()}><Trash2 size={12}/>{clearing?'清空中…':clearAsked?'确认清空':'清空本房间记录'}</button>
          {clearAsked && <button type="button" disabled={clearing} onClick={()=>setClearAsked(false)}>取消</button>}
          <small>只删除本机保存的记录。</small>
          {historyError && <span className="error" role="alert">{historyError}</span>}
        </div>
        </div>}
        {foldContent === 'rank' && <div className="room-fold-panel" key="rank"><SessionRankPanel roomId={info.roomId} selfUid={selfUid} inactive={inactive} onUserCard={uid => onUserCard(info.roomId, uid)}/></div>}
        </div></div>
      </div>
      <div className="entry-hint-anchor">
        <GiftTicker roomId={info.roomId} selfUid={selfUid} preferences={preferences} inactive={inactive || leaving}/>
        <EntryHint roomId={info.roomId} preferences={preferences}/>
        {!showPlayer && !focused && <LotteryBadges roomId={info.roomId} placement="chat"/>}
      </div>

      <ul className="event-list" ref={listRef} onContextMenu={event => {
        const row = (event.target as HTMLElement).closest<HTMLElement>('[data-event-id]')
        const found = row && [...visible, ...visibleHistory].find(item => item.id === row.dataset.eventId)
        if (!found) return
        event.preventDefault()
        const selected = getSelection()
        setMessageMenu({ x: event.clientX, y: event.clientY, event: found, selection: selected && !selected.isCollapsed && row.contains(selected.anchorNode) ? selected.toString().trim() : '' })
      }} onWheel={(event) => {
        userScrollUntil.current = performance.now() + 1000
        if (event.deltaY < 0 && event.currentTarget.scrollTop <= 1) void loadHistory()
      }} onPointerDown={() => { userScrollUntil.current = performance.now() + 2000 }} onPointerMove={event=>{if(event.buttons)userScrollUntil.current=performance.now()+2000}} onKeyDown={() => { userScrollUntil.current = performance.now() + 1000 }}>
        {historyLoading && <li className="history-skeleton" aria-hidden><span /><span /><span /></li>}
        <MessageRows older={visibleHistory} live={visible} fresh={fresh.current.ids} newAfter={newAfter} selfUid={selfUid} repeat={repeat} repeating={repeating} preferences={preferences} />
      </ul>

      {!stuck && (
        <button
          type="button"
          className="jump-latest"
          onClick={jumpToLatest}
        >
          <ArrowDown size={14} aria-hidden />
          {unseen > 0 ? `${unseen > 99 ? '99+' : unseen} 条新消息` : '回到最新'}
        </button>
      )}

      <footer className="composer">
        <AutoSendControl key={`auto-send:${selfUid}`} roomId={info.roomId} uid={selfUid}
          extra={<DanmakuReservationButton room={{ ...info, liveStatus: status.liveStatus ?? info.liveStatus }} uid={selfUid}/>} />
        {repeatFeedback && <div className={`send-feedback ${repeatFeedback.tone}`} role="status">{repeatFeedback.text}</div>}
        <DanmakuInput key={selfUid} roomId={info.roomId} selfUid={selfUid} />
        <div className="revenue-actions">
          <button type="button" className="action-gift" aria-expanded={activeRevenue !== undefined && activeRevenue !== 'superchat'} disabled={!selfUid} title={!selfUid ? '登录后可赠送礼物' : undefined} onPointerEnter={() => warmRevenue('gold')} onFocus={() => warmRevenue('gold')} onClick={event => openRevenue('gold', event.currentTarget)}>
            <Gift size={14} aria-hidden />赠送礼物
          </button>
          <button type="button" className="action-sc" aria-expanded={activeRevenue === 'superchat'} disabled={!selfUid} title={!selfUid ? '登录后可发送 SC' : undefined} onPointerEnter={() => warmRevenue('superchat')} onFocus={() => warmRevenue('superchat')} onClick={event => openRevenue('superchat', event.currentTarget)}>
            <Zap size={14} aria-hidden />发送 SC
          </button>
        </div>
      </footer>
      {revenue && revenue.uid === selfUid && selfUid !== 0 && <RevenuePanel ref={revenuePanel} onSourceChange={setRevenueSource} key={`${selfUid}:${revenue.id}`} room={info} uid={selfUid} profile={selfProfile} initialSource={revenue.source} initialRead={revenue.read} cache={revenueCache} anchor={revenue.anchor} onClose={() => setRevenue(undefined)} />}
      {messageMenu && <MessageMenu state={messageMenu} selfUid={selfUid} preferences={preferences} onClose={closeMessageMenu} onRepeat={message => void repeat(message)} onUserCard={uid => onUserCard(info.roomId, uid)} onDisplayChange={onDisplayChange}/>}
    </section>
    <div className={`col-resizer ${dragging ? 'dragging' : ''}`} role="separator" aria-orientation="vertical" tabIndex={0}
      aria-label="调整栏宽" title="拖动调整宽度，双击恢复默认"
      aria-valuemin={MIN_WIDTH} aria-valuemax={MAX_WIDTH} aria-valuenow={appliedWidth ? Math.round(appliedWidth) : undefined}
      onPointerDown={startResize} onDoubleClick={() => applyWidth(undefined)} onKeyDown={resizeByKey} />
    </div>
  )
}

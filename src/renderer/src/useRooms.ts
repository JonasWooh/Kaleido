import { appendLimited } from '../../shared/appendLimited'
import { onPageVisibility, pageHidden } from './playerMode'
import { layoutPlan, type LayoutRoom } from '@shared/layouts'
import { parseRoomInput } from '@shared/roomInput'
import { isGiftTimelineEvent, type GiftInlineRules } from '@shared/giftDisplay'
import { settledMap } from '../../shared/concurrency'
import { isPaying } from './paymentGuard'
import type { ChatEvent, RoomEventBatch, RoomInfo, RoomStatus } from '@shared/types'
import { type RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import { mergeSuperChats, type PinnedSuperChat } from './superChats'
import { fillRoomView, refreshedRoomInfo, RoomFiller } from './roomFill'
import { onRoomEvents } from './roomEvents'
import { DEFAULT_LIVE_MESSAGE_LIMIT, liveMessageLimit, sampleMessageMemory } from '@shared/messageMemory'

/** Per-room cap on events kept in memory; older ones are dropped. */
let retentionLimit = DEFAULT_LIVE_MESSAGE_LIMIT
/**
 * A room open in the monitor wall only shows no messages anywhere. It keeps just the latest few, so a column it is
 * given later does not start empty, instead of thousands nobody reads (each message costs one to two kilobytes).
 */
export const WALL_ONLY_MESSAGE_LIMIT = 200
const STORAGE_KEY = 'openRooms'

export interface RoomView {
  info: RoomInfo
  status: RoomStatus
  events: ChatEvent[]
  /** Every SC seen this session (pinned and expired); not trimmed with `events`. */
  superChats: PinnedSuperChat[]
  /** Monotonic count keeps scroll/unread tracking working when the buffer is full. */
  received: number
  limit: number
}

type Action =
  | { type: 'add'; info: RoomInfo; limit?: number }
  | { type: 'remove'; roomId: number }
  | { type: 'events'; batches: RoomEventBatch[]; accountUid: number; gifts: GiftInlineRules }
  | { type: 'status'; status: RoomStatus }
  | { type: 'refresh'; info: RoomInfo }
  /** A later full read of a room opened from the fallback lookup; see `RoomFiller`. */
  | { type: 'fill'; info: RoomInfo }
  | { type: 'limit'; limit: number }

function sameRoomSummary(a: RoomStatus, b: RoomStatus): boolean {
  return a.state === b.state && a.liveStatus === b.liveStatus && a.title === b.title && a.message === b.message
}

function reducer(rooms: RoomView[], action: Action): RoomView[] {
  switch (action.type) {
    case 'add':
      if (rooms.some((r) => r.info.roomId === action.info.roomId)) return rooms
      return [
        ...rooms,
        {
          info: action.info,
          status: { roomId: action.info.roomId, state: action.info.connectionState ?? 'connecting', liveStatus: action.info.liveStatus },
          events: [],
          superChats: mergeSuperChats([], action.info.superChats ?? []),
          received: 0,
          limit: action.limit ?? retentionLimit,
        },
      ]
    case 'remove':
      return rooms.filter((r) => r.info.roomId !== action.roomId)
    case 'events': {
      const byRoom = new Map(action.batches.filter((b) => b.events.length).map((b) => [b.roomId, b.events]))
      if (!byRoom.size) return rooms
      return rooms.map((r) => {
        const incoming = byRoom.get(r.info.roomId)
        if (!incoming?.length) return r
        const superChats = mergeSuperChats(r.superChats, incoming)
        // Keep brief gift hints out of the bounded chat buffer. Deletions only update the SC board.
        const lines = incoming.filter(event => isGiftTimelineEvent(event, action.accountUid, action.gifts))
        if (!lines.length && superChats === r.superChats) return r
        const events = lines.length ? appendLimited(r.events, lines, r.limit) : r.events
        return { ...r, superChats, events,
          received: r.received + lines.length }
      })
    }
    case 'refresh': {
      const { superChats = [], ...info } = action.info
      return rooms.map((r) =>
        r.info.roomId === info.roomId
          ? { ...r, info: refreshedRoomInfo(r.info, info), status: { ...r.status, liveStatus: info.liveStatus, title: info.title },
              superChats: mergeSuperChats(r.superChats, superChats) }
          : r,
      )
    }
    case 'fill': {
      let changed = false
      const next = rooms.map(r => { const filled = fillRoomView(r, action.info); if (filled !== r) changed = true; return filled })
      return changed ? next : rooms
    }
    case 'limit':
      return rooms.map(r => r.limit === action.limit ? r : { ...r, limit: action.limit, events: r.events.length > action.limit ? r.events.slice(-action.limit) : r.events })
    case 'status': {
      const room = rooms.find(r => r.info.roomId === action.status.roomId)
      if (!room) return rooms
      // A missing message clears the previous warning. Counters are handled separately by the status listener.
      const status: RoomStatus = { ...room.status, message: undefined, ...stripUndefined(action.status) }
      const { title } = action.status
      const info = title !== undefined && (room.info.titleUnavailable || title !== room.info.title) ? { ...room.info, title, titleUnavailable: false } : room.info
      if (info === room.info && sameRoomSummary(room.status, status)) return rooms
      return rooms.map(r => r === room ? { ...r, status, info } : r)
    }
  }
}

/** The rooms' reducer, for tests/room-fill.test.ts: what each action does to the columns, without React. */
export { reducer as roomsReducer }

const liveRooms = new Map<number, RoomView>()
const subscribers = new Map<number, Set<() => void>>()
const inactiveSubscribers = new Map<number, Set<() => void>>()
// Neither an audience change nor a heartbeat should wake the player, composer or chat (including sleeping columns).
const audienceSubscribers = new Map<number, Set<() => void>>()
const audiences = new Map<number, number>()
function updateAudience(roomId: number, count: number | undefined): void {
  if (audiences.get(roomId) === count) return
  if (count === undefined) audiences.delete(roomId)
  else audiences.set(roomId, count)
  audienceSubscribers.get(roomId)?.forEach(notify => notify())
}
/** The inbox resolves a hit against the same live window as the column. It never owns a copy of the messages. */
export const liveMessageRooms = () => liveRooms.values()
export const liveMessageRoom = (id: number) => liveRooms.get(id)
export const watchMessageRoom = (id: number, notify: () => void) => subscribeToRoom(id, notify, subscribers)

export function liveMemorySample() { return sampleMessageMemory([...liveRooms.values()].map(room => room.events)) }
/**
 * While the window is minimized or fully covered nobody reads the columns, yet every 100 ms batch would still render
 * each of them and force a layout. Messages keep arriving in the store (and in the archive and the overlay, which do
 * not pass through here); the columns are told once a second, and at once when the window shows again. A timer rather
 * than a full stop, so a wrong visibility report could only make the chat coarser, never freeze it.
 */
const HIDDEN_NOTIFY_MS = 1000
const waitingRooms = new Set<number>()
let hiddenTimer: ReturnType<typeof setTimeout> | undefined
const windowHidden = pageHidden
function notifyRoom(roomId: number): void { subscribers.get(roomId)?.forEach(notify => notify()) }
function flushWaitingRooms(): void {
  clearTimeout(hiddenTimer)
  hiddenTimer = undefined
  const rooms = [...waitingRooms]
  waitingRooms.clear()
  for (const roomId of rooms) notifyRoom(roomId)
}
if (typeof document !== 'undefined') onPageVisibility(() => { if (!pageHidden()) flushWaitingRooms() })

/**
 * The main process hands over every room's messages in one batch each 100 ms. Telling every column at once renders them
 * all in a single task, during which no frame can be drawn: the more columns, the longer the hitch, ten times a second.
 * So the store takes the messages at once, and the columns are told over the following frames: in each frame as many
 * as fit in its budget (at least one), in the order they began waiting. A column that is still waiting when its next
 * batch arrives simply shows both when its turn comes, so a slow computer renders each column less often instead of
 * freezing longer.
 *
 * The budget: every frame also costs the browser a fixed amount of its own (style, paint and handing the frame over),
 * so splitting the columns finer than that only adds frames, each paying it again. Measured 2026-12-01 with the CPU
 * slowed four times: one column a frame drew less than half as many frames as all at once, for hitches only a quarter
 * shorter. So the budget is what a frame costs beyond the columns told in it, learned while frames follow one another,
 * within the bounds below. On a fast computer that is the lower bound.
 */
const pacedRooms = new Set<number>()
let paceFrame = 0, paceTimer: ReturnType<typeof setTimeout> | undefined
/** The frame before this one: when it began, how long telling its columns took, and whether columns were left waiting. */
let lastPace: { time: number; work: number; more: boolean } | undefined
/** A frame's cost beyond the columns told in it (ms), smoothed. */
let paceOverhead = 0
const PACE_MIN_MS = 4, PACE_MAX_MS = 16
/** The part of that cost a frame's columns may take. */
const PACE_SHARE = 0.5
/** Frames have stopped coming (a window that is covered but not reported hidden): tell everyone, as before. */
const PACE_STALL_MS = 250
/**
 * Test builds only (`__PLAYER_PROBE__`, tests/research/video-in-dom.cjs): an experiment sets the milliseconds of a frame
 * spent telling columns (`window.__roomPace = { budgetMs }`); 0 tells every column at once, as before 2026-12-01.
 */
const paceProbe = (): { budgetMs?: number; share?: number } | undefined => typeof __PLAYER_PROBE__ !== 'undefined' && __PLAYER_PROBE__ === true
  ? (globalThis as { __roomPace?: { budgetMs?: number; share?: number } }).__roomPace : undefined
const paceOverride = (): number | undefined => paceProbe()?.budgetMs
const paceShare = (): number => paceProbe()?.share ?? PACE_SHARE
function schedulePace(): void {
  if (paceFrame) return
  paceFrame = requestAnimationFrame(paceStep)
  paceTimer = setTimeout(flushPacedRooms, PACE_STALL_MS)
}
function cancelPace(): void {
  if (paceFrame) cancelAnimationFrame(paceFrame)
  clearTimeout(paceTimer)
  paceFrame = 0
}
function flushPacedRooms(): void {
  cancelPace()
  lastPace = undefined
  const rooms = [...pacedRooms]
  pacedRooms.clear()
  for (const roomId of rooms) notifyRoom(roomId)
}
function paceStep(time: number): void {
  cancelPace()
  // Columns were left waiting, so this frame came as soon as the last one was done: the time between the two, less
  // the time spent telling columns, is what the frame cost otherwise.
  if (lastPace?.more) paceOverhead += (Math.max(0, time - lastPace.time - lastPace.work) - paceOverhead) * 0.3
  const budget = paceOverride() ?? Math.min(PACE_MAX_MS, Math.max(PACE_MIN_MS, paceOverhead * paceShare())), started = performance.now()
  for (const roomId of pacedRooms) {
    pacedRooms.delete(roomId)
    if (!subscribers.has(roomId)) continue
    // Rendered here and now, so the time it took is known before the next column is started.
    flushSync(() => notifyRoom(roomId))
    if (performance.now() - started >= budget) break
  }
  lastPace = { time, work: performance.now() - started, more: pacedRooms.size > 0 }
  if (pacedRooms.size) schedulePace()
}
/** Tells `roomId`'s columns now, ahead of its turn (the user's own message, a change of status). */
function notifyNow(roomId: number): void {
  pacedRooms.delete(roomId)
  notifyRoom(roomId)
}

function applyLive(action: Action, roomId: number): void {
  const old = liveRooms.get(roomId)
  const next = reducer(old ? [old] : [], action)[0]
  if (next) liveRooms.set(roomId, next)
  else { liveRooms.delete(roomId); seenAt.delete(roomId); updateAudience(roomId, undefined) }
  if (old === next) return
  if (action.type === 'events' && windowHidden()) {
    waitingRooms.add(roomId)
    hiddenTimer ??= setTimeout(flushWaitingRooms, HIDDEN_NOTIFY_MS)
  } else if (action.type === 'events' && !hasOwnMessage(action) && paceOverride() !== 0) {
    pacedRooms.add(roomId)
    schedulePace()
  } else notifyNow(roomId)
  if (action.type !== 'events') inactiveSubscribers.get(roomId)?.forEach(notify => notify())
}

/** The user's own message is shown without waiting for a frame's turn, as the main process sends it without waiting for a batch. */
function hasOwnMessage(action: Extract<Action, { type: 'events' }>): boolean {
  return action.accountUid > 0 && action.batches.some(batch => batch.events.some(event => event.kind === 'danmaku' && event.uid === action.accountUid))
}

function subscribeToRoom(roomId: number, notify: () => void, table: typeof subscribers): () => void {
  const listeners = table.get(roomId) ?? new Set<() => void>()
  table.set(roomId, listeners)
  listeners.add(notify)
  return () => { listeners.delete(notify); if (!listeners.size) table.delete(roomId) }
}

/**
 * `inactive`: messages do not re-render the caller (status changes still do). `hold`: what a render shows keeps the
 * messages it had when holding began, with the room's current status, so a column waiting to wake does not pull in
 * everything that arrived meanwhile just because something else made it render.
 */
export function useRoomSnapshot(roomId: number, fallback: RoomView, inactive = false, hold = false): RoomView {
  const subscribe = useCallback((notify: () => void) => subscribeToRoom(roomId, notify, inactive ? inactiveSubscribers : subscribers), [roomId, inactive])
  const held = useRef<{ base: RoomView; latest?: RoomView; view?: RoomView } | undefined>(undefined)
  return useSyncExternalStore(subscribe, () => {
    const latest = liveRooms.get(roomId) ?? fallback
    if (!hold) { held.current = undefined; return latest }
    const current = held.current ??= { base: latest }
    // Cached per store value, so React sees the same object for the same state.
    if (current.latest !== latest) {
      current.latest = latest
      current.view = latest === current.base ? latest : { ...latest, events: current.base.events, superChats: current.base.superChats, received: current.base.received }
    }
    return current.view!
  })
}

/** What a column's frame shows of its room: everything but the messages. */
export interface RoomSummary { info: RoomInfo; status: RoomStatus; limit: number }
/**
 * The room without its messages, for the parts of a column that do not show them (header, picture, composer). It
 * changes with the room's status, title or settings only, so a batch of messages renders the message list
 * (RoomMessages) and nothing around it.
 */
export function useRoomSummary(roomId: number, fallback: RoomView): RoomSummary {
  // Status changes reach both tables; messages only the other one.
  const subscribe = useCallback((notify: () => void) => subscribeToRoom(roomId, notify, inactiveSubscribers), [roomId])
  const last = useRef<RoomSummary | undefined>(undefined)
  return useSyncExternalStore(subscribe, () => {
    const room = liveRooms.get(roomId) ?? fallback, known = last.current
    if (known && known.info === room.info && known.status === room.status && known.limit === room.limit) return known
    return last.current = { info: room.info, status: room.status, limit: room.limit }
  })
}

/** Columns waking up together, one per animation frame: those on screen first. */
const wakers: { rank: number; wake: () => void }[] = []
let wakeFrame = 0
function wakeNext(): void {
  wakeFrame = 0
  wakers.sort((a, b) => a.rank - b.rank)
  wakers.shift()?.wake()
  if (wakers.length) wakeFrame = requestAnimationFrame(wakeNext)
}

/**
 * True while `inactive`, and after it ends until this column's turn comes: when many columns wake at once (back from
 * the monitor wall) each renders what it missed in a frame of its own instead of all in one long task. Inside focus
 * mode's transition a column is woken at once, since the transition captures it as it then is.
 */
export function useStaggeredWake(inactive: boolean, element: RefObject<HTMLElement | null>): boolean {
  const [waiting, setWaiting] = useState(false)
  const [previous, setPrevious] = useState(inactive)
  // Decided during the render in which `inactive` ends, and used by that very render: had it read the old state, it
  // would let go of the held messages and catch up at once.
  let next = waiting
  if (previous !== inactive) {
    next = !inactive && !document.documentElement.classList.contains('focus-morphing')
    setPrevious(inactive)
    setWaiting(next)
  }
  useLayoutEffect(() => {
    if (!waiting) return
    const rect = element.current?.getBoundingClientRect()
    const shown = rect && rect.width > 0 && rect.right > 0 && rect.left < innerWidth
    const waker = { rank: !rect ? 3 : shown ? rect.left / 1e5 : 1 + Math.min(Math.abs(rect.left - innerWidth), Math.abs(rect.right)) / 1e5, wake: () => setWaiting(false) }
    wakers.push(waker)
    if (!wakeFrame) wakeFrame = requestAnimationFrame(wakeNext)
    return () => { const index = wakers.indexOf(waker); if (index >= 0) wakers.splice(index, 1) }
  }, [waiting, element])
  return inactive || next
}

function stripUndefined<T extends object>(obj: T): Partial<T> {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as Partial<T>
}

/**
 * Primitive projections let navigation ignore message changes which do not change its displayed summary. `inactive`:
 * messages do not wake it (status changes still do), for something nobody sees right now.
 */
export function useRoomProjection<T extends string | number | boolean | undefined>(roomId: number, fallback: RoomView, project: (room: RoomView) => T, inactive = false): T {
  const subscribe = useCallback((notify: () => void) => subscribeToRoom(roomId, notify, inactive ? inactiveSubscribers : subscribers), [roomId, inactive])
  return useSyncExternalStore(subscribe, () => project(liveRooms.get(roomId) ?? fallback))
}

/** 房间观众. Its own subscription: the count changes every few seconds, and only the chip that shows it is drawn again. */
export function useRoomAudience(roomId: number): number | undefined {
  const subscribe = useCallback((notify: () => void) => subscribeToRoom(roomId, notify, audienceSubscribers), [roomId])
  return useSyncExternalStore(subscribe, () => audiences.get(roomId))
}

/**
 * Focus mode shows one room; its navigation counts what arrived in the others since each was last on screen. Read on
 * demand rather than subscribed to, so a busy hidden room costs nothing between reads.
 */
const seenAt = new Map<number, number>()
export function markRoomSeen(roomId: number): void { seenAt.set(roomId, liveRooms.get(roomId)?.received ?? 0) }
export function unseenMessages(roomId: number): number {
  const received = liveRooms.get(roomId)?.received ?? 0
  const seen = seenAt.get(roomId)
  if (seen === undefined) { seenAt.set(roomId, received); return 0 }
  return Math.max(0, received - seen)
}

function loadSavedRooms(): number[] {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')
    return Array.isArray(saved) ? [...new Set<number>(saved.filter((n) => Number.isSafeInteger(n) && n > 0))] : []
  } catch {
    return []
  }
}

/** The open room an input (number, short number or link) refers to, if any. */
export function openRoom(rooms: readonly RoomView[], input: string): RoomView | undefined {
  let id: number
  try { id = parseRoomInput(input) } catch { return undefined }
  return rooms.find(room => room.info.roomId === id || (room.info.shortId > 0 && room.info.shortId === id))
}

/** A column shown while a room is being opened: in its saved slot when restoring, at the end when added. */
export interface PendingRoom { error?: string; key: string; roomId?: number; label: string }
export type ColumnEntry = { kind: 'room'; room: RoomView } | { kind: 'pending'; pending: PendingRoom }

export function useRooms(gifts: GiftInlineRules, messageLimit?: number, accountUid = 0) {
  const routing = useRef({ accountUid, gifts })
  useLayoutEffect(() => { routing.current = { accountUid, gifts } }, [accountUid, gifts])
  const limit = liveMessageLimit(messageLimit)
  useLayoutEffect(() => {
    retentionLimit = limit
    for (const roomId of liveRooms.keys()) applyLive({ type: 'limit', limit: wallOnlyRef.current.includes(roomId) ? WALL_ONLY_MESSAGE_LIMIT : limit }, roomId)
  }, [limit])
  const [rooms, dispatch] = useReducer(reducer, [])
  const restored = useRef(false)
  const [savedOrder, setSavedOrder] = useState(loadSavedRooms)
  const orderRef = useRef(savedOrder)
  // Restores start as placeholders right away, so columns never pop in in network completion order.
  const [pending, setPending] = useState<PendingRoom[]>(() => savedOrder.map((id) => ({ key: `restore:${id}`, roomId: id, label: `直播间 ${id}` })))
  const pendingRef = useRef(pending)
  pendingRef.current = pending
  const joinSeq = useRef(0)
  const openIds = useRef<number[]>([])
  openIds.current = rooms.map((r) => r.info.roomId)
  const openRooms = useRef(rooms)
  openRooms.current = rooms
  /**
   * Rooms opened from the monitor wall, in the order they were added. They play in the wall but have no column, are not
   * in the saved room list and are not restored after a restart.
   */
  const [wallOnly, setWallOnly] = useState<readonly number[]>([])
  const wallOnlyRef = useRef(wallOnly)
  const markWallOnly = useCallback((next: readonly number[]) => { wallOnlyRef.current = next; setWallOnly(next) }, [])
  /**
   * Wall-only rooms disconnected while the wall is not in use ("parked"), as they were last known. The wall still lists
   * them and they connect again when it opens; until then nothing of them runs: no connection, no messages, the account
   * not shown as watching.
   */
  const [parked, setParked] = useState<ReadonlyMap<number, RoomView>>(() => new Map())
  const parkedRef = useRef(parked)
  const markParked = useCallback((next: ReadonlyMap<number, RoomView>) => { parkedRef.current = next; setParked(next) }, [])
  const unpark = useCallback((roomId: number) => {
    if (!parkedRef.current.has(roomId)) return
    const next = new Map(parkedRef.current); next.delete(roomId); markParked(next)
  }, [markParked])
  const parkedState = useCallback((roomId: number, state: RoomStatus['state'], message?: string) => {
    const room = parkedRef.current.get(roomId)
    if (room) markParked(new Map(parkedRef.current).set(roomId, { ...room, status: { ...room.status, state, message } }))
  }, [markParked])
  /** Parking and waking run one after the other, so no room is disconnected and connected at the same time. */
  const parkQueue = useRef<Promise<void>>(Promise.resolve())
  const saveOrder = useCallback((next: number[]) => {
    orderRef.current = next
    setSavedOrder(next)
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)) } catch { /* convenience only */ }
  }, [])

  useEffect(() => {
    const offEvents = onRoomEvents(batch => applyLive({ type: 'events', batches: [batch], ...routing.current }, batch.roomId))
    const offStatus = window.api.rooms.onStatus(status => {
      const { roomId, state, title, liveStatus, message, audience } = status
      const previous = liveRooms.get(roomId)
      if (!previous) return
      // Missing counts leave the last observation in place. Only the audience count is displayed, not heartbeat popularity.
      if (audience !== undefined) updateAudience(roomId, audience)
      const summary = { roomId, state, title, liveStatus, message }
      applyLive({ type: 'status', status: summary }, roomId)
      if (previous !== liveRooms.get(roomId)) dispatch({ type: 'status', status: summary })
    })
    return () => {
      offEvents()
      offStatus()
    }
  }, [])

  // Reclaimed rooms get a quiet correction as soon as they are online. Normal fallback lookups keep their delay.
  const filler = useRef<RoomFiller | null>(null)
  filler.current ??= new RoomFiller({
    read: (roomId, resume) => window.api.community.room(String(roomId), true, resume ? 'resume' : true),
    online: () => navigator.onLine,
    apply: info => { applyLive({ type: 'fill', info }, info.roomId); dispatch({ type: 'fill', info }) },
  })
  useEffect(() => { filler.current!.sync(rooms.map(room => room.info)) }, [rooms])
  useEffect(() => () => filler.current?.dispose(), [])

  /**
   * A room open in the wall only gets a column at the end of the row; from then on it is an ordinary room, keeping as
   * many messages as any other. A parked one has no connection to keep and is opened as a column instead.
   */
  const joinRef = useRef<(input: string) => Promise<RoomInfo>>(async () => { throw new Error('not ready') })
  const keepAsColumn = useCallback(async (roomId: number): Promise<void> => {
    if (!wallOnlyRef.current.includes(roomId)) return
    if (parkedRef.current.has(roomId)) { await joinRef.current(String(roomId)); return }
    markWallOnly(wallOnlyRef.current.filter(id => id !== roomId))
    if (!orderRef.current.includes(roomId)) saveOrder([...orderRef.current, roomId])
    applyLive({ type: 'limit', limit: retentionLimit }, roomId)
    void window.api.rooms.setWallOnly(roomId, false).catch(() => {})
  }, [markWallOnly, saveOrder])

  /** The joins that have not answered yet, by the number asked for. */
  const joining = useRef(new Map<number, Promise<RoomInfo>>())
  /** `placeholder` is the key of an existing pending column (restores); otherwise one is added at the end. */
  const startJoin = useCallback(async (input: string, placeholder: string | undefined, asked: number | undefined, at?: number) => {
    if (!placeholder) {
      // Asking again for an open room means "show it to me": skip the placeholder and lookup. A room open in the wall
      // only is asked for as a column now, so it gets one.
      const open = openRoom(openRooms.current, input)
      if (open) { await keepAsColumn(open.info.roomId); return open.info }
      // A room whose restore failed is tried again in the slot it already has.
      placeholder = pendingRef.current.find(item => item.error && item.roomId !== undefined && item.roomId === asked)?.key
    }
    const key = placeholder ?? `join:${++joinSeq.current}`
    // Rooms can be asked for one right after the other (the live list no longer waits for each to open), and they
    // answer in whatever order the network likes. So a room takes its place in the row when it is asked for, not when
    // it answers: the columns come in the order they were clicked, and no placeholder changes places. The number asked
    // for holds the place; a short number is swapped for the real one once it is known.
    const reserved = !placeholder && asked !== undefined && !orderRef.current.includes(asked) ? asked : undefined
    if (!placeholder) setPending((list) => [...list, { key, roomId: asked, label: input.trim().slice(0, 40) || '直播间' }])
    if (reserved !== undefined) {
      const next = orderRef.current.slice()
      next.splice(at ?? next.length, 0, reserved)
      saveOrder(next)
    }
    let failed = false
    if (placeholder) setPending(list => list.map(item => item.key === key ? { ...item, error: undefined } : item))
    try {
      const info = await window.api.rooms.join(input)
      const order = orderRef.current, held = reserved !== undefined && reserved !== info.roomId
      if (!order.includes(info.roomId)) saveOrder(held ? order.map(id => id === reserved ? info.roomId : id) : [...order, info.roomId])
      else if (held) saveOrder(order.filter(id => id !== reserved))
      // A parked wall-only room asked for as a column is now an ordinary room.
      if (wallOnlyRef.current.includes(info.roomId)) markWallOnly(wallOnlyRef.current.filter(id => id !== info.roomId))
      unpark(info.roomId)
      applyLive({ type: 'add', info }, info.roomId)
      dispatch({ type: 'add', info })
      return info
    } catch (error) {
      if (placeholder) { failed = true; setPending(list => list.map(item => item.key === key ? { ...item, error: error instanceof Error ? error.message : String(error) } : item)) }
      else if (reserved !== undefined) saveOrder(orderRef.current.filter(id => id !== reserved))
      throw error
    } finally {
      // Removed in the same render that adds the room, so the real column takes the placeholder's place.
      if (!failed) setPending((list) => list.filter((item) => item.key !== key))
    }
  }, [saveOrder, keepAsColumn, markWallOnly, unpark])
  const join = useCallback((input: string, placeholder?: string, at?: number): Promise<RoomInfo> => {
    let asked: number | undefined
    try { asked = parseRoomInput(input) } catch { /* the main process reports a bad input */ }
    // Asked for again before it has answered (the top bar after the live list, say): the one opening answers both.
    const running = asked === undefined || placeholder ? undefined : joining.current.get(asked)
    if (running) return running
    const work = startJoin(input, placeholder, asked, at)
    if (asked !== undefined) {
      const id = asked
      joining.current.set(id, work)
      void work.catch(() => {}).finally(() => { if (joining.current.get(id) === work) joining.current.delete(id) })
    }
    return work
  }, [startJoin])
  joinRef.current = join
  // Reserve the old slot before the lookup. A move during loading must still win.
  const reopen = useCallback((id: number, index: number) => join(String(id), undefined, index), [join])

  /** Connects the parked wall-only rooms again (the wall is opening). A room that fails stays listed and says so. */
  const wakeWallRooms = useCallback(() => {
    if (!parkedRef.current.size) return
    parkQueue.current = parkQueue.current.then(async () => {
      const ids = [...parkedRef.current.keys()]
      for (const roomId of ids) parkedState(roomId, 'connecting')
      await settledMap(ids, 3, async roomId => {
        try {
          const info = await window.api.rooms.join(String(roomId), true)
          // Opened as a column meanwhile: it is saved like one. Closed from the wall meanwhile: let it go.
          if (openIds.current.includes(roomId)) { void window.api.rooms.setWallOnly(roomId, false).catch(() => {}); return }
          if (!parkedRef.current.has(roomId)) { void window.api.rooms.leave(roomId).catch(() => {}); return }
          unpark(roomId)
          applyLive({ type: 'add', info, limit: WALL_ONLY_MESSAGE_LIMIT }, roomId)
          dispatch({ type: 'add', info })
        } catch (error) {
          parkedState(roomId, 'closed', error instanceof Error ? error.message : String(error))
        }
      })
    })
  }, [parkedState, unpark])

  /** Disconnects the wall-only rooms while the wall is not in use. They stay listed, as last known. */
  const parkWallRooms = useCallback(() => {
    parkQueue.current = parkQueue.current.then(async () => {
      for (const roomId of [...wallOnlyRef.current]) {
        const room = liveRooms.get(roomId)
        if (!room || parkedRef.current.has(roomId)) continue
        try { await window.api.rooms.leave(roomId) } catch { continue }
        // Given a column while this was disconnecting it: connect it again, as a column.
        if (!wallOnlyRef.current.includes(roomId)) { void window.api.rooms.join(String(roomId)).catch(() => {}); continue }
        markParked(new Map(parkedRef.current).set(roomId, { ...room, events: [], received: 0, status: { ...room.status, state: 'closed', message: undefined } }))
        applyLive({ type: 'remove', roomId }, roomId)
        dispatch({ type: 'remove', roomId })
      }
    })
  }, [markParked])

  /** Opens a room for the monitor wall only: no column, no placeholder. An already open room is simply returned. */
  const joinWall = useCallback(async (input: string) => {
    const open = openRoom(openRooms.current, input)
    if (open) return open.info
    let asked = 0
    try { asked = parseRoomInput(input) } catch { /* the main process reports a bad input */ }
    const waiting = [...parkedRef.current.values()].find(room => room.info.roomId === asked || (room.info.shortId > 0 && room.info.shortId === asked))
    if (waiting) { wakeWallRooms(); return waiting.info }
    const info = await window.api.rooms.join(input, true)
    // Opened as a column meanwhile (from the top bar, say): that one wins, and keeps being saved.
    if (openIds.current.includes(info.roomId)) { void window.api.rooms.setWallOnly(info.roomId, false).catch(() => {}); return info }
    markWallOnly([...wallOnlyRef.current.filter(id => id !== info.roomId), info.roomId])
    applyLive({ type: 'add', info, limit: WALL_ONLY_MESSAGE_LIMIT }, info.roomId)
    dispatch({ type: 'add', info })
    return info
  }, [markWallOnly, wakeWallRooms])

  const leave = useCallback(async (roomId: number) => {
    // Parked: already disconnected, it only leaves the wall's list.
    if (parkedRef.current.has(roomId)) {
      unpark(roomId)
      markWallOnly(wallOnlyRef.current.filter(id => id !== roomId))
      return
    }
    if (isPaying(roomId)) throw new Error('付款正在处理，请等待结果')
    await window.api.rooms.leave(roomId)
    saveOrder(orderRef.current.filter((id) => id !== roomId))
    if (wallOnlyRef.current.includes(roomId)) markWallOnly(wallOnlyRef.current.filter(id => id !== roomId))
    applyLive({ type: 'remove', roomId }, roomId)
    dispatch({ type: 'remove', roomId })
  }, [saveOrder, markWallOnly, unpark])

  /**
   * Rooms whose placeholder is let go after they failed to open. The page has no column for them, yet the main process
   * may still hold one open: a reload keeps the rooms connected, and the new page only failed to read the room again.
   * Closed there too, unless the page has the room after all (`keep`, open, in the wall). A room that is not open there
   * costs nothing.
   */
  const letGo = useCallback((roomIds: readonly (number | undefined)[], keep: readonly number[] = []) => {
    for (const roomId of new Set(roomIds)) {
      if (roomId === undefined || keep.includes(roomId) || openIds.current.includes(roomId) || wallOnlyRef.current.includes(roomId)) continue
      void window.api.rooms.leave(roomId).catch(() => {})
    }
  }, [])

  const refresh = useCallback(async (roomId: number) => {
    const info = await window.api.rooms.refresh(roomId)
    if (!info) return
    // A full read has the pinned SCs: the column's later read of them is not needed.
    if (info.superChats !== undefined) filler.current?.done(roomId)
    applyLive({ type: 'refresh', info }, roomId); dispatch({ type: 'refresh', info })
  }, [])

  /**
   * Switches to exactly `target` (a saved layout): closes rooms not in it, opens the missing ones in their slots and
   * keeps rooms already open connected. If a close fails, keep the remaining rooms in their existing order.
   */
  const replace = useCallback(async (target: LayoutRoom[]) => {
    const ids = target.map(room => room.roomId)
    // A layout is about the columns: rooms open in the wall only are neither closed by it nor opened twice.
    const columnIds = openIds.current.filter(id => !wallOnlyRef.current.includes(id))
    const { close, open: needed } = layoutPlan(columnIds, { rooms: target })
    // Connected ones simply get their column; parked ones are opened below like any missing room.
    for (const room of needed) if (openIds.current.includes(room.roomId)) await keepAsColumn(room.roomId)
    const missing = needed.filter(room => !openIds.current.includes(room.roomId))
    if (close.some(isPaying)) throw new Error('有直播间正在处理付款，请等待结果后再切换')
    const closed: number[] = []
    for (const roomId of close) {
      try { await leave(roomId); closed.push(roomId) }
      catch (error) { return { closed, failedClose: { roomId, error }, failedOpen: [] } }
    }
    // Rooms that failed to open give up their place; the ones the layout has are opened again below.
    letGo(pendingRef.current.filter(item => item.error).map(item => item.roomId), ids)
    setPending(list => list.filter(item => !item.error))
    if (ids.some((id, index) => id !== orderRef.current[index]) || ids.length !== orderRef.current.length) saveOrder(ids)
    const keys = missing.map((room) => `layout:${room.roomId}:${++joinSeq.current}`)
    // Callers only switch when nothing is opening, so no placeholder for these rooms exists yet.
    setPending((list) => [...list, ...missing.map((room, i) => ({ key: keys[i], roomId: room.roomId, label: room.label }))])
    const results = await settledMap(missing, 3, (room, i) => join(String(room.roomId), keys[i]))
    return { closed, failedOpen: missing.filter((_, i) => results[i].status === 'rejected') }
  }, [join, leave, saveOrder, keepAsColumn, letGo])

  /** Moves a room to `to` (index in the current order); the saved room list follows the new order. */
  const ordered = rooms.filter(room => !wallOnly.includes(room.info.roomId)).sort((a, b) => savedOrder.indexOf(a.info.roomId) - savedOrder.indexOf(b.info.roomId))
  const wallRooms = wallOnly.map(id => rooms.find(room => room.info.roomId === id) ?? parked.get(id)).filter((room): room is RoomView => room !== undefined)
  const parkedKey = [...parked.keys()].join()
  const parkedRooms = useMemo(() => new Set(parkedKey ? parkedKey.split(',').map(Number) : []), [parkedKey])
  const visibleOrder = useRef<number[]>([])
  visibleOrder.current = ordered.map((r) => r.info.roomId)
  const move = useCallback((roomId: number, to: number) => {
    const ids = visibleOrder.current.slice()
    const from = ids.indexOf(roomId)
    if (from < 0) return
    ids.splice(Math.max(0, Math.min(ids.length - 1, to)), 0, ...ids.splice(from, 1))
    const visible = new Set(ids)
    let at = 0
    saveOrder(orderRef.current.map((id) => visible.has(id) ? ids[at++] : id))
  }, [saveOrder])

  // Failed restores retain their saved slots. Network completion order never determines column order. Once every room
  // has answered, the main process hears which rooms this page keeps: after a reload it closes the rest of what the old
  // page left open (src/main/room-reconcile.ts). The failed ones are kept, still listed; removing one closes it.
  useEffect(() => {
    if (restored.current) return
    restored.current = true
    const saved = orderRef.current.slice()
    void settledMap(saved, 3, id => join(String(id), `restore:${id}`).catch(err => console.warn(`restore room ${id} failed`, err))).then(() => {
      const keep = new Set([...orderRef.current, ...openIds.current, ...wallOnlyRef.current, ...parkedRef.current.keys()])
      for (const item of pendingRef.current) if (item.roomId !== undefined) keep.add(item.roomId)
      return window.api.rooms.reconcile([...keep])
    }).catch(() => {})
  }, [join])

  /** Opens again every room whose placeholder says it failed, three at a time, each in its own slot. */
  const retryFailed = useCallback(() => {
    const failed = pendingRef.current.filter(item => item.error && item.roomId !== undefined)
    if (failed.length) void settledMap(failed, 3, item => join(String(item.roomId), item.key).catch(() => {}))
  }, [join])
  // Back online: the rooms that failed (a start with the network not up yet) are tried again by themselves.
  useEffect(() => {
    const online = () => { filler.current?.online(); retryFailed() }
    addEventListener('online', online)
    return () => removeEventListener('online', online)
  }, [retryFailed])

  // Rooms and restore placeholders follow the saved order; rooms being added go last.
  const rank = (roomId: number | undefined): number => {
    const index = roomId === undefined ? -1 : savedOrder.indexOf(roomId)
    return index < 0 ? Number.MAX_SAFE_INTEGER : index
  }
  const columns: ColumnEntry[] = [
    ...ordered.map((room) => ({ kind: 'room' as const, room })),
    ...pending.filter((item) => item.roomId === undefined || !openIds.current.includes(item.roomId)).map((item) => ({ kind: 'pending' as const, pending: item })),
  ].sort((a, b) => rank(a.kind === 'room' ? a.room.info.roomId : a.pending.roomId) - rank(b.kind === 'room' ? b.room.info.roomId : b.pending.roomId))

  const dismissPending = (key: string, roomId?: number) => {
    setPending(list => list.filter(item => item.key !== key))
    if (roomId && !openIds.current.includes(roomId)) saveOrder(orderRef.current.filter(id => id !== roomId))
    letGo([roomId])
  }
  return { rooms: ordered, wallRooms, parkedRooms, columns, join, reopen, joinWall, keepAsColumn, parkWallRooms, wakeWallRooms, leave, refresh, move, replace, dismissPending, retryFailed }
}

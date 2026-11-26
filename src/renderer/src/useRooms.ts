import { layoutPlan, type LayoutRoom } from '@shared/layouts'
import { parseRoomInput } from '@shared/roomInput'
import { settledMap } from '../../shared/concurrency'
import { isPaying } from './paymentGuard'
import type { ChatEvent, RoomEventBatch, RoomInfo, RoomStatus } from '@shared/types'
import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState, useSyncExternalStore } from 'react'
import { mergeSuperChats, type PinnedSuperChat } from './superChats'
import { onRoomEvents } from './roomEvents'
import { DEFAULT_LIVE_MESSAGE_LIMIT, liveMessageLimit, sampleMessageMemory } from '@shared/messageMemory'

/** Per-room cap on events kept in memory; older ones are dropped. */
let retentionLimit = DEFAULT_LIVE_MESSAGE_LIMIT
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

/**
 * Other viewers' gifts only pass through the floating hint: in a busy room they would otherwise push danmaku out of the
 * buffer. They are still saved to history. The account's own gifts stay as rows, confirming that they went out.
 */
let selfUid = 0
export const isListedEvent = (event: ChatEvent, uid = selfUid): boolean =>
  event.kind !== 'superchat-delete' && (event.kind !== 'gift' || (uid !== 0 && event.uid === uid))

type Action =
  | { type: 'add'; info: RoomInfo }
  | { type: 'remove'; roomId: number }
  | { type: 'events'; batches: RoomEventBatch[] }
  | { type: 'status'; status: RoomStatus }
  | { type: 'refresh'; info: RoomInfo }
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
          limit: retentionLimit,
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
        // Deletions only update the SC board; they are not chat lines.
        const lines = incoming.filter((e) => isListedEvent(e))
        if (!lines.length && superChats === r.superChats) return r
        const events = lines.length ? r.events.concat(lines) : r.events
        return { ...r, superChats, events: events.length > retentionLimit ? events.slice(-retentionLimit) : events,
          received: r.received + lines.length }
      })
    }
    case 'refresh': {
      const { superChats = [], ...info } = action.info
      return rooms.map((r) =>
        r.info.roomId === info.roomId
          ? { ...r, info: { ...r.info, ...info }, status: { ...r.status, liveStatus: info.liveStatus, title: info.title },
              superChats: mergeSuperChats(r.superChats, superChats) }
          : r,
      )
    }
    case 'limit':
      return rooms.map(r => r.limit === action.limit ? r : { ...r, limit: action.limit, events: r.events.length > action.limit ? r.events.slice(-action.limit) : r.events })
    case 'status': {
      const room = rooms.find(r => r.info.roomId === action.status.roomId)
      if (!room) return rooms
      // Missing counters mean "unchanged"; a missing message clears the previous warning.
      const status: RoomStatus = { ...room.status, message: undefined, ...stripUndefined(action.status) }
      const { title } = action.status
      const info = title && title !== room.info.title ? { ...room.info, title } : room.info
      if (info === room.info && sameRoomSummary(room.status, status) && room.status.online === status.online && room.status.watched === status.watched) return rooms
      return rooms.map(r => r === room ? { ...r, status, info } : r)
    }
  }
}

const liveRooms = new Map<number, RoomView>()
const subscribers = new Map<number, Set<() => void>>()
const inactiveSubscribers = new Map<number, Set<() => void>>()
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
const windowHidden = (): boolean => typeof document !== 'undefined' && document.hidden
function notifyRoom(roomId: number): void { subscribers.get(roomId)?.forEach(notify => notify()) }
function flushWaitingRooms(): void {
  clearTimeout(hiddenTimer)
  hiddenTimer = undefined
  const rooms = [...waitingRooms]
  waitingRooms.clear()
  for (const roomId of rooms) notifyRoom(roomId)
}
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (!document.hidden) flushWaitingRooms() })

function applyLive(action: Action, roomId: number): void {
  const old = liveRooms.get(roomId)
  const next = reducer(old ? [old] : [], action)[0]
  if (next) liveRooms.set(roomId, next)
  else { liveRooms.delete(roomId); seenAt.delete(roomId) }
  if (old === next) return
  if (action.type === 'events' && windowHidden()) {
    waitingRooms.add(roomId)
    hiddenTimer ??= setTimeout(flushWaitingRooms, HIDDEN_NOTIFY_MS)
  } else notifyRoom(roomId)
  if (action.type !== 'events') inactiveSubscribers.get(roomId)?.forEach(notify => notify())
}

function subscribeToRoom(roomId: number, notify: () => void, inactive = false): () => void {
  const table = inactive ? inactiveSubscribers : subscribers
  const listeners = table.get(roomId) ?? new Set<() => void>()
  table.set(roomId, listeners)
  listeners.add(notify)
  return () => { listeners.delete(notify); if (!listeners.size) table.delete(roomId) }
}

export function useRoomSnapshot(roomId: number, fallback: RoomView, inactive = false): RoomView {
  const subscribe = useCallback((notify: () => void) => subscribeToRoom(roomId, notify, inactive), [roomId, inactive])
  return useSyncExternalStore(subscribe, () => liveRooms.get(roomId) ?? fallback)
}

function stripUndefined<T extends object>(obj: T): Partial<T> {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as Partial<T>
}

/** Primitive projections let navigation ignore message changes which do not change its displayed summary. */
export function useRoomProjection<T extends string | number | boolean | undefined>(roomId: number, fallback: RoomView, project: (room: RoomView) => T): T {
  const subscribe = useCallback((notify: () => void) => subscribeToRoom(roomId, notify), [roomId])
  return useSyncExternalStore(subscribe, () => project(liveRooms.get(roomId) ?? fallback))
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

export function useRooms(messageLimit?: number, accountUid = 0) {
  selfUid = accountUid
  const limit = liveMessageLimit(messageLimit)
  useLayoutEffect(() => {
    retentionLimit = limit
    for (const roomId of liveRooms.keys()) applyLive({ type: 'limit', limit }, roomId)
  }, [limit])
  const [rooms, dispatch] = useReducer(reducer, [])
  const restored = useRef(false)
  const [savedOrder, setSavedOrder] = useState(loadSavedRooms)
  const orderRef = useRef(savedOrder)
  // Restores start as placeholders right away, so columns never pop in in network completion order.
  const [pending, setPending] = useState<PendingRoom[]>(() => savedOrder.map((id) => ({ key: `restore:${id}`, roomId: id, label: `直播间 ${id}` })))
  const joinSeq = useRef(0)
  const openIds = useRef<number[]>([])
  openIds.current = rooms.map((r) => r.info.roomId)
  const openRooms = useRef(rooms)
  openRooms.current = rooms
  /**
   * Rooms opened from the monitor wall, in the order they were added. They are connected and play in the wall but have
   * no column, are not in the saved room list and are not restored after a restart.
   */
  const [wallOnly, setWallOnly] = useState<readonly number[]>([])
  const wallOnlyRef = useRef(wallOnly)
  const markWallOnly = useCallback((next: readonly number[]) => { wallOnlyRef.current = next; setWallOnly(next) }, [])
  const saveOrder = useCallback((next: number[]) => {
    orderRef.current = next
    setSavedOrder(next)
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)) } catch { /* convenience only */ }
  }, [])

  useEffect(() => {
    const offEvents = onRoomEvents(batch => applyLive({ type: 'events', batches: [batch] }, batch.roomId))
    const offStatus = window.api.rooms.onStatus(status => {
      const { roomId, state, title, liveStatus, message } = status
      const previous = liveRooms.get(roomId)
      applyLive({ type: 'status', status }, roomId)
      const next = liveRooms.get(roomId)
      if (previous && next && (previous.info !== next.info || !sameRoomSummary(previous.status, next.status))) {
        dispatch({ type: 'status', status: { roomId, state, title, liveStatus, message } })
      }
    })
    return () => {
      offEvents()
      offStatus()
    }
  }, [])

  /** A room open in the wall only gets a column at the end of the row; from then on it is an ordinary room. */
  const keepAsColumn = useCallback((roomId: number) => {
    if (!wallOnlyRef.current.includes(roomId)) return
    markWallOnly(wallOnlyRef.current.filter(id => id !== roomId))
    if (!orderRef.current.includes(roomId)) saveOrder([...orderRef.current, roomId])
    void window.api.rooms.setWallOnly(roomId, false).catch(() => {})
  }, [markWallOnly, saveOrder])

  /** `placeholder` is the key of an existing pending column (restores); otherwise one is added at the end. */
  const join = useCallback(async (input: string, placeholder?: string) => {
    if (!placeholder) {
      // Asking again for an open room means "show it to me": skip the placeholder and lookup. A room open in the wall
      // only is asked for as a column now, so it gets one.
      const open = openRoom(openRooms.current, input)
      if (open) { keepAsColumn(open.info.roomId); return open.info }
    }
    const key = placeholder ?? `join:${++joinSeq.current}`
    if (!placeholder) setPending((list) => [...list, { key, label: input.trim().slice(0, 40) || '直播间' }])
    let failed = false
    if (placeholder) setPending(list => list.map(item => item.key === key ? { ...item, error: undefined } : item))
    try {
      const info = await window.api.rooms.join(input)
      if (!orderRef.current.includes(info.roomId)) saveOrder([...orderRef.current, info.roomId])
      applyLive({ type: 'add', info }, info.roomId)
      dispatch({ type: 'add', info })
      return info
    } catch (error) {
      if (placeholder) { failed = true; setPending(list => list.map(item => item.key === key ? { ...item, error: error instanceof Error ? error.message : String(error) } : item)) }
      throw error
    } finally {
      // Removed in the same render that adds the room, so the real column takes the placeholder's place.
      if (!failed) setPending((list) => list.filter((item) => item.key !== key))
    }
  }, [saveOrder, keepAsColumn])

  /** Opens a room for the monitor wall only: no column, no placeholder. An already open room is simply returned. */
  const joinWall = useCallback(async (input: string) => {
    const open = openRoom(openRooms.current, input)
    if (open) return open.info
    const info = await window.api.rooms.join(input, true)
    // Opened as a column meanwhile (from the top bar, say): that one wins, and keeps being saved.
    if (openIds.current.includes(info.roomId)) { void window.api.rooms.setWallOnly(info.roomId, false).catch(() => {}); return info }
    markWallOnly([...wallOnlyRef.current.filter(id => id !== info.roomId), info.roomId])
    applyLive({ type: 'add', info }, info.roomId)
    dispatch({ type: 'add', info })
    return info
  }, [markWallOnly])

  const leave = useCallback(async (roomId: number) => {
    if (isPaying(roomId)) throw new Error('付款正在处理，请等待结果')
    await window.api.rooms.leave(roomId)
    saveOrder(orderRef.current.filter((id) => id !== roomId))
    if (wallOnlyRef.current.includes(roomId)) markWallOnly(wallOnlyRef.current.filter(id => id !== roomId))
    applyLive({ type: 'remove', roomId }, roomId)
    dispatch({ type: 'remove', roomId })
  }, [saveOrder, markWallOnly])

  const refresh = useCallback(async (roomId: number) => {
    const info = await window.api.rooms.refresh(roomId)
    if (info) { applyLive({ type: 'refresh', info }, roomId); dispatch({ type: 'refresh', info }) }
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
    for (const room of needed) keepAsColumn(room.roomId)
    const missing = needed.filter(room => !openIds.current.includes(room.roomId))
    if (close.some(isPaying)) throw new Error('有直播间正在付款，请等待结果后切换布局')
    const closed: number[] = []
    for (const roomId of close) {
      try { await leave(roomId); closed.push(roomId) }
      catch (error) { return { closed, failedClose: { roomId, error }, failedOpen: [] } }
    }
    setPending(list => list.filter(item => !item.error))
    if (ids.some((id, index) => id !== orderRef.current[index]) || ids.length !== orderRef.current.length) saveOrder(ids)
    const keys = missing.map((room) => `layout:${room.roomId}:${++joinSeq.current}`)
    // Callers only switch when nothing is opening, so no placeholder for these rooms exists yet.
    setPending((list) => [...list, ...missing.map((room, i) => ({ key: keys[i], roomId: room.roomId, label: room.label }))])
    const results = await settledMap(missing, 3, (room, i) => join(String(room.roomId), keys[i]))
    return { closed, failedOpen: missing.filter((_, i) => results[i].status === 'rejected') }
  }, [join, leave, saveOrder, keepAsColumn])

  /** Moves a room to `to` (index in the current order); the saved room list follows the new order. */
  const ordered = rooms.filter(room => !wallOnly.includes(room.info.roomId)).sort((a, b) => savedOrder.indexOf(a.info.roomId) - savedOrder.indexOf(b.info.roomId))
  const wallRooms = wallOnly.map(id => rooms.find(room => room.info.roomId === id)).filter((room): room is RoomView => room !== undefined)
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

  // Failed restores retain their saved slots. Network completion order never determines column order.
  useEffect(() => {
    if (restored.current) return
    restored.current = true
    const saved = orderRef.current.slice()
    void settledMap(saved, 3, id => join(String(id), `restore:${id}`).catch(err => console.warn(`restore room ${id} failed`, err)))
  }, [join])

  // Rooms and restore placeholders follow the saved order; rooms being added go last.
  const rank = (roomId: number | undefined): number => {
    const index = roomId === undefined ? -1 : savedOrder.indexOf(roomId)
    return index < 0 ? Number.MAX_SAFE_INTEGER : index
  }
  const columns: ColumnEntry[] = [
    ...ordered.map((room) => ({ kind: 'room' as const, room })),
    ...pending.filter((item) => item.roomId === undefined || !openIds.current.includes(item.roomId)).map((item) => ({ kind: 'pending' as const, pending: item })),
  ].sort((a, b) => rank(a.kind === 'room' ? a.room.info.roomId : a.pending.roomId) - rank(b.kind === 'room' ? b.room.info.roomId : b.pending.roomId))

  const dismissPending = (key: string, roomId?: number) => { setPending(list => list.filter(item => item.key !== key)); if (roomId && !openIds.current.includes(roomId)) saveOrder(orderRef.current.filter(id => id !== roomId)) }
  return { rooms: ordered, wallRooms, columns, join, joinWall, keepAsColumn, leave, refresh, move, replace, dismissPending }
}

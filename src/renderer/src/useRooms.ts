import type { ChatEvent, RoomEventBatch, RoomInfo, RoomStatus } from '@shared/types'
import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { mergeSuperChats, type PinnedSuperChat } from './superChats'

/** Per-room cap on events kept in memory; older ones are dropped. */
const MAX_EVENTS = 1000
const STORAGE_KEY = 'openRooms'

export interface RoomView {
  info: RoomInfo
  status: RoomStatus
  events: ChatEvent[]
  /** Every SC seen this session (pinned and expired); not trimmed with `events`. */
  superChats: PinnedSuperChat[]
  /** Monotonic counts keep scroll/unread tracking working when the buffer is full. */
  received: number
  receivedPaid: number
}

type Action =
  | { type: 'add'; info: RoomInfo }
  | { type: 'remove'; roomId: number }
  | { type: 'events'; batches: RoomEventBatch[] }
  | { type: 'status'; status: RoomStatus }
  | { type: 'refresh'; info: RoomInfo }

function reducer(rooms: RoomView[], action: Action): RoomView[] {
  switch (action.type) {
    case 'add':
      if (rooms.some((r) => r.info.roomId === action.info.roomId)) return rooms
      return [
        ...rooms,
        {
          info: action.info,
          status: { roomId: action.info.roomId, state: 'connecting', liveStatus: action.info.liveStatus },
          events: [],
          superChats: mergeSuperChats([], action.info.superChats ?? []),
          received: 0,
          receivedPaid: 0,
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
        const lines = incoming.filter((e) => e.kind !== 'superchat-delete')
        const events = lines.length ? r.events.concat(lines) : r.events
        return { ...r, superChats, events: events.length > MAX_EVENTS ? events.slice(-MAX_EVENTS) : events,
          received: r.received + lines.length,
          receivedPaid: r.receivedPaid + lines.filter((e) => e.kind !== 'gift' || e.coinType === 'gold').length }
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
    case 'status':
      return rooms.map((r) =>
        r.info.roomId === action.status.roomId
          ? {
              ...r,
              // Patches only carry what changed, so keep previously known counters.
              status: { ...r.status, message: undefined, ...stripUndefined(action.status) },
              info: action.status.title ? { ...r.info, title: action.status.title } : r.info,
            }
          : r,
      )
  }
}

function stripUndefined<T extends object>(obj: T): Partial<T> {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as Partial<T>
}

function loadSavedRooms(): number[] {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')
    return Array.isArray(saved) ? [...new Set<number>(saved.filter((n) => Number.isSafeInteger(n) && n > 0))] : []
  } catch {
    return []
  }
}

/** A column shown while a room is being opened: in its saved slot when restoring, at the end when added. */
export interface PendingRoom { key: string; roomId?: number; label: string }
export type ColumnEntry = { kind: 'room'; room: RoomView } | { kind: 'pending'; pending: PendingRoom }

export function useRooms() {
  const [rooms, dispatch] = useReducer(reducer, [])
  const restored = useRef(false)
  const [savedOrder, setSavedOrder] = useState(loadSavedRooms)
  const orderRef = useRef(savedOrder)
  // Restores start as placeholders right away, so columns never pop in in network completion order.
  const [pending, setPending] = useState<PendingRoom[]>(() => savedOrder.map((id) => ({ key: `restore:${id}`, roomId: id, label: `直播间 ${id}` })))
  const joinSeq = useRef(0)
  const openIds = useRef<number[]>([])
  openIds.current = rooms.map((r) => r.info.roomId)
  const saveOrder = useCallback((next: number[]) => {
    orderRef.current = next
    setSavedOrder(next)
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)) } catch { /* convenience only */ }
  }, [])

  useEffect(() => {
    const offEvents = window.api.rooms.onEvents((batches) => dispatch({ type: 'events', batches }))
    const offStatus = window.api.rooms.onStatus((status) => dispatch({ type: 'status', status }))
    return () => {
      offEvents()
      offStatus()
    }
  }, [])

  /** `placeholder` is the key of an existing pending column (restores); otherwise one is added at the end. */
  const join = useCallback(async (input: string, placeholder?: string) => {
    const key = placeholder ?? (openIds.current.includes(Number(input.trim())) ? undefined : `join:${++joinSeq.current}`)
    if (key && !placeholder) setPending((list) => [...list, { key, label: input.trim().slice(0, 40) || '直播间' }])
    try {
      const info = await window.api.rooms.join(input)
      if (!orderRef.current.includes(info.roomId)) saveOrder([...orderRef.current, info.roomId])
      dispatch({ type: 'add', info })
      return info
    } finally {
      // Removed in the same render that adds the room, so the real column takes the placeholder's place.
      if (key) setPending((list) => list.filter((item) => item.key !== key))
    }
  }, [saveOrder])

  const leave = useCallback(async (roomId: number) => {
    saveOrder(orderRef.current.filter((id) => id !== roomId))
    dispatch({ type: 'remove', roomId })
    await window.api.rooms.leave(roomId)
  }, [saveOrder])

  const refresh = useCallback(async (roomId: number) => {
    const info = await window.api.rooms.refresh(roomId)
    if (info) dispatch({ type: 'refresh', info })
  }, [])

  /**
   * Switches to exactly `target` (a saved layout): closes rooms not in it, opens the missing ones in their slots and
   * keeps rooms already open connected. Resolves with the rooms that failed to open.
   */
  const replace = useCallback(async (target: readonly { roomId: number; label: string }[]) => {
    const ids = target.map((room) => room.roomId)
    const open = openIds.current
    saveOrder(ids)
    for (const roomId of open) {
      if (ids.includes(roomId)) continue
      dispatch({ type: 'remove', roomId })
      void window.api.rooms.leave(roomId).catch((err) => console.warn(`leave room ${roomId} failed`, err))
    }
    const missing = target.filter((room) => !open.includes(room.roomId))
    const keys = missing.map((room) => `layout:${room.roomId}:${++joinSeq.current}`)
    // Callers only switch when nothing is opening, so no placeholder for these rooms exists yet.
    setPending((list) => [...list, ...missing.map((room, i) => ({ key: keys[i], roomId: room.roomId, label: room.label }))])
    const results = await Promise.allSettled(missing.map((room, i) => join(String(room.roomId), keys[i])))
    return missing.filter((_, i) => results[i].status === 'rejected')
  }, [join, saveOrder])

  /** Moves a room to `to` (index in the current order); the saved room list follows the new order. */
  const ordered = rooms.slice().sort((a, b) => savedOrder.indexOf(a.info.roomId) - savedOrder.indexOf(b.info.roomId))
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
    void Promise.allSettled(
      saved.map((id) => join(String(id), `restore:${id}`).catch((err) => console.warn(`restore room ${id} failed`, err))),
    )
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

  return { rooms: ordered, columns, join, leave, refresh, move, replace }
}

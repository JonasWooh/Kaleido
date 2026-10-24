import type { ChatEvent, RoomEventBatch, RoomInfo, RoomStatus } from '@shared/types'
import { useCallback, useEffect, useReducer, useRef, useState } from 'react'

/** Per-room cap on events kept in memory; older ones are dropped. */
const MAX_EVENTS = 1000
const STORAGE_KEY = 'openRooms'

export interface RoomView {
  info: RoomInfo
  status: RoomStatus
  events: ChatEvent[]
}

type Action =
  | { type: 'add'; info: RoomInfo }
  | { type: 'remove'; roomId: number }
  | { type: 'events'; batches: RoomEventBatch[] }
  | { type: 'status'; status: RoomStatus }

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
        },
      ]
    case 'remove':
      return rooms.filter((r) => r.info.roomId !== action.roomId)
    case 'events': {
      const byRoom = new Map(action.batches.map((b) => [b.roomId, b.events]))
      return rooms.map((r) => {
        const incoming = byRoom.get(r.info.roomId)
        if (!incoming?.length) return r
        const events = r.events.concat(incoming)
        return { ...r, events: events.length > MAX_EVENTS ? events.slice(-MAX_EVENTS) : events }
      })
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
    return Array.isArray(saved) ? saved.filter((n) => Number.isSafeInteger(n)) : []
  } catch {
    return []
  }
}

export function useRooms() {
  const [rooms, dispatch] = useReducer(reducer, [])
  const restored = useRef(false)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    const offEvents = window.api.rooms.onEvents((batches) => dispatch({ type: 'events', batches }))
    const offStatus = window.api.rooms.onStatus((status) => dispatch({ type: 'status', status }))
    return () => {
      offEvents()
      offStatus()
    }
  }, [])

  const join = useCallback(async (input: string) => {
    const info = await window.api.rooms.join(input)
    dispatch({ type: 'add', info })
    return info
  }, [])

  const leave = useCallback(async (roomId: number) => {
    dispatch({ type: 'remove', roomId })
    await window.api.rooms.leave(roomId)
  }, [])

  // Reopen the rooms from the last session once; only start persisting after that settles, so a failed
  // restore (e.g. offline at startup) doesn't wipe the saved list.
  useEffect(() => {
    if (restored.current) return
    restored.current = true
    const saved = loadSavedRooms()
    void Promise.allSettled(
      saved.map((id) => join(String(id)).catch((err) => console.warn(`restore room ${id} failed`, err))),
    ).then(() => setReady(true))
  }, [join])

  useEffect(() => {
    if (!ready) return
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(rooms.map((r) => r.info.roomId)))
    } catch {
      // Persisting the room list is a convenience only.
    }
  }, [rooms, ready])

  return { rooms, join, leave }
}

import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * The rooms a list is opening right now. Each is followed on its own, so opening one never holds back the next click
 * (until 2026-12-08 one lock disabled the whole list until the room had answered). Only a second click on a room that
 * is still opening is dropped: `track` then returns nothing.
 */
export function useOpeningRooms(): { opening: ReadonlySet<number>; track: (roomId: number, work: () => Promise<void>) => Promise<void> | undefined } {
  const ids = useRef(new Set<number>()), alive = useRef(true)
  const [opening, setOpening] = useState<ReadonlySet<number>>(() => new Set())
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const track = useCallback((roomId: number, work: () => Promise<void>) => {
    if (ids.current.has(roomId)) return undefined
    const publish = (): void => { if (alive.current) setOpening(new Set(ids.current)) }
    ids.current.add(roomId); publish()
    return (async () => { try { await work() } finally { ids.current.delete(roomId); publish() } })()
  }, [])
  return { opening, track }
}

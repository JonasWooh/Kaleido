import { DANMAKU_SEND_INTERVAL_MS } from '@shared/danmaku'
import { useEffect, useState } from 'react'

// Mirrors the main process's per-room interval so the composer can show it instead of failing a send.
// The main process stays the authority; this only avoids requests that would certainly be refused.
const until = new Map<number, number>()
const listeners = new Set<() => void>()

export function markSent(roomId: number): void {
  until.set(roomId, Date.now() + DANMAKU_SEND_INTERVAL_MS)
  for (const listener of listeners) listener()
}

/** Milliseconds until the room's interval ends, 0 when sending is allowed; for a send that waits instead of failing. */
export function cooldownLeft(roomId: number): number {
  return Math.max(0, (until.get(roomId) ?? 0) - Date.now())
}

/** The time the room's cooldown ends, or 0 when sending is allowed. Re-renders when it starts and ends. */
export function useSendCooldown(roomId: number): number {
  const read = (): number => { const end = until.get(roomId) ?? 0; return end > Date.now() ? end : 0 }
  const [endsAt, setEndsAt] = useState(read)
  useEffect(() => {
    const update = (): void => setEndsAt(read())
    listeners.add(update)
    update()
    return () => { listeners.delete(update) }
  }, [roomId])
  useEffect(() => {
    if (!endsAt) return
    const timer = setTimeout(() => setEndsAt(0), Math.max(0, endsAt - Date.now()))
    return () => clearTimeout(timer)
  }, [endsAt])
  return endsAt
}

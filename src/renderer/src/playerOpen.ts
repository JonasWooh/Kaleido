import { useSyncExternalStore } from 'react'
import { readDisplay } from './displayPreferences'

const KEY = 'player.open.v1'
const listeners = new Set<() => void>()

function readSaved(): Set<number> {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return new Set(Array.isArray(saved) ? saved.filter((id): id is number => Number.isSafeInteger(id) && id > 0) : [])
  } catch { return new Set() }
}
/** Opening a picture is what starts pulling a stream, so restoring them after a restart is opt-in. */
let open: Set<number> = readDisplay().restorePlayers ? readSaved() : new Set()

function commit(next: Set<number>): void {
  open = next
  try { localStorage.setItem(KEY, JSON.stringify([...next])) } catch { /* a convenience only */ }
  for (const listener of listeners) listener()
}
export const isPlayerOpen = (roomId: number): boolean => open.has(roomId)
export function setPlayerOpen(roomId: number, value: boolean): void {
  if (open.has(roomId) === value) return
  const next = new Set(open)
  if (value) next.add(roomId); else next.delete(roomId)
  commit(next)
}
/** Applying a saved layout: within `rooms`, exactly `players` are open. Other rooms are left alone. */
export function assignPlayers(rooms: readonly number[], players: readonly number[]): void {
  const next = new Set(open)
  for (const roomId of rooms) next.delete(roomId)
  for (const roomId of players) next.add(roomId)
  commit(next)
}
const subscribe = (notify: () => void) => { listeners.add(notify); return () => { listeners.delete(notify) } }
export function usePlayerOpen(roomId: number): boolean {
  return useSyncExternalStore(subscribe, () => open.has(roomId))
}
export function useOpenPlayers(): ReadonlySet<number> {
  return useSyncExternalStore(subscribe, () => open)
}

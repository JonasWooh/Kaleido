import { useMemo, useSyncExternalStore } from 'react'
import { STORAGE_KEYS } from '../../shared/storageKeys'

/**
 * A player setting that every picture shares, kept in localStorage. Every reader hears of a change: in this page at once,
 * in the others (the overlay's) by the storage event. It is read anew each time, so what a
 * settings import wrote is what the next reader gets.
 */
export interface SharedPreference<T> {
  read(): T
  write(value: T): void
  subscribe(listener: () => void): () => void
}

export function sharedPreference<T extends string | number>(key: string, parse: (raw: string | null) => T,
  env: { storage?: () => Storage; events?: () => EventTarget | undefined } = {}): SharedPreference<T> {
  const storage = env.storage ?? (() => localStorage)
  const events = env.events ?? (() => typeof window === 'undefined' ? undefined : window)
  const listeners = new Set<() => void>()
  /** What was chosen here when it could not be saved: still in effect until the app closes. */
  let unsaved: string | undefined
  const tell = (): void => { for (const listener of [...listeners]) listener() }
  const changed = (event: Event): void => {
    const changedKey = (event as StorageEvent).key
    // `null`: the whole storage was cleared.
    if (changedKey === key || changedKey === null) { unsaved = undefined; tell() }
  }
  return {
    read() {
      if (unsaved !== undefined) return parse(unsaved)
      try { return parse(storage().getItem(key)) } catch { return parse(null) }
    },
    write(value) {
      try { storage().setItem(key, String(value)); unsaved = undefined } catch { unsaved = String(value) }
      tell()
    },
    subscribe(listener) {
      listeners.add(listener)
      if (listeners.size === 1) events()?.addEventListener('storage', changed)
      return () => { if (listeners.delete(listener) && !listeners.size) events()?.removeEventListener('storage', changed) }
    },
  }
}

export const useSharedPreference = <T extends string | number>(preference: SharedPreference<T>): T =>
  useSyncExternalStore(preference.subscribe, preference.read)

/** Picture height of a room column, in px, saved by room (CSS also caps it at 16:9 of the column's width). */
export const PLAYER_HEIGHT = { min: 96, max: 900, default: 200 } as const
export const parseHeight = (raw: string | null): number => {
  const value = Number(raw)
  return Number.isFinite(value) && value >= PLAYER_HEIGHT.min && value <= PLAYER_HEIGHT.max ? value : PLAYER_HEIGHT.default
}
// Old installations have a single height. Keep it as the initial value until this room is resized.
export function usePlayerHeight(roomId: number) {
  const preference = useMemo(() => sharedPreference(`${STORAGE_KEYS.playerHeight}.${roomId}`, raw => {
    if (raw === null) {
      try { return parseHeight(localStorage.getItem(STORAGE_KEYS.playerHeight)) } catch { return PLAYER_HEIGHT.default }
    }
    return parseHeight(raw)
  }), [roomId])
  return [useSharedPreference(preference), preference.write] as const
}

/** 低延迟／标准／稳定: one for every picture. */
export type LatencyMode = 'low' | 'normal' | 'stable'
export const parseLatency = (raw: string | null): LatencyMode => raw === 'low' || raw === 'normal' || raw === 'stable' ? raw : 'normal'
export const playerLatency = sharedPreference(STORAGE_KEYS.playerLatency, parseLatency)

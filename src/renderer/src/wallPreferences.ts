import { useSyncExternalStore } from 'react'
import type { WallLayoutKind } from '@shared/wallLayout'
import { STORAGE_KEYS } from '../../shared/storageKeys'

export interface WallPreferences {
  layout: WallLayoutKind
  main?: number
  liveOnly: boolean
}

const DEFAULTS: WallPreferences = { layout: 'grid', liveOnly: false }
const listeners = new Set<() => void>()

function readSaved(): WallPreferences {
  try {
    const layout = localStorage.getItem(STORAGE_KEYS.wallLayout)
    const main = Number(localStorage.getItem(STORAGE_KEYS.wallMain))
    return {
      layout: layout === 'spotlight' ? 'spotlight' : 'grid',
      ...(Number.isSafeInteger(main) && main > 0 ? { main } : {}),
      liveOnly: localStorage.getItem(STORAGE_KEYS.wallLiveOnly) === 'true',
    }
  } catch {
    return { ...DEFAULTS }
  }
}

let preferences = readSaved()

function publish(next: WallPreferences): void {
  preferences = next
  try {
    localStorage.setItem(STORAGE_KEYS.wallLayout, next.layout)
    if (next.main === undefined) localStorage.removeItem(STORAGE_KEYS.wallMain)
    else localStorage.setItem(STORAGE_KEYS.wallMain, String(next.main))
    localStorage.setItem(STORAGE_KEYS.wallLiveOnly, String(next.liveOnly))
  } catch { /* Wall preferences are optional. */ }
  for (const listener of listeners) listener()
}

export function updateWallPreferences(patch: Partial<WallPreferences>): void {
  const next = { ...preferences, ...patch }
  if (next.layout === preferences.layout && next.main === preferences.main && next.liveOnly === preferences.liveOnly) return
  publish(next)
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useWallPreferences(): WallPreferences {
  return useSyncExternalStore(subscribe, () => preferences, () => preferences)
}

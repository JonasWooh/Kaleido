import { useSyncExternalStore } from 'react'
import type { WallLayoutKind } from '@shared/wallLayout'
import { parseWallTree, type WallNode } from '@shared/wallTiles'
import { STORAGE_KEYS } from '../../shared/storageKeys'

export interface WallPreferences {
  layout: WallLayoutKind
  main?: number
  liveOnly: boolean
  /** The free arrangement; kept while another layout is chosen so switching back restores it. */
  tiles?: WallNode
}

const DEFAULTS: WallPreferences = { layout: 'grid', liveOnly: false }
const listeners = new Set<() => void>()

function readTiles(): WallNode | undefined {
  try { return parseWallTree(JSON.parse(localStorage.getItem(STORAGE_KEYS.wallTiles) ?? 'null')) } catch { return undefined }
}

function readSaved(): WallPreferences {
  try {
    const layout = localStorage.getItem(STORAGE_KEYS.wallLayout)
    const main = Number(localStorage.getItem(STORAGE_KEYS.wallMain))
    const tiles = readTiles()
    return {
      layout: layout === 'spotlight' || layout === 'free' ? layout : 'grid',
      ...(Number.isSafeInteger(main) && main > 0 ? { main } : {}),
      liveOnly: localStorage.getItem(STORAGE_KEYS.wallLiveOnly) === 'true',
      ...(tiles ? { tiles } : {}),
    }
  } catch {
    return { ...DEFAULTS }
  }
}

let preferences = readSaved()

function publish(next: WallPreferences): void {
  const tilesChanged = next.tiles !== preferences.tiles
  preferences = next
  try {
    localStorage.setItem(STORAGE_KEYS.wallLayout, next.layout)
    if (next.main === undefined) localStorage.removeItem(STORAGE_KEYS.wallMain)
    else localStorage.setItem(STORAGE_KEYS.wallMain, String(next.main))
    localStorage.setItem(STORAGE_KEYS.wallLiveOnly, String(next.liveOnly))
    if (tilesChanged) {
      if (next.tiles) localStorage.setItem(STORAGE_KEYS.wallTiles, JSON.stringify(next.tiles))
      else localStorage.removeItem(STORAGE_KEYS.wallTiles)
    }
  } catch { /* Wall preferences are optional. */ }
  for (const listener of listeners) listener()
}

export function updateWallPreferences(patch: Partial<WallPreferences>): void {
  const next = { ...preferences, ...patch }
  if (next.layout === preferences.layout && next.main === preferences.main && next.liveOnly === preferences.liveOnly && next.tiles === preferences.tiles) return
  publish(next)
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useWallPreferences(): WallPreferences {
  return useSyncExternalStore(subscribe, () => preferences, () => preferences)
}

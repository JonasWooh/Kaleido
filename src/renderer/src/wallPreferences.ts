import { useSyncExternalStore } from 'react'
import { parseWallOrder, type WallLayoutKind } from '@shared/wallLayout'
import { parseWallTree, type WallNode } from '@shared/wallTiles'
import { STORAGE_KEYS } from '../../shared/storageKeys'

export interface WallPreferences {
  layout: WallLayoutKind
  main?: number
  liveOnly: boolean
  smallQuality: boolean
  /** The free arrangement; kept while another layout is chosen so switching back restores it. */
  tiles?: WallNode
  /** 等分宫格 and 一大多小 order after tiles were dragged; absent means the room columns' order. */
  order?: number[]
}

const DEFAULTS: WallPreferences = { layout: 'grid', liveOnly: false, smallQuality: false }
const listeners = new Set<() => void>()

function readJson<T>(key: string, parse: (value: unknown) => T | undefined): T | undefined {
  try { return parse(JSON.parse(localStorage.getItem(key) ?? 'null')) } catch { return undefined }
}

function readSaved(): WallPreferences {
  try {
    const layout = localStorage.getItem(STORAGE_KEYS.wallLayout)
    const main = Number(localStorage.getItem(STORAGE_KEYS.wallMain))
    const tiles = readJson(STORAGE_KEYS.wallTiles, parseWallTree)
    const order = readJson(STORAGE_KEYS.wallOrder, parseWallOrder)
    return {
      layout: layout === 'spotlight' || layout === 'free' ? layout : 'grid',
      ...(Number.isSafeInteger(main) && main > 0 ? { main } : {}),
      smallQuality: localStorage.getItem(STORAGE_KEYS.wallSmallQuality) === 'true',
      liveOnly: localStorage.getItem(STORAGE_KEYS.wallLiveOnly) === 'true',
      ...(tiles ? { tiles } : {}),
      ...(order ? { order } : {}),
    }
  } catch {
    return { ...DEFAULTS }
  }
}

let preferences = readSaved()

function writeJson(key: string, value: unknown): void {
  if (value === undefined) localStorage.removeItem(key)
  else localStorage.setItem(key, JSON.stringify(value))
}

function publish(next: WallPreferences): void {
  const previous = preferences
  preferences = next
  try {
    localStorage.setItem(STORAGE_KEYS.wallLayout, next.layout)
    if (next.main === undefined) localStorage.removeItem(STORAGE_KEYS.wallMain)
    else localStorage.setItem(STORAGE_KEYS.wallMain, String(next.main))
    localStorage.setItem(STORAGE_KEYS.wallSmallQuality, String(next.smallQuality))
    localStorage.setItem(STORAGE_KEYS.wallLiveOnly, String(next.liveOnly))
    if (next.tiles !== previous.tiles) writeJson(STORAGE_KEYS.wallTiles, next.tiles)
    if (next.order !== previous.order) writeJson(STORAGE_KEYS.wallOrder, next.order)
  } catch { /* Wall preferences are optional. */ }
  for (const listener of listeners) listener()
}

export function updateWallPreferences(patch: Partial<WallPreferences>): void {
  const next = { ...preferences, ...patch }
  if (next.layout === preferences.layout && next.main === preferences.main && next.liveOnly === preferences.liveOnly &&
    next.smallQuality === preferences.smallQuality &&
    next.tiles === preferences.tiles && next.order === preferences.order) return
  publish(next)
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useWallPreferences(): WallPreferences {
  return useSyncExternalStore(subscribe, () => preferences, () => preferences)
}

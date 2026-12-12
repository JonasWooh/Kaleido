import type { DisplayPreferences } from '@shared/community'
import { DEFAULT_DISPLAY, normalizeDisplay } from '../../shared/display'
import { STORAGE_KEYS } from '../../shared/storageKeys'
export { DEFAULT_DISPLAY, giftsHidden, withGiftsHidden, validBubbleColor, bubbleTextColor, normalizeDisplay, displayFilter, highlightMatcher, highlightParts } from '../../shared/display'
const KEY = STORAGE_KEYS.display
export const DISPLAY_PREFERENCES_CHANGED = 'display-preferences-changed'
export function readDisplay(store?: Pick<Storage, 'getItem'>): DisplayPreferences {
  try {
    const source = store ?? localStorage
    const saved=source.getItem(KEY)
    if(saved) return normalizeDisplay(JSON.parse(saved) ?? {})
    // Earlier versions saved the old default "on" without distinguishing explicit opt-in.
    const legacy=JSON.parse(source.getItem(STORAGE_KEYS.legacyDisplay) ?? '{}') ?? {}
    return normalizeDisplay({...legacy,entryHints:false})
  } catch { return { ...DEFAULT_DISPLAY } }
}
const RULE_LISTS = ['blockedKeywords', 'blockedUsers', 'highlightKeywords', 'highlightUsers', 'giftHiddenRooms'] as const
/**
 * Normalizing builds new arrays every time. A list whose contents did not change keeps its previous identity, so
 * effects that depend on one list (the gift hint's subscription, for example) do not restart for another setting.
 */
export function keepUnchangedLists(previous: DisplayPreferences, next: DisplayPreferences): DisplayPreferences {
  const result: DisplayPreferences = { ...next }
  for (const key of RULE_LISTS) if (JSON.stringify(previous[key]) === JSON.stringify(next[key])) Object.assign(result, { [key]: previous[key] })
  return result
}
export function saveDisplay(value: DisplayPreferences): void {
  try { localStorage.setItem(KEY, JSON.stringify(value)) } catch { /* optional local preference */ }
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(DISPLAY_PREFERENCES_CHANGED))
}

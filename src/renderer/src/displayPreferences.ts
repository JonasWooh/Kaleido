import type { DisplayPreferences } from '@shared/community'
import { DEFAULT_DISPLAY, normalizeDisplay } from '../../shared/display'
import { STORAGE_KEYS } from '../../shared/storageKeys'
export { DEFAULT_DISPLAY, validBubbleColor, bubbleTextColor, normalizeDisplay, displayFilter, highlightMatcher, highlightParts } from '../../shared/display'
const KEY = STORAGE_KEYS.display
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
export function saveDisplay(value: DisplayPreferences): void {
  try { localStorage.setItem(KEY, JSON.stringify(value)) } catch { /* optional local preference */ }
}

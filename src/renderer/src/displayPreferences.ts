import type { DisplayPreferences } from '@shared/community'
import { DEFAULT_DISPLAY, normalizeDisplay } from '../../shared/display'
export { DEFAULT_DISPLAY, validBubbleColor, bubbleTextColor, normalizeDisplay, displayFilter } from '../../shared/display'
const KEY = 'displayPreferences.v2'
export function readDisplay(): DisplayPreferences {
  try {
    const saved=localStorage.getItem(KEY)
    if(saved) return normalizeDisplay(JSON.parse(saved) ?? {})
    // Earlier versions saved the old default "on" without distinguishing explicit opt-in.
    const legacy=JSON.parse(localStorage.getItem('displayPreferences.v1') ?? '{}') ?? {}
    return normalizeDisplay({...legacy,entryHints:false})
  } catch { return { ...DEFAULT_DISPLAY } }
}
export function saveDisplay(value: DisplayPreferences): void {
  try { localStorage.setItem(KEY, JSON.stringify(value)) } catch { /* optional local preference */ }
}

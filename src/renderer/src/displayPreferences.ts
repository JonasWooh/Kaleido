import type { DisplayPreferences, InteractionNotice } from '@shared/community'
import type { ChatEvent } from '@shared/types'

export const DEFAULT_DISPLAY: DisplayPreferences = { selfBubbleColor: null, blockedKeywords: [], blockedUsers: [], entryHints: false, mergeRepeated: false, mergeWindowSeconds: 5, mergeMinCount: 3, mergeGifts: true }
export const validBubbleColor = (value: unknown): value is string => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
export function bubbleTextColor(background: string): string {
  const channels = [1, 3, 5].map(i => Number.parseInt(background.slice(i, i + 2), 16) / 255)
    .map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  const luminance = channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722
  return luminance > 0.2 ? '#17181c' : '#ffffff'
}
const KEY = 'displayPreferences.v2'
const integer = (value: unknown, min: number, max: number, fallback: number): number => Number.isInteger(value) && Number(value)>=min && Number(value)<=max ? Number(value) : fallback
export function normalizeDisplay(value: Partial<DisplayPreferences>): DisplayPreferences {
  return {
    selfBubbleColor: validBubbleColor(value.selfBubbleColor) ? value.selfBubbleColor.toLowerCase() : null,
    blockedKeywords: [...new Set((Array.isArray(value.blockedKeywords) ? value.blockedKeywords : [])
      .filter((s): s is string => typeof s === 'string').map(s => s.trim()).filter(Boolean))].slice(0, 100).map(s => s.slice(0, 100)),
    blockedUsers: [...new Map((Array.isArray(value.blockedUsers) ? value.blockedUsers : [])
      .filter(u => u && Number.isSafeInteger(u.uid) && u.uid > 0).map(u => [u.uid, { uid: u.uid, name: String(u.name ?? '').slice(0, 80) }])).values()].slice(0, 200),
    entryHints: typeof value.entryHints === 'boolean' ? value.entryHints : false,
    mergeRepeated: value.mergeRepeated === true,
    mergeWindowSeconds: integer(value.mergeWindowSeconds, 1, 30, 5),
    mergeMinCount: integer(value.mergeMinCount, 2, 20, 3),
    mergeGifts: value.mergeGifts !== false,
  }
}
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
export function displayFilter(preferences: DisplayPreferences) {
  const blocked = new Set(preferences.blockedUsers.map(u => u.uid)), words = preferences.blockedKeywords.map(s => s.toLowerCase())
  const includes = (value: string): boolean => words.length > 0 && words.some(word => value.toLowerCase().includes(word))
  return {
    event(event: ChatEvent): boolean {
      if ('uid' in event && event.uid && blocked.has(event.uid)) return false
      return (event.kind !== 'danmaku' && event.kind !== 'superchat') || !includes(event.text)
    },
    interaction(notice: InteractionNotice): boolean { return !blocked.has(notice.uid) && !includes(notice.name) },
  }
}

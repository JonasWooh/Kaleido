import { useSyncExternalStore } from 'react'

/**
 * 常用语: lines the user keeps to send again, in every room and across restarts (the send history is per room and
 * forgotten when the app closes). Kept in this window's localStorage; other windows have no composer.
 */
export const QUICK_PHRASES_KEY = 'quickPhrases.v1'
export const MAX_QUICK_PHRASES = 30
const MAX_LENGTH = 200

/** What a stored value may be: trimmed, non-empty, distinct strings, bounded in number and length. */
export function parseQuickPhrases(raw: string | null): string[] {
  try {
    const value: unknown = JSON.parse(raw ?? '[]')
    if (!Array.isArray(value)) return []
    const seen = new Set<string>()
    for (const item of value) {
      if (typeof item !== 'string') continue
      const text = item.trim()
      if (text && [...text].length <= MAX_LENGTH && seen.size < MAX_QUICK_PHRASES) seen.add(text)
    }
    return [...seen]
  } catch { return [] }
}

/** The list with `text` added at the end or taken out. Undefined when it cannot be added (full, empty, too long). */
export function toggleQuickPhrase(list: readonly string[], text: string): string[] | undefined {
  const value = text.trim()
  if (list.includes(value)) return list.filter(item => item !== value)
  if (!value || [...value].length > MAX_LENGTH || list.length >= MAX_QUICK_PHRASES) return undefined
  return [...list, value]
}

let phrases: string[] | undefined
const listeners = new Set<() => void>()
const read = (): string[] => phrases ??= (() => { try { return parseQuickPhrases(localStorage.getItem(QUICK_PHRASES_KEY)) } catch { return [] } })()

/** False when the phrase could not be added. */
export function toggleSavedPhrase(text: string): boolean {
  const next = toggleQuickPhrase(read(), text)
  if (!next) return false
  phrases = next
  try { localStorage.setItem(QUICK_PHRASES_KEY, JSON.stringify(next)) } catch { /* Kept for this run only. */ }
  for (const listener of listeners) listener()
  return true
}

export const useQuickPhrases = (): string[] => useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener) } }, read)

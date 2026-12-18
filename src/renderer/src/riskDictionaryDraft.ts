import type { RiskDictionary } from '../../shared/textPlan'

/**
 * The dictionary editor's draft: the four word lists are kept as the text typed into their boxes and split into lines
 * only when saved, so typing into a list of tens of thousands of words does not split and join it on every key.
 */
export type RiskDictionaryDraft = Omit<RiskDictionary, 'words' | 'allow' | 'disabled' | 'protected'> &
  { words: string; allow: string; disabled: string; protected?: string }

export const draftLines = (text: string): string[] => text.split(/\r?\n/).map(s => s.trim()).filter(Boolean)

export function toDraft(value: RiskDictionary): RiskDictionaryDraft {
  const { protected: kept, ...rest } = value
  return { ...rest, words: value.words.join('\n'), allow: value.allow.join('\n'), disabled: value.disabled.join('\n'),
    ...(kept ? { protected: kept.join('\n') } : {}) }
}

/** Each word once, in first-seen order: repeats do not count towards normalizeDictionary's 100,000-item limit. */
const uniqueLines = (text: string): string[] => [...new Set(draftLines(text))]

/** What is saved (still to be checked by normalizeDictionary): blank lines and repeats dropped, each word trimmed. */
export function fromDraft(draft: RiskDictionaryDraft): RiskDictionary {
  const { protected: kept, ...rest } = draft
  return { ...rest, words: uniqueLines(draft.words), allow: uniqueLines(draft.allow), disabled: uniqueLines(draft.disabled),
    ...(kept !== undefined ? { protected: uniqueLines(kept) } : {}) }
}

/** Ticks or unticks one core word: its line is removed from, or added to, the stopped list as typed. */
export function toggleDisabled(text: string, word: string, disabled: boolean): string {
  const rest = text.split(/\r?\n/).filter(line => line.trim() !== word)
  while (rest.length && !rest[rest.length - 1].trim()) rest.pop()
  if (disabled) rest.push(word)
  return rest.join('\n')
}

export interface DraftState { draft: RiskDictionaryDraft; base: RiskDictionary; dirty: boolean; stale: boolean }

export const loadDraft = (value: RiskDictionary): DraftState => ({ draft: toDraft(value), base: value, dirty: false, stale: false })

const same = (a: RiskDictionary, b: RiskDictionary): boolean => a === b || JSON.stringify(a) === JSON.stringify(b)

/**
 * A saved dictionary arrived (another room's panel saved, or a word was stopped from the preview). Untouched drafts take
 * it; a draft with unsaved edits stays as typed and is marked stale, so nothing typed or imported is lost unasked.
 */
export function receiveSaved(state: DraftState, value: RiskDictionary): DraftState {
  if (!state.dirty) return state.base === value ? state : loadDraft(value)
  if (same(state.base, value)) return state.base === value ? state : { ...state, base: value }
  return { ...state, base: value, stale: true }
}

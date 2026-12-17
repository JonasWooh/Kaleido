import { describe, expect, test } from 'bun:test'
import { normalizeDictionary } from '../src/shared/textPlan'
import { fromDraft, loadDraft, receiveSaved, toDraft, toggleDisabled } from '../src/renderer/src/riskDictionaryDraft'

const saved = (words: string[], disabled: string[] = []) => normalizeDictionary({ enabled: true, words, disabled, allow: [], sources: [], strict: false })

describe('risk dictionary editor draft', () => {
  test('lists stay as typed until saved, and save as trimmed lines without blanks', () => {
    const draft = toDraft(saved(['甲', '乙']))
    expect(draft.words).toBe('甲\n乙')
    expect(fromDraft({ ...draft, words: ' 甲 \r\n\n丙\n' }).words).toEqual(['甲', '丙'])
    // No protected words unless the box was used, as before.
    expect('protected' in fromDraft(draft)).toBe(false)
    expect(fromDraft({ ...draft, protected: '尼伯龙根\n' }).protected).toEqual(['尼伯龙根'])
  })

  test('re-importing an overlapping list counts each word once against the 100,000 limit', () => {
    // 60,000 saved words, then the same 60,000-line file imported again: 120,000 lines, 60,000 words.
    const words = Array.from({ length: 60_000 }, (_, i) => `词${i}`).join('\n')
    const draft = { ...toDraft(saved([])), words }
    const next = normalizeDictionary(fromDraft({ ...draft, words: draft.words + '\n' + words }))
    expect(next.words.length).toBe(60_000)
    expect(fromDraft({ ...draft, words: '甲\n乙\n 甲 ' }).words).toEqual(['甲', '乙'])
  })

  test('ticking a core word removes its line; unticking adds it once', () => {
    expect(toggleDisabled('甲\n乙\n', '甲', false)).toBe('乙')
    expect(toggleDisabled('乙', '甲', true)).toBe('乙\n甲')
    expect(toggleDisabled('', '甲', true)).toBe('甲')
    expect(toggleDisabled('甲', '甲', true)).toBe('甲')
  })

  test('a dictionary saved elsewhere replaces an untouched draft but never unsaved edits', () => {
    const first = saved(['甲'])
    const untouched = loadDraft(first)
    expect(receiveSaved(untouched, first)).toBe(untouched)
    const other = saved(['甲'], ['乙'])
    expect(receiveSaved(untouched, other)).toMatchObject({ base: other, dirty: false, stale: false, draft: { disabled: '乙' } })

    // An import of 50,000 words not saved yet, then a word stopped from the preview.
    const imported = { ...untouched, draft: { ...untouched.draft, words: Array.from({ length: 50_000 }, (_, i) => `词${i}`).join('\n') }, dirty: true }
    const after = receiveSaved(imported, other)
    expect(after.draft).toBe(imported.draft)
    expect(after).toMatchObject({ base: other, dirty: true, stale: true })
    // Discarding takes what was saved.
    expect(loadDraft(after.base).draft.disabled).toBe('乙')
  })

  test('its own save coming back over IPC as a copy does not mark edits stale', () => {
    const value = saved(['甲'])
    const editing = { ...loadDraft(value), draft: { ...toDraft(value), words: '甲\n乙' }, dirty: true }
    const echoed = receiveSaved(editing, JSON.parse(JSON.stringify(value)))
    expect(echoed.stale).toBe(false)
    expect(echoed.draft).toBe(editing.draft)
  })
})

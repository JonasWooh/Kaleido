import { expect, test } from 'bun:test'
import { draftRevision, editDraft, putDraft, readDraft, touchDraft } from '../src/renderer/src/drafts'

test('a room has one draft per account', () => {
  editDraft(1, 100, '给甲的')
  editDraft(1, 200, '给乙的')
  editDraft(2, 100, '另一个账号')
  expect([readDraft(1, 100), readDraft(1, 200), readDraft(2, 100), readDraft(2, 200)]).toEqual(['给甲的', '给乙的', '另一个账号', ''])
})

test('a failed send goes back only into a draft nobody touched since', () => {
  editDraft(3, 100, '要发的')
  // Sending: the field is cleared, which is not an edit.
  const untouched = draftRevision(3, 100)
  putDraft(3, 100, '')
  expect(draftRevision(3, 100)).toBe(untouched)
  putDraft(3, 100, '要发的')
  expect([readDraft(3, 100), draftRevision(3, 100)]).toEqual(['要发的', untouched])

  // Typing the next line, clearing it again, or starting an IME composition each counts.
  for (const edit of [() => editDraft(3, 100, '下一条'), () => { editDraft(3, 100, '下一条'); editDraft(3, 100, '') }, () => touchDraft(3, 100)]) {
    editDraft(3, 100, '要发的')
    const before = draftRevision(3, 100)
    putDraft(3, 100, '')
    edit()
    expect(draftRevision(3, 100)).not.toBe(before)
  }
})

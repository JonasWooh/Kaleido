// What the 动态 tab keeps between pushes (so its memoized cards skip what did not change) and the comment drafts that
// survive leaving the comments page.
import { expect, test } from 'bun:test'
import { keepRendered } from '../src/renderer/src/dynamicsState'
import { dropDraft, endSending, isSending, keepDraft, MAX_REPLY_DRAFTS, onSendEnd, readDraft, startSending } from '../src/renderer/src/replyDrafts'
import { EMPTY_DYNAMICS_STATE, samePlain, type DynamicItem, type DynamicsState } from '../src/shared/dynamics'

const item = (id: number, extra: Partial<DynamicItem> = {}): DynamicItem => ({ id: String(id), kind: 'word', uid: 1, name: '甲', publishedAt: id,
  text: `正文${id}`, images: [{ url: 'https://i0.hdslb.com/a.jpg', width: 1 }], url: `https://t.bilibili.com/${id}`,
  emotes: { '[doge]': { url: 'https://i0.hdslb.com/d.png' } }, stat: { like: 1, liked: false, comment: 0, forward: 0 }, ...extra })
const state = (items: DynamicItem[], extra: Partial<DynamicsState> = {}): DynamicsState => ({ ...EMPTY_DYNAMICS_STATE, status: 'ok', items,
  authors: [{ roomId: 5, uid: 1, name: '甲', muted: false, unread: 0 }], authorRead: { 1: '3' }, ...extra })

test('plain data compares by value: keys, order of arrays, nested objects', () => {
  expect(samePlain(item(1), structuredClone(item(1)))).toBe(true)
  expect(samePlain(item(1), item(1, { stat: { like: 2, liked: false, comment: 0, forward: 0 } }))).toBe(false)
  expect(samePlain(item(1), item(1, { title: undefined }))).toBe(false)
  expect(samePlain({ a: [1, 2] }, { a: [2, 1] })).toBe(false)
  expect(samePlain({ a: [] }, { a: {} })).toBe(false)
  expect(samePlain({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(true)
  expect(samePlain(null, {})).toBe(false)
  expect(samePlain(0, -0)).toBe(true)
})

test('a push equal to what is shown keeps every object, the items array included', () => {
  const shown = state([item(3), item(2), item(1)])
  const pushed = structuredClone({ ...shown, checking: true })
  const kept = keepRendered(shown, pushed)
  expect(kept).not.toBe(shown)
  expect(kept.checking).toBe(true)
  expect(kept.items).toBe(shown.items)
  expect(kept.authors).toBe(shown.authors)
  expect(kept.authorRead).toBe(shown.authorRead)
  expect(keepRendered(undefined, pushed)).toBe(pushed)
})

test('only what changed gets a new object; new and reordered lists reuse the unchanged entries', () => {
  const shown = state([item(3), item(2), item(1)])
  const liked = structuredClone(state([item(3), item(2, { stat: { like: 2, liked: true, comment: 0, forward: 0 } }), item(1)], { authorRead: { 1: '3', 2: '1' } }))
  const kept = keepRendered(shown, liked)
  expect(kept.items).not.toBe(shown.items)
  expect(kept.items[0]).toBe(shown.items[0])
  expect(kept.items[1]).toBe(liked.items[1])
  expect(kept.items[2]).toBe(shown.items[2])
  expect(kept.authorRead).toEqual({ 1: '3', 2: '1' })
  // A new card on top, one trimmed at the end.
  const arrived = keepRendered(kept, structuredClone(state([item(4), item(3), item(2)])))
  expect(arrived.items.map(i => i.id)).toEqual(['4', '3', '2'])
  expect(arrived.items[1]).toBe(shown.items[0])
  expect(arrived.items[2]).not.toBe(kept.items[1])
  // Authors are matched by uid.
  const unread = keepRendered(shown, structuredClone({ ...shown, authors: [{ ...shown.authors[0], unread: 1 }] }))
  expect(unread.authors).not.toBe(shown.authors)
  expect(unread.authors[0].unread).toBe(1)
})

test('comment drafts are kept per dynamic, emptied ones and published ones go, the oldest beyond the limit drop', () => {
  keepDraft('100', { text: '写了一半', answer: { root: '1', parent: '2', name: '某人' } })
  expect(readDraft('100')).toEqual({ text: '写了一半', answer: { root: '1', parent: '2', name: '某人' } })
  keepDraft('100', { text: '' })
  expect(readDraft('100')).toBeUndefined()
  keepDraft('100', { text: '又写了' })
  dropDraft('100')
  expect(readDraft('100')).toBeUndefined()
  for (let id = 0; id <= MAX_REPLY_DRAFTS; id++) keepDraft(String(id), { text: `草稿${id}` })
  expect(readDraft('0')).toBeUndefined()
  expect(readDraft('1')?.text).toBe('草稿1')
  // Writing to one again makes it the newest.
  keepDraft('1', { text: '草稿1 改' })
  keepDraft('new', { text: '再来一条' })
  expect(readDraft('1')?.text).toBe('草稿1 改')
  expect(readDraft('2')).toBeUndefined()
  for (let id = 0; id <= MAX_REPLY_DRAFTS; id++) dropDraft(String(id))
  dropDraft('new')
})

test('a comment being sent is marked until it ends: published drops the draft, failed keeps it, a page opened meanwhile hears either', () => {
  const heard: boolean[] = []
  expect(isSending('7')).toBe(false)
  // Nothing being sent: nothing to hear.
  onSendEnd('7', sent => heard.push(sent))()
  keepDraft('7', { text: '发出去' })
  startSending('7')
  expect(isSending('7')).toBe(true)
  const stop = onSendEnd('7', sent => heard.push(sent))
  endSending('7', false)
  expect(heard).toEqual([false])
  expect(isSending('7')).toBe(false)
  expect(readDraft('7')?.text).toBe('发出去')
  startSending('7')
  onSendEnd('7', sent => heard.push(sent))
  stop()
  endSending('7', true)
  expect(heard).toEqual([false, true])
  expect(readDraft('7')).toBeUndefined()
  // A page that closed again before the end does not hear it.
  startSending('7')
  onSendEnd('7', sent => heard.push(sent))()
  endSending('7', true)
  expect(heard).toEqual([false, true])
})
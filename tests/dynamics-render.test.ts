// What the 动态 tab keeps between pushes (so its memoized cards skip what did not change) and the comment drafts that
// survive leaving the comments page, and a comment's thread after the user replies under it.
import { expect, test } from 'bun:test'
import { keepRendered } from '../src/renderer/src/dynamicsState'
import { afterSent, dropDraft, endSending, isSending, keepDraft, MAX_REPLY_DRAFTS, onSendEnd, readDraft, type ReplyDraft, startSending } from '../src/renderer/src/replyDrafts'
import { threadReplies, threadWithPage, threadWithReply } from '../src/renderer/src/replyThreads'
import { EMPTY_DYNAMICS_STATE, samePlain, type DynamicItem, type DynamicsState, type ReplyItem } from '../src/shared/dynamics'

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
  keepDraft(1, '100', { text: '写了一半', answer: { root: '1', parent: '2', name: '某人' } })
  expect(readDraft(1, '100')).toEqual({ text: '写了一半', answer: { root: '1', parent: '2', name: '某人' } })
  keepDraft(1, '100', { text: '' })
  expect(readDraft(1, '100')).toBeUndefined()
  keepDraft(1, '100', { text: '又写了' })
  dropDraft(1, '100')
  expect(readDraft(1, '100')).toBeUndefined()
  for (let id = 0; id <= MAX_REPLY_DRAFTS; id++) keepDraft(1, String(id), { text: `草稿${id}` })
  expect(readDraft(1, '0')).toBeUndefined()
  expect(readDraft(1, '1')?.text).toBe('草稿1')
  // Writing to one again makes it the newest.
  keepDraft(1, '1', { text: '草稿1 改' })
  keepDraft(1, 'new', { text: '再来一条' })
  expect(readDraft(1, '1')?.text).toBe('草稿1 改')
  expect(readDraft(1, '2')).toBeUndefined()
  for (let id = 0; id <= MAX_REPLY_DRAFTS; id++) dropDraft(1, String(id))
  dropDraft(1, 'new')
})

test('a draft and a comment being sent are one account\'s: another account on the same dynamic sees neither', () => {
  keepDraft(1, '100', { text: '甲写的', answer: { root: '1', parent: '2', name: '某人' } })
  expect(readDraft(2, '100')).toBeUndefined()
  expect(readDraft(0, '100')).toBeUndefined()
  startSending(1, '100', { text: '甲写的' })
  expect([isSending(1, '100'), isSending(2, '100')]).toEqual([true, false])
  // The other account's page hears nothing of it, and writing there leaves the first account's draft alone.
  const heard: boolean[] = []
  onSendEnd(2, '100', sent => heard.push(sent))
  keepDraft(2, '100', { text: '乙写的' })
  endSending(1, '100', false)
  expect(heard).toEqual([])
  expect([readDraft(1, '100')?.text, readDraft(2, '100')?.text]).toEqual(['甲写的', '乙写的'])
  // Back on the first account it is all there, the comment it answers included.
  expect(readDraft(1, '100')?.answer?.name).toBe('某人')
  dropDraft(1, '100'); dropDraft(2, '100')
})

test('a comment being sent is marked until it ends: published drops the draft, failed keeps it, a page opened meanwhile hears either', () => {
  const heard: [boolean, string][] = []
  const hear = (sent: boolean, what: ReplyDraft) => { heard.push([sent, what.text]) }
  expect(isSending(1, '7')).toBe(false)
  // Nothing being sent: nothing to hear.
  onSendEnd(1, '7', hear)()
  keepDraft(1, '7', { text: '发出去' })
  startSending(1, '7', { text: '发出去' })
  expect(isSending(1, '7')).toBe(true)
  const stop = onSendEnd(1, '7', hear)
  endSending(1, '7', false)
  expect(heard).toEqual([[false, '发出去']])
  expect(isSending(1, '7')).toBe(false)
  expect(readDraft(1, '7')?.text).toBe('发出去')
  startSending(1, '7', { text: '发出去' })
  onSendEnd(1, '7', hear)
  stop()
  endSending(1, '7', true)
  expect(heard).toEqual([[false, '发出去'], [true, '发出去']])
  expect(readDraft(1, '7')).toBeUndefined()
  // A page that closed again before the end does not hear it.
  startSending(1, '7', { text: '再一条' })
  onSendEnd(1, '7', hear)()
  endSending(1, '7', true)
  expect(heard).toHaveLength(2)
})

test('what was typed while a comment was being sent survives its publishing', () => {
  const answer = { root: '1', parent: '2', name: '某人' }, other = { root: '3', parent: '3', name: '别人' }
  // Untouched: emptied, the comment it answered too.
  expect(afterSent({ text: '第一句', answer }, { text: '第一句', answer })).toEqual({ text: '' })
  // Another comment picked to answer meanwhile stays picked.
  expect(afterSent({ text: '第一句', answer: other }, { text: '第一句', answer })).toEqual({ text: '', answer: other })
  // Typed on: all of it stays, with the comment it answers.
  expect(afterSent({ text: '第一句第二句', answer }, { text: '第一句', answer })).toEqual({ text: '第一句第二句', answer })
  // The page was closed while it was being sent: the kept draft follows the same rule.
  keepDraft(1, '8', { text: '第一句', answer })
  startSending(1, '8', { text: '第一句', answer })
  keepDraft(1, '8', { text: '第一句，第二句还没写完', answer })
  endSending(1, '8', true)
  expect(readDraft(1, '8')).toEqual({ text: '第一句，第二句还没写完', answer })
  startSending(1, '8', { text: '第一句，第二句还没写完', answer })
  endSending(1, '8', true)
  expect(readDraft(1, '8')).toBeUndefined()
})
const reply = (id: number, extra: Partial<ReplyItem> = {}): ReplyItem => ({ id: String(id), uid: id, name: `人${id}`, text: '好', emotes: {}, pictures: [], likes: 0, liked: false, at: 0, replies: 0, preview: [], ...extra })
const ids = (thread: Parameters<typeof threadReplies>[0]) => threadReplies(thread).map(item => item.id)

test('a reply under a thread never read keeps the way to the rest; a thread already read keeps its page', () => {
  const root = reply(1, { replies: 50, preview: [reply(11), reply(12), reply(13)] }), created = reply(99, { root: '1' })
  const fresh = threadWithReply(undefined, root, created)
  expect(fresh).toMatchObject({ page: 0, hasMore: true, total: 51, open: true, loading: false })
  expect(ids(fresh)).toEqual(['11', '12', '13', '99'])
  // Only the preview's replies there are: nothing more to read.
  expect(threadWithReply(undefined, reply(2, { replies: 1, preview: [reply(21)] }), created).hasMore).toBe(false)
  // Opened and read up to page 2, then closed: the reply goes at its end and 更多回复 goes on from page 3.
  const read = { items: [reply(11), reply(12)], page: 2, hasMore: true, total: 50, open: false, loading: false }
  expect(threadWithReply(read, root, created)).toMatchObject({ page: 2, hasMore: true, total: 51, open: true })
  expect(ids(threadWithReply(read, root, created))).toEqual(['11', '12', '99'])
  // Opening it failed before any page came: the preview stays and the first page is still to be read.
  const failed = threadWithReply({ items: [], page: 0, hasMore: true, total: 50, open: true, loading: false, error: '网络' }, root, created)
  expect(failed).toMatchObject({ page: 0, hasMore: true })
  expect(ids(failed)).toEqual(['11', '12', '13', '99'])
  // A second reply under the same unread thread keeps the first (the root's count already holds the first reply).
  const second = threadWithReply(fresh, { ...root, replies: 51 }, reply(100, { root: '1' }))
  expect(second).toMatchObject({ page: 0, hasMore: true, total: 52 })
  expect(ids(second)).toEqual(['11', '12', '13', '99', '100'])
  // Only the preview there was, plus the first reply: still nothing more to read.
  const small = reply(2, { replies: 1, preview: [reply(21)] })
  expect(threadWithReply(threadWithReply(undefined, small, created), { ...small, replies: 2 }, reply(100)).hasMore).toBe(false)
})

test('the user\'s own replies stay shown while the pages are read from the oldest, once each', () => {
  const root = reply(1, { replies: 25, preview: [reply(11)] }), created = reply(99, { root: '1' })
  // Replied under an unread thread, then 更多回复: the first page replaces the preview, the reply stays at the end.
  const replied = threadWithReply(undefined, root, created)
  const first = threadWithPage(replied, 1, { items: [reply(11), reply(12)], total: 26, page: 1, hasMore: true }, root.replies)
  expect(ids(first)).toEqual(['11', '12', '99'])
  expect(first).toMatchObject({ page: 1, hasMore: true, total: 26 })
  // The page that holds it puts it in its place, shown once.
  const last = threadWithPage(first, 2, { items: [reply(13), reply(99), reply(14)], total: 26, page: 2, hasMore: false }, root.replies)
  expect(ids(last)).toEqual(['11', '12', '13', '99', '14'])
  // Collapsed and opened again from the first page: still there.
  expect(ids(threadWithPage({ ...last, open: false }, 1, { items: [reply(11), reply(12)], total: 26, page: 1, hasMore: true }, root.replies))).toEqual(['11', '12', '99'])
  // Without replies of the user's own a page is just what came.
  expect(ids(threadWithPage(undefined, 1, { items: [reply(11)], total: 0, page: 1, hasMore: false }, 4))).toEqual(['11'])
  expect(threadWithPage(undefined, 1, { items: [], total: 0, page: 1, hasMore: false }, 4).total).toBe(4)
})

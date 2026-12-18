import { expect, test } from 'bun:test'
import { createFavoriteLookups, LOOKUP_RETRY_MS, mergeDirectoryStatuses } from '../src/renderer/src/favoriteLookups'

// The favorites page's single-room lookups (LiveDirectory.tsx), kept outside the mounted list: closing and opening the
// 直播列表 again, or opening its second copy in the focus navigation, must not ask for the same rooms again.
const none = new Set<number>()
const ids = [1, 2, 3]

test('an avatar found once is not looked up again when the list is opened again within ten minutes', () => {
  const lookups = createFavoriteLookups()
  const read = new Set(ids)
  const first = lookups.plan({ ids, read, failed: none, hasFace: () => false, forced: false, now: 0 })
  expect(first).toEqual({ single: [1, 2, 3], reuse: [] })
  for (const roomId of first.single) lookups.started(roomId, 0)
  // Opened again in another copy while those are on their way: nothing is asked twice.
  expect(lookups.plan({ ids, read, failed: none, hasFace: () => false, forced: false, now: 10 }).single).toEqual([])
  lookups.finished(1, { liveStatus: 1, anchorFace: 'https://i0.hdslb.com/a.jpg' })
  lookups.finished(2, { liveStatus: 0 })
  lookups.finished(3)
  // Closed and opened again: the avatar shows at once and nobody is looked up (2 has none, 3 failed: ten minutes).
  expect(lookups.faces()).toEqual({ 1: { anchorFace: 'https://i0.hdslb.com/a.jpg' } })
  expect(lookups.plan({ ids, read, failed: none, hasFace: () => false, forced: false, now: 60_000 }).single).toEqual([])
  // After ten minutes, only the rooms still without an avatar; 刷新 asks for them at once.
  expect(lookups.plan({ ids, read, failed: none, hasFace: () => false, forced: false, now: LOOKUP_RETRY_MS }).single).toEqual([2, 3])
  expect(lookups.plan({ ids, read, failed: none, hasFace: () => false, forced: true, now: 60_000 }).single).toEqual([2, 3])
  // An avatar the 开播提醒 already knows needs no lookup at all.
  expect(lookups.plan({ ids, read, failed: none, hasFace: () => true, forced: true, now: LOOKUP_RETRY_MS }).single).toEqual([])
})

test('a room the batch did not answer shows its last answer until ten minutes have passed', () => {
  const lookups = createFavoriteLookups()
  const read = new Set([1]), failed = new Set([3])
  // 3 was in a failed batch: not asked for one by one.
  expect(lookups.plan({ ids, read, failed, hasFace: () => true, forced: false, now: 0 })).toEqual({ single: [2], reuse: [] })
  lookups.started(2, 0)
  lookups.finished(2, { liveStatus: 2, title: '轮播' })
  // Until 2026-12-17 it was looked up again on every 60-second refresh.
  expect(lookups.plan({ ids, read, failed, hasFace: () => true, forced: false, now: 60_000 }))
    .toEqual({ single: [], reuse: [{ roomId: 2, status: { liveStatus: 2, title: '轮播' }, at: 0 }] })
  expect(lookups.plan({ ids, read, failed, hasFace: () => true, forced: false, now: LOOKUP_RETRY_MS }).single).toEqual([2])
  // A failed lookup is shown as failed meanwhile, and keeps the avatar found before.
  lookups.started(2, LOOKUP_RETRY_MS)
  lookups.finished(2, { liveStatus: 1, anchorFace: 'https://i0.hdslb.com/b.jpg' })
  lookups.started(2, 2 * LOOKUP_RETRY_MS)
  lookups.finished(2)
  expect(lookups.plan({ ids, read, failed, hasFace: () => true, forced: false, now: 2 * LOOKUP_RETRY_MS + 1 }).reuse)
    .toEqual([{ roomId: 2, status: undefined, at: 2 * LOOKUP_RETRY_MS }])
  expect(lookups.faces()).toEqual({ 2: { anchorFace: 'https://i0.hdslb.com/b.jpg' } })
})

test('a failed read keeps what the card showed: title, state and avatar', () => {
  const shown = { 1: { liveStatus: 1 as const, title: '晚间杂谈', anchorFace: 'https://i0.hdslb.com/a.jpg' }, 2: { liveStatus: 0 as const, title: '' } }
  // 1 failed (a network drop, -352), 2 answered, 3 failed on the first read: nothing to show for it yet.
  const next = mergeDirectoryStatuses(shown, [[1, undefined], [2, { liveStatus: 1, title: '开了' }], [3, undefined]])
  expect(next[1]).toEqual(shown[1])
  expect(next[2]).toEqual({ liveStatus: 1, title: '开了' })
  expect(next[3]).toBeUndefined()
  // An answer without an avatar (the batch read) keeps the one known.
  expect(mergeDirectoryStatuses(shown, [[1, { liveStatus: 0, title: '下播了' }]])[1]).toEqual({ liveStatus: 0, title: '下播了', anchorFace: 'https://i0.hdslb.com/a.jpg' })
})

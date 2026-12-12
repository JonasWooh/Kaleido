import { expect, test } from 'bun:test'
import { DynamicsPush } from '../src/main/dynamics-push'
import type { DynamicsState } from '../src/shared/dynamics'

test('closed drawer sends one unread change, open drawer receives every card update', () => {
  const authors = Array.from({ length: 100 }, (_, i) => ({ roomId: i + 1, uid: i + 1, name: 'author', muted: false, unread: 3 }))
  const items = Array.from({ length: 300 }, (_, i) => ({ id: String(i + 1), uid: i % 100 + 1, name: 'author', publishedAt: i, kind: 'word' as const, text: 'x'.repeat(550), images: [], url: 'https://t.bilibili.com/' + i }))
  const state: DynamicsState = { status: 'ok', authors, items, resolving: 0, unread: 300, authorRead: {}, hasMore: false, full: true }
  const updates = [state, { ...state, checking: true }, { ...state, checkedAt: 100 }]
  const push = new DynamicsPush()
  const closed = updates.map(s => push.payload(s)).filter(p => p !== undefined)
  expect(closed).toEqual([300])
  push.open = true
  expect(updates.map(s => push.payload(s))).toEqual(updates)
  push.open = false
  expect(push.payload({ ...state, items: [], unread: 0 })).toBe(0)
  console.info('synthetic dynamics JSON bytes (3 publishes):', updates.map(s => Buffer.byteLength(JSON.stringify(s))), closed.map(n => Buffer.byteLength(JSON.stringify(n))))
})

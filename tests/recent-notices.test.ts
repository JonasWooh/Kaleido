import { expect, test } from 'bun:test'
import { RecentNotices } from '../src/main/recent-notices'
import type { DynamicItem } from '../src/shared/dynamics'
import { RECENT_NOTICE_LIMIT, type LiveStartedNotice } from '../src/shared/live'

const start: LiveStartedNotice = { roomId: 456, name: '常看', title: '第一场', liveStatus: 1, anchorName: '主播', updatedAt: 1 }
const item = (id: number): DynamicItem => ({ id: String(id), name: '昵称', kind: 'word', uid: 11, text: '开播\n安排', images: [], publishedAt: 3, url: '' })

test('the original reminder stays ended after a quick restart, and closing a room is not going offline', () => {
  const recent = new RecentNotices()
  recent.started(start)
  expect(recent.list(true, () => false)[0]).toMatchObject({ status: 'unknown' })
  expect(recent.list(true, () => true)[0]).toMatchObject({ status: 'live', title: '第一场' })
  recent.ended(456)
  expect(recent.list(true, () => true)[0]).toMatchObject({ status: 'ended' })
  recent.started({ ...start, updatedAt: 2, title: '第二场' })
  const list = recent.list(true, () => true)
  expect(list).toMatchObject([{ title: '第二场', status: 'live' }, { title: '第一场', status: 'ended' }])
  recent.ended(456)
  expect(list[0]).toMatchObject({ status: 'live' })
  expect(recent.list(true, () => true)[0]).toMatchObject({ status: 'ended' })
})

test('the session holds only lightweight summaries, keeps delivery order and drops private entries on account change', () => {
  const recent = new RecentNotices()
  recent.started(start)
  recent.dynamics([item(2), item(1)], true, 7)
  expect(recent.list(true, () => true)).toMatchObject([{ id: '2', summary: true, at: 7 }, { id: '1', title: '开播 安排' }, { roomId: 456 }])
  expect(recent.list(false, () => true)).toHaveLength(1)
  recent.accountChanged()
  expect(recent.list(true, () => true)).toHaveLength(1)
  recent.dynamics(Array.from({ length: 400 }, (_, i) => ({ ...item(400 - i), text: '长'.repeat(1000) })), false, 8)
  const list = recent.list(true, () => true)
  expect(list).toHaveLength(RECENT_NOTICE_LIMIT)
  expect(new Set(list.map(entry => entry.key)).size).toBe(RECENT_NOTICE_LIMIT)
  expect(list[0]).toMatchObject({ id: '400' })
  expect(list[0].title).toHaveLength(161)
  expect(list[0]).not.toHaveProperty('images')
  expect(new RecentNotices().list(true, () => true)).toHaveLength(0)
})

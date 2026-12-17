import { expect, test } from 'bun:test'
import type { ChatEvent } from '../src/shared/types'
import { eventText } from '../src/renderer/src/messageText'

const gift = (num: number): ChatEvent => ({ kind: 'gift', id: 'g1', roomId: 1, ts: 0, uid: 7, uname: '观众', action: '投喂', giftName: '小心心', num, coinType: 'silver', totalCoin: 0 })

test('「复制内容」 of a gift combo row copies the count the row shows, not the first send\'s', () => {
  // The row is the combo's first send (×1) showing its running total (×50).
  expect(eventText(gift(1), 50)).toBe('小心心 ×50')
  expect(eventText(gift(3))).toBe('小心心 ×3')
  expect(eventText({ kind: 'danmaku', id: 'd', roomId: 1, ts: 0, uid: 7, uname: '观众', text: '你好', guardLevel: 0, isAdmin: false })).toBe('你好')
  expect(eventText({ kind: 'system', id: 's', roomId: 1, ts: 0, text: '系统消息' })).toBe('系统消息')
  expect(eventText({ kind: 'guard', id: 'gd', roomId: 1, ts: 0, uid: 7, uname: '观众', guardLevel: 3, num: 1, unit: '月', price: 198000 })).toBe('')
})

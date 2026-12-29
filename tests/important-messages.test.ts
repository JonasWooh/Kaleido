import { expect, test } from 'bun:test'
import { Highlight, displayFilter, highlightMatcher, normalizeDisplay } from '../src/shared/display'
import type { ChatEvent, DanmakuEvent } from '../src/shared/types'
import { createHighlightAlerter } from '../src/renderer/src/highlightAlerts'
import { ImportantMessages, nearbyMessages } from '../src/renderer/src/importantMessages'
import { mergeSuperChats } from '../src/renderer/src/superChats'

const uid = 7, name = '观众A'
const say = (n: number, text = '观众a', author = 8): DanmakuEvent => ({
  kind: 'danmaku', roomId: 456, ts: 120000, id: String(n), text, uid: author, uname: '阿星', isAdmin: false, guardLevel: 0
})
const inRoom = (events: ChatEvent[], received = events.length) => ({ events, received, superChats: mergeSuperChats([], events) })
const all = () => true
const rules = normalizeDisplay({ highlightUsers: [{ uid: 8, name: '阿星' }], highlightKeywords: ['观众A', 'a.b'],
  blockedUsers: [{ uid: 9, name: '不看' }], blockedKeywords: ['忽略'] })

test('important lines share the rule set, even for overlapping matches, without enabling notices', () => {
  const matcher = highlightMatcher(rules, name)
  expect(matcher.reasons(say(1))).toBe(Highlight.user | Highlight.mention | Highlight.keyword)
  expect(matcher.reasons(say(2, 'aXb', 26))).toBe(0)
  expect(matcher.reasons(say(3, 'A.B', 26))).toBe(Highlight.keyword)
  const index = new ImportantMessages()
  const read = createHighlightAlerter(rules, { uid, name }, () => 120000, undefined, (e, why) => index.remember(e, why, '测试'))
  const events = [say(1), say(2), say(3, name, uid), say(4, name, 9), { ...say(5), recent: true as const }, say(6, '忽略')]
  expect(read({ roomId: 456, events }, () => { throw Error('no notice should inspect the layout') })).toBeUndefined()
  const hits = index.list([inRoom(events)], all)
  expect(hits.map(h => h.key)).toEqual([2, 1])
  expect(hits[0].reasons).toBe(7)
  expect(JSON.stringify(hits)).not.toContain('观众')
})

test('visible columns and the half-minute toast limit never coalesce the inbox', () => {
  const index = new ImportantMessages()
  const read = createHighlightAlerter({ ...rules, highlightAlerts: true }, { uid, name }, () => 120000, undefined,
    (e, why) => index.remember(e, why, '测试'))
  let checks = 0
  const events = Array.from({ length: 1000 }, (_, i) => say(i))
  for (let i = 0; i < 10; i++) {
    const result = read({ roomId: 456, events: events.slice(i * 100, i * 100 + 100) }, () => { checks++; return i === 0 })
    expect(result).toBe(i === 1 ? events[100] : undefined)
  }
  expect(checks).toBe(2)
  const hits = index.list([inRoom(events)], all)
  expect(hits).toHaveLength(1000)
  expect(index.line(inRoom(events.slice(970), 1000), hits[2])).toBe(events[997])
  expect(index.line(inRoom(events.slice(970), 1000), hits[30])).toBeUndefined()
  expect(index.line(inRoom(events.map(e => ({ ...e }))), hits[2])).toBeUndefined()
  expect(index.list([], all)).toHaveLength(300)
  expect(index.list([], all).every(h => index.line(undefined, h) === undefined)).toBe(true)
})

test('retracted SC and newly blocked lines stay out of context, including in a trimmed window', () => {
  const events: ChatEvent[] = [say(1), { ...say(2), kind: 'superchat', price: 30 }, say(3), say(4), say(5, '忽略'),
    say(6, '好', 9), say(7), { id: 'del', roomId: 456, kind: 'superchat-delete', ids: ['2'], ts: 120001 }]
  const room = inRoom(events, 10000)
  const index = new ImportantMessages()
  for (const e of events) if (e.kind === 'superchat' || e.kind === 'danmaku') index.remember(e, Highlight.mention, '测试')
  const matches = displayFilter(rules).event
  const hits = index.list([room], matches)
  expect(hits.map(h => h.key)).toEqual([7, 4, 3, 1])
  expect(nearbyMessages(room, hits[1], matches).map(e => e.id)).toEqual(['1', '3', '4', '7'])
})

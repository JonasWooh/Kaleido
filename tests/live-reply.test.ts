import { expect, test } from 'bun:test'
import type { DanmakuEvent, RoomInfo } from '../src/shared/types'
import { RoomReplies } from '../src/main/room-replies'
import { beginReply, cancelReply, discardReplies, editDraft, readDraft, readReply, submitDraft, touchDraft } from '../src/renderer/src/drafts'
import { isEcho } from '../src/renderer/src/sendEcho'
import { DEFAULT_DISPLAY, Highlight, highlightMatcher } from '../src/shared/display'

const roomId = 12345, accountUid = 101, uid = 102
const info = { roomId, anchorUid: 555, danmakuReply: true } as RoomInfo
const target = { roomId, accountUid, uid, id: 'dm-9876543210' }
const line: DanmakuEvent = { ...target, kind: 'danmaku', uname: '小白', ts: 100, canReply: true, guardLevel: 0, isAdmin: false, text: '你好' }

test('only observed ids of the same room and user survive rotation, shrink, growth and close', () => {
  const store = new RoomReplies()
  store.open(roomId)
  const check = (id: string) => store.check(info, { ...target, id })
  const feed = (ids: string[], limit: number) => store.observe({ roomId, events: ids.map(id => ({ ...line, id })) }, limit)
  store.observe({ roomId, events: [{ ...line, canReply: undefined }, { ...line, roomId: 404 }] }, 2)
  expect(() => check(line.id)).toThrow()
  feed([line.id, 'a', line.id], 2)
  check(line.id)
  for (const room of [undefined, { ...info, anchorUid: uid }, { ...info, danmakuReply: false }, { ...info, roomId: 303 }])
    expect(() => store.check(room, target)).toThrow()
  expect(() => store.check(info, { ...target, uid: uid + 1 })).toThrow()
  feed(['b'], 2)
  expect(() => check(line.id)).toThrow()
  store.resize(roomId, 3)
  feed(['c', 'd'], 3)
  expect(() => check('a')).toThrow()
  check('b')
  store.resize(roomId, 1)
  expect(() => check('c')).toThrow()
  check('d')
  store.close(roomId)
  expect(() => check('d')).toThrow()
})

test('the final batch drained on leave cannot register targets in a subsequent opening', () => {
  const replies = new RoomReplies()
  replies.open(roomId)
  replies.close(roomId)
  replies.observe({ roomId, events: [line] }, 100)
  replies.resize(roomId, 100)
  replies.open(roomId)
  expect(() => replies.check(info, target)).toThrow('已过期')
  replies.observe({ roomId, events: [line] }, 100)
  replies.open(roomId) // Another view of the same open room keeps its targets.
  replies.check(info, target)
})

test('the ordinary draft is suspended during a reply and restored on cancel or submission, including during ↑ recall', () => {
  const state = () => [readDraft(accountUid, roomId), readReply(accountUid, roomId)?.target.uid]
  const send = () => submitDraft(accountUid, roomId, '答复', readReply(accountUid, roomId))!
  editDraft(accountUid, roomId, '回看过去发送的内容', '原草稿')
  beginReply(target, '小白')
  expect(state()).toEqual(['', uid])
  editDraft(accountUid, roomId, '答复')
  expect(beginReply({ ...target, id: 'dm-11111111', uid: 103 }, '小白')).toBeFalse()
  expect(submitDraft(accountUid, roomId, '答复', undefined)).toBeUndefined()
  const restore = send()
  expect(state()).toEqual(['原草稿', undefined])
  restore()
  expect(state()).toEqual(['答复', uid])
  const late = send()
  touchDraft(accountUid, roomId)
  late()
  expect(state()).toEqual(['原草稿', undefined])
  beginReply(target, '小白')
  cancelReply(accountUid, roomId)
  expect(state()).toEqual(['原草稿', undefined])
  beginReply(target, '小白')
  discardReplies(100)
  expect(state()).toEqual(['', uid])
  editDraft(accountUid, roomId, '答复')
  const failed = send()
  discardReplies()
  failed()
  expect(state()).toEqual(['原草稿', undefined])
})

test('a structured recipient can be mentioned without their name in the text and is part of echo identity', () => {
  const reply = { ...line, replyTo: { uid: accountUid, name: '一' } }
  const matcher = highlightMatcher({ ...DEFAULT_DISPLAY, highlightMentions: true }, '一', accountUid)
  expect(matcher.reasons(reply)).toBe(Highlight.mention)
  expect(matcher.reasons(line)).toBe(0)
  expect(isEcho(reply, uid, { text: line.text })).toBeFalse()
  expect(isEcho(reply, uid, { text: line.text, replyUid: 987 })).toBeFalse()
  expect(isEcho(reply, uid, { text: line.text, replyUid: accountUid })).toBe('own')
})

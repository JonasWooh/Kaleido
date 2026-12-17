import { describe, expect, test } from 'bun:test'
import type { SuperChatEvent } from '../src/shared/types'
import { parseCommand, parseSuperChat } from '../src/main/bili/parse'
import { deletedSuperChatIds, mergeSuperChats, splitSuperChats, superChatEndsAt, superChatRemaining, superChatStartsAt } from '../src/renderer/src/superChats'

const T0 = 1_792_000_000_000
const sc = (id: number, price: number, ts: number, extra: Partial<SuperChatEvent> = {}): SuperChatEvent =>
  ({ kind: 'superchat', id: `sc-${id}`, roomId: 1, ts, uid: id, uname: `u${id}`, text: 'hi', price, seconds: 60, ...extra })

describe('SC parsing for the pinned board', () => {
  test('end time comes from end_time, else start/send time + duration', () => {
    const live = parseSuperChat(1, { id: 7, price: 30, time: 60, start_time: 1_792_000_000, end_time: 1_792_000_060 }, T0 + 500)
    expect(live).toMatchObject({ id: 'sc-7', ts: T0 + 500, seconds: 60, endsAt: 1_792_000_060_000 })
    // Room info items have no send_time; start_time becomes the timestamp.
    expect(parseSuperChat(1, { id: 8, price: 50, time: 120, start_time: 1_792_000_000 })).toMatchObject({ ts: T0, endsAt: T0 + 120_000 })
  })

  test('an SC already pinned when the room opens shows the share of its whole duration left, not a full bar', () => {
    // As the room info lists it: `time` is the seconds left at the server's `ts`, end − start the whole duration.
    const opened = parseSuperChat(1, { id: 9, price: 500, time: 482, start_time: 1_792_000_000, end_time: 1_792_001_800, ts: 1_792_001_318 })
    expect(opened).toMatchObject({ ts: T0, seconds: 1800, endsAt: T0 + 1_800_000 })
    expect(superChatStartsAt(opened)).toBe(T0)
    expect(superChatRemaining(opened, T0 + 1_318_000)).toBeCloseTo(482 / 1800, 5)
    // Without end_time, `time` counts from `ts`, the moment the list was answered.
    expect(parseSuperChat(1, { id: 10, price: 500, time: 482, start_time: 1_792_000_000, ts: 1_792_001_318 }).endsAt).toBe(T0 + 1_800_000)
  })

  test('SUPER_CHAT_MESSAGE_DELETE becomes a deletion event with matching ids', () => {
    expect(parseCommand(1, { cmd: 'SUPER_CHAT_MESSAGE_DELETE', data: { ids: [7, 'x', 9] } }).event)
      .toMatchObject({ kind: 'superchat-delete', ids: ['sc-7', 'sc-9'] })
    expect(parseCommand(1, { cmd: 'SUPER_CHAT_MESSAGE_DELETE', data: { ids: [] } }).event).toBeUndefined()
  })
})

describe('SC board', () => {
  test('a deleted SC is known to the message list too, so its card there is marked like on the board', () => {
    const list = mergeSuperChats([], [sc(1, 30, T0), sc(2, 50, T0 + 1)])
    // Nothing deleted: one shared empty set, so the list does not look again.
    expect(deletedSuperChatIds(list).size).toBe(0)
    expect(deletedSuperChatIds(list)).toBe(deletedSuperChatIds([]))
    const after = mergeSuperChats(list, [{ kind: 'superchat-delete', id: 'd', roomId: 1, ts: T0 + 2, ids: ['sc-2'] }])
    expect([...deletedSuperChatIds(after)]).toEqual(['sc-2'])
  })

  test('larger amounts first, then newer first', () => {
    const list = mergeSuperChats([], [sc(1, 30, T0), sc(2, 100, T0 + 1), sc(3, 30, T0 + 2), sc(4, 100, T0 + 3)])
    expect(splitSuperChats(list, T0 + 10).active.map((p) => p.event.id)).toEqual(['sc-4', 'sc-2', 'sc-3', 'sc-1'])
  })

  test('expired SCs move to history instead of disappearing; duplicates are ignored', () => {
    let list = mergeSuperChats([], [sc(1, 30, T0), sc(2, 50, T0, { seconds: 120 })])
    list = mergeSuperChats(list, [sc(1, 30, T0)]) // logged-in users receive a second copy
    expect(list).toHaveLength(2)
    const { active, history } = splitSuperChats(list, T0 + 61_000)
    expect(active.map((p) => p.event.id)).toEqual(['sc-2'])
    expect(history.map((p) => p.event.id)).toEqual(['sc-1'])
    expect(splitSuperChats(list, T0 + 121_000).active).toHaveLength(0)
  })

  test('a collapsed board can defer history sorting while active SC priority and the original array stay intact', () => {
    const list = mergeSuperChats([], [sc(1, 30, T0), sc(2, 500, T0), sc(3, 50, T0, { seconds: 600 }), sc(4, 100, T0, { seconds: 600 })])
    const before = list.map(item => item.event.id)
    const deferred = splitSuperChats(list, T0 + 61_000, { sortHistory: false })
    expect(deferred.history.map(item => item.event.id)).toEqual(['sc-1', 'sc-2'])
    expect(deferred.active.map(item => item.event.id)).toEqual(['sc-4', 'sc-3'])
    expect(splitSuperChats(list, T0 + 61_000).history.map(item => item.event.id)).toEqual(['sc-2', 'sc-1'])
    expect(list.map(item => item.event.id)).toEqual(before)
  })

  test('deleted SCs leave the pinned list at once and are marked in history', () => {
    let list = mergeSuperChats([], [sc(1, 30, T0), sc(2, 30, T0 + 1)])
    list = mergeSuperChats(list, [{ kind: 'superchat-delete', id: 'd', roomId: 1, ts: T0 + 2, ids: ['sc-1'] }])
    const { active, history } = splitSuperChats(list, T0 + 5)
    expect(active.map((p) => p.event.id)).toEqual(['sc-2'])
    expect(history).toEqual([expect.objectContaining({ deleted: true, event: expect.objectContaining({ id: 'sc-1' }) })])
  })

  test('missing duration falls back to the price tier', () => {
    expect(superChatEndsAt(sc(1, 30, T0, { seconds: undefined }))).toBe(T0 + 60_000)
    expect(superChatEndsAt(sc(1, 100, T0, { seconds: undefined }))).toBe(T0 + 300_000)
    expect(superChatEndsAt(sc(1, 30, T0, { endsAt: T0 + 5 }))).toBe(T0 + 5)
  })
})

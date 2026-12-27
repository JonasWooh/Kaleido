import { expect, mock, test } from 'bun:test'
import type { RoomInfo, SuperChatEvent } from '../src/shared/types'
import type { RoomView } from '../src/renderer/src/useRooms'
import { fillRoomView, lacksPinned, refreshedRoomInfo, RoomFiller } from '../src/renderer/src/roomFill'

// useRooms.ts reaches these through the page's alias, which the test runner does not know: the same modules, by path.
for (const name of ['layouts', 'roomInput', 'giftDisplay', 'messageMemory']) mock.module(`@shared/${name}`, () => require(`../src/shared/${name}`))
const { roomsReducer } = await import('../src/renderer/src/useRooms')

const sc = (id: string): SuperChatEvent => ({ kind: 'superchat', id, roomId: 456, ts: Date.now(), uid: 1, uname: 'A', text: 'hi', price: 30, seconds: 60 } as SuperChatEvent)
const fallback: RoomInfo = { roomId: 456, shortId: 0, anchorUid: 789, anchorName: '', title: '', titleUnavailable: true, liveStatus: 1 }
const full: RoomInfo = { roomId: 456, shortId: 0, anchorUid: 789, anchorName: '主播', anchorFace: 'https://example.invalid/a.png', title: '读到的标题',
  liveStatus: 0, superChats: [sc('sc-1')], superChatCapability: 'enabled', areaId: 3, parentAreaId: 9 }
const view = (info: RoomInfo, superChats = [] as RoomView['superChats']): RoomView =>
  ({ info, status: { roomId: info.roomId, state: 'connected', liveStatus: info.liveStatus }, events: [], superChats, received: 0, limit: 100 })

test('a fallback lookup lacks its pinned SCs, a full lookup can return an empty list', () => {
  expect(lacksPinned(fallback)).toBe(true)
  expect(lacksPinned({ ...fallback, superChats: [] })).toBe(false)
})

test('a later read adds the pinned SCs and the missing details, never the live state or a title already known', () => {
  const room = view(fallback)
  const filled = fillRoomView(room, full)
  expect(filled.superChats.map(item => item.event.id)).toEqual(['sc-1'])
  expect(filled.info).toMatchObject({ anchorName: '主播', anchorFace: full.anchorFace, title: '读到的标题', titleUnavailable: false,
    superChatCapability: 'enabled', areaId: 3, parentAreaId: 9, liveStatus: 1 })
  expect(filled.status).toBe(room.status)
  // A title pushed meanwhile stays; a name already shown stays.
  const pushed = fillRoomView(view({ ...fallback, title: '推送的标题', titleUnavailable: false, anchorName: '已知' }), full)
  expect(pushed.info).toMatchObject({ title: '推送的标题', anchorName: '已知' })
  // Nothing new: the same object, so nothing renders again.
  expect(fillRoomView(filled, full)).toBe(filled)
  expect(fillRoomView(room, { ...full, roomId: 1 })).toBe(room)
})

test('a 刷新 read through the fallback keeps the name and avatar shown; a full one replaces them', () => {
  const { superChats: _, ...read } = full
  const shown = { ...read, title: '旧标题', liveStatus: 1 as const }
  // Under risk control: room_init, and the batch lookup refused too.
  expect(refreshedRoomInfo(shown, { ...fallback, title: '旧标题', titleUnavailable: false })).toMatchObject({ anchorName: '主播', anchorFace: full.anchorFace,
    superChatCapability: 'enabled', areaId: 3, title: '旧标题', liveStatus: 1 })
  // A full read without an avatar does not blank one either; a new name replaces the old one.
  expect(refreshedRoomInfo(shown, { ...read, anchorName: '改名', anchorFace: undefined, liveStatus: 0 })).toMatchObject({ anchorName: '改名', anchorFace: full.anchorFace, liveStatus: 0 })
  // Nothing known yet: the fallback's empty name stays empty, and no avatar key appears.
  expect(refreshedRoomInfo(fallback, fallback)).toEqual(fallback)
})

test('a column\'s 刷新 goes through that rule: the name and avatar stay, the live state and title are the read\'s', () => {
  // useRooms' own call (the reducer's `refresh`), which a copy of the fresh read in place of refreshedRoomInfo passed.
  const { superChats: _, ...read } = full
  const shown = view({ ...read, title: '旧标题', liveStatus: 1 }), other = view({ ...read, roomId: 457 })
  const [after, untouched] = roomsReducer([shown, other], { type: 'refresh', info: { ...fallback, title: '新标题', titleUnavailable: false, liveStatus: 0, superChats: [sc('sc-2')] } } as never)
  expect(after.info).toMatchObject({ anchorName: '主播', anchorFace: full.anchorFace, superChatCapability: 'enabled', title: '新标题', liveStatus: 0 })
  expect(after.status).toMatchObject({ liveStatus: 0, title: '新标题' })
  expect(after.superChats.map(item => item.event.id)).toEqual(['sc-2'])
  expect(untouched).toBe(other)
})

function harness(online?: () => boolean) {
  const timers = new Map<number, () => void>(), reads: number[] = [], applied: RoomInfo[] = []
  let next = 0
  const answers: { roomId: number; resolve: (info: RoomInfo) => void; reject: (error: Error) => void }[] = []
  const filler = new RoomFiller({
    online,
    read: roomId => { reads.push(roomId); return new Promise((resolve, reject) => answers.push({ roomId, resolve, reject })) },
    apply: info => applied.push(info),
    delay: () => 30_000,
    setTimer: run => { const id = ++next; timers.set(id, run); return id as unknown as ReturnType<typeof setTimeout> },
    clearTimer: timer => { timers.delete(timer as unknown as number) },
  })
  const fire = () => { const due = [...timers.values()]; timers.clear(); for (const run of due) run() }
  return { filler, timers, reads, applied, answers, fire }
}

test('a reclaimed room waits for a network and retries only a failed correction, including an online event mid-read', async () => {
  let connected = false
  const { filler, timers, reads, applied, answers } = harness(() => connected)
  const info = { ...fallback, resumed: true as const }
  filler.sync([info])
  expect([timers.size, reads.length]).toEqual([0, 0])
  connected = true; filler.online()
  filler.online(); filler.online()
  expect(reads).toEqual([456])
  answers[0].reject(new Error('was offline')); await Promise.resolve()
  expect(reads).toEqual([456, 456])
  answers[1].reject(new Error('still offline')); await Promise.resolve()
  filler.sync([info])
  expect(reads).toHaveLength(2)
  filler.online(); filler.online()
  answers[2].resolve(full); await Promise.resolve()
  filler.online()
  expect(reads).toHaveLength(3)
  expect(applied).toEqual([full])
  filler.dispose()
})

test('a restore corrects at most three rooms at once and skips closed rooms, including a queued one', async () => {
  const { filler, reads, applied, answers } = harness()
  const rooms = [1, 2, 3, 4, 5].map(roomId => ({ ...fallback, roomId, resumed: true as const }))
  filler.sync(rooms)
  expect(reads).toEqual([1, 2, 3])
  filler.sync([rooms[1], rooms[2], rooms[4]])
  answers[0].resolve({ ...full, roomId: 1 }); await Promise.resolve()
  expect(applied).toEqual([])
  expect(reads).toEqual([1, 2, 3, 5])
  filler.dispose()
})

test('one read per opening, only for rooms that lack them; closing before or during the read drops it', async () => {
  const { filler, timers, reads, applied, answers, fire } = harness()
  // Late start: a full room never reads; a fallback room added later does.
  filler.sync([{ ...full, roomId: 1 }])
  expect(timers.size).toBe(0)
  filler.sync([{ ...full, roomId: 1 }, fallback])
  expect(timers.size).toBe(1)
  // Status changes re-sync the same rooms: still one timer.
  filler.sync([{ ...full, roomId: 1 }, { ...fallback, title: '新' }])
  expect(timers.size).toBe(1)
  fire()
  expect(reads).toEqual([456])
  answers[0].resolve(full); await Promise.resolve(); await Promise.resolve()
  expect(applied).toEqual([full])
  // Done: further syncs do not read again while it stays open.
  filler.sync([fallback]); fire()
  expect(reads).toEqual([456])

  // Stopped midway: closed before its timer, nothing is read.
  filler.sync([])
  filler.sync([{ ...fallback, roomId: 7 }])
  filler.sync([])
  expect(timers.size).toBe(0)
  // Closed while the read runs: the answer is dropped, even if the room is opened again meanwhile.
  filler.sync([{ ...fallback, roomId: 8 }]); fire()
  filler.sync([])
  filler.sync([{ ...fallback, roomId: 8 }])
  answers.at(-1)!.resolve({ ...full, roomId: 8 }); await Promise.resolve(); await Promise.resolve()
  expect(applied).toHaveLength(1)
  // Restart: opened again, it gets a read of its own; a failed read changes nothing.
  fire()
  expect(reads).toEqual([456, 8, 8])
  answers.at(-1)!.reject(new Error('offline')); await Promise.resolve(); await Promise.resolve()
  expect(applied).toHaveLength(1)
  // The window goes away: no timer is left behind.
  filler.sync([{ ...fallback, roomId: 9 }])
  filler.dispose()
  expect(timers.size).toBe(0)
})

test('a 刷新 that read the pinned SCs drops the read still waiting or running, and the room is not read again while open', async () => {
  const { filler, timers, reads, applied, answers, fire } = harness()
  // Waiting: the timer goes.
  filler.sync([fallback])
  filler.done(456)
  expect(timers.size).toBe(0)
  filler.sync([{ ...fallback, title: '新' }]); fire()
  expect(reads).toEqual([])
  // Running: its answer is dropped.
  filler.sync([{ ...fallback, roomId: 8 }]); fire()
  filler.done(8)
  answers.at(-1)!.resolve({ ...full, roomId: 8 }); await Promise.resolve(); await Promise.resolve()
  expect(applied).toEqual([])
  // Closed and opened again later: a new opening reads as usual.
  filler.sync([]); filler.sync([fallback])
  expect(timers.size).toBe(1)
  filler.dispose()
})

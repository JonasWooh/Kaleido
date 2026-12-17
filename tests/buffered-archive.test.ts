import { expect, test } from 'bun:test'
import { ArchiveOverflowError, BufferedArchive, MAX_PENDING, type AsyncArchive } from '../src/main/buffered-archive'
import { prependHistory, MAX_READING_EVENTS } from '../src/renderer/src/chatWindow'
import type { ChatEvent, RoomEventBatch } from '../src/shared/types'
const event = (i: number, roomId = 1): ChatEvent => ({ kind: 'system', id: `e${i}`, ts: i, roomId, text: 'test' })
const batch = (start: number, count: number, roomId = 1): RoomEventBatch => ({ roomId, events: Array.from({ length: count }, (_, i) => event(start + i, roomId)) })
function fakeStore() {
  const calls: RoomEventBatch[][] = []
  const store: AsyncArchive = { append: async (batches) => { calls.push(batches) }, boundary: async () => 1,
    page: async () => ({ events: [], before: 1, hasMore: false }), clear: async () => {}, close: async () => {}, rooms: async()=>[], remember: async()=>{} }
  return { calls, store }
}

test('incoming 100ms UI batches do not write until the independent save clock; small batches coalesce', async () => {
  const { calls, store } = fakeStore()
  let tick = () => {}, interval = 0, cancelled = 0
  const buffer = new BufferedArchive(store, () => {}, (callback, ms) => { tick = callback; interval = ms; return () => { cancelled++ } })
  buffer.configure(30)
  for (let i = 0; i < 60; i++) buffer.enqueue([batch(i * 10, 10)])
  expect(calls).toHaveLength(0)
  expect(interval).toBe(30000)
  tick(); await buffer.sync()
  expect(calls).toHaveLength(2)
  expect(calls[0].reduce((n, b) => n + b.events.length, 0)).toBe(500)
  expect(calls.flat(2).flatMap((b) => b.events).map((e) => e.id)).toEqual(Array.from({ length: 600 }, (_, i) => `e${i}`))
  buffer.configure(120)
  expect(interval).toBe(120000)
  expect(cancelled).toBe(1)
  await buffer.close()
})

test('a failed write retains all uncommitted messages in order and can be retried', async () => {
  const { store } = fakeStore()
  let fail = true
  const written: string[] = []
  store.append = async (batches) => {
    if (fail) { fail = false; throw new Error('disk full') }
    written.push(...batches.flatMap((b) => b.events.map((e) => e.id)))
  }
  const buffer = new BufferedArchive(store)
  buffer.enqueue([batch(0, 1200)])
  await expect(buffer.flush()).rejects.toThrow('disk full')
  buffer.enqueue([batch(1200, 5)])
  await buffer.sync()
  expect(written).toEqual(Array.from({ length: 1205 }, (_, i) => `e${i}`))
  await buffer.close()
})

/** A room's switch: the setting changes when `finish` is called, as settings.update does once its file is written. */
async function switchRoom(from: boolean, to: boolean) {
  const { calls, store } = fakeStore()
  let release!: () => void, started!: () => void
  const disk = new Promise<void>(resolve => { release = resolve })
  const enteredUpdate = new Promise<void>(resolve => { started = resolve })
  const originalAppend = store.append
  store.append = async batches => { await disk; await originalAppend(batches) }
  const buffer = new BufferedArchive(store)
  let saving = from
  const choice = () => { const now = saving; return (roomId: number) => roomId !== 1 || now }
  buffer.enqueue([batch(1, 1), batch(11, 1, 2)], choice)
  let finish!: () => void
  const update = buffer.withRecordingPaused(1, async () => { started(); await new Promise<void>(resolve => { finish = resolve }); saving = to })
  buffer.enqueue([batch(2, 1), batch(12, 1, 2)], choice)
  release()
  await enteredUpdate
  buffer.enqueue([batch(3, 1), batch(13, 1, 2)], choice)
  finish()
  await update
  buffer.enqueue([batch(4, 1), batch(14, 1, 2)], choice)
  await buffer.close()
  const written = calls.flat()
  return (room: number) => written.filter(b => b.roomId === room).flatMap(b => b.events.map(e => e.id))
}

test('a recording switch flushes the affected room and other rooms keep recording during disk waits', async () => {
  const off = await switchRoom(true, false)
  expect(off(1)).toEqual(['e1'])
  expect(off(2)).toEqual(['e11', 'e12', 'e13', 'e14'])
})

test('what a room receives while its recording is switched on is saved, not lost', async () => {
  const on = await switchRoom(false, true)
  expect(on(1)).toEqual(['e2', 'e3', 'e4'])
  expect(on(2)).toEqual(['e11', 'e12', 'e13', 'e14'])
})

test('the all-rooms switch decides every room received meanwhile by the new choice; a failed switch keeps the old one', async () => {
  const { calls, store } = fakeStore()
  const buffer = new BufferedArchive(store)
  let saving = false
  const choice = () => { const now = saving; return () => now }
  let finish!: () => void
  const update = buffer.withRecordingPaused(undefined, async () => { await new Promise<void>(resolve => { finish = resolve }); saving = true })
  buffer.enqueue([batch(1, 1), batch(11, 1, 2)], choice)
  await new Promise(resolve => setTimeout(resolve, 0))
  finish(); await update
  const failed = buffer.withRecordingPaused(undefined, async () => { throw new Error('磁盘已满') })
  buffer.enqueue([batch(2, 1)], choice)
  await expect(failed).rejects.toThrow('磁盘已满')
  await buffer.close()
  expect(calls.flat().flatMap(b => b.events.map(e => e.id))).toEqual(['e1', 'e11', 'e2'])
})

test('clearing a room while its switch is under way discards what it received before the clear; closing hands on the rest', async () => {
  const { calls, store } = fakeStore()
  const buffer = new BufferedArchive(store)
  let finish!: () => void
  void buffer.withRecordingPaused(1, () => new Promise<void>(resolve => { finish = resolve }))
  await new Promise(resolve => setTimeout(resolve, 0))
  buffer.enqueue([batch(1, 1), batch(11, 1, 2)])
  await buffer.clear(1)
  buffer.enqueue([batch(2, 1)])
  // The switch never finished (closing while its settings are written): what the room received is still saved.
  await buffer.close()
  expect(calls.flat().flatMap(b => b.events.map(e => e.id))).toEqual(['e11', 'e2'])
  finish()
})

test('opening a room does not wait for other rooms\' waiting messages, and gives up on a busy store after a while', async () => {
  const { store } = fakeStore()
  let appends = 0
  store.append = () => { appends++; return new Promise<void>(() => {}) }
  store.boundary = async roomId => roomId * 100
  const buffer = new BufferedArchive(store)
  buffer.enqueue([batch(1, 5, 2)])
  expect(await buffer.boundary(1)).toBe(100)
  expect(appends).toBe(0)
  // A room with messages of its own still waiting has them saved first: here the store never answers.
  expect(await buffer.boundaryWithin(2, 20)).toBeUndefined()
  expect(appends).toBe(1)
  // Nothing waiting, but the store is busy (compacting): undefined after the wait.
  store.boundary = () => new Promise<number>(() => {})
  expect(await buffer.boundaryWithin(3, 20)).toBeUndefined()
  store.boundary = async () => { throw new Error('无法读取') }
  await expect(buffer.boundaryWithin(3, 1000)).rejects.toThrow('无法读取')
})

test('shutdown waits for in-flight writes and saves new arrivals; room clear removes queued messages too', async () => {
  const { calls, store } = fakeStore()
  let release = () => {}, closed = false
  const gate = new Promise<void>((resolve) => { release = resolve })
  store.append = async (batches) => { await gate; calls.push(batches) }
  store.close = async () => { closed = true }
  const buffer = new BufferedArchive(store)
  buffer.enqueue([batch(0, 5)])
  const first = buffer.flush()
  expect(buffer.flush()).toBe(first)
  buffer.enqueue([batch(5, 5), batch(50, 5, 2)])
  release(); await first
  await buffer.clear(2)
  await buffer.close()
  expect(closed).toBe(true)
  expect(calls.flat().flatMap((b) => b.events.map((e) => e.id))).toEqual(Array.from({ length: 10 }, (_, i) => `e${i}`))
})

test('clearing a room while its write fails does not bring the cleared messages back', async () => {
  const { store } = fakeStore()
  let fail: () => void = () => {}
  const written: string[] = []
  let cleared = 0
  store.append = (batches) => new Promise((resolve, reject) => {
    if (!written.length && !cleared) { fail = () => reject(new Error('disk full')); return }
    written.push(...batches.flatMap((b) => b.events.map((e) => e.id))); resolve()
  })
  store.clear = async () => { cleared++ }
  const buffer = new BufferedArchive(store)
  buffer.enqueue([batch(0, 3, 1), batch(100, 3, 2)])
  const inFlight = buffer.flush()
  const clearing = buffer.clear(1)
  buffer.enqueue([batch(200, 2, 1)])
  fail()
  await expect(inFlight).rejects.toThrow('disk full')
  await clearing
  expect(cleared).toBe(1)
  await buffer.sync()
  // Room 2 is retried; room 1 keeps only what arrived after the clear.
  expect(written).toEqual(['e100', 'e101', 'e102', 'e200', 'e201'])
})

test('a write failure that never recovers keeps memory bounded by dropping the oldest messages', async () => {
  const { store } = fakeStore()
  store.append = async () => { throw new Error('disk full') }
  const errors: unknown[] = []
  const buffer = new BufferedArchive(store, (error) => errors.push(error))
  buffer.enqueue([batch(0, MAX_PENDING - 10)])
  await expect(buffer.flush()).rejects.toThrow('disk full')
  buffer.enqueue([batch(MAX_PENDING - 10, 25)])
  expect(errors.some((e) => e instanceof ArchiveOverflowError && e.dropped === 15)).toBe(true)
  const written: string[] = []
  store.append = async (batches) => { written.push(...batches.flatMap((b) => b.events.map((e) => e.id))) }
  await buffer.sync()
  expect(written).toHaveLength(MAX_PENDING)
  expect(written[0]).toBe('e15')
  expect(written.at(-1)).toBe(`e${MAX_PENDING + 14}`)
})

test('while writes keep failing, reads, the saved-room list and recording switches still work on what is on disk', async () => {
  const { store } = fakeStore()
  let appends = 0
  store.append = async () => { appends++; throw Object.assign(new Error('database or disk is full'), { errcode: 13 }) }
  store.rooms = async () => [{ roomId: 2, name: '已保存', count: 3, contentBytes: 30, lastTs: 1 }]
  store.page = async () => ({ events: [event(1)], before: 1, hasMore: false })
  store.boundary = async roomId => roomId * 100
  const errors: unknown[] = []
  const buffer = new BufferedArchive(store, error => errors.push(error))
  buffer.enqueue([batch(0, 5, 1)])
  expect(await buffer.rooms()).toHaveLength(1)
  expect(appends).toBe(1)
  expect(errors).toHaveLength(1)
  // Within the 5 s after a failure nothing is tried again for a read.
  expect((await buffer.page(1, { before: 10 })).events).toHaveLength(1)
  let updated = 0
  expect(await buffer.withRecordingPaused(undefined, async () => ++updated)).toBe(1)
  expect(await buffer.withRecordingPaused(1, async () => ++updated)).toBe(2)
  expect(appends).toBe(1)
  // A room whose messages are still queued has no known end yet; another room has.
  await expect(buffer.boundary(1)).rejects.toThrow()
  expect(await buffer.boundary(2)).toBe(200)
  expect(errors).toHaveLength(1)
  // Once the disk takes them again, they are saved in order and the room's end is known.
  const written: string[] = []
  store.append = async batches => { written.push(...batches.flatMap(b => b.events.map(e => e.id))) }
  await buffer.sync()
  expect(written).toEqual(['e0', 'e1', 'e2', 'e3', 'e4'])
  expect(await buffer.boundary(1)).toBe(100)
})

test('dropped messages are counted over the whole failure, carry its reason, and the count starts again once saving works', async () => {
  const { store } = fakeStore()
  const full = Object.assign(new Error('database or disk is full'), { errcode: 13 })
  store.append = async () => { throw full }
  const errors: ArchiveOverflowError[] = []
  let recovered = 0
  const buffer = new BufferedArchive(store, error => { if (error instanceof ArchiveOverflowError) errors.push(error) }, undefined, () => { recovered++ })
  buffer.enqueue([batch(0, MAX_PENDING)])
  await expect(buffer.flush()).rejects.toThrow('full')
  for (let i = 0; i < 10; i++) buffer.enqueue([batch(MAX_PENDING + i * 2, 2)])
  expect(errors.map(error => error.dropped)).toEqual([2, 4, 6, 8, 10, 12, 14, 16, 18, 20])
  expect(errors.every(error => error.cause === full)).toBe(true)
  expect(recovered).toBe(0)
  store.append = async () => {}
  await buffer.sync()
  // Told once, when saving works again; ordinary saves after that say nothing.
  expect(recovered).toBe(1)
  buffer.enqueue([batch(0, 1)])
  await buffer.sync()
  expect(recovered).toBe(1)
  store.append = async () => { throw full }
  buffer.enqueue([batch(0, MAX_PENDING)])
  await expect(buffer.flush()).rejects.toThrow('full')
  buffer.enqueue([batch(MAX_PENDING, 3)])
  expect(errors.at(-1)!.dropped).toBe(3)
})

test('history window stays bounded over repeated paging without mutating the retained live snapshot', () => {
  const live = batch(10000, 1000).events
  let view = { events: live, historicalCount: 0 }
  for (let i = 0; i < 60; i++) view = prependHistory(view, batch(9900 - i * 100, 100).events)
  expect(view.events).toHaveLength(MAX_READING_EVENTS)
  expect(view.historicalCount).toBe(MAX_READING_EVENTS)
  expect(view.events[0].id).toBe('e4000')
  expect(new Set(view.events.map((e) => e.id)).size).toBe(MAX_READING_EVENTS)
  expect(live).toHaveLength(1000)
  expect(prependHistory(view, view.events).events).toEqual(view.events)
})

test('a failed flush recovers a backlog of individual batches in order', async () => {
  const { store } = fakeStore()
  const errors: unknown[] = []
  let fail = () => {}
  store.append = () => new Promise((_, reject) => { fail = () => reject(Error('disk full')) })
  const buffer = new BufferedArchive(store, error => errors.push(error))
  buffer.enqueue([batch(0, 1)])
  const initial = buffer.flush()
  for (let i = 1; i <= MAX_PENDING; i++) buffer.enqueue([batch(i, 1)])
  fail()
  await expect(initial).rejects.toThrow('disk full')
  const failed = buffer.flush()
  fail()
  await expect(failed).rejects.toThrow('disk full')
  expect(errors).toHaveLength(1)
  expect(errors[0]).toBeInstanceOf(ArchiveOverflowError)
  expect((errors[0] as ArchiveOverflowError).dropped).toBe(1)
  let written = 0
  store.append = async batches => {
    for (const item of batches) for (const event of item.events) {
      if (event.id !== `e${++written}`) throw Error(`out of order at ${written}`)
    }
  }
  await buffer.sync()
  expect(written).toBe(MAX_PENDING)
})

test('failed clear retains earlier failed writes and new arrivals in both rooms', async () => {
  const { store, calls } = fakeStore()
  const append = store.append
  store.append = async () => { throw Error('write failed') }
  store.clear = async () => { throw Error('clear failed') }
  const buffer = new BufferedArchive(store)
  buffer.enqueue([batch(1, 2), batch(3, 1, 2)])
  const write = buffer.flush(), clearing = buffer.clear(1)
  buffer.enqueue([batch(4, 1), batch(5, 1, 2)])
  const results = await Promise.allSettled([write, clearing])
  expect(results.map(r => r.status === 'rejected' && r.reason.message)).toEqual(['write failed', 'clear failed'])
  store.append = append
  await buffer.sync()
  expect(calls.flat(2).flatMap(b => b.events.map(e => e.id))).toEqual(['e1', 'e2', 'e3', 'e4', 'e5'])
  await buffer.close()
})

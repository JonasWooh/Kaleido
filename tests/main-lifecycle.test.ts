// The ends of the main process that `before-quit` does not reach: a start-up that throws, and Windows ending the
// session (shutdown, restart, sign-out) or going to sleep.
import { expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import { BufferedArchive, type AsyncArchive } from '../src/main/buffered-archive'
import { SESSION_END_SAVE_MS, installSessionEnd } from '../src/main/session-end'
import { startFailed } from '../src/main/start-failure'
import type { RoomEventBatch } from '../src/shared/types'

const batch = (roomId: number, count: number): RoomEventBatch =>
  ({ roomId, events: Array.from({ length: count }, (_, i) => ({ kind: 'system', id: `e${roomId}-${i}`, ts: i, roomId, text: 'x' })) })
const quiet = async <T>(run: () => T | Promise<T>): Promise<T> => {
  const { warn, error } = console
  console.warn = () => {}; console.error = () => {}
  try { return await run() } finally { console.warn = warn; console.error = error }
}

function harness(closing = false) {
  const window = new EventEmitter(), power = new EventEmitter(), steps: string[] = []
  const state = { closing }
  installSessionEnd({ window, power, closing: () => state.closing,
    flushRooms: () => { steps.push('rooms') },
    archive: { sync: async () => { steps.push('sync') }, saveNow: (ms: number) => { steps.push(`saveNow ${ms}`); return 'saved' as const } },
    flushFiles: async () => { steps.push('files') },
    quit: () => { steps.push('quit') } })
  return { window, power, steps, state }
}

test('a shutdown that may still be cancelled, and sleep, save what is waiting and stop nothing', async () => {
  const { window, power, steps, state } = harness()
  window.emit('query-session-end', { reasons: ['shutdown'] })
  expect(steps).toEqual(['rooms', 'sync', 'files'])
  power.emit('suspend')
  expect(steps).toEqual(['rooms', 'sync', 'files', 'rooms', 'sync', 'files'])
  // What macOS sends before it asks the apps to quit.
  steps.length = 0; power.emit('shutdown')
  expect(steps).toEqual(['rooms', 'sync', 'files'])
  // Quitting already saves everything itself.
  state.closing = true; steps.length = 0
  window.emit('query-session-end', {}); power.emit('suspend'); power.emit('shutdown')
  expect(steps).toEqual([])
})

test('the session ending writes the records before this turn is over, then starts the ordinary quit', () => {
  const { window, steps } = harness()
  window.emit('session-end', { reasons: ['logoff'] })
  expect(steps).toEqual(['rooms', `saveNow ${SESSION_END_SAVE_MS}`, 'files', 'quit'])
  // During a quit already under way the rooms are gone, but what is still waiting is written all the same.
  const late = harness(true)
  late.window.emit('session-end', {})
  expect(late.steps).toEqual([`saveNow ${SESSION_END_SAVE_MS}`, 'files', 'quit'])
})

test('saving at session end hands everything over in one write; a refusal keeps it queued, a clear holds it back', async () => {
  const written: RoomEventBatch[][] = []
  let answer: 'saved' | 'failed' | 'timeout' = 'saved'
  const store = { append: async (batches: RoomEventBatch[]) => { written.push(batches) }, close: async () => {},
    appendNow: (batches: RoomEventBatch[], ms: number) => { expect(ms).toBe(50); written.push(batches); return answer } } as unknown as AsyncArchive
  const archive = new BufferedArchive(store)
  expect(archive.saveNow(50)).toBe('none')
  archive.enqueue([batch(1, 600)]); archive.enqueue([batch(2, 3)])
  expect(archive.saveNow(50)).toBe('saved')
  expect(written).toHaveLength(1)
  expect(written[0].reduce((n, b) => n + b.events.length, 0)).toBe(603)
  expect(archive.saveNow(50)).toBe('none')
  answer = 'failed'; written.length = 0
  archive.enqueue([batch(3, 2)])
  expect(archive.saveNow(50)).toBe('failed')
  await archive.sync()
  expect(written.map(call => call.map(b => b.roomId))).toEqual([[3], [3]])
  // A clear under way decides what may still be written; the ordinary save after it does that.
  written.length = 0; answer = 'saved'
  let finish!: () => void
  store.clear = () => new Promise<void>(resolve => { finish = resolve })
  archive.enqueue([batch(4, 1)])
  const clearing = archive.clear(5)
  expect(archive.saveNow(50)).toBe('none')
  while (!finish) await Promise.resolve()
  finish(); await clearing
  await archive.sync()
  expect(written.map(call => call.map(b => b.roomId))).toEqual([[4]])
  // A store without a blocking write is saved the ordinary way.
  const plain = new BufferedArchive({ append: async () => {}, close: async () => {} } as unknown as AsyncArchive)
  plain.enqueue([batch(1, 1)])
  expect(plain.saveNow(50)).toBe('none')
})

test('the save started at query-session-end does not hide its unsent chunks from the blocking write', async () => {
  const appended: number[] = [], blocking: number[] = []
  let release!: () => void
  const size = (batches: RoomEventBatch[]) => batches.reduce((n, b) => n + b.events.length, 0)
  const store = {
    append: (batches: RoomEventBatch[]) => { appended.push(size(batches)); return new Promise<void>(resolve => { release = resolve }) },
    appendNow: (batches: RoomEventBatch[]) => { blocking.push(size(batches)); return 'saved' as const },
    close: async () => {},
  } as unknown as AsyncArchive
  const archive = new BufferedArchive(store)
  archive.enqueue([batch(1, 2000)])
  const early = archive.sync() // query-session-end: not waited for
  await Promise.resolve()
  archive.enqueue([batch(2, 5)]) // arrives after it started
  // session-end: the first chunk is with the store already, the rest (and the newcomers) go in the blocking write.
  expect(archive.saveNow(50)).toBe('saved')
  expect(appended).toEqual([500])
  expect(blocking).toEqual([1505])
  release(); await early
  expect(appended).toEqual([500])
  expect(archive.saveNow(50)).toBe('none')
})

test('a chunk refused while the blocking write took the rest comes back once, ahead of anything newer', async () => {
  const written: string[][] = []
  let fail!: (error: Error) => void, calls = 0
  const store = {
    append: (batches: RoomEventBatch[]) => {
      written.push(batches.map(b => `${b.roomId}:${b.events.length}`))
      return calls++ ? Promise.resolve() : new Promise<void>((_, reject) => { fail = reject })
    },
    appendNow: () => 'timeout' as const,
    close: async () => {},
  } as unknown as AsyncArchive
  const archive = new BufferedArchive(store, () => {})
  archive.enqueue([batch(1, 700)])
  const early = archive.sync().catch(() => {})
  await Promise.resolve()
  expect(archive.saveNow(50)).toBe('timeout') // not put back: the worker may still write it
  archive.enqueue([batch(2, 1)])
  fail(new Error('disk')); await early
  await archive.sync().catch(() => {})
  // Only the refused first chunk (500 of room 1) is written again, before room 2.
  expect(written.slice(1)).toEqual([['1:500'], ['2:1']])
})

test('a blocking write that throws keeps the records queued and the quit still starts', async () => {
  const written: RoomEventBatch[][] = []
  const store = { append: async (batches: RoomEventBatch[]) => { written.push(batches) }, close: async () => {},
    appendNow: () => { throw new Error('no worker') } } as unknown as AsyncArchive
  const errors: unknown[] = []
  const archive = new BufferedArchive(store, error => errors.push(error))
  archive.enqueue([batch(1, 3)])
  expect(archive.saveNow(50)).toBe('failed')
  expect(errors).toHaveLength(1)
  await archive.sync()
  expect(written.map(call => call.reduce((n, b) => n + b.events.length, 0))).toEqual([3])
  // Every other step of the session end still runs when one throws.
  const window = new EventEmitter(), steps: string[] = []
  installSessionEnd({ window, power: new EventEmitter(), closing: () => false,
    flushRooms: () => { throw new Error('rooms') },
    archive: { sync: async () => {}, saveNow: () => { throw new Error('save') } },
    flushFiles: () => { steps.push('files'); return Promise.reject(new Error('files')) },
    quit: () => { steps.push('quit') } })
  await quiet(async () => { window.emit('session-end', {}); window.emit('query-session-end', {}); await Promise.resolve() })
  expect(steps).toEqual(['files', 'quit', 'files'])
})

test('a start-up that throws is logged, shown and ends the process, so starting again works', async () => {
  const calls: string[] = []
  const deps = { flushLog: () => calls.push('log'), logFile: 'C:\\data\\logs\\main.log',
    showError: (title: string, content: string) => { calls.push(`${title}|${content}`) }, exit: (code: number) => { calls.push(`exit ${code}`) } }
  await quiet(() => startFailed(new Error('boom'), deps))
  expect(calls).toEqual(['log', 'Kaleido 无法启动|boom\n\n日志：C:\\data\\logs\\main.log', 'exit 1'])
  // The box itself failing must not keep the process alive.
  calls.length = 0
  await quiet(() => startFailed('plain', { ...deps, showError: () => { throw new Error('no box') } }))
  expect(calls).toEqual(['log', 'exit 1'])
})

import { expect, test } from 'bun:test'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SharedFlv } from '../src/main/shared-flv'
import { SharedSegments } from '../src/main/shared-segments'
import { ReplayCache, clearOldReplay } from '../src/main/recorder/replay'
import { createRecorderService } from '../src/main/recorder/service'
import { IPC } from '../src/shared/ipc'
import { ShiftPart, ShiftTape, answerShift, locateShift, shiftPlaylist } from '../src/main/recorder/shift'
import { REPLAY_SECONDS, roomFolderName, validReplaySeconds, type RecorderSnapshot } from '../src/shared/recorder'
import { Broadcast, concat, readFrames } from './support/flv-broadcast'

const fresh = () => mkdtemp(join(tmpdir(), 'kaleido-replay-'))
const signal = () => new AbortController().signal

test('replay durations are bounded and cleanup is scoped to files created by this feature', async () => {
  for (const n of REPLAY_SECONDS) expect(validReplaySeconds(n)).toBe(true)
  for (const n of [null, true, '60', 1, -1, 31, 301, NaN, Infinity]) expect(validReplaySeconds(n)).toBe(false)
  const folder = await fresh()
  try {
    const key = crypto.randomUUID(), other = key + '-2.txt'
    for (const name of [other, 'other.flv', key + '-1.flv', key + '-22.mp4', key + '-300.ts']) await writeFile(join(folder, name), name)
    await clearOldReplay(folder)
    expect((await readdir(folder)).sort()).toEqual([other, 'other.flv'])
    expect((await readFile(join(folder, other))).toString()).toBe(other)
  } finally { await rm(folder, { recursive: true }) }
})

function feed() {
  let out!: ReadableStreamDefaultController<Uint8Array>, closed = 0
  const stream = new ReadableStream<Uint8Array>({ start(controller) { out = controller } })
  const channel = new SharedFlv(stream, () => closed++, 201, 250)
  const source = new Broadcast().connection(0)
  return { channel, send: (ms: number) => out.enqueue(source.upTo(ms)), closed: () => closed }
}

for (const outcome of ['cancel', 'disk error', 'success'] as const) test('temporary replay survives until a real recording write: ' + outcome, async () => {
  const dir = await fresh(), live = feed(), viewer = live.channel.watch(signal(), () => {}).getReader()
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () =>
    new Response(new Broadcast().connection(0).upTo(4000), { headers: { 'Content-Type': 'video/x-flv' } }) })
  const source = { roomId: 201, qn: 250, liveStatus: 1 as const, qualities: [], urls: [String(server.url)] }
  const lookup = Promise.withResolvers<typeof source>()
  const handlers = new Map<string, (...args: any[]) => unknown>()
  const call = (key: string, ...args: unknown[]) => handlers.get(key)!(...args) as Promise<RecorderSnapshot>
  const service = createRecorderService({
    handle: (key, fn) => { handlers.set(key, fn) }, file: join(dir, 'recorder.json'), videos: join(dir, 'Videos'),
    ready: Promise.resolve(), userAgent: 'test', send() {}, chooseFolder: async () => undefined, reveal: async () => {},
    openRoom: () => ({ roomId: 201, anchorName: 'A', title: 'Test', liveStatus: 1 }), rooms: async () => new Map(),
    playInfo: () => lookup.promise, streams: { canReplay: () => true, replayFeed: () => ({ source, flv: live.channel, release() {} }) },
  })
  const waitFor = async (ready: (snapshot: RecorderSnapshot) => boolean) => {
    const deadline = Date.now() + 2500
    for (;;) {
      const state = await call(IPC.recorderGet)
      if (ready(state)) return state
      if (Date.now() >= deadline) throw new Error(JSON.stringify(state))
      await Bun.sleep(2)
    }
  }
  try {
    live.send(500)
    await viewer.read()
    await call(IPC.recorderReplay, 201, 60)
    for (const ms of [3100, 15100]) {
      live.send(ms)
      await viewer.read()
      await waitFor(state => (state.replay?.clipMs ?? 0) >= ms - 2060)
    }
    const before = (await call(IPC.recorderGet)).replay!
    expect(before.clipMs).toBeGreaterThan(10000)
    if (outcome === 'disk error') {
      const videos = join(dir, 'Videos', 'Kaleido')
      await mkdir(videos, { recursive: true })
      await writeFile(join(videos, roomFolderName('A', 201)), 'this path cannot be a directory')
    }
    const connecting = await call(IPC.recorderStart, 201, {})
    expect(connecting.recordings[0]).toMatchObject({ phase: 'connecting', bytes: 0 })
    expect(connecting.replay?.tape).toBe(before.tape)
    if (outcome === 'cancel') await call(IPC.recorderStop, 201)
    else lookup.resolve(source)
    if (outcome === 'success') {
      await waitFor(state => !state.replay)
      expect(service.shift(201, before.tape)).toBeUndefined()
      expect(service.shift(201)?.parts.some(part => part.written > 0)).toBe(true)
    } else {
      const after = await waitFor(state => outcome === 'cancel' || state.recordings[0]?.phase === 'error')
      expect(after.replay?.tape).toBe(before.tape)
      expect(after.replay?.clipMs).toBe(before.clipMs)
      if (outcome === 'disk error') await rm(join(dir, 'Videos', 'Kaleido', roomFolderName('A', 201)))
      // Saving flushes any complete media still in the write queue. Verify the bytes are really recoverable.
      const clip = await handlers.get(IPC.recorderSaveClip)!(201, before.tape) as { bytes: number; ms: number }
      expect(clip.ms).toBeGreaterThan(10000)
      expect(clip.bytes).toBeGreaterThan(0)
    }
  } finally {
    server.stop(true)
    await service.stopAll()
    await viewer.cancel()
    await rm(dir, { recursive: true })
  }
})

test('joining a playing FLV preserves its headers and whole tags without replaying pre-selection frames', async () => {
  const live = feed(), first = live.channel.watch(signal(), () => {}).getReader()
  live.send(500)
  await first.read()
  const writer = new AbortController(), cache = live.channel.save(writer.signal)
  const saved = new Response(cache).arrayBuffer()
  live.send(3100)
  await first.read()
  await first.cancel()
  expect(live.closed()).toBe(0)
  const next = new AbortController(), player = live.channel.watch(next.signal, () => {}).getReader()
  const received: Uint8Array[] = []
  const through = async (stamp: number) => {
    for (;;) {
      const part = await player.read()
      if (!part.value) throw new Error('early end')
      received.push(part.value)
      if ((readFrames(concat(received)).tags.at(-1)?.ts ?? 0) >= stamp) return
    }
  }
  live.send(5100)
  await through(5000)
  writer.abort()
  expect(live.closed()).toBe(0)
  live.send(6300)
  await through(6200)
  next.abort()
  expect(live.closed()).toBe(1)
  const a = readFrames(new Uint8Array(await saved)), b = readFrames(concat(received))
  for (const run of [a, b]) {
    expect(run.rest).toBe(0)
    expect(run.tags.filter(t => t.config)).toHaveLength(2)
    expect(run.tags.find(t => t.index !== undefined)).toMatchObject({ key: true, index: 50 })
  }
  expect(b.tags.at(-1)!.ts).toBeGreaterThan(a.tags.at(-1)!.ts)
})

test('a pending or recently delivered segment can be shared once, without aliasing its mutable decode times', async () => {
  const urls = ['https://host.example/a?sign=1']
  let calls = 0
  const segments = new SharedSegments(async ([url]) => {
    const n = ++calls
    await Bun.sleep(5)
    return { response: new Response(Uint8Array.of(n)), url, final: url }
  })
  const cancelled = new AbortController()
  const player = segments.read('player', urls, cancelled.signal), writer = segments.read('replay', urls, signal())
  cancelled.abort()
  expect(await player).toBeUndefined()
  expect(await (await writer)!.response.bytes()).toEqual(Uint8Array.of(1))
  const first = (await segments.read('replay', urls, signal()))!
  const bytes = new Uint8Array(await first.response.arrayBuffer())
  bytes[0] = 77
  expect(await (await segments.read('player', urls, signal()))!.response.bytes()).toEqual(Uint8Array.of(2))
  await segments.read('player', urls, signal())
  await segments.read('replay', ['https://host.example/a?sign=2'], signal())
  expect(calls).toBe(4)
  segments.close()
  expect(await segments.read('player', urls, signal())).toBeUndefined()
})

test('HLS eviction preserves media numbers and addresses and never redirects an old request to a newer file', async () => {
  const tape = new ShiftTape(), add = tape.rollingJoin()
  for (let n = 0; n < 7; n++) {
    const part = new ShiftPart('file' + n, n * 4000, 0, { written: 40 })
    part.kind = 'ts'
    part.continuous = n !== 3
    for (let i = 0; i < 4; i++) part.segment(10 * i, 10, i * 1000, 1000, i % 2 === 0)
    part.closed = true
    add(part)
  }
  const url = (key: number, from: number) => 'piece-' + key + '-' + from
  const list = () => shiftPlaylist(tape.source(), locateShift(tape.parts, 0)!, 2000, url)!
  expect(list()).toContain('piece-4-0')
  tape.parts.splice(0, 4)
  expect(list()).toContain('#EXT-X-MEDIA-SEQUENCE:16')
  expect(list()).toContain('#EXT-X-DISCONTINUITY-SEQUENCE:1')
  expect(list()).toContain('piece-4-0')
  const bytes = await answerShift({ roomId: 1, owner: 'a', tape: tape.id, what: 'piece', part: 0, from: 0, to: 10 }, tape.source(), signal(), {
    open: async () => { throw new Error('must not open') },
  })
  expect(bytes.status).toBe(404)
})

test('a low system disk or stale selection cannot start a replay, including while another room closes', async () => {
  const folder = await fresh()
  let free = 100, calls = 0
  const cache = new ReplayCache({ folder, freeBytes: async () => free, userAgent: 'test', changed() {},
    feed() { calls++; return undefined } })
  try {
    await expect(cache.select(1, 'A', 60)).rejects.toThrow('1 GB')
    free = 1e11
    await expect(cache.select(1, 'A', 60, 'old')).rejects.toThrow('已改变')
    const starting = cache.select(1, 'A', 60)
    await cache.close(1)
    await starting
    expect(calls).toBe(0)
    expect(cache.state).toBeUndefined()
  } finally { await cache.close(); await rm(folder, { recursive: true }) }
})

test('a single large write cannot consume the last GB, and a new broadcast invalidates the old tape', async () => {
  const folder = await fresh(), live = feed()
  const closed = Promise.withResolvers<void>()
  const viewer = live.channel.watch(signal(), () => {}).getReader()
  const cache = new ReplayCache({ folder, userAgent: 'test', freeBytes: async () => 2 ** 30 + 1024,
    feed: () => ({
      source: { roomId: 201, liveTime: 10, qn: 250, liveStatus: 1, qualities: [], urls: ['https://host.example/live'] },
      release: () => {}, flv: live.channel,
    }),
    changed: () => { if (cache.state?.message) closed.resolve() } })
  try {
    live.send(500)
    await viewer.read()
    await cache.select(201, 'A', 60)
    live.send(3100)
    await viewer.read()
    await closed.promise
    expect(cache.state?.message).toContain('1 GB')
    expect(cache.state!.bytes).toBeLessThanOrEqual(1024)
    expect(live.closed()).toBe(0)
    cache.broadcast(201, 9)
    expect(cache.state?.name).toBe('A')
    cache.broadcast(201, 11)
    expect(cache.state).toBeUndefined()
    await viewer.cancel()
    expect(live.closed()).toBe(1)
  } finally { await cache.close(); await rm(folder, { recursive: true }) }
})

test('a manual save stays with the chosen tape through new frames, a repeated click, and a room close', async () => {
  const folder = await fresh(), live = feed(), viewer = live.channel.watch(signal(), () => {}).getReader()
  const space = Promise.withResolvers<number>(), checking = Promise.withResolvers<void>()
  const cache = new ReplayCache({ folder, userAgent: 'test',
    freeBytes: async path => {
      if (path === folder) return 1e11
      checking.resolve()
      return space.promise
    },
    feed: () => ({ source: { roomId: 201, qn: 250, liveStatus: 1, qualities: [], urls: ['https://host.example/live'] },
      release: () => {}, flv: live.channel }), changed() {} })
  const through = async (ms: number) => {
    live.send(ms); await viewer.read()
    const limit = Date.now() + 2500
    while ((cache.state?.clipMs ?? 0) < ms - 2060) {
      if (Date.now() >= limit) throw new Error(JSON.stringify({ms,state:cache.state,parts:cache.source(201)?.parts.map(p=>[p.ms,p.completeMs,p.complete,p.written,p.base])}))
      await Bun.sleep(2)
    }
  }
  try {
    live.send(500); await viewer.read()
    await cache.select(201, 'A', 60)
    const id = cache.state!.tape
    await expect(cache.saveClip(201, id, folder)).rejects.toThrow('暂无可保存')
    await through(3100) // attach at the first independent picture after the user opted in
    await through(15100)
    await expect(cache.saveClip(202, id, folder)).rejects.toThrow('已改变')
    await expect(cache.saveClip(201, 'other', folder)).rejects.toThrow('已改变')
    const ms = cache.state!.clipMs, saving = cache.saveClip(201, id, folder)
    await checking.promise
    expect(cache.state?.saving).toBe(true)
    await expect(cache.saveClip(201, id, folder)).rejects.toThrow('正在保存')
    await through(22400)
    expect(cache.state!.clipMs).toBeGreaterThan(ms + 7000)
    const closed = cache.close(201)
    await expect(cache.saveClip(201, id, folder)).rejects.toThrow('已改变')
    space.resolve(1e11)
    const clip = await saving
    await closed
    expect(clip.ms).toBe(ms)
    const { rest, tags } = readFrames(await readFile(clip.path))
    expect(rest).toBe(0)
    expect(tags.at(-1)?.ts).toBe(ms)
    expect(tags.find(t => t.index !== undefined)).toMatchObject({ key: true, index: 50 })
    expect(await readdir(folder)).toEqual(['A_201'])
  } finally {
    space.resolve(1e11)
    await viewer.cancel(); await cache.close(); await rm(folder, { recursive: true })
  }
})

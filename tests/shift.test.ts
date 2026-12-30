import { expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { captureFlv, type CaptureDeps } from '../src/main/recorder/capture'
import { inspectFlv } from '../src/main/recorder/flv'
import { Recorder, type RecorderDeps } from '../src/main/recorder/recorder'
import { answerShift, locateShift, nextShift, parseShiftUrl, shiftBytes, shiftFrame, shiftFrameOf, shiftLength, shiftPiece, shiftPlaylist, shiftResponse, ShiftPart, ShiftTape, SHIFT_JOIN_MS, type ShiftSource } from '../src/main/recorder/shift'
import type { StreamSource } from '../src/main/bili/stream'

// 回看 (prototype): a recording's files sent again from an earlier moment while they are being written.

const concat = (...parts: Uint8Array[]): Uint8Array => { const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0)); let at = 0; for (const part of parts) { out.set(part, at); at += part.length } return out }
const ascii = (text: string): Uint8Array => Uint8Array.from(text, char => char.charCodeAt(0))
const FLV_HEADER = Uint8Array.of(0x46, 0x4c, 0x56, 1, 5, 0, 0, 0, 9, 0, 0, 0, 0)
function tag(type: number, ms: number, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(11 + body.length + 4), view = new DataView(out.buffer)
  out[0] = type; out[1] = body.length >> 16; out[2] = (body.length >> 8) & 255; out[3] = body.length & 255
  out[4] = (ms >> 16) & 255; out[5] = (ms >> 8) & 255; out[6] = ms & 255; out[7] = (ms >>> 24) & 255
  out.set(body, 11); view.setUint32(11 + body.length, 11 + body.length)
  return out
}
const SCRIPT = tag(18, 0, concat(Uint8Array.of(2, 0, 10), ascii('onMetaData'), Uint8Array.of(8, 0, 0, 0, 1, 0, 8), ascii('duration'), Uint8Array.of(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 9)))
const VIDEO_CONFIG = tag(9, 0, Uint8Array.of(0x17, 0, 0, 0, 0, 1, 0x64, 0, 0x28, 0xff))
const AUDIO_CONFIG = tag(8, 0, Uint8Array.of(0xaf, 0, 0x12, 0x10))
const frame = (ms: number, key: boolean, size = 40): Uint8Array => tag(9, ms, concat(Uint8Array.of(key ? 0x17 : 0x27, 1, 0, 0, 0), new Uint8Array(size).fill(ms & 255)))
const sound = (ms: number): Uint8Array => tag(8, ms, Uint8Array.of(0xaf, 1, 9, 9, 9))
/** The opening of a stream, then `seconds` of it from `from` on: a keyframe every second, a frame every 40 ms, sound in between. */
const opening = (): Uint8Array => concat(FLV_HEADER, SCRIPT, VIDEO_CONFIG, AUDIO_CONFIG)
function media(base: number, from: number, seconds: number, size = 40): Uint8Array {
  const parts: Uint8Array[] = []
  for (let ms = from; ms < from + seconds * 1000; ms += 40) { parts.push(frame(base + ms, ms % 1000 === 0, size)); parts.push(sound(base + ms + 20)) }
  return concat(...parts)
}
/** `BIG` frames make a second of stream more than one write to disk holds, so it reaches the disk without a clock. */
const BIG = 12_000

function feed() {
  let controller!: ReadableStreamDefaultController<Uint8Array>, opened = 0
  const fetch = async (_url: string, init: RequestInit): Promise<Response> => {
    opened++
    const body = new ReadableStream<Uint8Array>({ start(c) { controller = c } })
    init.signal?.addEventListener('abort', () => { try { controller.error(new DOMException('Aborted', 'AbortError')) } catch { /* closed already */ } }, { once: true })
    return new Response(body, { status: 200 })
  }
  return { fetch, push: (bytes: Uint8Array) => { try { controller.enqueue(bytes) } catch { /* the reader has gone */ } }, end: () => { try { controller.close() } catch { /* gone */ } }, get opened() { return opened } }
}
const pause = (ms: number): Promise<void> => new Promise(done => setTimeout(done, ms))
async function until(check: () => boolean, what: string, ms = 4000): Promise<void> {
  const end = Date.now() + ms
  while (!check()) { if (Date.now() > end) throw new Error(`timed out: ${what}`); await pause(5) }
}
/** The tags of a stream as it was sent: kind, time, and whether a picture tag is a keyframe or a configuration. */
function tagsOf(stream: Uint8Array): { type: number; ms: number; key: boolean; config: boolean }[] {
  const out = []
  for (let at = 13; at + 15 <= stream.length;) {
    const size = (stream[at + 1] << 16) | (stream[at + 2] << 8) | stream[at + 3]
    const type = stream[at] & 0x1f, config = stream[at + 12] === 0 && (type === 9 || type === 8)
    out.push({ type, ms: ((stream[at + 7] << 24) | (stream[at + 4] << 16) | (stream[at + 5] << 8) | stream[at + 6]) >>> 0, key: type === 9 && !config && (stream[at + 11] >> 4) === 1, config })
    at += 11 + size + 4
  }
  return out
}
/** Takes what a sending gives, as a player would, until it ends. */
function take(pieces: AsyncGenerator<Uint8Array, void, undefined>) {
  const got: Uint8Array[] = []
  let done = false
  const finished = (async () => { for await (const piece of pieces) got.push(piece.slice()); done = true })()
  return { bytes: () => concat(...got), get done() { return done }, finished }
}

test('a recording is sent again from an earlier keyframe: one clock across its files, on as they grow, over with the recording', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-shift-'))
  try {
    const source = feed(), parts: ShiftPart[] = [], closings: Promise<unknown>[] = []
    let clock = 0, number = 0, over = false
    // A clock that jumps: every piece that arrives is due to go to disk at once.
    const deps: CaptureDeps = { fetch: source.fetch, userAgent: 'test', splitMs: 3000, now: () => (clock += 2000), nextPath: extension => join(dir, `part-${++number}.${extension}`),
      progress: () => {}, closing: done => closings.push(done.catch(error => error)), shift: part => { part.base = part.offset; parts.push(part) } }
    const recording = captureFlv(['https://a.example/live.flv'], deps, new AbortController().signal).then(result => { over = true; return result })
    await until(() => source.opened === 1, 'connected')
    // Six seconds, joined an hour into the broadcast: a first file of four (the split waits for a keyframe), and two of the next.
    source.push(concat(opening(), media(3_600_000, 0, 3))); source.push(media(3_600_000, 3000, 3))
    await until(() => parts.length === 2 && parts[0].closed && parts[1].keys === 2, 'two files, the first closed')
    // Each file is told of with where it lies on the connection's clock and every keyframe in it.
    expect(parts.map(part => [part.offset, part.keyMs.length])).toEqual([[0, 4], [4000, 2]])
    expect(parts[0]).toMatchObject({ ms: 3980, closed: true, flags: 5 })
    for (const part of parts) {
      const file = readFileSync(part.path)
      expect(part.written).toBe(file.length)
      for (const [index, at] of part.keyAt.entries()) {
        expect([file[at] & 0x1f, file[at + 11] >> 4, file[at + 12]]).toEqual([9, 1, 1])
        expect(((file[at + 7] << 24) | (file[at + 4] << 16) | (file[at + 5] << 8) | file[at + 6]) >>> 0).toBe(part.keyMs[index])
      }
    }
    expect(shiftLength(parts)).toBe(5980)
    // The keyframe at or before the moment asked for; the first when it lies before everything, the last on disk when after.
    expect(locateShift(parts, 2500)).toMatchObject({ index: 0, ms: 2000 })
    expect(locateShift(parts, 0)).toMatchObject({ index: 0, ms: 0, at: parts[0].keyAt[0] })
    expect(locateShift(parts, 3999)).toMatchObject({ index: 0, ms: 3000 })
    expect(locateShift(parts, 4000)).toMatchObject({ index: 1, ms: 4000 })
    expect(locateShift(parts, 99_000)).toMatchObject({ index: 1, ms: 5000 })
    expect(locateShift([], 0)).toBeUndefined()

    // Sent from 2.5 s: it begins at the keyframe before, runs on into the second file, and waits at what is written.
    const shown: ShiftSource = { parts, ended: () => over }
    const sent = take(shiftBytes(shown, locateShift(parts, 2500)!, new AbortController().signal, { leadMs: Infinity, wait: async () => { await pause(2) } }))
    const pictures = (): number[] => tagsOf(sent.bytes()).filter(item => item.type === 9 && !item.config).map(item => item.ms)
    await until(() => pictures().at(-1) === 5960, 'everything on disk was sent')
    let stream = sent.bytes()
    expect([...stream.subarray(0, 13)]).toEqual([...FLV_HEADER])
    let tags = tagsOf(stream)
    // A player's start: both configurations, then the keyframe, all at that keyframe's time.
    expect(tags.slice(0, 3)).toEqual([{ type: 9, ms: 2000, key: false, config: true }, { type: 8, ms: 2000, key: false, config: true }, { type: 9, ms: 2000, key: true, config: false }])
    // One clock: a picture every 40 ms from there to the end of what is on disk, straight through the cut between the files.
    expect(pictures()).toEqual(Array.from({ length: 100 }, (_, index) => 2000 + index * 40))
    // The second file's configurations are sent again where it begins, at its place on the clock.
    expect(tags.filter(item => item.config).map(item => item.ms)).toEqual([2000, 2000, 4000, 4000])
    expect(sent.done).toBe(false)
    // More is recorded: it goes on, into a third file.
    source.push(media(3_600_000, 6000, 4))
    await until(() => pictures().at(-1) === 9960, 'what was written since was sent')
    expect(pictures()).toEqual(Array.from({ length: 200 }, (_, index) => 2000 + index * 40))
    expect(parts.map(part => part.offset)).toEqual([0, 4000, 8000])
    expect(sent.done).toBe(false)
    // The recording ends: so does the sending, once all of it was sent. What was sent reads as one whole stream.
    source.end()
    expect(await recording).toMatchObject({ end: 'ended' })
    await sent.finished
    stream = sent.bytes(); tags = tagsOf(stream)
    expect(inspectFlv(stream)).toMatchObject({ complete: true, firstMs: 2000, lastMs: 9980, backwards: 0, hasVideoConfig: true, hasAudioConfig: true, keyframes: 8, media: 400 })
    expect(tags.every((item, index) => index === 0 || item.ms >= tags[index - 1].ms)).toBe(true)
    await Promise.all(closings)
    // The recording is what it would have been: every file whole, with its length and keyframes.
    for (const part of parts) expect(inspectFlv(readFileSync(part.path))).toMatchObject({ complete: true, index: { sound: true } })

    // One picture of a place, for the small picture over the pointer: the keyframe before it, as a decoder takes it
    // (the frame without the tag around it, and the stream's configuration as the decoder's).
    const still = await shiftFrame(shown, 2500)
    expect(still).toMatchObject({ ms: 2000, until: 3000, codec: 'avc1.640028' })
    expect([...still!.description!]).toEqual([1, 0x64, 0, 0x28, 0xff])
    expect([still!.data.length, still!.data[0]]).toEqual([40, (3_600_000 + 2000) & 255])
    expect(await shiftFrame(shown, 3995)).toMatchObject({ ms: 3000, until: 4000 })
    expect(await shiftFrame(shown, 99_000)).toMatchObject({ ms: 9000, until: 9980 })
    expect(await shiftFrame({ parts: [], ended: () => true }, 0)).toBeUndefined()
    // A file that cannot be read gives none, and says nothing.
    expect(await shiftFrame(shown, 2500, { open: async () => { throw new Error('gone') } })).toBeUndefined()

    // Paced: no more than the lead ahead of real time, however much is on disk.
    let now = 0
    const paced = take(shiftBytes(shown, locateShift(parts, 0)!, new AbortController().signal, { leadMs: 1000, now: () => now, wait: async () => { await pause(2) } }))
    const last = (): number => tagsOf(paced.bytes()).at(-1)?.ms ?? -1
    await until(() => last() === 1000, 'the lead was sent')
    await pause(30)
    expect(last()).toBe(1000)
    now = 2500
    await until(() => last() === 3500, 'two and a half seconds later, as much more')
    await pause(30)
    expect(last()).toBe(3500)
    now = 60_000
    await paced.finished
    expect(last()).toBe(9980)

    // Where the recording goes on in segments (the room's stream came over HLS from there), an FLV sending ends: that
    // is for the other player, though the recording is not over.
    const segments = new ShiftPart(join(dir, 'next.mp4'), 0, 0, { written: 200 })
    segments.kind = 'fmp4'; segments.base = 10_000; segments.segment(100, 100, 0, 1000, true)
    const mixed = take(shiftBytes({ parts: [...parts, segments], ended: () => false }, locateShift(parts, 9000)!, new AbortController().signal, { leadMs: Infinity, wait: async () => { await pause(2) } }))
    await mixed.finished
    expect(tagsOf(mixed.bytes()).at(-1)?.ms).toBe(9980)

    // A player that leaves stops it, and the file is let go of.
    const leaving = new AbortController()
    const left = take(shiftBytes({ parts, ended: () => false }, locateShift(parts, 9000)!, leaving.signal, { leadMs: Infinity, wait: async (_ms, signal) => { if (!signal.aborted) await pause(2) } }))
    await until(() => tagsOf(left.bytes()).at(-1)?.ms === 9980, 'sent to the end')
    expect(left.done).toBe(false)
    leaving.abort()
    await left.finished
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('a broadcast keeps one clock through its recordings: a reconnect is closed up, a stop leaves it there, a later start goes behind a gap', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-shift-rec-'))
  try {
    const feeds: ReturnType<typeof feed>[] = []
    let live = 1, now = 1_800_000_000_000, liveTime = 1_799_990_000
    const deps: RecorderDeps = {
      playInfo: async () => { if (live !== 1) throw new Error('主播未开播'); return { roomId: 1, liveStatus: 1, qn: 10000, qualities: [{ qn: 10000, name: '原画' }], codec: 'avc', urls: ['https://cdn.example/1.flv'], liveTime } satisfies StreamSource },
      rooms: async ids => new Map(ids.map(id => [id, { roomId: id, anchorName: '主播', title: '', liveStatus: live as 0 | 1 | 2 }])),
      fetch: async (url, init) => { const next = feed(); feeds.push(next); return next.fetch(url, init) },
      userAgent: 'test', settings: () => ({ qn: 10000, splitMinutes: 0, autoRooms: [] }), folder: () => dir, exists: existsSync, changed: () => {},
      // A clock that only this test moves; every piece that arrives is still written at once (`BIG`).
      now: () => now, wait: async (_ms, signal) => { if (!signal.aborted) await pause(5) }, stallMs: 600_000,
    }
    const recorder = new Recorder(deps)
    const told = () => recorder.shifts().find(item => item.roomId === 1)
    expect(recorder.shift(1)).toBeUndefined()
    expect(recorder.shifts()).toEqual([])
    recorder.start(1)
    await until(() => feeds[0]?.opened === 1, 'connected')
    expect(told()).toBeUndefined()
    feeds[0].push(concat(opening(), media(500_000, 0, 3, BIG)))
    await until(() => (told()?.pieces[0]?.to ?? 0) >= 2000, 'what can be looked back into is told')
    // One piece, being added to, with when its newest picture arrived and the quality it is saved at.
    const shown = recorder.shift(1)!
    expect(shown.tape).toBeTruthy()
    expect(told()).toEqual({ roomId: 1, tape: shown.tape!, growing: true, pieces: [{ from: 0, to: 2980, end: now, quality: '原画', preview: true }] })
    expect(shown.parts.length).toBe(1)
    expect(shown.ended()).toBe(false)
    // The stream breaks for two seconds while the room is live: the next connection's file goes right behind, a step
    // later, and nothing marks the place.
    feeds[0].end()
    now += 2000
    await until(() => feeds[1]?.opened === 1, 'connected again')
    feeds[1].push(concat(opening(), media(9_000_000, 0, 2, BIG)))
    await until(() => told()?.pieces.length === 2 && told()!.pieces[1].to > 4000, 'the second file is on the same clock')
    expect(shown.parts[0]).toMatchObject({ base: 0, ms: 2980, closed: true })
    expect(shown.parts[1].base).toBe(2980 + SHIFT_JOIN_MS)
    expect(told()!.pieces.map(piece => piece.gap)).toEqual([undefined, undefined])
    // A player asks for all of it and is sent what there is.
    const answer = shiftResponse(shown, 0, new AbortController().signal, { leadMs: Infinity })
    expect(answer.status).toBe(200)
    expect(answer.headers.get('content-type')).toBe('video/x-flv')
    const body = answer.arrayBuffer()
    await pause(50)
    // The recording is stopped by hand. The broadcast goes on: what was saved stays where it was, no longer added to,
    // and the answer ends there, as one whole stream.
    await recorder.stop(1)
    const stream = new Uint8Array(await body)
    expect(inspectFlv(stream)).toMatchObject({ complete: true, firstMs: 0, lastMs: 3000 + 1980, backwards: 0, media: 250 })
    expect(shown.ended()).toBe(true)
    expect(told()).toMatchObject({ growing: false, pieces: [{ from: 0, to: 2980 }, { from: 3000, to: 4980 }] })
    expect(told()!.over).toBeUndefined()
    expect(recorder.shift(1)!.parts).toBe(shown.parts)
    expect(shiftResponse(recorder.shift(1), 1000, new AbortController().signal).status).toBe(200)
    // Started again a quarter of an hour later, in the same broadcast: the new file goes behind the old ones on the
    // same clock, marked as coming after time nothing was saved in.
    now += 900_000
    recorder.start(1)
    await until(() => feeds[2]?.opened === 1, 'recording again')
    feeds[2].push(concat(opening(), media(20_000_000, 0, 2, BIG)))
    await until(() => told()?.pieces.length === 3, 'the third file is told of')
    expect(told()).toMatchObject({ growing: true, pieces: [{ to: 2980 }, { from: 3000 }, { from: 5000, to: 6980, end: now, gap: 'unsaved' }] })
    expect(told()?.tape).toBe(shown.tape)
    expect(recorder.shift(1)!.parts).toBe(shown.parts)
    // Sent from before the gap: the picture runs straight on into what was saved after it.
    const across = take(shiftBytes(recorder.shift(1)!, locateShift(shown.parts, 4000)!, new AbortController().signal, { leadMs: Infinity, wait: async () => { await pause(2) } }))
    await until(() => tagsOf(across.bytes()).at(-1)?.ms === 6980, 'sent across the gap')
    expect(tagsOf(across.bytes()).filter(item => item.type === 9 && !item.config).map(item => item.ms)).toEqual(Array.from({ length: 75 }, (_, index) => index < 25 ? 4000 + index * 40 : 5000 + (index - 25) * 40))
    // A picture of the room asked for in the same broadcast changes nothing; so does one in a broadcast while it is recorded.
    recorder.broadcast(1, liveTime); recorder.broadcast(1, liveTime + 5000)
    expect(told()!.pieces.length).toBe(3)
    // The room goes offline: the recording ends by itself, and what was saved is a broadcast that is over.
    live = 0
    feeds[2].end()
    await until(() => !recorder.recording(1), 'the recording ended with the broadcast')
    await across.finished
    expect(told()).toMatchObject({ growing: false, over: true })
    // The next broadcast starts a clock of its own, whether it is recorded or only played.
    live = 1; liveTime += 86_400
    recorder.broadcast(1, liveTime)
    expect(told()).toBeUndefined()
    expect(recorder.shift(1)).toBeUndefined()
    expect(recorder.shift(1, shown.tape)?.parts).toBe(shown.parts)
    expect(recorder.shift(2, shown.tape)).toBeUndefined()
    expect(recorder.shift(1, 'unknown')).toBeUndefined()
    // Nothing to look back into: said, not left waiting.
    expect(shiftResponse(recorder.shift(1), 0, new AbortController().signal).status).toBe(404)
    expect(shiftResponse({ parts: [], ended: () => false }, 0, new AbortController().signal).status).toBe(404)
    await recorder.stopAll()
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('what was saved of a broadcast before its recording was stopped is over once the room is seen offline', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-shift-off-'))
  try {
    const feeds: ReturnType<typeof feed>[] = []
    let now = 1_800_000_000_000, changes = 0
    const deps: RecorderDeps = {
      // The site does not say when this broadcast began: only the room going offline tells it from the next.
      playInfo: async () => ({ roomId: 1, liveStatus: 1, qn: 10000, qualities: [], codec: 'avc', urls: ['https://cdn.example/1.flv'] }),
      rooms: async ids => new Map(ids.map(id => [id, { roomId: id, anchorName: '主播', title: '', liveStatus: 1 as const }])),
      fetch: async (url, init) => { const next = feed(); feeds.push(next); return next.fetch(url, init) },
      userAgent: 'test', settings: () => ({ qn: 10000, splitMinutes: 0, autoRooms: [] }), folder: () => dir, exists: existsSync, changed: () => { changes++ },
      now: () => now, wait: async (_ms, signal) => { if (!signal.aborted) await pause(5) }, stallMs: 600_000,
    }
    const recorder = new Recorder(deps)
    const told = () => recorder.shifts().find(item => item.roomId === 1)
    recorder.start(1)
    await until(() => feeds[0]?.opened === 1, 'connected')
    feeds[0].push(concat(opening(), media(0, 0, 3, BIG)))
    await until(() => (told()?.pieces[0]?.to ?? 0) >= 2000, 'saved')
    await recorder.stop(1)
    expect(told()).toMatchObject({ growing: false })
    expect(told()!.over).toBeUndefined()
    // Seen live changes nothing; seen offline, the broadcast it is of has ended, and the pages are told.
    recorder.observe(1, 1)
    expect(told()!.over).toBeUndefined()
    const before = changes
    recorder.observe(1, 0)
    expect(told()).toMatchObject({ growing: false, over: true })
    expect(changes).toBe(before + 1)
    // A recording started after that is of another broadcast: its own clock, from zero, nothing behind it.
    const old = recorder.shift(1)!
    recorder.start(1)
    await until(() => feeds[1]?.opened === 1, 'recording the next broadcast')
    feeds[1].push(concat(opening(), media(0, 0, 2, BIG)))
    await until(() => told()?.growing === true && (told()!.pieces[0]?.to ?? 0) >= 1000, 'the next broadcast is told of')
    expect(told()!.pieces.length).toBe(1)
    expect(told()!.pieces[0]).toMatchObject({ from: 0 })
    expect(told()!.tape).not.toBe(old.tape)
    expect(recorder.shift(1, old.tape)?.parts).toBe(old.parts)
    expect(recorder.shift(1, old.tape)?.ended()).toBe(true)
    // Kept for a while after it ended for whoever is still looking, then let go.
    await recorder.stop(1)
    recorder.observe(1, 0)
    now += 3 * 3_600_000
    expect(recorder.shift(1, old.tape)).toBeUndefined()
    expect(recorder.shifts()).toEqual([])
    expect(recorder.shift(1)).toBeUndefined()
    await recorder.stopAll()
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('a reconnect in a new broadcast seals the old tape even while the recording session continues', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-shift-reconnect-'))
  const feeds: ReturnType<typeof feed>[] = []
  const recorder = new Recorder({
    playInfo: async () => ({ roomId: 1, liveStatus: 1, liveTime: 100 + feeds.length, qn: 10000, qualities: [], urls: ['https://cdn.example/1.flv'] }),
    rooms: async () => new Map(), fetch: async (url, init) => { const next = feed(); feeds.push(next); return next.fetch(url, init) },
    userAgent: 'test', settings: () => ({ qn: 10000, splitMinutes: 0, autoRooms: [] }), folder: () => dir, exists: existsSync, changed: () => {},
    wait: async () => { await pause(5) },
  })
  try {
    recorder.start(1)
    let last: ShiftSource | undefined
    for (const [index, seconds] of [3, 3, 1].entries()) {
      await until(() => feeds[index]?.opened === 1, 'next broadcast')
      feeds[index].push(concat(opening(), media(0, 0, seconds, BIG)))
      await until(() => !!recorder.shifts()[0]?.pieces.length, 'recording is readable')
      const current = recorder.shift(1)!
      expect(current.parts).toHaveLength(1)
      expect(current.parts[0].base).toBe(0)
      expect(current.ended()).toBe(false)
      if (last) {
        expect(current.tape).not.toBe(last.tape)
        expect(last.ended()).toBe(true)
        expect(recorder.shift(1, last.tape)?.parts).toBe(last.parts)
        const stale = { roomId: 1, tape: last.tape!, owner: 'p' }
        const signal = new AbortController().signal
        for (const query of [{ what: 'stream', t: 0 }, { what: 'list', t: 0, since: 0 }, { what: 'piece', part: 0, from: 0, to: 20 }] as const) {
          expect((await answerShift({ ...stale, ...query }, current, signal)).status).toBe(404)
        }
        expect((await shiftFrame(recorder.shift(1, last.tape)!, 2500))?.ms).toBe(2000)
      }
      last = current
      if (index < 2) feeds[index].end()
    }
  } finally { await recorder.stopAll(); await rm(dir, { recursive: true, force: true }) }
})

/** Counting the bytes returned by the reader also catches a re-read of a held or partial tag. */
function memoryDisk(bytes: Uint8Array, maxRead = Infinity) {
  const opened: string[] = [], closed: string[] = []
  let read = 0, calls = 0
  const open = async (name: string) => {
    opened.push(name)
    return {
      read: async (dst: Uint8Array, offset: number, length: number, position: number) => {
        const part = bytes.subarray(position, position + Math.min(maxRead, length))
        dst.set(part, offset); read += part.length; calls++
        return { bytesRead: part.length, buffer: dst }
      },
      close: async () => { closed.push(name) },
    }
  }
  return { open: open as never, opened, closed, get read() { return read }, get calls() { return calls } }
}

test('FLV reads each byte once across short reads, a large keyframe and pacing; clock jumps do not move the window', async () => {
  const bytes = concat(frame(0, true, (1 << 20) - 25), frame(500, true, (1 << 20) + 40), frame(1500, false), frame(2500, false))
  const part = new ShiftPart('one.flv', 0, 5, { written: bytes.length })
  part.note(0, 0, {}); part.ms = 2500; part.closed = true
  const disk = memoryDisk(bytes, 130000), signal = new AbortController().signal
  let position: number | undefined, now = 0, waits = 0
  const answer = shiftBytes({ parts: [part], ended: () => true }, locateShift([part], 0)!, signal, {
    open: disk.open, leadMs: 1000, position: () => position, now: () => now,
    wait: async () => {
      if (++waits > 5) throw Error('reader never resumed')
      now = waits === 1 ? 300_000 : -300_000
      if (waits === 2) position = 0
      if (waits === 3) position = 750
      if (waits === 5) position = 1500
    },
  })
  const out: Uint8Array[] = []
  for await (const chunk of answer) {
    out.push(chunk)
    const latest = tagsOf(concat(...out)).at(-1)?.ms ?? 0
    expect(latest).toBeLessThanOrEqual((position ?? 0) + 1000)
  }
  expect(waits).toBe(5)
  expect(disk.read).toBe(bytes.length)
  expect(disk.closed).toEqual(disk.opened)
  expect(concat(...out)).toEqual(concat(FLV_HEADER, bytes))
})

test('FLV skips closed files without entry points, waits for a growing keyframe and stops on truncated data', async () => {
  const bytes = concat(frame(0, true), frame(500, false)), tape = new ShiftTape()
  tape.growing = true
  const parts = ['first', 'missing', 'last'].map(name => {
    const part = new ShiftPart(name, 0, 5, { written: bytes.length })
    if (name === 'first') part.note(0, 0, {})
    part.ms = 500; part.closed = name !== 'last'
    tape.join()(part)
    return part
  })
  const disk = memoryDisk(bytes)
  let waits = 0, endedAt: number | undefined
  const sent = take(shiftBytes(tape.source(), locateShift(parts, 0)!, new AbortController().signal, {
    open: disk.open, onEnd: index => { endedAt = index }, wait: async () => {
      if (++waits > 1) throw Error('reader never advanced')
      expect(disk.opened).toEqual(['first'])
      parts[2].note(0, 0, {}); parts[2].closed = true; tape.growing = false
    },
  }))
  await sent.finished
  expect(endedAt).toBe(2)
  expect(disk.opened).toEqual(['first', 'last'])
  expect(disk.closed).toEqual(disk.opened)
  expect(tape.pieces().map(item => item.from)).toEqual([0, 520])
  expect(tagsOf(sent.bytes()).map(item => item.ms)).toEqual([0, 500, 520, 1020])
  const badTime = bytes.slice()
  badTime[7] = 255
  for (const data of [bytes.subarray(0, -1), new Uint8Array(0), badTime]) {
    const broken = memoryDisk(data)
    const bad = take(shiftBytes(tape.source(), locateShift(parts, 0)!, new AbortController().signal, { open: broken.open }))
    await expect(bad.finished).rejects.toThrow('录像读取失败')
    expect(broken.closed).toEqual(['first'])
    expect(broken.calls).toBeLessThanOrEqual(2)
  }
  const stop = new AbortController(), cancelled = memoryDisk(bytes)
  const response = shiftResponse(tape.source(), 0, stop.signal, { open: cancelled.open })
  await response.body!.getReader().read()
  stop.abort()
  await until(() => cancelled.closed.length === 1, 'release a file even while there is no pending pull')
})

test('continuations use the exact first key after a change of format, even across a 20 ms seam', async () => {
  const bytes = concat(frame(0, true), frame(1000, false))
  for (const first of ['flv', 'fmp4'] as const) for (const growing of [false, true]) for (const count of [1, 2]) {
    const tape = new ShiftTape()
    tape.growing = growing
    for (let index = 0; index <= count; index++) {
      const part = new ShiftPart(String(index), 0, 5, { written: bytes.length })
      part.kind = index === 0 ? first : first === 'flv' ? 'fmp4' : 'flv'
      if (part.kind === 'flv') part.note(0, 0, {})
      else part.segment(0, bytes.length, 0, 1000, true)
      part.ms = 1000; part.closed = index < count || !growing
      tape.join()(part)
    }
    const start = locateShift(tape.parts, 980)!
    let end: number | undefined
    const onEnd = (index: number): void => { end = index }
    if (first === 'flv') await take(shiftBytes(tape.source(), start, new AbortController().signal, { open: memoryDisk(bytes).open, onEnd })).finished
    else expect(shiftPlaylist(tape.source(), start, 0, String, onEnd)).toContain('#EXT-X-ENDLIST')
    expect(end).toBe(0)
    expect(nextShift(tape.source(), start.ms, end)).toBe(1020)
    expect(nextShift(tape.source(), start.ms)).toBe(1020)
    expect(nextShift(tape.source(), 1020)).toBeUndefined()
    if (count === 2) expect(nextShift(tape.source(), 1020, 1)).toBe(2040)
  }
})

test('a keyframe as a decoder takes it: H.264 and H.265, in the classic tag and the enhanced one', () => {
  // H.265 as Bilibili sends it (codec 12): Main profile, compatible with 1 and 2, main tier, level 4 (120), progressive frames only.
  const hvcc = Uint8Array.of(1, 0x01, 0x60, 0, 0, 0, 0x90, 0, 0, 0, 0, 0, 120, 0xf0, 0, 0xfc)
  const classic = shiftFrameOf(tag(9, 0, concat(Uint8Array.of(0x1c, 0, 0, 0, 0), hvcc)), tag(9, 5000, concat(Uint8Array.of(0x1c, 1, 0, 0, 80), Uint8Array.of(9, 8, 7, 6))))
  expect(classic?.codec).toBe('hvc1.1.6.L120.90')
  expect([...classic!.data]).toEqual([9, 8, 7, 6])
  expect([...classic!.description]).toEqual([...hvcc])
  // High tier, a profile space, and constraint bytes with a zero between them.
  expect(shiftFrameOf(tag(9, 0, concat(Uint8Array.of(0x1c, 0, 0, 0, 0), Uint8Array.of(1, 0x62, 0x20, 0, 0, 0, 0xb0, 0, 0x08, 0, 0, 0, 153, 0, 0, 0))), tag(9, 0, Uint8Array.of(0x1c, 1, 0, 0, 0, 1, 2, 3, 4)))?.codec).toBe('hvc1.A2.4.H153.b0.0.8')
  // The enhanced tag: the codec by name, the frame behind its composition time (packet 1) or at once (packet 3).
  const name = ascii('hvc1')
  const withTime = shiftFrameOf(tag(9, 0, concat(Uint8Array.of(0x90), name, hvcc)), tag(9, 0, concat(Uint8Array.of(0x91), name, Uint8Array.of(0, 0, 40, 5, 5, 5))))
  expect([withTime?.codec, [...withTime!.data]]).toEqual(['hvc1.1.6.L120.90', [5, 5, 5]])
  expect([...shiftFrameOf(tag(9, 0, concat(Uint8Array.of(0x90), name, hvcc)), tag(9, 0, concat(Uint8Array.of(0x93), name, Uint8Array.of(4, 4, 4, 4))))!.data]).toEqual([4, 4, 4, 4])
  expect(shiftFrameOf(tag(9, 0, concat(Uint8Array.of(0x90), ascii('avc1'), Uint8Array.of(1, 0x4d, 0x40, 0x1f, 0xff))), tag(9, 0, concat(Uint8Array.of(0x91), ascii('avc1'), Uint8Array.of(0, 0, 0, 1))))?.codec).toBe('avc1.4d401f')
  // A codec not decoded here (AV1), or a tag too short to be a frame: nothing.
  expect(shiftFrameOf(tag(9, 0, concat(Uint8Array.of(0x90), ascii('av01'), new Uint8Array(8))), tag(9, 0, concat(Uint8Array.of(0x91), ascii('av01'), new Uint8Array(8))))).toBeUndefined()
  expect(shiftFrameOf(VIDEO_CONFIG, tag(9, 0, Uint8Array.of(0x17, 1, 0, 0, 0)))).toBeUndefined()
})

test('what was saved from an HLS stream is listed again from a place: a window that moves on with the clock, file after file', async () => {
  // Two files of eight one-second segments behind a 100-byte init segment; a picture can start on every fourth. The
  // second is still being written: its last segment is not on disk yet.
  const disks = [{ written: 100 + 8 * 50 }, { written: 100 + 7 * 50 }]
  const parts = disks.map((disk, index) => {
    const part = new ShiftPart(`file-${index}.mp4`, index * 8000, 0, disk)
    part.kind = 'fmp4'; part.init = 100; part.base = index * 8000; part.ms = 8000; part.closed = index === 0
    for (let item = 0; item < 8; item++) part.segment(100 + item * 50, 50, item * 1000, 1000, item % 4 === 0)
    return part
  })
  let ended = false
  const source: ShiftSource = { tape: 'abc', parts, ended: () => ended }
  const address = (part: number, from: number, to: number): string => `p${part}:${from}-${to}`
  // Only whole segments on disk count, and a place is the segment before it that a picture can start on.
  expect(shiftLength(parts)).toBe(16_000)
  expect(parts[1].keys).toBe(2)
  expect(locateShift(parts, 6500)).toEqual({ index: 0, at: 300, ms: 4000 })
  expect(locateShift(parts, 11_000)).toEqual({ index: 1, at: 100, ms: 8000 })
  // From 6.5 s, at once: everything from that segment on that is on disk, the second file behind a mark that its
  // time starts over and behind its own init segment. Nothing says it is over: more is being saved.
  const start = locateShift(parts, 6500)!
  expect(shiftPlaylist(source, start, 0, address)!.split('\n')).toEqual(['#EXTM3U', '#EXT-X-VERSION:6', '#EXT-X-TARGETDURATION:1', '#EXT-X-MEDIA-SEQUENCE:0', '#EXT-X-DISCONTINUITY-SEQUENCE:0',
    '#EXT-X-MAP:URI="p0:0-100"', ...[300, 350, 400, 450].flatMap(at => ['#EXTINF:1.000,', `p0:${at}-${at + 50}`]),
    '#EXT-X-DISCONTINUITY', '#EXT-X-MAP:URI="p1:0-100"', ...[100, 150, 200, 250, 300, 350, 400].flatMap(at => ['#EXTINF:1.000,', `p1:${at}-${at + 50}`]), ''])
  // Hours of a recording are not listed at once: twenty seconds ahead of where the player is taken to be.
  const long = new ShiftPart('long.ts', 0, 0, { written: 4000 * 10 })
  long.kind = 'ts'; long.closed = true; long.ms = 4_000_000
  for (let item = 0; item < 4000; item++) long.segment(item * 10, 10, item * 1000, 1000, true)
  const hours: ShiftSource = { tape: 'long', parts: [long], ended: () => true }
  const early = shiftPlaylist(hours, locateShift(hours.parts, 600_000)!, 0, address)!.split('\n')
  expect(early.filter(line => line.startsWith('p0:')).map(line => line.slice(3))).toEqual(Array.from({ length: 20 }, (_, index) => `${6000 + index * 10}-${6010 + index * 10}`))
  // MPEG-TS has no init segment; and with more to come the list is not over, though the recording is.
  expect(early.some(line => line.startsWith('#EXT-X-MAP') || line === '#EXT-X-ENDLIST')).toBe(false)
  // A request delayed by sleep must not discard the current picture or prefetch minutes of playback.
  const listAt = async (now: number, at?: number) => (await answerShift({ what: 'list', roomId: 7, tape: 'long', owner: 'current', t: 600_000, since: 1000 },
    hours, new AbortController().signal, { position: () => at, now: () => now })).text()
  const initial = await listAt(1000)
  expect(initial.split('\n').filter(line => line.startsWith('#EXTINF:'))).toHaveLength(20)
  expect(await listAt(301_000)).toBe(initial)
  expect(await listAt(301_000, 600_000)).toBe(initial)
  expect(await listAt(-301_000, 600_000)).toBe(initial)
  const resumed = await listAt(-301_000, 605_000)
  expect(resumed.split('\n').filter(line => line.startsWith('#EXTINF:'))).toHaveLength(25)
  expect(resumed).toContain('from=6000&to=6010')
  // Five minutes on it has moved: two minutes behind the player are still there, what is older is counted, not listed.
  const later = shiftPlaylist(hours, locateShift(hours.parts, 600_000)!, 300_000, address)!.split('\n')
  expect(later[3]).toBe('#EXT-X-MEDIA-SEQUENCE:180')
  expect(later.filter(line => line.startsWith('p0:')).length).toBe(140)
  expect(later.find(line => line.startsWith('p0:'))).toBe('p0:7800-7810')
  // Its end, once the player is there: said, so the player knows it has everything.
  const last = shiftPlaylist(hours, locateShift(hours.parts, 3_990_000)!, 0, address)!.split('\n')
  expect(last.filter(line => line.startsWith('p0:')).length).toBe(10)
  expect(last.at(-2)).toBe('#EXT-X-ENDLIST')
  // The window has moved past the first file: the count of files left behind lets the player keep its place.
  const moved = shiftPlaylist(source, start, 126_000, address)!.split('\n')
  expect(moved.slice(3, 6)).toEqual(['#EXT-X-MEDIA-SEQUENCE:6', '#EXT-X-DISCONTINUITY-SEQUENCE:1', '#EXT-X-MAP:URI="p1:0-100"'])
  expect(moved.filter(line => line === '#EXT-X-DISCONTINUITY').length).toBe(0)
  // The recording stops: what is on disk is all of it. (The last segment arrived on disk with the close.)
  disks[1].written = 100 + 8 * 50; parts[1].closed = true; ended = true
  const whole = shiftPlaylist(source, start, 0, address)!.split('\n')
  expect(whole.slice(-3)).toEqual(['p1:450-500', '#EXT-X-ENDLIST', ''])
  // It goes on as FLV (the room's stream changed): the list ends there, for the picture to go on with the other player;
  // and an FLV sending ends where the recording goes on in segments.
  const flv = new ShiftPart('next.flv', 0, 5, { written: 500 })
  flv.base = 16_020; flv.ms = 1000; flv.note(100, 0, {})
  ended = false
  expect(shiftPlaylist({ parts: [...parts, flv], ended: () => false }, start, 0, address)!.split('\n').at(-2)).toBe('#EXT-X-ENDLIST')
  expect(shiftPlaylist({ parts: [flv], ended: () => true }, { index: 0, at: 100, ms: 16_020 }, 0, address)).toBeUndefined()
  expect(shiftResponse({ parts, ended: () => true }, 0, new AbortController().signal).status).toBe(404)

  // A piece of a file, as the list names it: those bytes, and nothing outside what is on disk.
  const file = Uint8Array.from({ length: 500 }, (_, index) => index & 255)
  const open = async () => ({ read: async (into: Uint8Array, offset: number, length: number, position: number) => { into.set(file.subarray(position, position + length), offset); return { bytesRead: Math.min(length, file.length - position), buffer: into } }, close: async () => {} })
  const piece = await shiftPiece(source, 1, 150, 200, { open: open as never })
  expect([piece.status, piece.headers.get('content-type')]).toEqual([200, 'video/mp4'])
  expect([...new Uint8Array(await piece.arrayBuffer())]).toEqual([...file.subarray(150, 200)])
  for (const [part, from, to] of [[1, 450, 501], [1, 200, 200], [2, 0, 10], [1, -1, 10]]) expect((await shiftPiece(source, part, from, to, { open: open as never })).status).toBe(404)
  expect((await shiftPiece({ parts: [flv], ended: () => true }, 0, 0, 100, { open: open as never })).status).toBe(404)
  // What a player asks for, answered: the list with addresses of its own, and a piece.
  const listed = await answerShift({ what: 'list', roomId: 7, tape: 'abc', owner: 'a b', t: 6500, since: 1000 }, source, new AbortController().signal, { now: () => 1000, open: open as never })
  expect(listed.headers.get('content-type')).toBe('application/vnd.apple.mpegurl')
  expect((await listed.text()).split('\n')[6]).toBe('#EXTINF:1.000,')
  expect((await (await answerShift({ what: 'list', roomId: 7, tape: 'abc', owner: 'a b', t: 6500, since: 1000 }, source, new AbortController().signal, { now: () => 1000 })).text()).split('\n')[7]).toBe('kaleido-stream://shift/7/piece?part=0&from=300&to=350&owner=a%20b&tape=abc')
  expect((await answerShift({ what: 'piece', roomId: 7, tape: 'abc', owner: '', part: 0, from: 100, to: 150 }, source, new AbortController().signal, { open: open as never })).status).toBe(200)
  expect((await answerShift({ what: 'list', roomId: 7, tape: 'abc', owner: '', t: 0, since: 0 }, undefined, new AbortController().signal)).status).toBe(404)
})

test('the address a player looks back through', () => {
  expect(parseShiftUrl('kaleido-stream://shift/123?t=45000&n=1&owner=a%20b&tape=abc')).toEqual({ what: 'stream', roomId: 123, owner: 'a b', tape: 'abc', t: 45000 })
  expect(parseShiftUrl('kaleido-stream://shift/123?t=45000&n=1&owner=a%20b')).toMatchObject({ roomId: 0 })
  // What was saved from HLS: its list, which begins at a place and moves on from a moment, and pieces of its files.
  expect(parseShiftUrl('kaleido-stream://shift/123/list.m3u8?t=45000&since=1700000000000&owner=o&tape=abc')).toEqual({ what: 'list', roomId: 123, owner: 'o', tape: 'abc', t: 45000, since: 1_700_000_000_000 })
  expect(parseShiftUrl('kaleido-stream://shift/123/piece?part=2&from=100&to=4096&owner=o&tape=abc')).toEqual({ what: 'piece', roomId: 123, owner: 'o', tape: 'abc', part: 2, from: 100, to: 4096 })
  for (const bad of ['kaleido-stream://shift/5/list.m3u8?t=1', 'kaleido-stream://shift/5/piece?part=1&from=0', 'kaleido-stream://shift/5/piece?part=-1&from=0&to=9', 'kaleido-stream://shift/5/other?t=1', 'kaleido-stream://shift/5/piece/more?part=1&from=0&to=9']) expect(parseShiftUrl(bad)).toMatchObject({ roomId: 0 })
  // The live stream's address is not one.
  expect(parseShiftUrl('kaleido-stream://live/123?qn=10000&owner=a')).toBeUndefined()
  expect(parseShiftUrl('not an address')).toBeUndefined()
  // One that is, but asks for nothing that exists, is answered as such rather than passed on as a live stream.
  for (const bad of ['kaleido-stream://shift/0?t=1', 'kaleido-stream://shift/x?t=1', 'kaleido-stream://shift/5?t=-1', 'kaleido-stream://shift/5?t=abc']) expect(parseShiftUrl(bad)).toMatchObject({ roomId: 0 })
})

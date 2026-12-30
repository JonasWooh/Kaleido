import { expect, spyOn, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FlvRemuxer, KEYFRAME_SLOTS, inspectFlv, keyframesBlock, type FlvPatch } from '../src/main/recorder/flv'
import { advanceFragments, Fmp4Rebase, fragmentTimes, trackTimescales } from '../src/main/recorder/fmp4'
import { PartFile } from '../src/main/recorder/part'
import { captureFlv, captureHls, parseMediaPlaylist, type CaptureDeps } from '../src/main/recorder/capture'
import { clipRange, writeClip } from '../src/main/recorder/clip'
import { locateShift, shiftPiece, shiftPlaylist, type ShiftPart } from '../src/main/recorder/shift'
import type { RecordingChange } from '../src/main/recording-library'
import { Recorder, MIN_FREE_BYTES, type RecorderDeps } from '../src/main/recorder/recorder'
import { RecorderStore, createRecorderService, writableFolder, type FolderIo } from '../src/main/recorder/service'
import { IPC } from '../src/shared/ipc'
import type { RecorderSnapshot } from '../src/shared/recorder'
import { savedQuality, splitLabel, validRecordOptions, validWaitingRooms, MAX_RECORDINGS, clock, fileStamp, megabytes, roomFolderName, safeName, validAutoRooms, type RecorderSettings, type WaitingRecording } from '../src/shared/recorder'
import { NoStreamAddressError, StreamOfflineError, StreamUnplayableError, UnsupportedStreamError, type StreamSource } from '../src/main/bili/stream'
import { tagBytes, type FlvTag } from '../src/main/flv-tags'
import { LiveTap } from '../src/main/live-tap'
import { stitchLive } from '../src/main/live-stitch'
import { Broadcast, chunked, readFrames, type ReadTag } from './support/flv-broadcast'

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
const VIDEO_CONFIG = tag(9, 0, Uint8Array.of(0x17, 0, 0, 0, 0, 1, 2, 3))
const AUDIO_CONFIG = tag(8, 0, Uint8Array.of(0xaf, 0, 0x12, 0x10))
const frame = (ms: number, key: boolean, size = 40): Uint8Array => tag(9, ms, concat(Uint8Array.of(key ? 0x17 : 0x27, 1, 0, 0, 0), new Uint8Array(size).fill(ms & 255)))
const sound = (ms: number): Uint8Array => tag(8, ms, Uint8Array.of(0xaf, 1, 9, 9, 9))
/** A stream joined `base` ms into the broadcast: a keyframe every second, a frame every 40 ms, sound in between. `BIG` frames make a second of it more than one write to disk holds. */
const BIG = 12_000
function liveFlv(base: number, seconds: number, size = 40): Uint8Array {
  const parts = [FLV_HEADER, SCRIPT, VIDEO_CONFIG, AUDIO_CONFIG]
  for (let ms = 0; ms < seconds * 1000; ms += 40) { parts.push(frame(base + ms, ms % 1000 === 0, size)); parts.push(sound(base + ms + 20)) }
  return concat(...parts)
}
const KEYFRAMES_KEY_BYTES = 2 + 'keyframes'.length
const patched = (file: Uint8Array, patches: readonly FlvPatch[]): Uint8Array => { const out = file.slice(); for (const patch of patches) out.set(patch.bytes, patch.at); return out }
/** Collects what a remuxer writes: only what is whole at the last `tag()` counts, as with the real file. */
function collector(split?: (ms: number) => boolean) {
  const files: Uint8Array[][] = [[]]
  let safe = 0
  const sink = { write: (bytes: Uint8Array) => { files.at(-1)!.push(bytes.slice()) }, tag: () => { safe = files.at(-1)!.length },
    split: split && ((ms: number) => { if (!split(ms)) return false; files.push([]); safe = 0; return true }) }
  return { sink, files: () => files.map((pieces, index) => concat(...(index === files.length - 1 ? pieces.slice(0, safe) : pieces))) }
}

test('a live FLV stream becomes a file that starts at zero, whatever the chunks', () => {
  const stream = liveFlv(3_600_000, 5)
  for (const size of [1, 7, 13, 1000, stream.length]) {
    const out = collector(), remux = new FlvRemuxer(out.sink)
    for (let at = 0; at < stream.length; at += size) remux.push(stream.subarray(at, at + size))
    const [file] = out.files(), summary = inspectFlv(file)
    expect(summary).toMatchObject({ complete: true, firstMs: 0, lastMs: 4980, backwards: 0, hasVideoConfig: true, hasAudioConfig: true, keyframes: 5, media: 250 })
    // The description grew by the room for the keyframe index; everything else is the stream's.
    expect(file.length).toBe(stream.length + KEYFRAMES_KEY_BYTES + keyframesBlock([], [], KEYFRAME_SLOTS).length)
    expect(remux.ms).toBe(4980)
    // Before anything is written over it the description says nothing wrong: no length, an index that points nowhere.
    expect(summary).toMatchObject({ descriptions: 1, duration: 0, index: { entries: 1, lastMs: 0 } })
    // The length and the keyframes are written over the description as the file grows and when it is finished.
    expect(inspectFlv(patched(file, remux.patches()))).toMatchObject({ complete: true, media: 250, duration: 4.98, index: { entries: 5, lastMs: 4000, sound: true } })
  }
})

test('the keyframe index: thinned when its room runs out, kept for each file of a split, added to any description', () => {
  // Room for 4 keyframes and a keyframe a second: the spacing doubles each time the room is used up.
  const stream = liveFlv(40_000, 20)
  let out = collector(), remux = new FlvRemuxer(out.sink, 4)
  const lengths: number[] = []
  for (let at = 0; at < stream.length; at += 997) { remux.push(stream.subarray(at, at + 997)); lengths.push(remux.patches()[1].bytes.length) }
  expect(new Set(lengths).size).toBe(1)
  let summary = inspectFlv(patched(out.files()[0], remux.patches()))
  expect(summary).toMatchObject({ keyframes: 20, duration: 19.98, index: { sound: true, lastMs: 16_000 } })
  expect(summary.index!.entries).toBeLessThanOrEqual(4)
  expect(summary.index!.entries).toBeGreaterThanOrEqual(2)

  // Each file of a split has its own, with positions counted from its own start.
  const patchesAtSplit: FlvPatch[][] = []
  out = collector(ms => { if (ms < 3000) return false; patchesAtSplit.push(remux.patches()); return true }); remux = new FlvRemuxer(out.sink, 50)
  remux.push(liveFlv(7_000_000, 10))
  const files = out.files()
  expect(files.length).toBe(3)
  for (const [index, file] of files.entries()) {
    summary = inspectFlv(patched(file, index < 2 ? patchesAtSplit[index] : remux.patches()))
    expect(summary).toMatchObject({ descriptions: 1, hasVideoConfig: true, hasAudioConfig: true, index: { sound: true, entries: index < 2 ? 4 : 2 }, duration: index < 2 ? 3.98 : 1.98 })
  }

  // A stream with no description at all, and one whose description comes late: one description, at the head, ours.
  const late = concat(FLV_HEADER, VIDEO_CONFIG, AUDIO_CONFIG, frame(500, true), frame(540, false), SCRIPT, frame(1500, true), frame(1540, false))
  for (const [bytes, tags] of [[concat(FLV_HEADER, VIDEO_CONFIG, AUDIO_CONFIG, frame(500, true), frame(540, false)), 5], [late, 7]] as const) {
    out = collector(); remux = new FlvRemuxer(out.sink, 8)
    remux.push(bytes)
    const file = patched(out.files()[0], remux.patches())
    expect(file[13]).toBe(18)
    expect(inspectFlv(file)).toMatchObject({ complete: true, tags, descriptions: 1, index: { sound: true, entries: tags === 5 ? 1 : 2 }, duration: tags === 5 ? 0.04 : 1.04 })
  }
  // A description written as an object, not an array, and with fields of its own: they stay, the two are added.
  const own = tag(18, 0, concat(Uint8Array.of(2, 0, 10), ascii('onMetaData'), Uint8Array.of(3, 0, 5), ascii('width'), Uint8Array.of(0, 0x40, 0x9e, 0, 0, 0, 0, 0, 0, 0, 0, 9)))
  out = collector(); remux = new FlvRemuxer(out.sink, 8)
  remux.push(concat(FLV_HEADER, own, VIDEO_CONFIG, frame(0, true), frame(40, false)))
  let file = patched(out.files()[0], remux.patches())
  expect(inspectFlv(file)).toMatchObject({ descriptions: 1, duration: 0.04, index: { sound: true, entries: 1 } })
  expect(Buffer.from(file).includes(Buffer.from(concat(Uint8Array.of(3, 0, 5), ascii('width'), Uint8Array.of(0, 0x40, 0x9e))))).toBe(true)
  // One that lists keyframes already is not touched, and nothing is written over it.
  const indexed = tag(18, 0, concat(Uint8Array.of(2, 0, 10), ascii('onMetaData'), Uint8Array.of(8, 0, 0, 0, 1, 0, 9), ascii('keyframes'), keyframesBlock([], [], 1), Uint8Array.of(0, 0, 9)))
  out = collector(); remux = new FlvRemuxer(out.sink, 8)
  remux.push(concat(FLV_HEADER, indexed, VIDEO_CONFIG, frame(0, true)))
  file = out.files()[0]
  expect(file.subarray(13, 13 + indexed.length)).toEqual(indexed)
  expect(remux.patches()).toEqual([])
  // No room asked for: only the length.
  out = collector(); remux = new FlvRemuxer(out.sink, 0)
  remux.push(liveFlv(0, 1))
  expect(remux.patches().map(patch => patch.bytes.length)).toEqual([8])
  expect(inspectFlv(patched(out.files()[0], remux.patches()))).toMatchObject({ duration: 0.98, descriptions: 1 })
})

test('a stream cut off inside a tag leaves a file that ends on a whole one', () => {
  const stream = liveFlv(50_000, 2)
  const out = collector(), remux = new FlvRemuxer(out.sink)
  remux.push(stream.subarray(0, stream.length - 17))
  const summary = inspectFlv(out.files()[0])
  expect(summary.complete).toBe(true)
  expect(summary.media).toBe(99)
  expect(() => new FlvRemuxer(collector().sink).push(ascii('<html>not a stream at all</html>'))).toThrow('不是 FLV 直播流')
})

test('a jump in the stream\'s clock is closed up, forwards and backwards', () => {
  const parts = [FLV_HEADER, SCRIPT, VIDEO_CONFIG, AUDIO_CONFIG]
  for (let ms = 0; ms < 1000; ms += 40) parts.push(frame(900_000 + ms, ms === 0))
  for (let ms = 0; ms < 1000; ms += 40) parts.push(frame(5_000_000 + ms, ms === 0)) // the streamer's encoder restarted later
  for (let ms = 0; ms < 1000; ms += 40) parts.push(frame(100 + ms, ms === 0)) // and again from the start
  const out = collector(), remux = new FlvRemuxer(out.sink)
  remux.push(concat(...parts))
  const summary = inspectFlv(out.files()[0])
  expect(summary).toMatchObject({ firstMs: 0, backwards: 0, media: 75 })
  // 3 × 960 ms of frames and two joins of 20 ms.
  expect(summary.lastMs).toBe(960 * 3 + 20 * 2)
})

test('splitting starts each file on a keyframe behind its own header and configuration', () => {
  const stream = liveFlv(7_000_000, 10)
  const out = collector(ms => ms >= 3000), remux = new FlvRemuxer(out.sink)
  for (let at = 0; at < stream.length; at += 333) remux.push(stream.subarray(at, at + 333))
  const files = out.files().map(inspectFlv)
  expect(files.length).toBe(3)
  for (const file of files) expect(file).toMatchObject({ complete: true, firstMs: 0, hasVideoConfig: true, hasAudioConfig: true, backwards: 0 })
  // The first keyframe at or after 3 s of picture opens the next file; nothing is lost or doubled.
  expect(files.map(file => file.media)).toEqual([200, 200, 100])
  expect(files.reduce((sum, file) => sum + file.keyframes, 0)).toBe(10)
})

const box = (type: string, ...children: Uint8Array[]): Uint8Array => { const body = concat(...children), out = new Uint8Array(8 + body.length); new DataView(out.buffer).setUint32(0, out.length); out.set(ascii(type), 4); out.set(body, 8); return out }
const u32 = (...values: number[]): Uint8Array => { const out = new Uint8Array(values.length * 4), view = new DataView(out.buffer); values.forEach((value, index) => view.setUint32(index * 4, value)); return out }
const u64 = (value: bigint): Uint8Array => { const out = new Uint8Array(8); new DataView(out.buffer).setBigUint64(0, value); return out }
const trak = (id: number, scale: number): Uint8Array => box('trak', box('tkhd', u32(0, 0, 0, id, 0, 0)), box('mdia', box('mdhd', u32(0, 0, 0, scale, 0, 0))))
const INIT = concat(box('ftyp', ascii('iso5')), box('moov', trak(1, 90_000), trak(2, 48_000)))
const fragment = (video: bigint, audio: bigint): Uint8Array => concat(
  box('moof', box('mfhd', u32(0, 1)), box('traf', box('tfhd', u32(0, 1)), box('tfdt', u32(0x01000000), u64(video))), box('traf', box('tfhd', u32(0, 2)), box('tfdt', u32(0x01000000), u64(audio)))),
  box('mdat', new Uint8Array(32)))

test('a split clip moves 32- and 64-bit segment indexes with decode time in each clock, preserving offsets', () => {
  const scales = trackTimescales(INIT)
  const v0 = box('sidx', u32(0, 1, 1000, 42080, 52, 1, 6430, 2000, 0))
  const v1 = box('sidx', u32(0x01000000, 2, 48000), u64(42n * 48000n + 480n), u64(0n), u32(1, 6430, 96000, 0))
  const bytes = concat(v0, v1, fragment(42n * 90000n, 42n * 48000n + 480n)), original = bytes.slice()
  const clock = new Fmp4Rebase(scales)
  clock.apply(bytes)
  const view = new DataView(bytes.buffer)
  expect(view.getUint32(20)).toBe(80)
  expect(view.getUint32(24)).toBe(52)
  expect(view.getBigUint64(v0.length + 20)).toBe(480n)
  expect(fragmentTimes(concat(INIT, bytes))).toEqual([{ track: 1, seconds: 0 }, { track: 2, seconds: 0.01 }])
  advanceFragments(bytes, clock.taken!, scales)
  expect(bytes).toEqual(original)
})

test('HLS fragments are moved to start at zero, sound and picture by the same moment', () => {
  expect([...trackTimescales(INIT)]).toEqual([[1, 90_000], [2, 48_000]])
  // 62 days in; the sound starts 10 ms after the picture.
  const start = 5_358_936n, rebase = new Fmp4Rebase(trackTimescales(INIT))
  const segments = [0n, 1n, 2n].map(second => fragment((start + second) * 90_000n, (start + second) * 48_000n + 480n))
  for (const segment of segments) rebase.apply(segment)
  const times = fragmentTimes(concat(INIT, ...segments))
  expect(times.filter(time => time.track === 1).map(time => time.seconds)).toEqual([0, 1, 2])
  expect(times.filter(time => time.track === 2).map(time => time.seconds)).toEqual([0.01, 1.01, 2.01])
  // The next file starts at zero again.
  rebase.reset()
  const later = fragment((start + 3n) * 90_000n, (start + 3n) * 48_000n + 480n)
  rebase.apply(later)
  expect(fragmentTimes(concat(INIT, later)).map(time => time.seconds)).toEqual([0, 0.01])
  // Something that is not fragments is left alone.
  const junk = ascii('not an mp4 segment'), same = junk.slice()
  rebase.apply(junk)
  expect(junk).toEqual(same)
})

test('a live playlist is read for what a recorder needs', () => {
  const list = parseMediaPlaylist(['#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-MEDIA-SEQUENCE:120', '#EXT-X-TARGETDURATION:1', '#EXT-X-MAP:URI="h1.m4s"',
    '#EXT-BILI-AUX:a|N|1|2', '#EXTINF:1.00,x', '120.m4s', '#EXT-BILI-AUX:b|K|1|2', '#EXTINF:0.96,x', '121.m4s?x=1', ''].join('\n'))
  expect(list).toMatchObject({ sequence: 120, target: 1, map: 'h1.m4s', ended: false })
  expect(list.segments).toEqual([{ uri: '120.m4s', seconds: 1, keyframe: false, map: 'h1.m4s' }, { uri: '121.m4s?x=1', seconds: 0.96, keyframe: true, map: 'h1.m4s' }])
  expect(parseMediaPlaylist('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nlow/index.m3u8\n').variant).toBe('low/index.m3u8')
  expect(parseMediaPlaylist('#EXTM3U\n#EXTINF:1,\na.ts\n#EXT-X-ENDLIST\n')).toMatchObject({ ended: true, sequence: 0 })
  expect(parseMediaPlaylist('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="k"\n#EXTINF:1,\na.ts\n').unsupported).toBe('直播流已加密')
})

test('names for folders and files are safe on any system', () => {
  expect(safeName('  主播:名字/带*符号?  ')).toBe('主播 名字 带 符号')
  expect(safeName('结尾的点...')).toBe('结尾的点')
  expect(roomFolderName('CON', 5)).toBe('CON_5')
  expect(roomFolderName('///', 5)).toBe('房间_5')
  expect([...safeName('名'.repeat(100))].length).toBe(40)
  expect(fileStamp(new Date(2026, 11, 4, 9, 5, 7))).toBe('20261204-090507')
  expect([clock(0), clock(65_000), clock(3_725_000)]).toEqual(['0:00', '1:05', '1:02:05'])
  expect([megabytes(5 * 1048576), megabytes(300 * 1048576), megabytes(3 * 1073741824)]).toEqual(['5.0 MB', '300 MB', '3.00 GB'])
  expect(validAutoRooms([1, 2])).toBe(true)
  for (const bad of [[1, 1], [0], ['1'], 'x', Array.from({ length: 51 }, (_, i) => i + 1)]) expect(validAutoRooms(bad)).toBe(false)
})

/** A stream whose bytes the test hands out; it ends, breaks or just goes quiet when the test says so. */
function feed() {
  let controller!: ReadableStreamDefaultController<Uint8Array>, opened = 0, cancelled = 0
  const fetch = async (_url: string, init: RequestInit): Promise<Response> => {
    opened++
    const body = new ReadableStream<Uint8Array>({ start(c) { controller = c }, cancel() { cancelled++ } })
    init.signal?.addEventListener('abort', () => { try { controller.error(new DOMException('Aborted', 'AbortError')) } catch { /* closed already */ } }, { once: true })
    return new Response(body, { status: 200 })
  }
  return { fetch, push: (bytes: Uint8Array) => { try { controller.enqueue(bytes) } catch { /* the reader has gone */ } }, end: () => { try { controller.close() } catch { /* gone */ } }, get opened() { return opened }, get cancelled() { return cancelled } }
}
const pause = (ms: number): Promise<void> => new Promise(done => setTimeout(done, ms))
async function until(check: () => boolean, what: string, ms = 3000): Promise<void> {
  const end = Date.now() + ms
  while (!check()) { if (Date.now() > end) throw new Error(`timed out: ${what}`); await pause(5) }
}
let partNumber = 0
function captureDeps(dir: string, fetch: CaptureDeps['fetch'], more: Partial<CaptureDeps> = {}) {
  const paths: string[] = [], closings: Promise<unknown>[] = [], updates: { bytes: number; ms: number; opened?: boolean }[] = []
  const deps: CaptureDeps = { fetch, userAgent: 'test', splitMs: 0, nextPath: extension => { const path = join(dir, `part-${++partNumber}.${extension}`); paths.push(path); return path },
    progress: update => updates.push(update), closing: done => closings.push(done.catch(error => error)), ...more }
  return { deps, paths, closings, updates }
}

test('playlist body stalls retry, user stops immediately, and completed requests detach', async () => {
  for (const mode of ['stall', 'stop', 'bad', 'end', 'flv']) {
    const stop = new AbortController()
    const added = spyOn(stop.signal, 'addEventListener'), removed = spyOn(stop.signal, 'removeEventListener')
    let requests = 0
    const run = captureDeps(tmpdir(), async () => {
      requests++
      if (mode === 'flv') return new Response(new Uint8Array())
      if (mode === 'bad') return new Response('bad')
      if (mode === 'end') return new Response('#EXTM3U\n#EXT-X-ENDLIST')
      return new Response(new ReadableStream({ start(c) {
        c.enqueue(new TextEncoder().encode('#EXTM3U\n'))
        if (mode === 'stop') setTimeout(() => stop.abort(), 0)
      } }))
    }, { stallMs: 20, wait: async () => {} })
    const result = mode === 'flv' ? await captureFlv(['https://test/live'], run.deps, stop.signal)
      : await captureHls(['https://test/list'], 'ts', run.deps, stop.signal)
    expect(result.end).toBe(mode === 'stall' || mode === 'bad' ? 'failed' : mode === 'stop' ? 'stopped' : 'ended')
    expect(requests).toBe(mode === 'stall' || mode === 'bad' ? 3 : 1)
    expect(removed.mock.calls.length).toBe(added.mock.calls.length)
  }
})

test('one FLV connection: saved as it arrives, ended by the stream, a stop, or silence', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-rec-flv-'))
  try {
    const stream = liveFlv(1_000_000, 4)
    // Ended by the stream.
    let source = feed(), run = captureDeps(dir, source.fetch)
    let result = captureFlv(['https://a.example/live.flv'], run.deps, new AbortController().signal)
    await until(() => source.opened === 1, 'connected')
    source.push(stream.subarray(0, 5000)); source.push(stream.subarray(5000)); source.end()
    expect(await result).toEqual({ end: 'ended', error: undefined, ms: 3980 })
    await Promise.all(run.closings)
    let saved = inspectFlv(readFileSync(run.paths[0]))
    expect(saved).toMatchObject({ complete: true, firstMs: 0, lastMs: 3980, media: 200, duration: 3.98, descriptions: 1, index: { entries: 4, lastMs: 3000, sound: true } })
    // Stopped in the middle of a tag: what was whole is on disk, the rest is dropped.
    source = feed(); run = captureDeps(dir, source.fetch)
    const stop = new AbortController()
    result = captureFlv(['https://a.example/live.flv'], run.deps, stop.signal)
    await until(() => source.opened === 1, 'connected')
    source.push(stream.subarray(0, stream.length - 30))
    await pause(20)
    stop.abort()
    expect((await result).end).toBe('stopped')
    await Promise.all(run.closings)
    saved = inspectFlv(readFileSync(run.paths[0]))
    // The last 30 bytes were a whole sound tag (20) and the end of the frame before it.
    expect(saved).toMatchObject({ complete: true, media: 198 })
    // Silence: the watchdog ends it, and what came before is kept.
    source = feed(); run = captureDeps(dir, source.fetch, { stallMs: 1 })
    result = captureFlv(['https://a.example/live.flv'], run.deps, new AbortController().signal)
    await until(() => source.opened === 1, 'connected')
    source.push(stream.subarray(0, 8000))
    expect((await result).end).toBe('stalled')
    await Promise.all(run.closings)
    expect(inspectFlv(readFileSync(run.paths[0])).complete).toBe(true)
    // Nothing but a header and the configuration: no picture, so no file is left behind.
    source = feed(); run = captureDeps(dir, source.fetch)
    result = captureFlv(['https://a.example/live.flv'], run.deps, new AbortController().signal)
    await until(() => source.opened === 1, 'connected')
    source.push(concat(FLV_HEADER, SCRIPT, VIDEO_CONFIG)); source.end()
    expect(await result).toMatchObject({ end: 'ended', ms: 0 })
    await Promise.all(run.closings)
    expect(existsSync(run.paths[0])).toBe(false)
    // …and it was never told of: a file counts, and the recording has begun, once picture or sound is in it.
    expect(run.updates).toEqual([])
    // A picture tag cut off before its end does not count either.
    source = feed(); run = captureDeps(dir, source.fetch)
    result = captureFlv(['https://a.example/live.flv'], run.deps, new AbortController().signal)
    await until(() => source.opened === 1, 'connected')
    source.push(concat(FLV_HEADER, SCRIPT, VIDEO_CONFIG, frame(0, true).subarray(0, 20))); source.end()
    expect(await result).toMatchObject({ end: 'ended', ms: 0 })
    await Promise.all(run.closings)
    expect([existsSync(run.paths[0]), run.updates]).toEqual([false, []])
    // The first whole one is told of at once, with what the file holds so far.
    source = feed(); run = captureDeps(dir, source.fetch)
    const halt = new AbortController()
    result = captureFlv(['https://a.example/live.flv'], run.deps, halt.signal)
    await until(() => source.opened === 1, 'connected')
    source.push(concat(FLV_HEADER, SCRIPT, VIDEO_CONFIG, AUDIO_CONFIG))
    await pause(20)
    expect(run.updates).toEqual([])
    source.push(frame(0, true))
    await until(() => run.updates.length === 1, 'told of')
    expect(run.updates[0]).toMatchObject({ opened: true, ms: 0 })
    expect(run.updates[0].bytes).toBeGreaterThan(0)
    halt.abort()
    await result; await Promise.all(run.closings)
    expect(inspectFlv(readFileSync(run.paths[0]))).toMatchObject({ complete: true, media: 1 })
    // No host answers: a failure, and no file was ever named.
    run = captureDeps(dir, async () => new Response('gone', { status: 404 }))
    expect(await captureFlv(['https://a.example/x.flv', 'https://b.example/x.flv'], run.deps, new AbortController().signal)).toMatchObject({ end: 'failed', ms: 0 })
    expect(run.paths).toEqual([])
    // A page instead of a stream is a failure too, not a file.
    run = captureDeps(dir, async () => new Response('<html>blocked</html>', { status: 200 }))
    expect(await captureFlv(['https://a.example/x.flv'], run.deps, new AbortController().signal)).toMatchObject({ end: 'failed', error: '不是 FLV 直播流' })
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('a file that cannot be written ends the connection as a disk failure', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-rec-disk-'))
  try {
    // The folder's place is taken by a file: nothing can be created inside it.
    writeFileSync(join(dir, 'taken'), 'x')
    const source = feed(), run = captureDeps(dir, source.fetch, { nextPath: () => join(dir, 'taken', 'part.flv') })
    const result = captureFlv(['https://a.example/live.flv'], run.deps, new AbortController().signal)
    await until(() => source.opened === 1, 'connected')
    const stream = liveFlv(0, 30, BIG)
    for (let at = 0; at < stream.length; at += 100_000) { source.push(stream.subarray(at, at + 100_000)); await pause(2) }
    expect((await result).end).toBe('disk')
    expect(source.cancelled).toBe(1)
    // An existing file is never written over.
    const part = new PartFile(join(dir, 'taken'))
    part.write(Uint8Array.of(1)); part.mark()
    await expect(part.flush()).rejects.toThrow()
    await part.close().catch(() => {})
    expect(readFileSync(join(dir, 'taken'), 'utf8')).toBe('x')
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('100 manifest and 100 segment reads leave no listener on the session', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-listeners-'))
  try {
    const stop = new AbortController()
    const added = spyOn(stop.signal, 'addEventListener'), removed = spyOn(stop.signal, 'removeEventListener')
    let sequence = 0
    const run = captureDeps(dir, async url => {
      if (!url.endsWith('/list')) return new Response(Uint8Array.of(1))
      sequence++
      return new Response(`#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:${sequence}\n#EXTINF:1,\n${sequence}.ts\n${sequence === 100 ? '#EXT-X-ENDLIST' : ''}`)
    }, { wait: async () => { expect(removed.mock.calls.length).toBe(added.mock.calls.length) } })
    expect((await captureHls(['https://test/list'], 'ts', run.deps, stop.signal)).end).toBe('ended')
    expect(added.mock.calls.length).toBe(200)
    expect(removed.mock.calls.length).toBe(200)
    await Promise.all(run.closings)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('HLS exposes the first playable segment of each file before waiting for the next playlist', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-rec-hls-open-'))
  try {
    // A small 1 s segment can arrive just before the file's first timed flush.
    // Waiting for the third would leave the previous file as the live edge for 3 s.
    let sequence = 0, now = 1000
    const parts: ShiftPart[] = [], samples: [number, boolean, number][] = []
    const run = captureDeps(dir, async url => {
      if (!url.endsWith('/list')) return new Response(Uint8Array.of(sequence))
      sequence++
      return new Response(`#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:${sequence}\n#EXTINF:1,\n#EXT-BILI-AUX:x|${sequence % 2 ? 'K' : 'P'}|x\n${sequence}.ts\n${sequence === 4 ? '#EXT-X-ENDLIST' : ''}`)
    }, { now: () => now, splitMs: 2000, shift: part => parts.push(part), wait: async () => {
      const part = parts.at(-1)!
      samples.push([parts.length, part.playable, part.written])
      now += 999
    } })
    const result = await captureHls(['https://test/list'], 'ts', run.deps, new AbortController().signal)
    await Promise.all(run.closings)
    expect(result).toMatchObject({ end: 'ended', ms: 4000 })
    expect(samples).toEqual([[1, true, 1], [1, true, 1], [2, true, 1]])
    expect(run.paths.map(path => [...readFileSync(path)])).toEqual([[1, 2], [3, 4]])
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('a clip freezes only complete tags, remuxes every split once, and removes only its own failed output', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-short-flv-'))
  try {
    const parts: ShiftPart[] = []
    const source = new ReadableStream<Uint8Array>({ start(out) {
      out.enqueue(concat(liveFlv(80000, 74), frame(154000, true).subarray(0, 19)))
      out.close()
    } })
    const run = captureDeps(dir, async () => new Response(source), {
      splitMs: 5000, shift: part => { part.base = part.offset; parts.push(part) },
    })
    const result = await captureFlv(['https://a.example/live'], run.deps, new AbortController().signal)
    expect(result.end).toBe('ended')
    const range = clipRange(parts, 300)!
    expect(range.ms).toBe(60980)
    const clip = await writeClip(parts, range, dir, '测试/主播', 12, async () => 1e11)
    await Promise.all(run.closings)
    expect(clip.ms).toBe(range.ms)
    expect(clip.path).toStartWith(join(dir, roomFolderName('测试/主播', 12)))
    expect(clip.path).toEndWith('片段.flv')
    const bytes = readFileSync(clip.path)
    expect(clip.bytes).toBe(bytes.length)
    expect(inspectFlv(bytes)).toMatchObject({ firstMs: 0, lastMs: 60980, duration: 60.98, keyframes: 61,
      complete: true, hasVideoConfig: true, hasAudioConfig: true, media: 3050, descriptions: 1, backwards: 0 })
    const short = clipRange(parts, 30)!
    expect(short.ms).toBe(30980)
    await expect(writeClip(parts, short, dir, 'A', 12, async () => MIN_FREE_BYTES + 8)).rejects.toThrow('1 GB')
    expect(existsSync(join(dir, roomFolderName('A', 12)))).toBe(false)
    const target = join(dir, roomFolderName('测试/主播', 12)), old = readdirSync(target)
    await rm(parts.at(-1)!.path)
    await expect(writeClip(parts, short, dir, '测试/主播', 12, async () => 1e11)).rejects.toThrow()
    expect(readdirSync(target)).toEqual(old)
    expect(readFileSync(clip.path).equals(bytes)).toBe(true)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('saving a clip keeps both MP4 clocks, skips a broken timeline, and copies TS from independent segments', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-short-hls-'))
  try {
    for (const kind of ['fmp4', 'ts'] as const) {
      const lines = ['#EXTM3U'], parts: ShiftPart[] = []
      if (kind === 'fmp4') lines.push('#EXT-X-MAP:URI="a.init"')
      for (let i = 0; i < 77; i++) {
        if (i === 8) lines.push('#EXT-X-DISCONTINUITY')
        lines.push('#EXTINF:1,', `#EXT-BILI-AUX:x|${i%2 ? 'P' : 'K'}|x`, `${i}.m4s`)
      }
      lines.push('#EXT-X-ENDLIST')
      const run = captureDeps(dir, async url => {
        if (url.endsWith('m3u8')) return new Response(lines.join('\n'))
        if (url.endsWith('.init')) return new Response(INIT.slice())
        const i = Number(/(\d+)\.m4s/.exec(url)![1]), at = BigInt(864000 + i)
        return new Response(kind === 'ts' ? Uint8Array.of(i) : fragment(at * 90_000n, at * 48_000n + 480n))
      }, { splitMs: 5000, shift: part => { part.base = part.offset; parts.push(part) } })
      const capture = await captureHls(['https://a.example/index.m3u8'], kind, run.deps, new AbortController().signal)
      expect(capture.end).toBe('ended')
      await Promise.all(run.closings)
      const range = clipRange(parts, 120)!
      expect(range.start.ms).toBe(16000)
      expect(range.ms).toBe(61000)
      expect(clipRange(parts.slice(0,3), 60)?.ms).toBe(6000)
      const before = run.paths.map(path => readFileSync(path))
      const clip = await writeClip(parts, range, dir, 'ABC', 34, async () => 1e11)
      const bytes = readFileSync(clip.path)
      if (kind === 'fmp4') {
        expect(clip.path).toEndWith('片段.mp4')
        expect(fragmentTimes(bytes)).toEqual(Array.from({length:61}, (_,i) => [{track:1,seconds:i},{track:2,seconds:i+0.01}]).flat())
      } else {
        expect(clip.path).toEndWith('片段.ts')
        expect([...bytes]).toEqual(Array.from({length:61},(_,i)=>i+16))
      }
      expect(clip.ms).toBe(range.ms)
      expect(run.paths.every((path,i) => readFileSync(path).equals(before[i]))).toBe(true)
    }
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('HLS playback restores timestamps at ordinary splits, starts fresh on new maps and decoder resets, and leaves files unchanged', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-rec-hls-clock-'))
  try {
    const times = [100, 101, 102, 103, 0, 1, 0, 1, 2]
    const lines = ['#EXTM3U', '#EXT-X-MAP:URI="a.init"']
    for (let i = 0; i < times.length; i++) {
      if (i === 4) lines.push('#EXT-X-MAP:URI="b.init"')
      if (i === 8) lines.push('#EXT-X-DISCONTINUITY')
      lines.push('#EXTINF:1,', `${i}.m4s`)
    }
    lines.push('#EXT-X-ENDLIST')
    const parts: ShiftPart[] = []
    const run = captureDeps(dir, async url => {
      if (url.endsWith('m3u8')) return new Response(lines.join('\n'))
      if (url.endsWith('.init')) return new Response(INIT.slice())
      const at = BigInt(times[Number(/(\d+)\.m4s/.exec(url)![1])])
      return new Response(fragment(at * 90_000n, at * 48_000n))
    }, { splitMs: 2000, shift: part => { part.base = part.offset; parts.push(part) } })
    const result = await captureHls(['https://a.example/index.m3u8'], 'fmp4', run.deps, new AbortController().signal)
    expect(result).toMatchObject({ end: 'ended', ms: 9000 })
    await Promise.all(run.closings)
    expect(parts.map(part => part.continuous)).toEqual([false, true, false, false, false])
    const source = { parts, ended: () => true }
    const list = shiftPlaylist(source, locateShift(parts, 0)!, 0, index => String(index))!
    expect(list.split('\n').filter(line => line === '#EXT-X-DISCONTINUITY')).toHaveLength(3)
    for (const [index, part] of parts.entries()) {
      const original = readFileSync(part.path)
      const response = await shiftPiece(source, index, part.segAt[0], part.segAt[0] + part.segSize[0])
      expect(response.status).toBe(200)
      const decoded = fragmentTimes(concat(INIT, new Uint8Array(await response.arrayBuffer())))
      expect(decoded.map(track => track.seconds)).toEqual(index === 1 ? [2, 2] : [0, 0])
      expect(readFileSync(part.path)).toEqual(original)
    }
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('a new HLS init with a restarted media sequence retains even an equal-length replacement playlist', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-rec-hls-sequence-'))
  try {
    let reads = 0
    const parts: ShiftPart[] = []
    const run = captureDeps(dir, async url => {
      if (url.endsWith('m3u8')) {
        const id = ++reads === 1 ? 'a' : 'b'
        return new Response(['#EXTM3U', '#EXT-X-MEDIA-SEQUENCE:0', `#EXT-X-MAP:URI="${id}.init"`,
          '#EXTINF:1,', `${id}0.m4s`, '#EXTINF:1,', `${id}1.m4s`, reads === 3 ? '#EXT-X-ENDLIST' : ''].join('\n'))
      }
      if (url.endsWith('.init')) return new Response(INIT.slice())
      const at = BigInt(url.endsWith('0.m4s') ? 0 : 1)
      return new Response(fragment(at * 90_000n, at * 48_000n))
    }, { shift: part => parts.push(part), wait: async () => {} })
    const result = await captureHls(['https://a.example/index.m3u8'], 'fmp4', run.deps, new AbortController().signal)
    await Promise.all(run.closings)
    expect(result).toMatchObject({ end: 'ended', ms: 4000 })
    expect(parts.map(part => [part.offset, part.continuous])).toEqual([[0, false], [2000, false]])
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('an HLS stream: new segments are appended, a new init segment or the split length starts a file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-rec-hls-'))
  try {
    const start = 9_000_000n
    const segment = (n: number): Uint8Array => fragment((start + BigInt(n)) * 90_000n, (start + BigInt(n)) * 48_000n)
    let first = 100, count = 3, map = 'init-a.m4s', ended = false, playlistFails = 0
    const asked: string[] = []
    const fetch = async (url: string): Promise<Response> => {
      asked.push(new URL(url).pathname)
      if (url.endsWith('index.m3u8')) {
        if (playlistFails > 0) { playlistFails--; return new Response('busy', { status: 503 }) }
        const lines = ['#EXTM3U', `#EXT-X-MEDIA-SEQUENCE:${first}`, '#EXT-X-TARGETDURATION:1', `#EXT-X-MAP:URI="${map}"`]
        for (let n = first; n < first + count; n++) lines.push(`#EXT-BILI-AUX:x|${n % 2 === 0 ? 'K' : 'N'}|0`, '#EXTINF:1.0,', `${n}.m4s`)
        if (ended) lines.push('#EXT-X-ENDLIST')
        return new Response(lines.join('\n'), { status: 200 })
      }
      if (url.includes('init-')) return new Response(INIT.slice(), { status: 200 })
      const n = Number(/(\d+)\.m4s/.exec(url)![1])
      // One segment cannot be had: it is left out and the recording goes on.
      return n === 104 ? new Response('gone', { status: 404 }) : new Response(segment(n), { status: 200 })
    }
    const stop = new AbortController()
    const told: ShiftPart[] = []
    const run = captureDeps(dir, fetch, { splitMs: 4000, wait: async () => { await pause(5) }, shift: part => { part.base = part.offset; told.push(part) } })
    const result = captureHls(['https://a.example/live/index.m3u8'], 'fmp4', run.deps, stop.signal)
    await until(() => asked.includes('/live/102.m4s'), 'the first playlist was saved')
    // The first file starts on the first segment marked as starting with a keyframe (100).
    first = 102; count = 5 // 102 … 106: 103, 105, 106 are new, 104 is missing
    await until(() => asked.includes('/live/106.m4s'), 'the new segments were saved')
    playlistFails = 2 // two failed reads in a row are ridden out
    first = 107; count = 2 // 107, 108
    await until(() => asked.includes('/live/108.m4s'), 'saved after the failed reads')
    map = 'init-b.m4s'; first = 109; count = 2 // another init segment: another file
    await until(() => asked.includes('/live/110.m4s'), 'saved behind the new init segment')
    ended = true
    expect(await result).toMatchObject({ end: 'ended' })
    await Promise.all(run.closings)
    const files = run.paths.map(path => fragmentTimes(readFileSync(path)).filter(time => time.track === 1).map(time => time.seconds))
    // 100–103; 105–108 after the missing segment; 109–110 under another init segment.
    expect(files).toEqual([[0, 1, 2, 3], [0, 1, 2, 3], [0, 1]])
    expect(run.paths.every(path => path.endsWith('.mp4'))).toBe(true)
    // Every file begins with the init segment it belongs to.
    for (const path of run.paths) expect([...trackTimescales(readFileSync(path))].length).toBe(2)
    // Each file is told of once, with its first segment already in it behind the init segment.
    const opened = run.updates.filter(update => update.opened)
    expect(opened.length).toBe(3)
    expect(opened.every(update => update.bytes > INIT.length)).toBe(true)

    // 回看: each file is told of with where its segments lie, which of them a picture can start on (those the playlist
    // marked as starting with a keyframe), and where it is on the connection's clock.
    expect(told.map(part => [part.kind, part.offset, part.ms, part.closed, part.init])).toEqual([['fmp4', 0, 4000, true, INIT.length], ['fmp4', 4000, 3000, true, INIT.length], ['fmp4', 7000, 1000, true, INIT.length]])
    expect(told.map(part => part.segMs)).toEqual([[0, 1000, 2000, 3000], [0, 1000, 2000], [0]])
    expect(told.map(part => part.keyMs)).toEqual([[0, 2000], [0, 2000], [0]])
    const one = fragment(0n, 0n).length
    for (const [index, part] of told.entries()) {
      const skipped = index > 0 ? 1 : 0
      expect(part.segAt).toEqual(part.segMs.map((_, item) => INIT.length + (item + skipped) * one))
      expect(part.segAt.at(-1)! + part.segSize.at(-1)!).toBe(readFileSync(run.paths[index]).length)
      expect(part.written).toBe(readFileSync(run.paths[index]).length)
    }
    expect(told.map(part => [...part.zero!])).toEqual([100n, 105n, 109n].map(second => [[1, (start + second) * 90_000n], [2, (start + second) * 48_000n]]))
    // Both an interruption and an init change require a new clock. 105 and 109 stay on disk but cannot start it.
    const source = { parts: told, ended: () => true }
    const list = shiftPlaylist(source, locateShift(told, 0)!, 0, (part, from, to) => `${part}/${from}/${to}`)!.split('\n')
    expect(list.filter(line => line.startsWith('#EXT-X-MAP')).length).toBe(3)
    expect(list.filter(line => line === '#EXT-X-DISCONTINUITY')).toHaveLength(2)
    expect(list.filter(line => /^\d/.test(line))).toHaveLength(8)
    for (const index of [1, 2]) {
      expect(list.find(line => line.startsWith(`${index}/`))?.split('/')[1]).toBe(String(INIT.length + one))
      expect(locateShift(told, told[index].base)).toMatchObject({ index, at: INIT.length + one })
    }
    expect(list.at(-2)).toBe('#EXT-X-ENDLIST')
    // The first independent segments of these files start at one second in their respective files.
    const timesOf = async (part: number, item: number): Promise<number[]> => fragmentTimes(concat(INIT, new Uint8Array(await (await shiftPiece(source, part, told[part].segAt[item], told[part].segAt[item] + told[part].segSize[item])).arrayBuffer()))).map(time => time.seconds)
    expect(await timesOf(0, 3)).toEqual([3, 3])
    expect(await timesOf(1, 0)).toEqual([1, 1])
    expect(await timesOf(1, 2)).toEqual([3, 3])
    expect(await timesOf(2, 0)).toEqual([1, 1])
    expect(files).toEqual(run.paths.map(path => fragmentTimes(readFileSync(path)).filter(time => time.track === 1).map(time => time.seconds)))
    // The init segment is given as it is.
    expect([...new Uint8Array(await (await shiftPiece(source, 1, 0, INIT.length)).arrayBuffer())]).toEqual([...INIT])
    // Three playlist reads that all fail end the connection.
    const failing = captureDeps(dir, async () => new Response('no', { status: 500 }), { wait: async () => {} })
    expect(await captureHls(['https://a.example/live/index.m3u8'], 'fmp4', failing.deps, new AbortController().signal)).toMatchObject({ end: 'failed', ms: 0 })
    expect(failing.paths).toEqual([])
  } finally { await rm(dir, { recursive: true, force: true }) }
})

/** A recorder over a made-up site: each room is live or not, and its stream is whatever the test feeds. */
function world(dir: string, settings: Partial<RecorderSettings> = {}) {
  const live = new Map<number, number>(), feeds = new Map<number, ReturnType<typeof feed>[]>(), asked = { playInfo: 0, rooms: 0, qn: [] as number[] }
  const current: RecorderSettings = { qn: 10000, splitMinutes: 0, autoRooms: [], ...settings }
  let free: number | undefined = undefined, changes = 0, playInfoFails = 0, folder = dir
  const freeOf = new Map<string, number>()
  /** The best quality a room has, where that is not 原画: asked for more, this is what it gives. */
  const best = new Map<number, number>(), NAMES = [{ qn: 10000, name: '原画' }, { qn: 400, name: '蓝光' }, { qn: 250, name: '超清' }]
  const source = (roomId: number, wanted: number): StreamSource => ({ roomId, liveStatus: 1, qn: Math.min(wanted, best.get(roomId) ?? 10000), qualities: NAMES, codec: 'avc', urls: [`https://cdn.example/${roomId}.flv`] })
  const deps: RecorderDeps = {
    playInfo: async (roomId, qn) => { asked.playInfo++; asked.qn.push(qn); if (playInfoFails > 0) { playInfoFails--; throw new Error('没有取到直播流，请稍后重试') } if (live.get(roomId) !== 1) throw new Error('主播未开播'); return source(roomId, qn) },
    rooms: async ids => { asked.rooms++; return new Map(ids.map(id => [id, { roomId: id, anchorName: `主播${id}`, title: '', liveStatus: (live.get(id) ?? 0) as 0 | 1 | 2 }])) },
    fetch: async (url, init) => { const roomId = Number(/(\d+)\.flv/.exec(url)![1]); const next = feed(); (feeds.get(roomId) ?? feeds.set(roomId, []).get(roomId)!).push(next); return next.fetch(url, init) },
    userAgent: 'test', settings: () => current, folder: () => folder, diskSpace: async at => {
      const freeBytes = freeOf.get(at) ?? free
      return freeBytes === undefined ? undefined : { device: 1n, freeBytes }
    }, exists: existsSync, changed: () => { changes++ },
    wait: async (_ms, signal) => { if (!signal.aborted) await pause(5) }, stallMs: 60_000,
  }
  const recorder = new Recorder(deps)
  return { recorder, live, feeds, asked, current, deps, freeOf, best, get changes() { return changes }, set free(value: number | undefined) { free = value }, set playInfoFails(value: number) { playInfoFails = value }, set folder(value: string) { folder = value },
    feedOf: async (roomId: number, index = 0) => { await until(() => (feeds.get(roomId)?.length ?? 0) > index && feeds.get(roomId)![index].opened === 1, `room ${roomId} connected (${index})`); return feeds.get(roomId)![index] },
    files: (roomId: number) => { const at = join(dir, `主播${roomId}_${roomId}`); return existsSync(at) ? readdirSync(at).sort() : [] },
    state: (roomId: number) => recorder.list().find(item => item.roomId === roomId) }
}

test('a recording started by hand with its own quality and splitting uses them, and leaves the settings alone', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-rec-options-'))
  try {
    const w = world(dir, { qn: 10000, splitMinutes: 0 })
    w.live.set(1, 1); w.live.set(2, 1)
    w.recorder.start(1, { qn: 250, splitMinutes: 30 })
    w.recorder.start(2)
    await w.feedOf(1); await w.feedOf(2)
    // The stream was asked for at the chosen quality; the other recording follows the settings.
    expect([...w.asked.qn].sort((a, b) => a - b)).toEqual([250, 10000])
    expect(w.state(1)).toMatchObject({ qn: 250, splitMinutes: 30, auto: false })
    expect(w.state(2)?.qn).toBeUndefined(); expect(w.state(2)?.splitMinutes).toBeUndefined()
    expect(w.current).toMatchObject({ qn: 10000, splitMinutes: 0 })
    // A change of the settings reaches the one that follows them at its next connection, not the one with its own.
    w.current.qn = 400; w.asked.qn.length = 0
    ;(await w.feedOf(1)).end(); (await w.feedOf(2)).end()
    await w.feedOf(1, 1); await w.feedOf(2, 1)
    expect([...w.asked.qn].sort((a, b) => a - b)).toEqual([250, 400])
    await w.recorder.stopAll()
    // What is accepted as the options of one recording.
    for (const good of [undefined, {}, { qn: 400 }, { splitMinutes: 0 }, { qn: 150, splitMinutes: 120 }]) expect(validRecordOptions(good)).toBe(true)
    for (const bad of [null, 'x', 5, [], { qn: 1 }, { qn: '400' }, { splitMinutes: -5 }, { splitMinutes: 1.5 }, { qn: 400, folder: 'C:/x' }]) expect(validRecordOptions(bad)).toBe(false)
    expect([splitLabel(0), splitLabel(30), splitLabel(120), splitLabel(90)]).toEqual(['不分段', '每 30 分钟', '每 2 小时', '每 90 分钟'])
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('recording by hand: one broadcast, reconnecting while the room is live, over when it is not', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-rec-manual-'))
  try {
    const w = world(dir)
    const changes: RecordingChange[] = []
    w.deps.library = { record: change => changes.push(change) }
    // Offline: not refused. The room waits for its next broadcast, and nothing is written.
    w.recorder.start(1)
    await until(() => w.state(1)?.phase === 'waiting', 'an offline room waits')
    expect(w.state(1)).toMatchObject({ auto: false, name: '主播1' })
    expect(w.state(1)?.message).toBeUndefined()
    expect(w.files(1)).toEqual([])
    // Live, and started again by hand: the wait is over; a second start of the same room changes nothing.
    w.live.set(1, 1)
    w.recorder.start(1); w.recorder.start(1)
    expect(w.recorder.list().length).toBe(1)
    expect(w.state(1)?.phase).toBe('connecting')
    let stream = await w.feedOf(1)
    stream.push(liveFlv(500_000, 3, BIG))
    await until(() => w.state(1)?.phase === 'recording' && w.state(1)!.bytes > 0, 'recording')
    expect(w.state(1)).toMatchObject({ name: '主播1', files: 1 })
    // The stream breaks while the room is still live: connected again, into a new file.
    stream.end()
    stream = await w.feedOf(1, 1)
    expect(w.state(1)?.files).toBe(1)
    stream.push(liveFlv(900_000, 2, BIG))
    await until(() => w.state(1)?.files === 2, 'a second file')
    // The broadcast ends: the stream closes and the room says it is offline.
    w.live.set(1, 0)
    stream.end()
    await until(() => !w.state(1), 'over')
    const opened = changes.filter(update => update.type === 'open')
    expect(opened.map(update => update.gap)).toEqual([false, true])
    expect(opened[0].show).toEqual(opened[1].show)
    expect(changes.filter(update => update.type === 'closed').map(update => update.saved.bytes))
      .toEqual(opened.map(update => readFileSync(update.path).byteLength))
    expect(changes.at(-1)).toMatchObject({ type: 'finish', showId: opened[0].show.id })
    const files = w.files(1)
    expect(files.length).toBe(2)
    expect(files.every(name => /^\d{8}-\d{6}(-\d+)?\.flv$/.test(name))).toBe(true)
    for (const name of files) expect(inspectFlv(readFileSync(join(dir, '主播1_1', name)))).toMatchObject({ complete: true, firstMs: 0 })
    // Stopped by hand in the middle: the file is closed and whole when `stop` resolves.
    w.live.set(2, 1)
    w.recorder.start(2)
    stream = await w.feedOf(2)
    stream.push(liveFlv(0, 2).subarray(0, 9000))
    await pause(20)
    await w.recorder.stop(2)
    expect(w.state(2)).toBeUndefined()
    expect(w.files(2).length).toBe(1)
    expect(inspectFlv(readFileSync(join(dir, '主播2_2', w.files(2)[0]))).complete).toBe(true)
    // Stopped while the stream was still being looked up: nothing is opened afterwards.
    w.live.set(3, 1)
    w.recorder.start(3)
    await w.recorder.stop(3)
    await pause(30)
    expect(w.feeds.get(3)).toBeUndefined()
    expect(w.files(3)).toEqual([])
    // No more than the limit at once.
    for (let roomId = 10; roomId < 10 + MAX_RECORDINGS; roomId++) { w.live.set(roomId, 1); w.recorder.start(roomId) }
    expect(() => w.recorder.start(99)).toThrow(`最多同时录 ${MAX_RECORDINGS} 个直播间`)
    await w.recorder.stopAll()
    expect(w.recorder.list()).toEqual([])
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('the automatic list: started when a room is found live, once per broadcast, and left alone after a stop', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-rec-auto-'))
  try {
    const w = world(dir, { autoRooms: [5, 6] })
    await w.recorder.tick()
    expect(w.recorder.list()).toEqual([])
    // Found live by the regular look.
    w.live.set(5, 1)
    await w.recorder.tick(); await w.recorder.tick() // every second tick looks
    await until(() => !!w.state(5), 'started by itself')
    expect(w.state(5)?.auto).toBe(true)
    let stream = await w.feedOf(5)
    stream.push(liveFlv(0, 2, BIG))
    await until(() => w.state(5)?.phase === 'recording', 'recording')
    // Looked at again while recording: no second session, no second connection.
    await w.recorder.tick(); await w.recorder.tick()
    expect(w.feeds.get(5)!.length).toBe(1)
    // Stopped by hand during the broadcast: the list leaves it alone, however often it looks…
    await w.recorder.stop(5)
    for (let i = 0; i < 4; i++) await w.recorder.tick()
    expect(w.state(5)).toBeUndefined()
    // …until the room has been offline and comes back.
    w.live.set(5, 0)
    await w.recorder.tick(); await w.recorder.tick()
    w.live.set(5, 1)
    await w.recorder.tick(); await w.recorder.tick()
    await until(() => !!w.state(5), 'the next broadcast is recorded again')
    stream = await w.feedOf(5, 1)
    stream.push(liveFlv(0, 1))
    // The broadcast ends by itself: over, and not started again by a status read that lags behind.
    w.live.set(5, 0); stream.end()
    await until(() => !w.state(5), 'over')
    w.live.set(5, 1) // the read still says live
    await w.recorder.tick(); await w.recorder.tick()
    expect(w.state(5)).toBeUndefined()
    await w.recorder.stopAll()
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('a room\'s own "went live" push starts at once and rides out the first seconds without a stream', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-rec-hint-'))
  try {
    const w = world(dir, { autoRooms: [7] })
    // Not listed: nothing happens.
    w.recorder.observe(8, 1)
    expect(w.recorder.list()).toEqual([])
    // The push is ahead of the site: the stream is not there yet and the status read still says offline.
    w.playInfoFails = 3
    w.recorder.observe(7, 1)
    w.recorder.observe(7, 1) // pushes repeat
    expect(w.recorder.list().length).toBe(1)
    await until(() => w.asked.playInfo >= 3, 'tried again')
    expect(w.state(7)?.phase).toBe('connecting')
    w.live.set(7, 1)
    const stream = await w.feedOf(7)
    stream.push(liveFlv(0, 2, BIG))
    await until(() => w.state(7)?.phase === 'recording', 'recording once the stream is there')
    // An "offline" push does not stop the recording by itself (the stream's end does); it only frees the next start.
    w.recorder.observe(7, 0)
    expect(w.state(7)?.phase).toBe('recording')
    await w.recorder.stopAll()
    expect(w.files(7).length).toBe(1)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('all eight streams share one estimate from confirmed writes, then a stop, read failure and low-space stop retire it', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-rec-space-'))
  const w = world(dir)
  let now = 1_700_000_000_000
  const recorder = new Recorder({ ...w.deps, now: () => now })
  try {
    const rooms = Array.from({ length: MAX_RECORDINGS }, (_, i) => i + 1)
    for (const id of rooms) { w.live.set(id, 1); recorder.start(id) }
    const feeds = await Promise.all(rooms.map(id => w.feedOf(id)))
    for (const stream of feeds) stream.push(liveFlv(0, 0.1))
    await until(() => recorder.list().every(item => item.files === 1), 'eight FLV files')
    // The metadata and first frame are in memory. They are not yet disk usage.
    expect(recorder.list().every(item => item.bytes > 0 && !existsSync(item.file!))).toBe(true)
    w.free = MIN_FREE_BYTES + 1
    await recorder.tick()
    expect(recorder.space()[0].warning).toBeUndefined()
    now += 1500
    for (const stream of feeds) stream.push(frame(1500, false))
    await until(() => recorder.list().every(item => item.ms === 1500), 'first batches')
    const total = () => recorder.list().reduce((sum, item) => sum + statSync(item.file!).size, 0)
    const initial = total()
    now += 10000
    feeds.forEach((stream, i) => stream.push(frame(11500, true, 20000 * (i + 1))))
    await until(() => recorder.list().every(item => item.ms === 11500), 'second batches')
    const rate = (total() - initial) / 10
    w.free = MIN_FREE_BYTES + 1200 * rate
    await recorder.tick()
    expect(recorder.space()).toEqual([{ rooms, freeBytes: MIN_FREE_BYTES + 1200 * rate, rate, remainingMs: 1_200_000, warning: 1 }])
    await recorder.stop(1)
    expect(recorder.space()).toEqual([])
    w.free = undefined
    now += 10000
    await recorder.tick()
    expect(recorder.space().every(item => item.remainingMs === undefined)).toBe(true)
    expect(recorder.list().filter(item => item.phase === 'recording')).toHaveLength(7)
    w.free = MIN_FREE_BYTES - 1
    await recorder.tick()
    await until(() => recorder.list().every(item => item.phase === 'error'), 'original low-space cutoff')
    expect(recorder.space()).toEqual([])
    expect(recorder.list().every(item => statSync(item.file!).size > 0)).toBe(true)
  } finally { await recorder.stopAll(); await rm(dir, { recursive: true, force: true }) }
})

test('a slow low-space response from before a split cannot stop a writer that moved to another volume', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-rec-moving-'))
  const first = join(dir, 'first'), next = join(dir, 'second'), w = world(dir)
  let report!: (bytes: number) => void
  const earlier = new Promise<number>(resolve => { report = resolve })
  let checked = false, delayed = false
  w.folder = first
  w.deps.diskSpace = async (folder, writing) => {
    if (delayed && folder === first && writing) { checked = true; return { device: 1n, freeBytes: await earlier } }
    return { device: folder === first ? 1n : 2n, freeBytes: 2 * MIN_FREE_BYTES }
  }
  try {
    w.live.set(1, 1)
    w.recorder.start(1, { splitMinutes: 1 })
    const feed = await w.feedOf(1)
    const whole = liveFlv(0, 75, 4000), head = liveFlv(0, 5, 4000).length
    feed.push(whole.subarray(0, head))
    await until(() => !!w.recorder.shift(1)?.parts[0]?.written, 'first file on disk')
    w.folder = next
    await w.recorder.tick()
    delayed = true
    const checking = w.recorder.tick()
    await until(() => checked, 'old volume being checked')
    feed.push(whole.subarray(head))
    await until(() => !!w.recorder.shift(1)?.parts[1]?.written, 'new file on disk')
    expect(w.state(1)?.file?.startsWith(next)).toBe(true)
    report(0)
    await checking
    expect(w.recorder.space()).toEqual([])
    await w.recorder.tick()
    expect(w.recorder.space()[0]).toMatchObject({ rooms: [1], freeBytes: 2 * MIN_FREE_BYTES })
    expect(w.state(1)?.phase).toBe('recording')
  } finally { report(0); await w.recorder.stopAll(); await rm(dir, { recursive: true, force: true }) }
})

test('the disk: too little room refuses and stops, a folder that cannot be written is said once', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-rec-space-'))
  try {
    const w = world(dir, { autoRooms: [4] })
    w.live.set(4, 1)
    w.free = MIN_FREE_BYTES - 1
    w.recorder.start(4)
    await until(() => w.state(4)?.phase === 'error', 'refused')
    expect(w.state(4)?.message).toContain('磁盘剩余空间不足')
    expect(w.feeds.get(4)).toBeUndefined()
    // Failed: the list does not try the same thing every twenty seconds.
    for (let i = 0; i < 4; i++) await w.recorder.tick()
    expect(w.state(4)?.phase).toBe('error')
    expect(w.asked.playInfo).toBe(1)
    // Room again, and started by hand: recording, then the disk fills up while it runs.
    w.free = MIN_FREE_BYTES * 2
    w.recorder.start(4)
    const stream = await w.feedOf(4)
    stream.push(liveFlv(0, 2, BIG))
    await until(() => w.state(4)?.phase === 'recording', 'recording')
    w.free = 5
    await w.recorder.tick()
    await until(() => w.state(4)?.phase === 'error', 'stopped for lack of room')
    expect(w.state(4)?.message).toContain('录像已停止')
    expect(inspectFlv(readFileSync(join(dir, '主播4_4', w.files(4)[0]))).complete).toBe(true)
    // Dismissed by a stop.
    await w.recorder.stop(4)
    expect(w.state(4)).toBeUndefined()
    // A folder that cannot be written.
    w.free = undefined
    writeFileSync(join(dir, 'file'), 'x')
    w.folder = join(dir, 'file')
    w.recorder.start(4)
    const second = await w.feedOf(4, 1), long = liveFlv(0, 30, BIG)
    for (let at = 0; at < long.length; at += 100_000) { second.push(long.subarray(at, at + 100_000)); await pause(2) }
    await until(() => w.state(4)?.phase === 'error', 'write failure reported')
    expect(w.state(4)?.message).toContain('录像已停止')
    expect(w.feeds.get(4)!.length).toBe(2)
    // Changing the settings (another folder, say) lets the list try again.
    w.folder = dir
    w.recorder.settingsChanged()
    expect(w.state(4)).toBeUndefined()
    await w.recorder.tick(); await w.recorder.tick()
    await until(() => !!w.state(4), 'tried again after the settings changed')
    await w.recorder.stopAll()
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('a running recording: its own disk is the one watched, and a new folder or splitting holds from its next file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-rec-running-'))
  try {
    const first = join(dir, 'one'), second = join(dir, 'two')
    const w = world(dir)
    w.folder = first
    w.live.set(1, 1)
    w.recorder.start(1)
    const stream = await w.feedOf(1)
    stream.push(liveFlv(0, 5, BIG))
    await until(() => w.state(1)?.phase === 'recording' && w.state(1)!.files === 1, 'recording')
    // Another save location is chosen, on a disk with no room: the file being written is not there, so it goes on.
    w.folder = second
    w.freeOf.set(second, 5)
    await w.recorder.tick()
    await pause(20)
    expect(w.state(1)?.phase).toBe('recording')
    // Its own disk running out stops it, whatever the settings point at by now.
    w.freeOf.set(second, MIN_FREE_BYTES * 2); w.freeOf.set(first, 5)
    await w.recorder.tick()
    await until(() => w.state(1)?.phase === 'error', 'stopped for its own disk')
    await w.recorder.stop(1)
    // Splitting switched on and the folder changed while the stream runs: both hold from the next file of the same connection.
    w.freeOf.clear(); w.folder = first
    const changes: RecordingChange[] = []
    w.deps.library = { record: change => changes.push(change) }
    w.live.set(2, 1)
    w.recorder.start(2)
    const long = await w.feedOf(2)
    const whole = liveFlv(0, 135), head = liveFlv(0, 5).length
    long.push(whole.subarray(0, head))
    await until(() => w.state(2)?.files === 1, 'first file')
    w.current.splitMinutes = 1; w.folder = second
    // The new folder's room is looked at before a file goes there: by each tick, and as the settings change.
    await w.recorder.tick()
    long.push(whole.subarray(head))
    await until(() => (w.state(2)?.files ?? 0) >= 2, 'split without a new connection')
    expect(w.feeds.get(2)!.length).toBe(1)
    await w.recorder.stopAll()
    const opened = changes.filter(update => update.type === 'open')
    expect(opened.length).toBeGreaterThan(1)
    expect(new Set(opened.map(part => part.show.id)).size).toBe(1)
    expect(opened.every(part => !part.gap)).toBe(true)
    expect(readdirSync(join(first, '主播2_2')).length).toBe(1)
    expect(readdirSync(join(second, '主播2_2')).length).toBeGreaterThanOrEqual(1)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('a new save location takes files only once its room was looked at, and one without room is not used', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-rec-move-'))
  try {
    const [first, between, second, third] = ['one', 'between', 'two', 'three'].map(name => join(dir, name))
    const w = world(dir)
    const count = (folder: string): number => existsSync(join(folder, '主播1_1')) ? readdirSync(join(folder, '主播1_1')).length : 0
    w.folder = first
    w.live.set(1, 1)
    w.recorder.start(1, { splitMinutes: 1 })
    const stream = await w.feedOf(1)
    // Changed between the look at the start and the first file: the first file goes where was looked at.
    w.folder = between
    const whole = liveFlv(0, 255), upTo = (seconds: number): number => liveFlv(0, seconds).length
    stream.push(whole.subarray(0, upTo(5)))
    await until(() => w.state(1)?.files === 1, 'first file')
    // Moved to a disk without room: the next file of the split still goes to the old folder, and nothing stops.
    w.folder = second; w.freeOf.set(second, 5)
    w.recorder.settingsChanged()
    await w.recorder.tick()
    stream.push(whole.subarray(upTo(5), upTo(70)))
    await until(() => w.state(1)?.files === 2, 'split at a minute')
    expect(w.state(1)?.phase).toBe('recording')
    // Room there now: the next file goes there.
    w.freeOf.set(second, MIN_FREE_BYTES * 2)
    await w.recorder.tick()
    stream.push(whole.subarray(upTo(70), upTo(130)))
    await until(() => w.state(1)?.files === 3, 'split at two minutes')
    // Moved again, and a split comes before the new folder could be looked at: it waits one file.
    w.folder = third
    stream.push(whole.subarray(upTo(130), upTo(190)))
    await until(() => w.state(1)?.files === 4, 'split at three minutes')
    await pause(20)
    stream.push(whole.subarray(upTo(190)))
    await until(() => w.state(1)?.files === 5, 'split at four minutes')
    await w.recorder.stopAll()
    expect([count(first), count(between), count(second), count(third)]).toEqual([2, 0, 2, 1])
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('a reconnect after a move to a disk without room goes on where it was, and stops only when that is short too', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-rec-reconnect-'))
  try {
    const first = join(dir, 'one'), second = join(dir, 'two')
    const w = world(dir)
    const count = (folder: string, roomId: number): number => existsSync(join(folder, `主播${roomId}_${roomId}`)) ? readdirSync(join(folder, `主播${roomId}_${roomId}`)).length : 0
    w.folder = first
    w.live.set(1, 1)
    w.recorder.start(1)
    let stream = await w.feedOf(1)
    stream.push(liveFlv(0, 2, BIG))
    await until(() => w.state(1)?.files === 1, 'first file')
    // Moved to a disk without room, then the stream breaks: the next connection writes to the old folder, which has room.
    w.folder = second; w.freeOf.set(second, 5)
    stream.end()
    stream = await w.feedOf(1, 1)
    stream.push(liveFlv(0, 2, BIG))
    await until(() => w.state(1)?.files === 2, 'second file')
    expect(w.state(1)?.phase).toBe('recording')
    // The old folder runs short too: the next reconnect stops, and says that something was saved.
    w.freeOf.set(first, 5)
    stream.end()
    await until(() => w.state(1)?.phase === 'error', 'stopped at the reconnect')
    expect(w.state(1)?.message).toBe('磁盘剩余空间不足 1 GB，录像已停止')
    expect(w.feeds.get(1)!.length).toBe(2)
    expect([count(first, 1), count(second, 1)]).toEqual([2, 0])
    expect(w.recorder.finished()).toEqual([])
    await w.recorder.stop(1)
    // Nothing saved yet when both are short at the reconnect: it says it did not begin.
    w.freeOf.clear(); w.folder = first
    w.live.set(2, 1)
    w.recorder.start(2)
    stream = await w.feedOf(2)
    stream.push(concat(FLV_HEADER, SCRIPT, VIDEO_CONFIG, AUDIO_CONFIG))
    await pause(20)
    w.folder = second; w.freeOf.set(second, 5); w.freeOf.set(first, 5)
    stream.end()
    await until(() => w.state(2)?.phase === 'error', 'refused at the reconnect')
    expect(w.state(2)?.message).toBe('磁盘剩余空间不足 1 GB，没有开始录像')
    expect([count(first, 2), count(second, 2)]).toEqual([0, 0])
    await w.recorder.stop(2)
    // Moved to a disk with room: the reconnect takes it.
    w.freeOf.clear(); w.folder = first
    w.live.set(3, 1)
    w.recorder.start(3)
    stream = await w.feedOf(3)
    stream.push(liveFlv(0, 2, BIG))
    await until(() => w.state(3)?.files === 1, 'first file')
    w.folder = second
    stream.end()
    stream = await w.feedOf(3, 1)
    stream.push(liveFlv(0, 2, BIG))
    await until(() => w.state(3)?.files === 2, 'second file')
    await w.recorder.stopAll()
    expect([count(first, 3), count(second, 3)]).toEqual([1, 1])
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('a file counts once picture is in it, and the quality is weighed against what its connection asked for', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-rec-count-'))
  try {
    const w = world(dir)
    w.live.set(1, 1)
    w.recorder.start(1)
    // The first connection brings the header and the configuration, then breaks: not begun, nothing counted or kept.
    let stream = await w.feedOf(1)
    stream.push(concat(FLV_HEADER, SCRIPT, VIDEO_CONFIG, AUDIO_CONFIG))
    await pause(30)
    expect(w.state(1)).toMatchObject({ phase: 'connecting', files: 0, bytes: 0 })
    expect(w.state(1)?.file).toBeUndefined()
    stream.end()
    stream = await w.feedOf(1, 1)
    expect(w.state(1)).toMatchObject({ phase: 'connecting', files: 0 })
    // The next one has picture: begun, one file.
    stream.push(liveFlv(0, 2, BIG))
    await until(() => w.state(1)?.phase === 'recording', 'recording')
    expect(w.state(1)?.files).toBe(1)
    // A default changed while it records reaches it at its next connection; until then what it got is weighed against
    // what that connection asked for (原画, which the room has), not against the new default.
    expect(savedQuality(w.state(1)!, w.current.qn)).toBe('原画')
    w.current.qn = 150
    expect(w.state(1)).toMatchObject({ actualQn: 10000, askedQn: 10000 })
    expect(savedQuality(w.state(1)!, w.current.qn)).toBe('原画')
    await w.recorder.stop(1)
    const [ended] = w.recorder.finished()
    expect(ended).toMatchObject({ files: 1 })
    expect(existsSync(ended.file!)).toBe(true)
    expect(w.files(1).length).toBe(1)
    // The next connection asks for the new default and is weighed against it.
    w.best.set(2, 400); w.live.set(2, 1)
    w.recorder.start(2)
    ;(await w.feedOf(2)).push(liveFlv(0, 2, BIG))
    await until(() => w.state(2)?.phase === 'recording', 'recording')
    expect(w.state(2)).toMatchObject({ actualQn: 150, askedQn: 150 })
    expect(savedQuality(w.state(2)!, w.current.qn)).toBe('高清')
    expect(savedQuality({ actualQn: 400, askedQn: 10000 }, 150)).toBe('蓝光（所选原画不可用）')
    await w.recorder.stopAll()
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('starts and stops around the edges: a slow read, a room not live yet, and every place taken', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-rec-edges-'))
  try {
    const w = world(dir, { autoRooms: [3, 50] })
    // Asked for by hand a moment before the broadcast, in a room that is on the list too: it waits, and the broadcast
    // that follows is the one that was asked for by hand, not the list's.
    w.recorder.start(3, { qn: 250 })
    await until(() => w.state(3)?.phase === 'waiting', 'not live yet')
    w.live.set(3, 1)
    await w.recorder.tick()
    await w.feedOf(3)
    expect(w.state(3)).toMatchObject({ auto: false, qn: 250 })
    await w.recorder.stop(3)
    expect(w.state(3)).toBeUndefined()
    // A stop does not wait for a read that is on its way.
    const real = w.deps.playInfo
    w.deps.playInfo = () => new Promise(() => {})
    w.live.set(4, 1)
    w.recorder.start(4)
    await pause(10)
    const before = Date.now()
    await w.recorder.stop(4)
    expect(Date.now() - before).toBeLessThan(500)
    expect(w.state(4)).toBeUndefined()
    w.deps.playInfo = real
    // Every place taken: a listed room that goes live waits, is named as waiting, and starts when one frees.
    for (let roomId = 10; roomId < 10 + MAX_RECORDINGS; roomId++) { w.live.set(roomId, 1); w.recorder.start(roomId) }
    w.live.set(50, 1)
    await w.recorder.tick()
    expect(w.state(50)).toBeUndefined()
    expect(w.recorder.waitingForPlace()).toEqual([50])
    await w.recorder.stop(10)
    await w.recorder.tick()
    await until(() => !!w.state(50), 'started once a place was free')
    expect(w.recorder.waitingForPlace()).toEqual([])
    await w.recorder.stopAll()
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('a start by hand with no broadcast waits for the next one, records it once with what was chosen, and the wait can be ended or kept', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-rec-wait-'))
  try {
    const w = world(dir, { autoRooms: [2] }), kept: WaitingRecording[][] = []
    w.deps.waitingChanged = waiting => { kept.push(waiting) }
    // Not live: no failure and no file. The room waits with what this start chose, and that is handed on to be kept.
    w.recorder.start(1, { qn: 250, splitMinutes: 30 })
    await until(() => w.state(1)?.phase === 'waiting', 'waits')
    expect(w.state(1)).toMatchObject({ auto: false, qn: 250, splitMinutes: 30, name: '主播1', bytes: 0, files: 0 })
    expect(w.recorder.list().length).toBe(1)
    expect(kept.at(-1)).toEqual([{ roomId: 1, qn: 250, splitMinutes: 30 }])
    // Looked at while it is still offline: it goes on waiting, and nothing is connected.
    await w.recorder.tick(); await w.recorder.tick()
    expect(w.state(1)?.phase).toBe('waiting')
    expect(w.feeds.get(1)).toBeUndefined()
    // The broadcast begins: the regular look finds it, and it is recorded by hand's choice, not as the list's.
    w.live.set(1, 1); w.asked.qn.length = 0
    await w.recorder.tick()
    let stream = await w.feedOf(1)
    expect(w.asked.qn).toEqual([250])
    stream.push(liveFlv(0, 2, BIG))
    await until(() => w.state(1)?.phase === 'recording', 'recording')
    expect(w.state(1)).toMatchObject({ auto: false, qn: 250, splitMinutes: 30 })
    expect(kept.at(-1)).toEqual([])
    // Once: when that broadcast is over the room is recorded no more.
    w.live.set(1, 0); stream.end()
    await until(() => !w.state(1), 'over')
    expect(w.files(1).length).toBe(1)
    w.live.set(1, 1)
    await w.recorder.tick(); await w.recorder.tick()
    expect(w.state(1)).toBeUndefined()
    // The room's own "went live" push ends the wait at once, and the first seconds without a stream are ridden out.
    w.recorder.start(3)
    await until(() => w.state(3)?.phase === 'waiting', 'waits')
    const tries = w.asked.playInfo
    w.recorder.observe(3, 1)
    await until(() => w.asked.playInfo >= tries + 3, 'tried again while the stream is not there')
    expect(w.state(3)).toMatchObject({ phase: 'connecting', auto: false })
    w.live.set(3, 1)
    ;(await w.feedOf(3)).push(liveFlv(0, 2, BIG))
    await until(() => w.state(3)?.phase === 'recording', 'recording once the stream is there')
    await w.recorder.stop(3)
    // A wait is ended by a stop: nothing is left, and nothing starts when the room goes live.
    w.recorder.start(4)
    await until(() => w.state(4)?.phase === 'waiting', 'waits')
    await w.recorder.stop(4)
    expect(w.state(4)).toBeUndefined()
    expect(kept.at(-1)).toEqual([])
    w.live.set(4, 1)
    await w.recorder.tick(); await w.recorder.tick()
    expect(w.state(4)).toBeUndefined()
    // Started again while it waits: what the new start chose replaces what the old one did.
    w.recorder.start(5, { qn: 400 })
    await until(() => w.state(5)?.phase === 'waiting', 'waits')
    w.recorder.start(5, { qn: 150 })
    await until(() => w.state(5)?.phase === 'waiting' && w.state(5)?.qn === 150, 'waits with the new choice')
    expect(kept.at(-1)).toEqual([{ roomId: 5, qn: 150 }])
    await w.recorder.stop(5)
    // Every place taken when the broadcast begins: it waits for one, is named as waiting for it, and starts when one frees.
    w.recorder.start(6)
    await until(() => w.state(6)?.phase === 'waiting', 'waits')
    for (let roomId = 10; roomId < 10 + MAX_RECORDINGS; roomId++) { w.live.set(roomId, 1); w.recorder.start(roomId) }
    w.live.set(6, 1)
    await w.recorder.tick()
    expect(w.state(6)?.phase).toBe('waiting')
    expect(w.recorder.waitingForPlace()).toEqual([6])
    await w.recorder.stop(10)
    await w.recorder.tick()
    await w.feedOf(6)
    expect(w.recorder.waitingForPlace()).toEqual([])
    for (let roomId = 11; roomId < 10 + MAX_RECORDINGS; roomId++) await w.recorder.stop(roomId)
    await w.recorder.stop(6)
    // A room the site does not know is not waited for: that is said.
    const rooms = w.deps.rooms
    w.deps.rooms = async () => new Map()
    w.recorder.start(77)
    await until(() => w.state(77)?.phase === 'error', 'unknown room')
    expect(w.state(77)?.message).toBe('未找到该直播间')
    await w.recorder.stop(77)
    w.deps.rooms = rooms
    // Put on the list from its own panel while live: this broadcast is left alone, the next one is the list's.
    w.live.set(8, 1)
    w.recorder.leaveBroadcast(8); w.current.autoRooms.push(8); w.recorder.settingsChanged()
    await w.recorder.tick(); await w.recorder.tick()
    expect(w.state(8)).toBeUndefined()
    w.live.set(8, 0)
    await w.recorder.tick()
    w.live.set(8, 1)
    await w.recorder.tick()
    await until(() => w.state(8)?.auto === true, 'the next broadcast is recorded by the list')
    await w.recorder.stopAll()
    // The waits kept from the last run are back, each with what it was asked to use; one for a room started meanwhile is not.
    const again = world(dir)
    again.live.set(21, 1)
    again.recorder.start(21)
    again.recorder.restore([{ roomId: 20, qn: 150, splitMinutes: 60 }, { roomId: 21, qn: 400 }, { roomId: 22 }])
    expect(again.recorder.list().map(item => [item.roomId, item.phase, item.qn, item.splitMinutes])).toEqual([[21, 'connecting', undefined, undefined], [20, 'waiting', 150, 60], [22, 'waiting', undefined, undefined]])
    // The look that serves them brings their names, and starts the one that is live.
    await again.feedOf(21)
    again.live.set(20, 1); again.asked.qn.length = 0
    await again.recorder.tick()
    await again.feedOf(20)
    expect(again.asked.qn).toEqual([150])
    expect(again.state(22)).toMatchObject({ phase: 'waiting', name: '主播22' })
    // Quitting while a wait's recording has saved nothing yet puts the wait back, to be kept for the next run; a
    // recording that was started as one, and one that has picture, are simply over.
    const last: WaitingRecording[][] = []
    again.deps.waitingChanged = waiting => { last.push(waiting) }
    await again.recorder.stopAll()
    expect(again.recorder.list().map(item => [item.roomId, item.phase])).toEqual([[22, 'waiting'], [20, 'waiting']])
    expect(last.at(-1)).toEqual([{ roomId: 22 }, { roomId: 20, qn: 150, splitMinutes: 60 }])
    // What is accepted as the kept waits.
    for (const length of [50, 51]) {
      const waiting = Array.from({ length }, (_, i) => ({ roomId: i + 1 }))
      const file = join(dir, `wait-${length}.json`), store = new RecorderStore(file)
      const running = world(dir), restarted = world(dir)
      running.recorder.restore(waiting.slice(0, -1))
      let saved: Promise<RecorderSettings> | undefined
      running.deps.waitingChanged = items => { saved = store.change(current => ({ ...current, waiting: items })) }
      running.recorder.start(length)
      await until(() => !!saved, 'last wait queued')
      await saved
      expect(running.recorder.list()).toHaveLength(length)
      const reloaded = new RecorderStore(file)
      await reloaded.load()
      restarted.recorder.restore(reloaded.get().waiting ?? [])
      expect(restarted.recorder.list().map(item => item.roomId)).toEqual(waiting.map(item => item.roomId))
      await running.recorder.stopAll()
      await restarted.recorder.stopAll()
    }
    for (const good of [[], [{ roomId: 1 }], [{ roomId: 1, qn: 400 }, { roomId: 2, splitMinutes: 30 }]]) expect(validWaitingRooms(good)).toBe(true)
    for (const bad of [undefined, null, {}, [1], [{}], [{ roomId: 0 }], [{ roomId: 1 }, { roomId: 1 }], [{ roomId: 1, qn: 7 }], [{ roomId: 1, folder: 'C:/x' }]]) expect(validWaitingRooms(bad)).toBe(false)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('what a recording tells the pages: the quality the room really gave, and where it went once it is over', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-rec-told-'))
  try {
    const w = world(dir)
    // Asked for 原画 in a room whose best is 蓝光: saved at 蓝光, and said so.
    w.live.set(1, 1); w.best.set(1, 400)
    w.recorder.start(1)
    expect(w.state(1)?.actualQn).toBeUndefined()
    expect(savedQuality(w.state(1)!, w.current.qn)).toBe('原画')
    let stream = await w.feedOf(1)
    stream.push(liveFlv(0, 3, BIG))
    await until(() => w.state(1)?.phase === 'recording' && w.state(1)!.ms > 0, 'recording')
    expect(w.state(1)).toMatchObject({ actualQn: 400, actualName: '蓝光' })
    expect(savedQuality(w.state(1)!, w.current.qn)).toBe('蓝光（所选原画不可用）')
    // The room has what was asked for: only its name.
    w.live.set(2, 1)
    w.recorder.start(2, { qn: 250 })
    ;(await w.feedOf(2)).push(liveFlv(0, 2, BIG))
    await until(() => w.state(2)?.phase === 'recording', 'recording')
    expect(savedQuality(w.state(2)!, w.current.qn)).toBe('超清')
    expect(savedQuality({ actualQn: 80, qn: 150 }, 10000)).toBe('80（所选高清不可用）')
    // Nothing is remembered as ended while they run.
    expect(w.recorder.finished()).toEqual([])
    // The broadcast ends by itself: remembered with what was saved and the last file.
    w.live.set(1, 0); stream.end()
    await until(() => !w.state(1), 'over')
    expect(w.recorder.finished()).toMatchObject([{ roomId: 1, name: '主播1', auto: false, files: 1 }])
    const [ended] = w.recorder.finished()
    expect(ended.ms).toBeGreaterThan(0); expect(ended.bytes).toBeGreaterThan(0)
    expect(ended.file && existsSync(ended.file)).toBe(true)
    // Stopped by hand: the same.
    await w.recorder.stop(2)
    expect(w.recorder.finished().map(item => item.roomId)).toEqual([1, 2])
    // A start that was cancelled before any picture, and one that found no broadcast and waits, are not "saved".
    w.live.set(3, 1)
    w.recorder.start(3); await w.recorder.stop(3)
    w.recorder.start(4)
    await until(() => w.state(4)?.phase === 'waiting', 'not live')
    expect(w.recorder.finished().map(item => item.roomId)).toEqual([1, 2])
    await w.recorder.stop(4)
    expect(w.recorder.finished().map(item => item.roomId)).toEqual([1, 2])
    // Recorded again: the old note is gone as the new recording begins.
    w.live.set(1, 1)
    w.recorder.start(1)
    expect(w.recorder.finished().map(item => item.roomId)).toEqual([2])
    await w.recorder.stopAll()
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('recorder settings are validated and kept, and quick changes do not lose each other', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-rec-store-'))
  try {
    const file = join(dir, 'recorder.json'), store = new RecorderStore(file)
    await store.load()
    expect(store.get()).toEqual({ qn: 10000, splitMinutes: 0, autoRooms: [] })
    await Promise.all([1, 2, 3].map(roomId => store.change(current => ({ ...current, autoRooms: [...current.autoRooms, roomId] }))))
    expect(store.get().autoRooms).toEqual([1, 2, 3])
    await store.change(current => ({ ...current, folder: dir, splitMinutes: 60 }))
    const again = new RecorderStore(file)
    await again.load()
    expect(again.get()).toEqual({ qn: 10000, splitMinutes: 60, autoRooms: [1, 2, 3], folder: dir })
    // A change that throws leaves everything as it was, and the queue goes on.
    await expect(store.change(() => { throw new Error('太多了') })).rejects.toThrow('太多了')
    expect((await store.change(current => current)).autoRooms).toEqual([1, 2, 3])
    writeFileSync(file, JSON.stringify({ folder: 'relative/path', qn: 123, splitMinutes: -1, autoRooms: [1, 1] }))
    const bad = new RecorderStore(file)
    await bad.load()
    expect(bad.get()).toEqual({ qn: 10000, splitMinutes: 0, autoRooms: [] })
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('the recorder\'s requests: validated, answered with the new state, and a room listed at start is looked at straight away', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-rec-service-'))
  try {
    writeFileSync(join(dir, 'recorder.json'), JSON.stringify({ qn: 400, splitMinutes: 30, autoRooms: [42] }))
    const handlers = new Map<string, (...args: any[]) => unknown>(), pushed: RecorderSnapshot[] = [], revealed: [string, boolean][] = []
    let picked: string | undefined, roomReads = 0
    const service = createRecorderService({ handle: (channel, fn) => { handlers.set(channel, fn) }, file: join(dir, 'recorder.json'), videos: join(dir, 'Videos'), ready: Promise.resolve(),
      send: (_channel, payload) => { pushed.push(payload) }, chooseFolder: async () => picked, reveal: async (path, file) => { revealed.push([path, file]) },
      playInfo: async () => { throw new Error('主播未开播') }, rooms: async ids => { roomReads++; return new Map(ids.map(id => [id, { roomId: id, anchorName: '', title: '', liveStatus: 0 as const }])) }, userAgent: 'test' })
    const call = (channel: string, ...args: unknown[]) => handlers.get(channel)!(...args) as Promise<RecorderSnapshot>
    const first = await call(IPC.recorderGet)
    expect(first).toMatchObject({ settings: { qn: 400, splitMinutes: 30, autoRooms: [42] }, folder: join(dir, 'Videos', 'Kaleido'), defaultFolder: join(dir, 'Videos', 'Kaleido'), recordings: [] })
    // The listed room was asked about without waiting for the first timer.
    await until(() => roomReads === 1, 'looked at the automatic list at start')
    // What that look found is in the answer: offline (the read gave no name), and the looks work.
    const looked = await call(IPC.recorderGet)
    expect([looked.watched, looked.liveCheck]).toEqual([[{ roomId: 42, state: 'offline' }], undefined])
    for (const [channel, args] of [[IPC.recorderStart, [0]], [IPC.recorderStart, ['5']], [IPC.recorderStop, [1.5]], [IPC.recorderAuto, [5, 'yes']], [IPC.recorderAuto, [5, true, 'later']], [IPC.recorderConfigure, [{ qn: 123 }]], [IPC.recorderConfigure, [{ splitMinutes: -1 }]], [IPC.recorderConfigure, [null]], [IPC.recorderStart, [5, { qn: 123 }]], [IPC.recorderStart, [5, { splitMinutes: -1 }]], [IPC.recorderStart, [5, { folder: 'C:/x' }]], [IPC.recorderStart, [5, 'best']], [IPC.recorderStart, [5, null]]] as const)
      await expect(call(channel, ...args)).rejects.toThrow()
    expect((await call(IPC.recorderConfigure, { qn: 10000 })).settings).toMatchObject({ qn: 10000, splitMinutes: 30 })
    expect((await call(IPC.recorderAuto, 7, true)).settings.autoRooms).toEqual([42, 7])
    expect((await call(IPC.recorderAuto, 7, true)).settings.autoRooms).toEqual([42, 7])
    expect((await call(IPC.recorderAuto, 42, false)).settings.autoRooms).toEqual([7])
    // A cancelled dialog changes nothing; a folder that can be written is taken and made.
    expect(await call(IPC.recorderChooseFolder)).toBeNull()
    picked = join(dir, 'elsewhere', 'deep')
    expect(await call(IPC.recorderChooseFolder)).toMatchObject({ folder: picked, settings: { folder: picked } })
    expect(existsSync(picked)).toBe(true)
    // A place that cannot hold a folder is refused, and the old one stays.
    writeFileSync(join(dir, 'plain-file'), 'x')
    picked = join(dir, 'plain-file', 'inside')
    await expect(call(IPC.recorderChooseFolder)).rejects.toThrow('该文件夹无法写入')
    expect((await call(IPC.recorderGet)).folder).toBe(join(dir, 'elsewhere', 'deep'))
    await expect(call(IPC.recorderSaveClip, '42', 'id')).rejects.toThrow('无效')
    await expect(call(IPC.recorderSaveClip, 42, 1)).rejects.toThrow('无效')
    await expect(call(IPC.recorderSaveClip, 42, 'stale')).rejects.toThrow('已改变')
    await expect(call(IPC.recorderReveal, 42, join(dir, 'plain-file'))).rejects.toThrow('找不到')
    expect(revealed).toHaveLength(0)
    await call(IPC.recorderReveal)
    expect(revealed.at(-1)).toEqual([join(dir, 'elsewhere', 'deep'), false])
    // Before a start: whether the room is live, and the room left where the files would go.
    const preview = await (call(IPC.recorderPreview, 9) as unknown as Promise<{ liveStatus?: number; freeBytes?: number }>)
    expect(preview.liveStatus).toBe(0)
    expect(preview.freeBytes).toBeGreaterThan(0)
    await expect(call(IPC.recorderPreview, 'x')).rejects.toThrow()
    expect((await call(IPC.recorderResetFolder)).settings.folder).toBeUndefined()
    // Started by hand while offline: the answer already shows the session; that the room waits follows as a push.
    expect((await call(IPC.recorderStart, 9, { qn: 250 })).recordings).toMatchObject([{ roomId: 9, phase: 'connecting' }])
    await until(() => pushed.at(-1)?.recordings[0]?.phase === 'waiting', 'the wait is pushed')
    // A wait is no recording a quit would end, and it is in the file so that it outlasts one.
    expect(service.active()).toBe(0)
    const stored = (): RecorderSettings => JSON.parse(readFileSync(join(dir, 'recorder.json'), 'utf8'))
    await until(() => stored().waiting?.length === 1, 'the wait is kept')
    expect(stored().waiting).toEqual([{ roomId: 9, qn: 250 }])
    // The next run takes it up before its first answer.
    const later = new Map<string, (...args: any[]) => unknown>()
    const next = createRecorderService({ handle: (channel, fn) => { later.set(channel, fn) }, file: join(dir, 'recorder.json'), videos: join(dir, 'Videos'), ready: Promise.resolve(),
      send: () => {}, chooseFolder: async () => undefined, reveal: async () => {},
      playInfo: async () => { throw new Error('主播未开播') }, rooms: async ids => new Map(ids.map(id => [id, { roomId: id, anchorName: '', title: '', liveStatus: 0 as const }])), userAgent: 'test' })
    expect((await (later.get(IPC.recorderGet)!() as Promise<RecorderSnapshot>)).recordings).toMatchObject([{ roomId: 9, phase: 'waiting', qn: 250, auto: false }])
    await next.stopAll()
    const write = spyOn(RecorderStore.prototype, 'change').mockRejectedValue(new Error('disk full'))
    await expect(call(IPC.recorderStop, 9)).rejects.toThrow('尚未保存')
    expect((await call(IPC.recorderGet)).recordings).toEqual([])
    await call(IPC.recorderStart, 12)
    await until(() => pushed.at(-1)?.recordings[0]?.phase === 'waiting', 'unsaved wait')
    await expect(service.stopAll()).rejects.toThrow('尚未保存')
    write.mockRestore()
    await service.stopAll()
    expect(stored().waiting).toEqual([{ roomId: 12 }])
    await call(IPC.recorderStop, 12)
    // Ended by a stop: gone from the answer and, by the time that answer is given, from the file.
    expect((await call(IPC.recorderStop, 9)).recordings).toEqual([])
    // Kept across a restart.
    const again = new RecorderStore(join(dir, 'recorder.json'))
    await again.load()
    expect(again.get()).toEqual({ qn: 10000, splitMinutes: 30, autoRooms: [7] })
    await service.stopAll()
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('the automatic list keeps real room numbers: a short one is turned into its room on adding, and one kept from before once the status read leaves it out', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-rec-short-'))
  try {
    // 5050 is a short number kept from before; the status read answers under the real number only, as B 站 does.
    writeFileSync(join(dir, 'recorder.json'), JSON.stringify({ autoRooms: [5050, 42] }))
    const real = new Map([[5050, 123456], [77, 7700]]), looked: number[] = []
    const handlers = new Map<string, (...args: any[]) => unknown>()
    const service = createRecorderService({ handle: (channel, fn) => { handlers.set(channel, fn) }, file: join(dir, 'recorder.json'), videos: join(dir, 'Videos'), ready: Promise.resolve(),
      send: () => {}, chooseFolder: async () => undefined, reveal: async () => {}, playInfo: async () => { throw new Error('主播未开播') }, userAgent: 'test',
      rooms: async ids => new Map(ids.map(id => real.get(id) ?? id).map(id => [id, { roomId: id, anchorName: '', title: '', liveStatus: 0 as const }])),
      canonical: async roomId => {
        looked.push(roomId)
        if (roomId === 999) throw new Error('没有找到直播间')
        if (roomId === 88) return undefined
        return real.get(roomId) ?? roomId
      } })
    const call = (channel: string, ...args: unknown[]) => handlers.get(channel)!(...args) as Promise<RecorderSnapshot>
    const stored = (): RecorderSettings => JSON.parse(readFileSync(join(dir, 'recorder.json'), 'utf8'))
    await until(() => stored().autoRooms.includes(123456), 'the short number kept from before is corrected after the first read')
    expect(stored().autoRooms).toEqual([123456, 42])
    expect(looked).toEqual([5050])
    // Added in the settings: stored under the real number. Not found: refused. Cannot tell now: kept as typed.
    expect((await call(IPC.recorderAuto, 77, true)).settings.autoRooms).toEqual([123456, 42, 7700])
    await expect(call(IPC.recorderAuto, 999, true)).rejects.toThrow('没有找到直播间')
    expect((await call(IPC.recorderAuto, 88, true)).settings.autoRooms).toEqual([123456, 42, 7700, 88])
    // From the room's own panel the number is already the real one: not looked up again.
    const before = looked.length
    await call(IPC.recorderAuto, 43, true, true)
    expect(looked.length).toBe(before)
    await service.stopAll()
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('a growing FLV file already holds its length and keyframes, so one cut short by a crash still has them', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-rec-grow-'))
  try {
    const source = feed(), run = captureDeps(dir, source.fetch)
    const stop = new AbortController()
    const result = captureFlv(['https://a.example/live.flv'], run.deps, stop.signal)
    await until(() => source.opened === 1, 'connected')
    const stream = liveFlv(2_000_000, 3, BIG)
    for (let at = 0; at < stream.length; at += 50_000) { source.push(stream.subarray(at, at + 50_000)); await pause(1) }
    // Still recording: read what is on disk now, as it would be found after a crash.
    const growing = (): ReturnType<typeof inspectFlv> | undefined => { try { return inspectFlv(readFileSync(run.paths[0])) } catch { return undefined } }
    await until(() => (growing()?.duration ?? 0) > 0, 'the length is on disk while recording')
    const found = growing()!
    expect(found.complete).toBe(true)
    expect(found.index).toMatchObject({ sound: true })
    expect(found.index!.entries).toBeGreaterThanOrEqual(1)
    expect(found.duration! * 1000).toBeLessThanOrEqual(found.lastMs)
    stop.abort()
    await result
    await Promise.all(run.closings)
    expect(inspectFlv(readFileSync(run.paths[0]))).toMatchObject({ complete: true, descriptions: 1, index: { sound: true } })
  } finally { await rm(dir, { recursive: true, force: true }) }
})

// Room 24904525, 2026-12-08: the 原画 FLV is sound alone (header flags 4, no video tag) while the 原画 HLS has the picture.
const SOUND_HEADER = Uint8Array.of(0x46, 0x4c, 0x56, 1, 4, 0, 0, 0, 9, 0, 0, 0, 0)
const soundOnlyFlv = (seconds: number): Uint8Array => concat(SOUND_HEADER, SCRIPT, AUDIO_CONFIG, ...Array.from({ length: seconds * 50 }, (_, index) => sound(3_000_000 + index * 20)))

test('one FLV connection that is asked about a stream of sound alone: refused before any file, or saved as it is; a picture is never asked about', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-rec-sound-'))
  try {
    // Refused: nothing written, nothing told, the connection closed.
    let source = feed(), run = captureDeps(dir, source.fetch), asked = 0
    let result = captureFlv(['https://a.example/live.flv'], run.deps, new AbortController().signal, () => { asked++; return false })
    await until(() => source.opened === 1, 'connected')
    // 70 KB of sound and the connection still open: enough to tell without waiting for more.
    source.push(soundOnlyFlv(70))
    expect(await result).toEqual({ end: 'no-picture', ms: 0 })
    expect([asked, run.paths, run.updates, source.cancelled]).toEqual([1, [], [], 1])
    // Accepted: the sound is saved, every tag of it.
    source = feed(); run = captureDeps(dir, source.fetch); asked = 0
    result = captureFlv(['https://a.example/live.flv'], run.deps, new AbortController().signal, () => { asked++; return true })
    await until(() => source.opened === 1, 'connected')
    source.push(soundOnlyFlv(2)); source.end()
    expect(await result).toMatchObject({ end: 'ended', ms: 1980 })
    await Promise.all(run.closings)
    expect(asked).toBe(1)
    expect(inspectFlv(readFileSync(run.paths[0]))).toMatchObject({ complete: true, media: 100, keyframes: 0, hasAudioConfig: true, hasVideoConfig: false })
    // A stream with a picture is saved exactly as without the look, in pieces as it comes.
    source = feed(); run = captureDeps(dir, source.fetch); asked = 0
    result = captureFlv(['https://a.example/live.flv'], run.deps, new AbortController().signal, () => { asked++; return false })
    await until(() => source.opened === 1, 'connected')
    const stream = liveFlv(1_000_000, 4)
    source.push(stream.subarray(0, 10)); await pause(5); source.push(stream.subarray(10, 5000)); source.push(stream.subarray(5000)); source.end()
    expect(await result).toEqual({ end: 'ended', error: undefined, ms: 3980 })
    await Promise.all(run.closings)
    expect(asked).toBe(0)
    expect(inspectFlv(readFileSync(run.paths[0]))).toMatchObject({ complete: true, firstMs: 0, lastMs: 3980, media: 200, duration: 3.98, descriptions: 1 })
    // Stopped, silent or not FLV while being looked at: as the same connection ends without the look.
    source = feed(); run = captureDeps(dir, source.fetch)
    const stop = new AbortController()
    result = captureFlv(['https://a.example/live.flv'], run.deps, stop.signal, () => false)
    await until(() => source.opened === 1, 'connected')
    source.push(concat(SOUND_HEADER, AUDIO_CONFIG)); await pause(10); stop.abort()
    expect(await result).toMatchObject({ end: 'stopped', ms: 0 })
    source = feed(); run = captureDeps(dir, source.fetch, { stallMs: 20 })
    result = captureFlv(['https://a.example/live.flv'], run.deps, new AbortController().signal, () => false)
    await until(() => source.opened === 1, 'connected')
    source.push(SOUND_HEADER.subarray(0, 6))
    expect(await result).toMatchObject({ end: 'stalled', ms: 0 })
    run = captureDeps(dir, async () => new Response('<html>blocked</html>', { status: 200 }))
    expect(await captureFlv(['https://a.example/x.flv'], run.deps, new AbortController().signal, () => false)).toMatchObject({ end: 'failed', error: '不是 FLV 直播流' })
    expect(run.paths).toEqual([])
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('a room whose FLV is sound alone is recorded from the same quality over HLS, and straight from it for ten minutes; with no HLS the sound is saved and said to be sound', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-rec-nopicture-'))
  try {
    let skew = 0, changes = 0, hls = true, ended = false, first = 100
    const open = feed()
    const asked = { flv: 0, playlist: 0 }
    const current: RecorderSettings = { qn: 10000, splitMinutes: 0, autoRooms: [] }
    const start = 9_000_000n
    const deps: RecorderDeps = {
      playInfo: async (roomId, qn) => ({ roomId, liveStatus: 1, qn, qualities: [{ qn: 10000, name: '原画' }], codec: 'avc', urls: [`https://cdn.example/${roomId}.flv`],
        ...(hls ? { segmented: [{ codec: 'hevc' as const, format: 'hls' as const, container: 'fmp4' as const, urls: ['https://cdn.example/hevc/index.m3u8'] },
          { codec: 'avc' as const, format: 'hls' as const, container: 'fmp4' as const, urls: ['https://cdn.example/avc/index.m3u8'] }] } : {}) }),
      rooms: async ids => new Map(ids.map(id => [id, { roomId: id, anchorName: `主播${id}`, title: '', liveStatus: 1 as const }])),
      fetch: async (url, init) => {
        // With HLS to go to, the FLV is a short answer; without, it is a connection that stays open.
        if (url.endsWith('.flv')) { asked.flv++; if (hls) return new Response(soundOnlyFlv(2), { status: 200 }); const response = await open.fetch(url, init); open.push(soundOnlyFlv(70)); return response }
        if (url.endsWith('avc/index.m3u8')) {
          asked.playlist++
          const lines = ['#EXTM3U', `#EXT-X-MEDIA-SEQUENCE:${first}`, '#EXT-X-TARGETDURATION:1', '#EXT-X-MAP:URI="init.m4s"', '#EXTINF:1.0,', `${first}.m4s`, '#EXTINF:1.0,', `${first + 1}.m4s`]
          if (ended) lines.push('#EXT-X-ENDLIST')
          return new Response(lines.join('\n'), { status: 200 })
        }
        if (url.endsWith('avc/init.m4s')) return new Response(INIT.slice(), { status: 200 })
        const n = /avc\/(\d+)\.m4s$/.exec(url)?.[1]
        return n ? new Response(fragment((start + BigInt(n)) * 90_000n, (start + BigInt(n)) * 48_000n), { status: 200 }) : new Response('no', { status: 404 })
      },
      userAgent: 'test', settings: () => current, folder: () => dir, exists: existsSync, changed: () => { changes++ }, now: () => Date.now() + skew,
      wait: async (_ms, signal) => { if (!signal.aborted) await pause(5) }, stallMs: 60_000,
    }
    const recorder = new Recorder(deps)
    const state = () => recorder.list().find(item => item.roomId === 5)
    const files = () => { const at = join(dir, '主播5_5'); return existsSync(at) ? readdirSync(at).sort() : [] }
    recorder.start(5)
    await until(() => state()?.phase === 'recording', 'recording')
    // The FLV was asked once, nothing of it was kept, and the picture comes from the HLS stream of the same codec.
    expect(asked.flv).toBe(1)
    expect(state()).toMatchObject({ actualQn: 10000, files: 1 })
    expect(state()?.soundOnly).toBeUndefined()
    expect(state()?.file?.endsWith('.mp4')).toBe(true)
    // The connection ends (the playlist says so): the next one goes straight to HLS.
    ended = true
    await until(() => (state()?.files ?? 0) >= 2, 'a second connection saved')
    expect(asked.flv).toBe(1)
    // Ten minutes on the FLV is looked at again (and is still sound alone).
    skew = 11 * 60_000
    await until(() => asked.flv === 2, 'the FLV was looked at again')
    await until(() => (state()?.files ?? 0) >= 3, 'recording goes on over HLS')
    await recorder.stop(5)
    expect(files().every(name => name.endsWith('.mp4'))).toBe(true)
    for (const name of files()) expect([...trackTimescales(readFileSync(join(dir, '主播5_5', name)))].length).toBe(2)

    // No HLS at that quality: the sound is what there is. Saved as it is, from the same connection, and said so.
    hls = false; skew = 0; asked.flv = 0
    recorder.start(5)
    await until(() => state()?.phase === 'recording' && state()?.soundOnly === true, 'recording the sound, and saying so')
    expect(asked.flv).toBe(1)
    expect(state()?.file?.endsWith('.flv')).toBe(true)
    const file = state()!.file!
    await recorder.stopAll()
    expect(inspectFlv(readFileSync(file))).toMatchObject({ complete: true, media: 3500, keyframes: 0, hasVideoConfig: false })
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('short writes advance the source and file positions, with a complete prefix preserved on failure', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-short-'))
  try {
    for (const error of ['none', 'zero', 'throw', 'metadata']) {
      const part = new PartFile(join(dir, error))
      part.write(Buffer.from('abc')); part.mark(); await part.flush()
      const handle = part['handle']!, write = handle.write.bind(handle)
      let calls = 0
      handle.write = (async (bytes: Uint8Array, offset: number, length: number, at: number) => {
        calls++
        if (calls === 2 && error === 'throw') throw Error('disk error')
        if ((error === 'zero' && calls === 2) || (error === 'metadata' && at === 3)) return { bytesWritten: 0, buffer: bytes }
        return write(bytes, offset, Math.min(length, 2), at)
      }) as typeof handle.write
      part.write(Buffer.from('defghij')); part.mark()
      const close = part.close([{ at: 1, bytes: Buffer.from('12345') }])
      if (error === 'none') {
        await close
        expect(readFileSync(part.path, 'utf8')).toBe('a12345ghij')
        expect(part.written).toBe(10)
      } else {
        await expect(close).rejects.toThrow('写入失败')
        if (error !== 'metadata') {
          expect(part.written).toBe(3)
          expect(readFileSync(part.path, 'utf8')).toBe('abc')
        }
      }
    }
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('shutdown reports the failed file only after all rooms have finished closing', async () => {
  const w = world('test')
  let entered = 0, completed = 0
  w.recorder['capture'] = async session => {
    const id = session.state.roomId
    session.state.file = 'room-' + id + '.flv'
    entered++
    await new Promise<void>(resolve => session.abort.signal.addEventListener('abort', () => resolve(), { once: true }))
    if (id === 2) await pause(25)
    if (id === 3) session.closings.push({ path: 'previous.flv', done: Promise.reject(Error('split failed')) })
    completed++
    return id === 1 ? { end: 'disk', error: 'disk full', ms: 0 } : { end: 'stopped', ms: 500 }
  }
  for (const id of [1, 2, 3]) { w.live.set(id, 1); w.recorder.start(id) }
  await until(() => entered === 3, 'all recordings started')
  await expect(w.recorder.stopAll()).rejects.toThrow(/房间 1 room-1.flv disk full/)
  await expect(w.recorder.stopAll()).rejects.toThrow(/房间 3 previous.flv split failed/)
  expect(completed).toBe(3)
  expect(w.state(1)?.phase).toBe('error')
  expect(w.recorder.recording(2)).toBe(false)
  expect(w.recorder['timer']).toBeUndefined()
})

test('a delayed automatic lookup cannot consume a restored wait after shutdown or override a manual stop', async () => {
  for (const quit of [true, false]) {
    const w = world('test', { autoRooms: [1] })
    const saves: unknown[] = []
    w.deps.waitingChanged = waits => saves.push(waits)
    let release!: () => void
    const delayed = new Promise<void>(resolve => { release = resolve })
    w.deps.rooms = async () => {
      await delayed
      return new Map([[1, { roomId: 1, liveStatus: quit ? 1 : 0, anchorName: '甲', title: '' }]])
    }
    w.deps.playInfo = () => new Promise(() => {})
    if (quit) w.recorder.restore([{ roomId: 1 }])
    const tick = w.recorder.tick()
    if (quit) await w.recorder.stopAll()
    else { w.recorder.observe(1, 1); await w.recorder.stop(1) }
    release(); await tick
    w.recorder.observe(1, 1)
    expect(w.recorder.recording(1)).toBe(false)
    if (quit) {
      expect(w.state(1)?.phase).toBe('waiting')
      expect(saves).toHaveLength(0)
      expect(() => w.recorder.start(1)).toThrow('正在退出')
      expect(w.recorder['timer']).toBeUndefined()
    } else {
      w.recorder.observe(1, 0); w.recorder.observe(1, 1)
      expect(w.recorder.recording(1)).toBe(true)
      await w.recorder.stopAll()
    }
  }
})

test('the next run surfaces a failed shutdown and clears it after a clean shutdown', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-close-error-'))
  const file = join(dir, 'recorder.json')
  const create = () => {
    const handlers = new Map<string, (...args: any[]) => unknown>()
    const recorder = createRecorderService({ handle: (channel, fn) => { handlers.set(channel, fn) }, file, videos: dir, ready: Promise.resolve(),
      send() {}, chooseFolder: async () => undefined, reveal: async () => {}, rooms: async () => new Map(),
      playInfo: async () => { throw Error('unavailable') }, userAgent: 'test' })
    return { recorder, get: () => handlers.get(IPC.recorderGet)!() as Promise<RecorderSnapshot> }
  }
  const stop = spyOn(Recorder.prototype, 'stopAll').mockRejectedValueOnce(Error('房间 42 test.flv 保存失败'))
  try {
    await expect(create().recorder.stopAll()).rejects.toThrow('test.flv')
    stop.mockRestore()
    const next = create()
    expect((await next.get()).settings.lastCloseError).toContain('房间 42 test.flv')
    await next.recorder.stopAll()
    const store = new RecorderStore(file)
    await store.load(); expect(store.get().lastCloseError).toBeUndefined()
  } finally { stop.mockRestore(); await rm(dir, { recursive: true, force: true }) }
})

// 回到最新: a recorded FLV connection is also read by a tap (live-tap.ts) that a player starts from. The tap holds views
// of the very chunks the recording writes to disk, so the recording must come out exactly as it does without one.

/** Chunk sizes that cut tag headers and bodies in many places, and put many tags in one chunk. */
const TAP_PIECES = [1, 13, 700, 4096, 97, 33_000, 11]
const NOTHING_HELD = { tags: 0, bytes: 0, keys: 0, listeners: 0 }

/** A real tap that also notes every chunk it was given, as it was then. */
class WatchedTap extends LiveTap {
  readonly given: Uint8Array[] = []
  givenBytes = 0
  override push(chunk: Uint8Array): void { this.given.push(chunk.slice()); this.givenBytes += chunk.length; super.push(chunk) }
}

/**
 * An FLV answer handed out in `pieces`, each only when the reader asks for it: a capture that asks for a piece is done
 * with the one before. `hold(i)` keeps piece `i` (at `pieces.length`: the end) back until the returned function is
 * called. Each piece goes out in a buffer of its own, as from the network, and is kept with a copy made as it went.
 */
function paced(pieces: readonly Uint8Array[]) {
  const holds = new Map<number, Promise<void>>(), delivered: { chunk: Uint8Array; copy: Uint8Array }[] = []
  const hold = (index: number): (() => void) => { let release!: () => void; holds.set(index, new Promise<void>(resolve => { release = resolve })); return release }
  const fetch = async (_url: string, init: RequestInit): Promise<Response> => {
    let next = 0, out!: ReadableStreamDefaultController<Uint8Array>
    const body = new ReadableStream<Uint8Array>({
      start: controller => { out = controller },
      pull: async controller => {
        await holds.get(next)
        try {
          if (next === pieces.length) { controller.close(); return }
          const chunk = pieces[next++].slice()
          delivered.push({ chunk, copy: chunk.slice() })
          controller.enqueue(chunk)
        } catch { /* stopped while held */ }
      },
    }, { highWaterMark: 0 })
    init.signal?.addEventListener('abort', () => { try { out.error(new DOMException('Aborted', 'AbortError')) } catch { /* over already */ } }, { once: true })
    return new Response(body)
  }
  return { fetch, hold, delivered }
}

/** Where each tag of FLV bytes starts, with what it holds. */
function tagsAt(bytes: Uint8Array): { at: number; tag: ReadTag }[] {
  let at = 13
  return readFrames(bytes).tags.map(tag => { const item = { at, tag }; at += tag.size; return item })
}

/** '' for the same bytes, else where they part: a failure says where, not only that. */
function differ(a: Uint8Array, b: Uint8Array): string {
  if (a.length !== b.length) return `${a.length} bytes against ${b.length}`
  if (Buffer.from(a.buffer, a.byteOffset, a.length).equals(Buffer.from(b.buffer, b.byteOffset, b.length))) return ''
  return `byte ${a.findIndex((byte, i) => byte !== b[i])} differs`
}

test('a recorded FLV connection gives its tap every byte from the header on, the tap holds from its newest keyframe a second back, and the files are as without a tap', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-rec-tap-'))
  try {
    // Pictures through 9 s: the newest keyframe, at 8 s, is a second back, and nothing before it is needed.
    const whole = new Broadcast().connection(0).upTo(9000), pieces = chunked(whole, TAP_PIECES)
    const from = tagsAt(whole).filter(item => item.tag.key).at(-1)!.at
    const runs: { ms: number; files: Uint8Array[] }[] = []
    // Without a tap; with one; and with one behind the look for a picture, which the recorder takes at a connection's start.
    for (const mode of ['none', 'tap', 'look'] as const) {
      const answer = paced(pieces), finish = answer.hold(pieces.length)
      const tap = mode === 'none' ? undefined : new WatchedTap(1, 10000, 'avc')
      // The first host does not answer: the tap is to name the one that did.
      const run = captureDeps(dir, (url, init) => url.startsWith('https://a.example/') ? Promise.resolve(new Response('gone', { status: 404 })) : answer.fetch(url, init),
        { splitMs: 3000, ...(tap ? { tap } : {}) })
      const result = captureFlv(['https://a.example/live.flv', 'https://b.example/live.flv'], run.deps, new AbortController().signal, mode === 'look' ? () => true : undefined)
      if (tap) {
        await until(() => tap.givenBytes === whole.length, 'the whole answer given to the tap')
        expect(differ(concat(...tap.given), whole)).toBe('')
        expect(tap).toMatchObject({ host: 'b.example', flags: 5, picture: true, ended: false })
        expect(tap.ready(Date.now())).toBe(true)
        // Held from that keyframe through the newest tag: where the earliest start begins.
        const earliest = tap.subscribe({ tag: () => {}, end: () => {} }, Infinity)!
        expect(differ(concat(...earliest.tags.map(tagBytes)), whole.subarray(from))).toBe('')
        expect(tap.held).toEqual({ tags: earliest.tags.length, bytes: whole.length - from, keys: 1, listeners: 1 })
        earliest.close()
      }
      finish()
      const { end, ms } = await result
      expect(end).toBe('ended')
      await Promise.all(run.closings)
      // Let go with the connection: the chunks it held can be freed.
      if (tap) expect([tap.ended, tap.held]).toEqual([true, NOTHING_HELD])
      runs.push({ ms, files: run.paths.map(path => readFileSync(path)) })
    }
    // Split at the first keyframe after 3 s of picture: three files, byte for byte the same in every run.
    expect(runs[0].files).toHaveLength(3)
    for (const run of runs.slice(1)) expect([run.ms, ...run.files.map((file, i) => differ(file, runs[0].files[i]))]).toEqual([runs[0].ms, '', '', ''])
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('a recorded FLV connection ends its tap however it ends: the stream, a stop, silence, bad bytes or the disk', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-rec-tap-end-'))
  try {
    // A file stands where the disk run's folder would be made.
    writeFileSync(join(dir, 'taken'), 'x')
    const connection = new Broadcast().connection(0)
    const head = connection.upTo(3000), next = connection.upTo(4000), pieces = chunked(head, TAP_PIECES)
    // A tag of no FLV type.
    const bad = Uint8Array.of(5, 0, 0, 4, 0, 0, 0, 0, 0, 0, 0, 1, 2, 3, 4, 0, 0, 0, 15)
    // All at once: silence is found by a watchdog that looks once a second.
    const runs = await Promise.all((['ended', 'stopped', 'stalled', 'failed', 'disk'] as const).map(async kind => {
      let clock = 0
      const answer = paced(kind === 'failed' ? [...pieces, bad] : kind === 'disk' ? [...pieces, next] : pieces), resume = answer.hold(pieces.length)
      const stop = new AbortController(), tap = new WatchedTap(1, 10000, 'avc')
      const run = captureDeps(dir, answer.fetch, { tap, ...(kind === 'stalled' ? { stallMs: 1 } : {}),
        // On this clock nothing goes to disk until a second has passed, so the failure comes when the test says.
        ...(kind === 'disk' ? { now: () => clock, nextPath: () => join(dir, 'taken', 'part.flv') } : {}) })
      const result = captureFlv(['https://a.example/live.flv'], run.deps, stop.signal)
      await until(() => tap.givenBytes === head.length, `${kind}: three seconds in the tap`)
      // A player reading from the tap must hear that the connection is over, to go over to its own.
      let told = 0
      expect(tap.subscribe({ tag: () => {}, end: () => { told++ } })).toBeDefined()
      if (kind === 'stopped') stop.abort()
      else if (kind !== 'stalled') { clock += 1000; resume() }
      return { kind, result: await result, tap, told }
    }))
    for (const { kind, result, tap, told } of runs)
      expect([kind, result.end, told, tap.held, tap.ready(Date.now()), tap.subscribe({ tag: () => {}, end: () => {} })]).toEqual([kind, kind, 1, NOTHING_HELD, false, undefined])
    expect(runs.find(run => run.kind === 'failed')!.result.error).toBe('直播流数据已损坏')
    // Bytes that are no FLV at all: the tap stops on them, before the recording gives up.
    const tap = new WatchedTap(1, 10000, 'avc'), run = captureDeps(dir, async () => new Response('<html>blocked</html>'), { tap })
    expect(await captureFlv(['https://a.example/live.flv'], run.deps, new AbortController().signal)).toMatchObject({ end: 'failed', error: '不是 FLV 直播流' })
    expect([tap.ended, tap.flags, tap.held]).toEqual([true, 0, NOTHING_HELD])
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('a recorded FLV connection ends its tap also when it gives up before reading the stream', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-rec-tap-early-'))
  try {
    const rows: [string, string, boolean][] = []
    const attempt = async (name: string, fetch: CaptureDeps['fetch'], options: { signal?: AbortSignal; look?: () => boolean; stallMs?: number } = {}): Promise<void> => {
      const tap = new WatchedTap(1, 10000, 'avc'), run = captureDeps(dir, fetch, { tap, ...(options.stallMs ? { stallMs: options.stallMs } : {}) })
      const { end } = await captureFlv(['https://a.example/live.flv'], run.deps, options.signal ?? new AbortController().signal, options.look)
      rows.push([name, end, tap.ended])
    }
    const halted = new AbortController()
    halted.abort()
    await attempt('no host answers', async () => new Response('gone', { status: 404 }))
    await attempt('stopped while connecting', async () => new Response(liveFlv(0, 1)), { signal: halted.signal })
    // The look for a picture at a connection's start, before any file.
    await attempt('sound alone, not wanted', async () => new Response(soundOnlyFlv(70)), { look: () => false })
    await attempt('not FLV', async () => new Response('<html>blocked</html>'), { look: () => false })
    await attempt('over within the header', async () => new Response(SOUND_HEADER.subarray(0, 6)), { look: () => false })
    const silent = feed(), quiet = attempt('silent', silent.fetch, { look: () => false, stallMs: 20 })
    await until(() => silent.opened === 1, 'connected')
    silent.push(SOUND_HEADER.subarray(0, 6))
    await quiet
    expect(rows).toEqual([['no host answers', 'failed', true], ['stopped while connecting', 'stopped', true], ['sound alone, not wanted', 'no-picture', true],
      ['not FLV', 'failed', true], ['over within the header', 'ended', true], ['silent', 'stalled', true]])
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('the recording shares its chunks with the tap and nothing writes to them: a start kept and a player on the tap leave the files as they are without', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-rec-tap-shared-'))
  try {
    const connection = new Broadcast().connection(0)
    const head = connection.upTo(5000), whole = concat(head, connection.upTo(9000))
    const first = chunked(head, TAP_PIECES), pieces = [...first, ...chunked(whole.subarray(head.length), TAP_PIECES)]
    // The same answer recorded with no tap at all.
    const alone = paced(pieces), plain = captureDeps(dir, alone.fetch, { splitMs: 3000 })
    expect((await captureFlv(['https://a.example/live.flv'], plain.deps, new AbortController().signal, () => true)).end).toBe('ended')
    await Promise.all(plain.closings)
    const expected = plain.paths.map(path => readFileSync(path))

    const answer = paced(pieces), resume = answer.hold(first.length)
    const tap = new WatchedTap(1, 10000, 'avc'), run = captureDeps(dir, answer.fetch, { splitMs: 3000, tap })
    const result = captureFlv(['https://a.example/live.flv'], run.deps, new AbortController().signal, () => true)
    await until(() => tap.givenBytes === head.length, 'five seconds in the tap')
    // A start that is kept, and what its listener gets after it: views of the recording's own chunks, not copies.
    const later: FlvTag[] = []
    const start = tap.subscribe({ tag: tag => later.push(tag), end: () => {} })!
    const chunks = new Set(answer.delivered.map(item => item.chunk.buffer))
    expect(start.tags.every(tag => tag.parts.every(part => chunks.has(part.buffer)))).toBe(true)
    const kept = start.tags.map(tagBytes)
    // A player started from the tap whose own connection never comes: it reads the recording's tags as they arrive.
    let released = 0
    const player = stitchLive({ tap, connect: () => new Promise(() => {}), stop: new AbortController().signal, release: () => { released++ } })!.getReader()
    const out: Uint8Array[] = []
    const reading = (async () => { for (let next = await player.read(); !next.done; next = await player.read()) out.push(next.value) })()
    resume()
    expect((await result).end).toBe('ended')
    await Promise.all(run.closings)

    expect(run.paths.map((path, i) => differ(readFileSync(path), expected[i] ?? new Uint8Array(0)))).toEqual(expected.map(() => ''))
    // Not one chunk the connection brought was written to, and the start still holds what it held.
    expect(answer.delivered.flatMap((item, i) => differ(item.chunk, item.copy) ? [i] : [])).toEqual([])
    expect(start.tags.map((tag, i) => differ(tagBytes(tag), kept[i]))).toEqual(kept.map(() => ''))
    const from = tagsAt(whole).find(item => item.tag.key && item.tag.ts === start.tags[0].ts)!.at
    expect(differ(concat(...[...start.tags, ...later].map(tagBytes)), whole.subarray(from))).toBe('')
    // The player was given copies, never the recording's chunks: a header and the opening, then the stream from the
    // same keyframe through its end.
    const size = 13 + start.opening.reduce((sum, tag) => sum + tag.length, 0) + whole.length - from
    await until(() => out.reduce((sum, chunk) => sum + chunk.length, 0) >= size, 'the player has the stream through its end')
    expect(out.filter(chunk => chunks.has(chunk.buffer)).length).toBe(0)
    const got = concat(...out)
    expect([got.length, differ(got.subarray(size - (whole.length - from)), whole.subarray(from))]).toEqual([size, ''])
    await player.cancel()
    await reading
    expect(released).toBe(1)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('a recording\'s tap keeps its seconds only while a picture of the room is open, asked at each keyframe', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-rec-pictured-'))
  try {
    const w = world(dir), connection = new Broadcast().connection(0)
    let open = false
    const asked: number[] = []
    w.deps.pictured = roomId => { asked.push(roomId); return open }
    w.live.set(1, 1)
    w.recorder.start(1)
    const stream = await w.feedOf(1)
    const tap = w.recorder.liveTap(1)!
    // Keyframes at 0, 2 and 4 s with no picture open: the tags are walked, nothing is kept.
    stream.push(connection.upTo(5000))
    await until(() => asked.length >= 3, 'the keyframes looked at')
    expect({ asked: [...new Set(asked)], keys: tap.held.keys, ready: tap.ready(Date.now()) }).toEqual({ asked: [1], keys: 0, ready: false })
    // A picture opens: kept from the next keyframe (6 s) on.
    open = true
    stream.push(connection.upTo(7000))
    await until(() => tap.ready(Date.now()), 'a keyframe kept')
    expect(tap.held.keys).toBe(1)
    await w.recorder.stopAll()
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('the recorder offers a room\'s FLV connection as its tap while it is saved: with its quality and codec, one for each connection, none for HLS or once over', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-rec-livetap-'))
  try {
    const w = world(dir), broadcast = new Broadcast()
    w.live.set(1, 1); w.best.set(1, 400)
    w.recorder.start(1)
    let stream = await w.feedOf(1)
    // What the room gave, not what was asked for: a player is started from the tap only for the same stream.
    const first = w.recorder.liveTap(1)!
    expect(first).toMatchObject({ roomId: 1, qn: 400, codec: 'avc', ended: false })
    stream.push(broadcast.connection(0).upTo(3000))
    await until(() => first.ready(Date.now()), 'a keyframe to start from')
    expect(first).toMatchObject({ host: 'cdn.example', flags: 5, picture: true })
    // The stream breaks while the room is live: the next connection has a tap of its own, and the old one is let go.
    stream.end()
    stream = await w.feedOf(1, 1)
    const second = w.recorder.liveTap(1)!
    expect(second).not.toBe(first)
    expect(second).toMatchObject({ roomId: 1, qn: 400, codec: 'avc', ended: false })
    expect([first.ended, first.held]).toEqual([true, NOTHING_HELD])
    stream.push(broadcast.connection(5000).upTo(8000))
    await until(() => second.ready(Date.now()), 'a keyframe of the new connection')
    // Stopped by hand: none is left.
    await w.recorder.stop(1)
    expect([w.recorder.liveTap(1), second.ended]).toEqual([undefined, true])
    // Over by itself: the same.
    w.live.set(2, 1)
    w.recorder.start(2)
    stream = await w.feedOf(2)
    const third = w.recorder.liveTap(2)!
    stream.push(broadcast.connection(0).upTo(3000))
    await until(() => w.state(2)?.phase === 'recording', 'recording')
    w.live.set(2, 0); stream.end()
    await until(() => !w.state(2), 'over')
    expect([w.recorder.liveTap(2), third.ended]).toEqual([undefined, true])
    // An HLS stream has none: its player starts from a connection of its own, as before.
    const flvInfo = w.deps.playInfo, flvFetch = w.deps.fetch
    let lists = 0
    w.deps.playInfo = async (roomId, qn) => roomId === 3 ? { ...(await flvInfo(roomId, qn)), format: 'hls', container: 'ts', urls: ['https://cdn.example/3/index.m3u8'] } : flvInfo(roomId, qn)
    w.deps.fetch = async (url, init) => {
      if (!url.includes('/3/')) return flvFetch(url, init)
      if (url.endsWith('.m3u8')) { lists++; return new Response(`#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:${lists}\n#EXTINF:1,\n${lists}.ts\n`) }
      return new Response(Uint8Array.of(0x47, 0, 0, 0))
    }
    w.live.set(3, 1)
    w.recorder.start(3)
    await until(() => w.state(3)?.phase === 'recording' && lists > 2, 'recording over HLS')
    expect(w.recorder.liveTap(3)).toBeUndefined()
    await w.recorder.stopAll()
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('an FLV of sound alone leaves no tap behind when HLS stands in for it; saved as it is, its tap says it has no picture', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-rec-livetap-sound-'))
  try {
    let hls = true, over = false
    const open = feed(), atFlv: (LiveTap | undefined)[] = [], atHls: (LiveTap | undefined)[] = []
    const current: RecorderSettings = { qn: 10000, splitMinutes: 0, autoRooms: [] }
    const deps: RecorderDeps = {
      playInfo: async (roomId, qn) => ({ roomId, liveStatus: 1, qn, qualities: [{ qn: 10000, name: '原画' }], codec: 'avc', urls: [`https://cdn.example/${roomId}.flv`],
        ...(hls ? { segmented: [{ codec: 'avc' as const, format: 'hls' as const, container: 'fmp4' as const, urls: ['https://cdn.example/avc/index.m3u8'] }] } : {}) }),
      rooms: async ids => new Map(ids.map(id => [id, { roomId: id, anchorName: `主播${id}`, title: '', liveStatus: 1 as const }])),
      // Each request notes the tap the recorder offers for the room at that moment.
      fetch: async (url, init) => {
        if (url.endsWith('.flv')) {
          atFlv.push(recorder.liveTap(5))
          if (hls) return new Response(soundOnlyFlv(2), { status: 200 })
          const response = await open.fetch(url, init)
          open.push(soundOnlyFlv(70))
          return response
        }
        atHls.push(recorder.liveTap(5))
        if (url.endsWith('index.m3u8')) return new Response(['#EXTM3U', '#EXT-X-MEDIA-SEQUENCE:100', '#EXT-X-TARGETDURATION:1', '#EXT-X-MAP:URI="init.m4s"', '#EXTINF:1.0,', '100.m4s', over ? '#EXT-X-ENDLIST' : ''].join('\n'), { status: 200 })
        if (url.endsWith('init.m4s')) return new Response(INIT.slice(), { status: 200 })
        return new Response(fragment(0n, 0n), { status: 200 })
      },
      userAgent: 'test', settings: () => current, folder: () => dir, exists: existsSync, changed: () => {},
      wait: async (_ms, signal) => { if (!signal.aborted) await pause(5) }, stallMs: 60_000,
    }
    const recorder = new Recorder(deps)
    const state = () => recorder.list().find(item => item.roomId === 5)
    recorder.start(5)
    await until(() => state()?.phase === 'recording', 'recording over HLS')
    // The connections after the first go straight to HLS.
    over = true
    await until(() => (state()?.files ?? 0) >= 3, 'more HLS connections saved')
    // The FLV had a tap while it was looked at and it ended with it; the HLS in its place has none.
    expect(atFlv).toHaveLength(1)
    expect(atFlv[0]).toMatchObject({ roomId: 5, ended: true })
    expect(atHls.length).toBeGreaterThan(0)
    expect(atHls.filter(tap => tap !== undefined).length).toBe(0)
    expect(recorder.liveTap(5)).toBeUndefined()
    await recorder.stop(5)
    // No HLS at that quality: the sound is saved from the FLV, and its tap says there is no picture in it.
    hls = false
    recorder.start(5)
    await until(() => state()?.phase === 'recording' && state()?.soundOnly === true, 'recording the sound')
    const tap = recorder.liveTap(5)!
    expect(tap).toBe(atFlv[1]!)
    expect(tap).toMatchObject({ host: 'cdn.example', flags: 4, picture: false, ended: false })
    await recorder.stopAll()
    expect([recorder.liveTap(5), tap.ended]).toEqual([undefined, true])
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('the stream read\'s own "no broadcast" is believed: an ended recording ends and an early start waits while the status read is refused', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-rec-offline-'))
  try {
    const w = world(dir)
    // The stream read says "no broadcast" as the site does (a type of its own); the shared status read is refused, as for
    // up to 10 minutes after the site refused it for any feature.
    const read = w.deps.playInfo, status = w.deps.rooms
    let refused = true
    w.deps.playInfo = async (roomId, qn) => { try { return await read(roomId, qn) } catch (error) { throw (error as Error).message === '主播未开播' ? new StreamOfflineError() : error } }
    w.deps.rooms = async ids => { if (refused) throw new Error('-352'); return status(ids) }
    // Started by hand with no broadcast: the room waits, instead of connecting until the refusal ends.
    w.recorder.start(1)
    await until(() => w.state(1)?.phase === 'waiting', 'an early start waits without the status read')
    expect(w.state(1)?.message).toBeUndefined()
    // A room number the site does not know gets the same "no broadcast" from the stream read. A status read that answers
    // without it is still believed: the one at the start (no read more), or, refused then, the one asked again.
    const unknown = async (ids: readonly number[]) => { const found = await status(ids); found.delete(78); return found }
    w.deps.rooms = unknown
    const reads = w.asked.rooms
    w.recorder.start(78)
    await until(() => w.state(78)?.phase === 'error', 'an unknown room is said')
    expect([w.state(78)?.message, w.asked.rooms]).toEqual(['未找到该直播间', reads + 1])
    await w.recorder.stop(78)
    let refuseOnce = true
    w.deps.rooms = async ids => { if (refuseOnce) { refuseOnce = false; throw new Error('-352') } return unknown(ids) }
    w.recorder.start(78)
    await until(() => w.state(78)?.phase === 'error', 'an unknown room is said by the read asked again')
    expect(w.state(78)?.message).toBe('未找到该直播间')
    await w.recorder.stop(78)
    w.deps.rooms = async ids => { if (refused) throw new Error('-352'); return status(ids) }
    // Recording when the broadcast ends: over at once, not reconnecting until the refusal ends.
    w.live.set(2, 1)
    w.recorder.start(2)
    let stream = await w.feedOf(2)
    stream.push(liveFlv(0, 2, BIG))
    await until(() => w.state(2)?.phase === 'recording', 'recording')
    w.live.set(2, 0); stream.end()
    await until(() => !w.state(2), 'over without the status read')
    expect(w.recorder.finished().map(item => item.roomId)).toEqual([2])
    // A stream read that fails otherwise (no network) says nothing of the broadcast: it is asked of the status read, and
    // with that refused too the recording goes on trying.
    w.live.set(3, 1)
    w.recorder.start(3)
    stream = await w.feedOf(3)
    stream.push(liveFlv(0, 2, BIG))
    await until(() => w.state(3)?.phase === 'recording', 'recording 3')
    w.playInfoFails = 1000; w.live.set(3, 0); stream.end()
    await until(() => w.state(3)?.phase === 'reconnecting', 'reconnecting')
    await pause(40)
    expect(w.state(3)?.phase).toBe('reconnecting')
    // Once the status read answers, it is believed.
    refused = false
    await until(() => !w.state(3), 'over once the status read says so')
    await w.recorder.stopAll()
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('the automatic list says who each room is and why it is not recorded, and when its looks fail', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-rec-watched-'))
  try {
    const w = world(dir, { autoRooms: [5, 6, 7] })
    const status = w.deps.rooms
    let pausedUntil: number | undefined, unreachable = false
    w.deps.rooms = async ids => { if (pausedUntil !== undefined || unreachable) throw new Error('refused'); return status(ids) }
    w.deps.roomsPausedUntil = () => pausedUntil
    // Before the first look nothing is known, and nothing failed.
    expect([w.recorder.watched(), w.recorder.liveCheck()]).toEqual([[], undefined])
    await w.recorder.tick()
    expect(w.recorder.watched()).toEqual([5, 6, 7].map(roomId => ({ roomId, name: `主播${roomId}`, state: 'offline' })))
    // Found live: recorded, and named from that look without another status read.
    w.live.set(5, 1)
    const reads = w.asked.rooms
    await w.recorder.tick()
    await until(() => !!w.state(5), 'started')
    const stream = await w.feedOf(5)
    stream.push(liveFlv(0, 2, BIG))
    await until(() => w.state(5)?.phase === 'recording', 'recording')
    expect([w.state(5)?.name, w.asked.rooms]).toEqual(['主播5', reads + 1])
    expect(w.recorder.watched().map(item => item.roomId)).toEqual([6, 7])
    // Stopped by hand during the broadcast: said so until the room is seen offline. Put on the list from the panel during
    // a broadcast: from the next one.
    await w.recorder.stop(5)
    w.live.set(6, 1); w.recorder.leaveBroadcast(6)
    await w.recorder.tick()
    expect(w.recorder.watched()).toEqual([{ roomId: 5, name: '主播5', state: 'stopped' }, { roomId: 6, name: '主播6', state: 'next' }, { roomId: 7, name: '主播7', state: 'offline' }])
    // The looks are refused: said once, with when they resume. What was seen offline before is no longer claimed.
    pausedUntil = Date.now() + 600_000
    const said = w.changes
    await w.recorder.tick()
    expect(w.recorder.liveCheck()).toEqual({ resumeAt: pausedUntil })
    expect(w.recorder.watched()[2]).toEqual({ roomId: 7, name: '主播7' })
    await w.recorder.tick(); await w.recorder.tick()
    expect(w.changes).toBe(said + 1)
    // An open room's push still tells.
    w.recorder.observe(7, 0)
    expect(w.recorder.watched()[2]).toEqual({ roomId: 7, name: '主播7', state: 'offline' })
    expect(w.changes).toBe(said + 2)
    // One that also frees a stopped room: one snapshot for both.
    w.recorder.observe(5, 0)
    expect([w.recorder.watched()[0], w.changes]).toEqual([{ roomId: 5, name: '主播5', state: 'offline' }, said + 3])
    // No network: no time to say.
    pausedUntil = undefined; unreachable = true
    await w.recorder.tick()
    expect(w.recorder.liveCheck()).toEqual({})
    // Working again: nothing to say; the rooms that ended their broadcast meanwhile are free for the next one.
    unreachable = false; w.live.set(5, 0); w.live.set(6, 0)
    await w.recorder.tick()
    expect(w.recorder.liveCheck()).toBeUndefined()
    expect(w.recorder.watched()).toEqual([5, 6, 7].map(roomId => ({ roomId, name: `主播${roomId}`, state: 'offline' })))
    // A push that comes while a look's read is on its way says more than that read.
    const refusing = w.deps.rooms
    let answer: (() => void) | undefined
    w.deps.rooms = async ids => { await new Promise<void>(resolve => { answer = resolve }); return status(ids) }
    w.live.set(7, 1)
    const looking = w.recorder.tick()
    await until(() => !!answer, 'reading')
    w.recorder.observe(7, 0)
    answer!(); await looking
    expect([w.recorder.watched()[2], w.state(7)]).toEqual([{ roomId: 7, name: '主播7', state: 'offline' }, undefined])
    w.live.set(7, 0); w.deps.rooms = refusing
    // With nothing to look out for, failing looks are not said, and nothing is kept of the rooms. Rooms put on the list
    // again are not said to fail before their first look.
    unreachable = true
    await w.recorder.tick()
    expect(w.recorder.liveCheck()).toEqual({})
    w.current.autoRooms = []; w.recorder.settingsChanged()
    expect([w.recorder.watched(), w.recorder.liveCheck()]).toEqual([[], undefined])
    w.current.autoRooms = [9]; w.recorder.settingsChanged()
    expect(w.recorder.liveCheck()).toBeUndefined()
    await w.recorder.tick()
    expect(w.recorder.liveCheck()).toEqual({})
    w.current.autoRooms = []; w.recorder.settingsChanged()
    await w.recorder.stopAll()
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('a stream of sound alone is split as set, at any sound tag; one with picture still only at keyframes', () => {
  const stream = soundOnlyFlv(10)
  const out = collector(ms => ms >= 3000), remux = new FlvRemuxer(out.sink)
  for (let at = 0; at < stream.length; at += 333) remux.push(stream.subarray(at, at + 333))
  const files = out.files().map(inspectFlv)
  // Before 2026-12-17 one file however long: sound has no keyframes, and only keyframes were asked about.
  expect(files.length).toBe(4)
  for (const file of files) expect(file).toMatchObject({ complete: true, firstMs: 0, hasAudioConfig: true, backwards: 0 })
  expect(files.reduce((sum, file) => sum + file.media, 0)).toBe(500)
  // A stream with picture, its sound starting a second ahead of it: cut at keyframes alone once the picture came.
  const pictured = concat(liveFlv(0, 0), ...Array.from({ length: 50 }, (_, index) => sound(index * 20)), liveFlv(1000, 9).subarray(liveFlv(0, 0).length))
  const mixed = collector(ms => ms >= 3000), remuxed = new FlvRemuxer(mixed.sink)
  remuxed.push(pictured)
  const parts = mixed.files().map(inspectFlv)
  expect(parts.length).toBe(3)
  expect([parts.reduce((sum, part) => sum + part.media, 0), parts.reduce((sum, part) => sum + part.keyframes, 0)]).toEqual([500, 9])
  for (const part of parts) expect(part).toMatchObject({ complete: true, firstMs: 0, hasVideoConfig: true })
})

test('a live room whose streams cannot be saved is given up after a minute of such answers, not retried all broadcast', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-rec-unsupported-'))
  try {
    const w = world(dir, { autoRooms: [2] }), read = w.deps.playInfo
    const odd = new Map<number, number>([[1, Infinity], [2, Infinity], [3, 4], [4, Infinity]]), reads = new Map<number, number>()
    w.deps.playInfo = async (roomId, qn) => {
      reads.set(roomId, (reads.get(roomId) ?? 0) + 1)
      const left = odd.get(roomId) ?? 0
      if (left > 0) {
        odd.set(roomId, left - 1)
        throw roomId === 4 ? new NoStreamAddressError() : new UnsupportedStreamError('暂不支持该直播间的流格式（FLV/flv/AV1）')
      }
      return read(roomId, qn)
    }
    // Each wait moves this clock on by the time it was asked to wait: 1, 2, 4, 8, 15, 15, 15 seconds.
    let clock = 1_000_000_000_000
    const recorder = new Recorder({ ...w.deps, now: () => clock, wait: async (ms, signal) => { clock += ms; if (!signal.aborted) await pause(5) } })
    const state = (roomId: number) => recorder.list().find(item => item.roomId === roomId)
    // By hand: said as the failure it is once a minute has passed, at the eighth read, with no status read beyond the
    // one that named the folder. Three answers in three seconds were the end before (2026-12-17).
    w.live.set(1, 1)
    recorder.start(1)
    await until(() => state(1)?.phase === 'error', 'given up')
    expect([state(1)?.message, reads.get(1), w.asked.rooms]).toEqual(['暂不支持该直播间的流格式（FLV/flv/AV1）', 8, 1])
    // From the automatic list: the same, and not started again during this broadcast.
    w.live.set(2, 1)
    await recorder.tick()
    await until(() => state(2)?.phase === 'error', 'the listed room is given up')
    await recorder.tick(); await pause(30)
    expect([state(2)?.phase, reads.get(2)]).toEqual(['error', 8])
    // A room whose streams have no address it may use is counted the same way.
    w.live.set(4, 1)
    recorder.start(4)
    await until(() => state(4)?.phase === 'error', 'no address given up')
    expect([state(4)?.message, reads.get(4)]).toEqual(['没有可用的直播流地址', 8])
    // Odd answers for the first 15 seconds of a broadcast are not the end.
    w.live.set(3, 1)
    recorder.start(3)
    const stream = await w.feedOf(3)
    stream.push(liveFlv(0, 2, BIG))
    await until(() => state(3)?.phase === 'recording', 'recorded after four odd answers')
    expect(reads.get(3)).toBe(5)
    await recorder.stopAll(); await w.recorder.stopAll()
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('a live room closed to viewers (a password, locked by the site) is given up the same way, with no status read per try', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-rec-restricted-'))
  try {
    const w = world(dir, { autoRooms: [6] }), reads = new Map<number, number>()
    w.deps.playInfo = async roomId => {
      reads.set(roomId, (reads.get(roomId) ?? 0) + 1)
      throw new StreamUnplayableError('restricted', roomId === 5 ? '直播间已加密' : '直播间已锁定')
    }
    let clock = 1_000_000_000_000
    const recorder = new Recorder({ ...w.deps, now: () => clock, wait: async (ms, signal) => { clock += ms; if (!signal.aborted) await pause(5) } })
    const state = (roomId: number) => recorder.list().find(item => item.roomId === roomId)
    // By hand: an error after a minute, at the eighth read, instead of 连接中 for the whole broadcast. The one status
    // read is the one that named the folder: each try used to read it again.
    w.live.set(5, 1)
    recorder.start(5)
    await until(() => state(5)?.phase === 'error', 'given up')
    expect([state(5)?.message, reads.get(5), w.asked.rooms]).toEqual(['直播间已加密', 8, 1])
    // From the automatic list: the same, with no status read beyond the look that found it live, and not started again
    // during this broadcast.
    w.live.set(6, 1)
    await recorder.tick()
    const looked = w.asked.rooms
    await until(() => state(6)?.phase === 'error', 'the listed room is given up')
    expect([state(6)?.message, reads.get(6), w.asked.rooms]).toEqual(['直播间已锁定', 8, looked])
    await recorder.tick(); await pause(30)
    expect([state(6)?.phase, reads.get(6)]).toEqual(['error', 8])
    await recorder.stopAll(); await w.recorder.stopAll()
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('an open room names its recording\'s folder without a status read, also while that read is refused', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-rec-open-name-'))
  try {
    const w = world(dir)
    w.deps.rooms = async () => { w.asked.rooms++; throw new Error('-352') }
    w.deps.openRoom = roomId => roomId === 1 ? { anchorName: '开着的主播', liveStatus: 1 } : undefined
    w.live.set(1, 1); w.live.set(2, 1)
    w.recorder.start(1); w.recorder.start(2)
    for (const roomId of [1, 2]) { const stream = await w.feedOf(roomId); stream.push(liveFlv(0, 2, BIG)) }
    await until(() => w.state(1)?.phase === 'recording' && w.state(2)?.phase === 'recording', 'recording')
    // Before 2026-12-17 the folder was 房间_1 whenever the read was refused.
    expect(w.state(1)?.name).toBe('开着的主播')
    // Recording progress can arrive before the queued mkdir and open have completed.
    await w.recorder.stopAll()
    expect(readdirSync(join(dir, '开着的主播_1')).length).toBe(1)
    // A room that is not open still asks, and with the read refused is named by its number as before.
    expect(existsSync(join(dir, '房间_2'))).toBe(true)
    expect(w.asked.rooms).toBe(1)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('what was saved of a broadcast whose recording was stopped is let go two hours on once nothing hears of the room', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-rec-stale-tape-'))
  try {
    const w = world(dir), open = new Set([1, 2])
    let clock = 1_000_000_000_000
    const recorder = new Recorder({ ...w.deps, now: () => clock, openRoom: roomId => open.has(roomId) ? { anchorName: `主播${roomId}`, liveStatus: 1 } : undefined })
    for (const roomId of [1, 2]) {
      w.live.set(roomId, 1)
      recorder.start(roomId)
      const stream = await w.feedOf(roomId)
      stream.push(liveFlv(0, 3, BIG))
      await until(() => recorder.list().find(item => item.roomId === roomId)?.phase === 'recording', `recording ${roomId}`)
      await pause(20)
      await recorder.stop(roomId)
    }
    expect(recorder.shifts().map(item => [item.roomId, item.over])).toEqual([[1, undefined], [2, undefined]])
    // Room 1 is closed: no push or look will say its broadcast ended. Room 2 stays open and is still heard of.
    open.delete(1)
    clock += 2 * 60 * 60_000
    expect(recorder.shifts().map(item => item.roomId)).toEqual([1, 2])
    clock += 1
    // Before 2026-12-17 room 1's stayed for the rest of the run and went out with every snapshot.
    expect(recorder.shifts().map(item => item.roomId)).toEqual([2])
    expect([recorder.shift(1), !!recorder.shift(2)]).toEqual([undefined, true])
    await recorder.stopAll()
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('with every place taken a room with no broadcast can still wait for its next one; a live or unknown one is refused', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-rec-book-'))
  try {
    const handlers = new Map<string, (...args: any[]) => unknown>(), status = new Map<number, number>(), opened = new Map<number, number>()
    let reads = 0, refused = false
    const service = createRecorderService({ handle: (channel, fn) => { handlers.set(channel, fn) }, file: join(dir, 'recorder.json'), videos: join(dir, 'Videos'), ready: Promise.resolve(),
      send: () => {}, chooseFolder: async () => undefined, reveal: async () => {}, userAgent: 'test',
      // Live rooms never give a stream here: their recordings stay connecting and hold their places.
      playInfo: roomId => status.get(roomId) === 1 ? new Promise(() => {}) : Promise.reject(new StreamOfflineError()),
      rooms: async ids => { reads++; if (refused) throw new Error('-352'); return new Map(ids.flatMap(id => status.has(id) ? [[id, { roomId: id, anchorName: `主播${id}`, title: '', liveStatus: status.get(id) as 0 | 1 | 2 }]] : [])) },
      openRoom: roomId => opened.has(roomId) ? { anchorName: `主播${roomId}`, liveStatus: opened.get(roomId) } : undefined })
    const call = (channel: string, ...args: unknown[]) => handlers.get(channel)!(...args) as Promise<RecorderSnapshot>
    for (let roomId = 10; roomId < 10 + MAX_RECORDINGS; roomId++) { status.set(roomId, 1); await call(IPC.recorderStart, roomId) }
    status.set(99, 0); status.set(98, 1); status.set(96, 2)
    // Before 2026-12-17 refused like any start.
    const booked = await call(IPC.recorderStart, 99, { qn: 250 })
    expect(booked.recordings.find(item => item.roomId === 99)).toMatchObject({ phase: 'waiting', qn: 250, auto: false })
    expect(booked.recordings.filter(item => item.phase === 'connecting').length).toBe(MAX_RECORDINGS)
    expect((await call(IPC.recorderStart, 96)).recordings.find(item => item.roomId === 96)?.phase).toBe('waiting')
    await expect(call(IPC.recorderStart, 98)).rejects.toThrow(`最多同时录 ${MAX_RECORDINGS} 个直播间`)
    await expect(call(IPC.recorderStart, 97)).rejects.toThrow('没有找到直播间')
    // An open room's own state answers without a read, also while the read is refused; with neither it is refused.
    refused = true; opened.set(95, 0)
    const before = reads
    expect((await call(IPC.recorderStart, 95)).recordings.find(item => item.roomId === 95)?.phase).toBe('waiting')
    expect(reads).toBe(before)
    await expect(call(IPC.recorderStart, 94)).rejects.toThrow(`最多同时录 ${MAX_RECORDINGS} 个直播间`)
    // Read between two writes the file may be in the middle of being replaced.
    const kept = (): number => { try { return (JSON.parse(readFileSync(join(dir, 'recorder.json'), 'utf8')).waiting ?? []).length } catch { return -1 } }
    await until(() => kept() === 3, 'the waits are kept')
    await service.stopAll()
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('the room panel\'s automatic switch takes an open room\'s own live state: no request, and right while the status read is refused', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-rec-auto-open-'))
  try {
    const handlers = new Map<string, (...args: any[]) => unknown>()
    let reads = 0
    const service = createRecorderService({ handle: (channel, fn) => { handlers.set(channel, fn) }, file: join(dir, 'recorder.json'), videos: join(dir, 'Videos'), ready: Promise.resolve(),
      send: () => {}, chooseFolder: async () => undefined, reveal: async () => {}, userAgent: 'test', playInfo: () => new Promise(() => {}),
      rooms: async () => { reads++; throw new Error('-352') },
      openRoom: roomId => roomId === 43 ? { anchorName: '主播43', liveStatus: 1 } : roomId === 44 ? { anchorName: '主播44', liveStatus: 0 } : undefined })
    const call = (channel: string, ...args: unknown[]) => handlers.get(channel)!(...args) as Promise<RecorderSnapshot>
    await call(IPC.recorderGet)
    const before = reads
    // Live: from the next broadcast. Before 2026-12-17 the refused read counted as offline, and the list took this one.
    expect((await call(IPC.recorderAuto, 43, true, true)).watched).toContainEqual({ roomId: 43, state: 'next' })
    expect((await call(IPC.recorderAuto, 44, true, true)).watched?.some(item => item.roomId === 44 && item.state === 'next')).toBe(false)
    expect(reads).toBe(before)
    // The panel's preview reads the same state.
    expect(await (handlers.get(IPC.recorderPreview)!(43) as Promise<{ liveStatus?: number }>)).toMatchObject({ liveStatus: 1 })
    expect(reads).toBe(before)
    await service.stopAll()
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('a save location is taken only once a file could really be made there, and the test file is gone again', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-rec-writable-'))
  try {
    // Where access() says yes and making a file says no (a Windows folder whose permissions forbid writing).
    const made: string[] = []
    const refusing: FolderIo = { mkdir: async () => undefined, open: async path => { made.push(path); throw Object.assign(new Error('EPERM'), { code: 'EPERM' }) }, unlink: async () => {} }
    await expect(writableFolder(join(dir, 'protected'), refusing)).rejects.toThrow('EPERM')
    expect(made.length).toBe(1)
    // A file that cannot be written to is closed and removed all the same.
    const closed: string[] = [], removed: string[] = []
    const full: FolderIo = { mkdir: async () => undefined, open: async path => ({ write: async () => { throw new Error('ENOSPC') }, close: async () => { closed.push(path) } }), unlink: async path => { removed.push(path) } }
    await expect(writableFolder(join(dir, 'full'), full)).rejects.toThrow('ENOSPC')
    expect([closed.length, removed]).toEqual([1, closed])
    // A real folder: made, and left as it was found.
    const real = join(dir, 'a', 'b')
    await writableFolder(real)
    expect(readdirSync(real)).toEqual([])
    if (process.platform === 'win32') {
      // A real folder whose permissions forbid making files in it, as in Program Files.
      const locked = join(dir, 'locked')
      await writableFolder(locked)
      const icacls = (...args: string[]) => Bun.spawnSync(['icacls', locked, ...args], { windowsHide: true } as Parameters<typeof Bun.spawnSync>[1])
      expect(icacls('/deny', '*S-1-1-0:(W)').exitCode).toBe(0)
      try { await expect(writableFolder(locked)).rejects.toThrow() } finally { icacls('/remove:d', '*S-1-1-0') }
    }
  } finally { await rm(dir, { recursive: true, force: true }) }
})

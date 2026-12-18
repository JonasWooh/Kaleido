// What 回到最新 from the recording's connection (live-tap.ts, live-stitch.ts) costs the main process: the recorder's
// read loop with and without the tap, a player's stitched stream once it reads its own connection and while it stays
// on the recording's, the keyframe digest the switch is made by, and the memory the tap keeps.
//
//   bun tests/research/live-tap-bench.ts
//
// A synthetic stream near Bilibili's 1080p60 原画, built with tests/support/flv-broadcast.ts: 8 Mb/s, 60 pictures a
// second, a 250 KB keyframe every 2 s, AAC at 46.9 frames a second. It reaches each reader as fresh 16 KB chunks, and
// again as 64 KB ones, 10 minutes of stream a run; the chunks are made between the measured stretches, never in them.
// Variants alternate A/B/A/B over 5 rounds, each run after a full GC; medians and min-max over the rounds. Nothing
// passes or fails. Results: test-results/research/live-tap-bench.json (not committed), with what they leave out.
//
// Time is the main thread's, from Bun.nanoseconds around work that never waits on anything outside: every byte is in
// memory first. process.cpuUsage moves in 15.6 ms steps on Windows, too coarse for this. Bun's JavaScriptCore is not
// the V8 of Electron's main process: read the sizes and the differences between variants, not the exact figures.
import { heapStats } from 'bun:jsc'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { cpus } from 'node:os'
import { join } from 'node:path'
import { FlvTagReader, fingerprint, type FlvTag } from '../../src/main/flv-tags'
import { stitchLive, type StitchReport } from '../../src/main/live-stitch'
import { LiveTap } from '../../src/main/live-tap'
import { FlvRemuxer } from '../../src/main/recorder/flv'
import { Broadcast, TAG_AUDIO, TAG_VIDEO, concat, flvHeaderBytes, readFrames } from '../support/flv-broadcast'

const FPS = 60
/** Pictures from one keyframe to the next: one every 2 s. */
const GOP = 120
/** AAC at 48 kHz, 1024 samples a frame: 46.875 frames a second. */
const AUDIO_MS = 1024 / 48
const KEY_BYTES = 250 << 10
/** About 128 kb/s of sound. */
const AUDIO_BYTES = 340
/** 8 Mb/s in all; the pictures between keyframes are sized to make it up. */
const BYTES_PER_SECOND = 1_000_000
/** Picture, sound and keyframe times all come round again after 8 s, so a longer stream is this stretch over and over (`stamp`). */
const CYCLE_MS = 8000
/** 10 minutes of stream a run. */
const RUN_CYCLES = 75
const WARM_CYCLES = 5
const ROUNDS = 5
const SIZES = [16 << 10, 64 << 10]
const QN = 10000
/** The recording's connection joined at the broadcast's start, its clock at 2 ms there: the player's clock from the first byte. */
const TAP_CLOCK = 2
/** The player's own connection joins at 32 s with the host's 8 s of backlog, from the keyframe at 24 s, where its clock starts. */
const OWN_FROM_CYCLE = 3
const OWN_CLOCK = 2 - OWN_FROM_CYCLE * CYCLE_MS

const videoPerCycle = CYCLE_MS * FPS / 1000, keysPerCycle = videoPerCycle / GOP, audioPerCycle = Math.round(CYCLE_MS / AUDIO_MS)
// A tag is its body and 15 bytes around it; a picture's body begins with 5 bytes of AVC header, a sound frame's with 2.
const FRAME_BYTES = Math.round((BYTES_PER_SECOND * CYCLE_MS / 1000 - keysPerCycle * (20 + KEY_BYTES) - audioPerCycle * (17 + AUDIO_BYTES)) / (videoPerCycle - keysPerCycle)) - 20
const broadcast = new Broadcast({ fps: FPS, gop: GOP, audioMs: AUDIO_MS, keyBytes: KEY_BYTES, frameBytes: FRAME_BYTES, audioBytes: AUDIO_BYTES })
const opening = concat([flvHeaderBytes(5), broadcast.script(0), broadcast.videoConfig(0), broadcast.audioConfig(0)])

interface Template { bytes: Uint8Array; tags: { at: number; ts: number; video: boolean; index: number }[]; video: number; audio: number }

/** One cycle of tags, timed as on a connection whose clock reads 0 at the broadcast's start. */
function cycleTemplate(): Template {
  const parts: Uint8Array[] = [], tags: Template['tags'] = []
  let at = 0, video = 0, audio = 0
  // Half a millisecond short: the sound frame due at the very end (8000 ms, give or take rounding) is the next cycle's first.
  for (const frame of broadcast.frames(0, CYCLE_MS - 0.5)) {
    const ts = Math.round(frame.ms), bytes = broadcast.tag(frame, ts)
    tags.push({ at, ts, video: frame.kind === 'video', index: frame.index })
    parts.push(bytes)
    at += bytes.length
    if (frame.kind === 'video') video++
    else audio++
  }
  return { bytes: concat(parts), tags, video, audio }
}
const template = cycleTemplate()

/**
 * Makes the template cycle `cycle` of a connection whose clock reads `clock` at the broadcast's start. Frame numbers
 * count on from the broadcast's start, so every frame has bytes of its own as on the air, and the same on every
 * connection: the stitch lines connections up by them.
 */
function stamp(cycle: number, clock: number): void {
  const bytes = template.bytes
  for (const tag of template.tags) {
    const ts = tag.ts + cycle * CYCLE_MS + clock
    bytes[tag.at + 4] = (ts >>> 16) & 0xff; bytes[tag.at + 5] = (ts >>> 8) & 0xff; bytes[tag.at + 6] = ts & 0xff; bytes[tag.at + 7] = (ts >>> 24) & 0xff
    const index = tag.index + cycle * (tag.video ? template.video : template.audio), at = tag.at + 11 + (tag.video ? 5 : 2)
    bytes[at] = index >>> 24; bytes[at + 1] = (index >>> 16) & 0xff; bytes[at + 2] = (index >>> 8) & 0xff; bytes[at + 3] = index & 0xff
  }
}

/** The cycle and clock the template holds now: two connections fed in turn would otherwise stamp it for every chunk. */
let stamped = ''
function stampFor(cycle: number, clock: number): void {
  const key = `${cycle}/${clock}`
  if (stamped !== key) { stamp(cycle, clock); stamped = key }
}

/**
 * One connection's bytes as fresh chunks, each with a buffer of its own as a network read gives it: what the tap keeps
 * then keeps whole chunks alive, as it does in the app. Cut every `size` bytes, wherever the tags fall.
 */
class Feed {
  /** Bytes given out so far, the opening included. */
  private given = 0
  private cycles = 0
  constructor(private readonly size: number, private readonly clock: number, private readonly first: number) {}

  chunk(): Uint8Array {
    const out = new Uint8Array(this.size), cycleBytes = template.bytes.length
    for (let filled = 0; filled < this.size;) {
      let take: number
      if (this.given < opening.length) {
        take = Math.min(this.size - filled, opening.length - this.given)
        out.set(opening.subarray(this.given, this.given + take), filled)
      } else {
        const offset = this.given - opening.length, at = offset % cycleBytes
        stampFor(this.first + Math.floor(offset / cycleBytes), this.clock)
        take = Math.min(this.size - filled, cycleBytes - at)
        out.set(template.bytes.subarray(at, at + take), filled)
      }
      filled += take
      this.given += take
    }
    return out
  }

  /** The chunks of the next `cycles` cycles: the one their end cuts waits for the bytes after it, as on the wire. */
  take(cycles: number): Uint8Array[] {
    this.cycles += cycles
    const end = opening.length + this.cycles * template.bytes.length, out: Uint8Array[] = []
    while (this.given + this.size <= end) out.push(this.chunk())
    return out
  }
}

/** A player's own connection as the proxy reads it: a pull stream that gives what it has been handed, then waits. */
class Body {
  private queue: (Uint8Array | undefined)[] = []
  private next = 0
  private wake?: () => void
  readonly stream = new ReadableStream<Uint8Array>({
    pull: controller => {
      const give = (): void => {
        const chunk = this.queue[this.next]
        // Let go of each chunk once read: only the reader decides what stays alive.
        if (chunk) { this.queue[this.next++] = undefined; controller.enqueue(chunk) }
      }
      if (this.next < this.queue.length) { give(); return }
      // Given when it comes: a pull that ends without a chunk is not always called again (only when a read came in
      // while it was pending), and the read already waiting would wait for good.
      return new Promise<void>(resolve => { this.wake = () => { give(); resolve() } })
    },
  })

  supply(chunks: Uint8Array[]): void {
    if (!chunks.length) return
    if (this.next === this.queue.length) { this.queue = []; this.next = 0 }
    for (const chunk of chunks) this.queue.push(chunk)
    const wake = this.wake
    this.wake = undefined
    wake?.()
  }

  /** Handed over and not read yet: 0 after `settle` when the reader kept up. */
  get unread(): number { return this.queue.length - this.next }
}

/** stream-proxy.ts passThrough (not exported), less the once-a-stream bookkeeping: a live FLV started without the tap. */
function passOn(body: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
  const reader = body.getReader()
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const chunk = await reader.read()
        if (chunk.done) controller.close()
        else controller.enqueue(chunk.value)
      } catch (error) { controller.error(error) }
    },
    cancel: () => reader.cancel(),
  })
}

interface Reading { bytes: number; error?: unknown; kept?: Uint8Array[]; cancel(): Promise<void> }
/** Reads a response body to its end as the player would, throwing the bytes away unless asked to keep them. */
function readAll(body: ReadableStream<Uint8Array>, keep = false): Reading {
  const reader = body.getReader()
  const reading: Reading = { bytes: 0, kept: keep ? [] : undefined, cancel: () => reader.cancel().catch(() => {}) }
  void (async () => {
    try {
      for (;;) {
        const next = await reader.read()
        if (next.done) return
        reading.bytes += next.value.length
        reading.kept?.push(next.value)
      }
    } catch (error) { reading.error = error }
  })()
  return reading
}

/** Every microtask has run: stream reads, the stitch's sends at the end of a turn, the player's reads. */
const settle = (): Promise<void> => new Promise(resolve => setImmediate(resolve))
/** The end of a turn: the stitch sends what the turn queued before the next chunk comes, as after each network read. */
const nextTurn = (): Promise<void> => Promise.resolve()
const fullGc = (): void => { Bun.gc(true) }
const perSecond = (ns: number, cycles: number): number => ns / 1000 / (cycles * CYCLE_MS / 1000)
const describeError = (error: unknown): string | undefined => error === undefined ? undefined : error instanceof Error ? error.message : String(error)

/** The recorder's read loop (capture.ts): the remuxer into a sink that only counts, and in B the tap before it, as there. */
function recorderRun(withTap: boolean, size: number, cycles: number): { usPerSecond: number; written: number } {
  let ms = 0, written = 0, ns = 0
  const remux = new FlvRemuxer({ write: bytes => { written += bytes.length }, tag: () => {} })
  const tap = withTap ? new LiveTap(1, QN, 'avc', () => ms) : undefined
  const feed = new Feed(size, TAP_CLOCK, 0)
  for (let cycle = 0; cycle < cycles; cycle++) {
    const chunks = feed.take(1), step = CYCLE_MS / chunks.length
    const at = Bun.nanoseconds()
    for (const chunk of chunks) { ms += step; tap?.push(chunk); remux.push(chunk) }
    ns += Bun.nanoseconds() - at
  }
  tap?.end()
  return { usPerSecond: perSecond(ns, cycles), written }
}

interface Start { openUs: number; backlogUs: number; switchUs: number; report: StitchReport }
interface OwnRun { usPerSecond: number; bytesIn: number; bytesOut: number; unread: number; error?: string; start?: Start; kept?: Uint8Array[] }

/**
 * A player's live FLV over `cycles` cycles of its own connection, read and thrown away. A: the connection passed on as
 * it comes (a start without the tap). B: stitched, started from the recording's connection and gone over to its own
 * before the measured stretch; the start itself is timed apart.
 */
async function ownRun(stitched: boolean, size: number, cycles: number, keep = false): Promise<OwnRun> {
  const own = new Body(), ownFeed = new Feed(size, OWN_CLOCK, OWN_FROM_CYCLE)
  let reading: Reading, start: Start | undefined
  if (stitched) {
    let ms = 0
    const state: { report?: StitchReport } = {}
    const tap = new LiveTap(1, QN, 'avc', () => ms), tapFeed = new Feed(size, TAP_CLOCK, 0)
    const recorded = tapFeed.take(OWN_FROM_CYCLE + 1)
    for (const chunk of recorded) { ms += (OWN_FROM_CYCLE + 1) * CYCLE_MS / recorded.length; tap.push(chunk) }
    let at = Bun.nanoseconds()
    const body = stitchLive({ tap, connect: async () => ({ body: own.stream, host: 'own' }), stop: new AbortController().signal, release: () => {},
      switched: (_host, report) => { state.report = report }, now: () => ms })
    if (!body) throw new Error('the tap had nothing to start from')
    reading = readAll(body, keep)
    await settle()
    const openUs = (Bun.nanoseconds() - at) / 1000
    // Own's first second: the host's backlog, from the keyframe at 24 s to the edge at 32 s.
    at = Bun.nanoseconds()
    own.supply(ownFeed.take(1))
    await settle()
    const backlogUs = (Bun.nanoseconds() - at) / 1000
    // Then both come live, a chunk each in turn. At the keyframe at 32 s the stitch goes over to own, after a short hold
    // when the recording's connection brings it first.
    const tapLive = tapFeed.take(1), ownLive = ownFeed.take(1)
    let switchUs = 0, i = 0
    for (; !state.report && i < Math.max(tapLive.length, ownLive.length); i++) {
      at = Bun.nanoseconds()
      if (i < tapLive.length) { ms += CYCLE_MS / tapLive.length; tap.push(tapLive[i]) }
      if (i < ownLive.length) own.supply([ownLive[i]])
      await settle()
      if (state.report) switchUs = (Bun.nanoseconds() - at) / 1000
    }
    if (!state.report) throw new Error('the stitch never went over to its own connection')
    for (const chunk of tapLive.slice(i)) tap.push(chunk)
    own.supply(ownLive.slice(i))
    tap.end()
    await settle()
    start = { openUs, backlogUs, switchUs, report: state.report }
    // 48 MB of the start's chunks, not to be held through the measured stretch: A holds none.
    recorded.length = tapLive.length = ownLive.length = 0
  } else {
    reading = readAll(passOn(own.stream), keep)
    own.supply(ownFeed.take(2))
    await settle()
  }
  // The start's garbage is not the measured stretch's to collect.
  fullGc()
  const before = reading.bytes
  let ns = 0, bytesIn = 0
  for (let cycle = 0; cycle < cycles; cycle++) {
    const chunks = ownFeed.take(1)
    for (const chunk of chunks) bytesIn += chunk.length
    const at = Bun.nanoseconds()
    own.supply(chunks)
    await settle()
    ns += Bun.nanoseconds() - at
  }
  const run: OwnRun = { usPerSecond: perSecond(ns, cycles), bytesIn, bytesOut: reading.bytes - before, unread: own.unread, error: describeError(reading.error), start, kept: reading.kept }
  await reading.cancel()
  return run
}

/**
 * The recording's connection over `cycles` cycles, a chunk a turn as the recorder reads it. A: the tap alone. B: with a
 * player's stitch that stays on it (its own connection never came), its output read and thrown away.
 */
async function tapPhaseRun(stitched: boolean, size: number, cycles: number): Promise<{ usPerSecond: number; bytesIn: number; bytesOut: number; error?: string }> {
  let ms = 0
  const tap = new LiveTap(1, QN, 'avc', () => ms), feed = new Feed(size, TAP_CLOCK, 0)
  const first = feed.take(1)
  for (const chunk of first) { ms += CYCLE_MS / first.length; tap.push(chunk) }
  first.length = 0
  let reading: Reading | undefined
  if (stitched) {
    const state: { stayed?: string } = {}
    const body = stitchLive({ tap, connect: async () => undefined, stop: new AbortController().signal, release: () => {}, stayed: reason => { state.stayed = reason }, now: () => ms })
    if (!body) throw new Error('the tap had nothing to start from')
    reading = readAll(body)
    await settle()
    if (state.stayed === undefined) throw new Error('the stitch did not stay on the recording')
  }
  fullGc()
  const before = reading?.bytes ?? 0
  let ns = 0, bytesIn = 0
  for (let cycle = 0; cycle < cycles; cycle++) {
    const chunks = feed.take(1), step = CYCLE_MS / chunks.length
    for (const chunk of chunks) bytesIn += chunk.length
    const at = Bun.nanoseconds()
    for (const chunk of chunks) { ms += step; tap.push(chunk); await nextTurn() }
    await settle()
    ns += Bun.nanoseconds() - at
  }
  const run = { usPerSecond: perSecond(ns, cycles), bytesIn, bytesOut: (reading?.bytes ?? 0) - before, error: describeError(reading?.error) }
  tap.end()
  await reading?.cancel()
  return run
}

/** The chunk buffers the tap keeps alive: what it holds, to whole chunks. */
function retainedBytes(tap: LiveTap): number {
  // A start from its oldest keyframe lists every tag it holds.
  const start = tap.subscribe({ tag: () => {}, end: () => {} }, Infinity)
  if (!start) return 0
  start.close()
  const buffers = new Set<ArrayBufferLike>()
  for (const tag of start.tags) for (const part of tag.parts) buffers.add(part.buffer)
  let bytes = 0
  for (const buffer of buffers) bytes += buffer.byteLength
  return bytes
}

const mb = (bytes: number): number => round(bytes / 1e6, 2)
/** After a full GC: the whole heap, the chunk buffers in it (JavaScriptCore's extra memory), and the objects. */
function heapNow(s: number): { s: number; heapMB: number; buffersMB: number; objects: number } {
  fullGc()
  const stats = heapStats()
  return { s, heapMB: mb(stats.heapSize), buffersMB: mb(stats.extraMemorySize), objects: stats.objectCount }
}

/** The chunk buffers a player's start from the tap would hold, now. */
function startBuffers(tap: LiveTap): Set<ArrayBufferLike> {
  const start = tap.subscribe({ tag: () => {}, end: () => {} })
  const buffers = new Set<ArrayBufferLike>()
  if (!start) return buffers
  start.close()
  for (const tag of start.tags) for (const part of tag.parts) buffers.add(part.buffer)
  return buffers
}

type MemoryConfig = 'remux' | 'remux+tap' | 'remux+tap+listener' | 'remux+tap+stitch'
const ATTACH_MS = 8000
const CHECKPOINT_MS = 120_000

/**
 * The recorder's loop over a whole run, chunk by chunk: no batch of chunks is held anywhere, so a full GC frees what
 * the readers let go. Sampled for memory: what the tap holds by its own count each second, and the chunk buffers that
 * keeps alive; the heap after a full GC every 2 minutes of stream and once the tap has ended. At 8 s a listener that
 * keeps only its `close`, or a player's stitch that stays on the tap (its own connection never came), is attached; weak
 * references to the chunks a start sends at that moment tell whether anything still holds them at the end.
 */
async function memoryRun(config: MemoryConfig, size: number, cycles: number) {
  let ms = 0, written = 0, heard = 0, secondMin = Infinity, secondMax = 0
  const remux = new FlvRemuxer({ write: bytes => { written += bytes.length }, tag: () => {} })
  const tap = config === 'remux' ? undefined : new LiveTap(1, QN, 'avc', () => ms)
  const feed = new Feed(size, TAP_CLOCK, 0)
  const count = Math.floor((opening.length + cycles * template.bytes.length) / size), step = cycles * CYCLE_MS / count
  let close: (() => void) | undefined, reading: Reading | undefined, startChunks: WeakRef<ArrayBufferLike>[] = []
  // What the tap holds after every chunk once it is past its first keyframes, and each second's least and most: it
  // drops to one keyframe gap as a keyframe comes and climbs to two before the next.
  const held: number[] = [], minBySecond: number[] = [], maxBySecond: number[] = [], retainedBySecond: number[] = [], afterGc = [heapNow(0)]
  for (let n = 0; n < count; n++) {
    if (tap && ms >= ATTACH_MS && !startChunks.length) {
      startChunks = [...startBuffers(tap)].map(buffer => new WeakRef(buffer))
      if (config === 'remux+tap+listener') close = tap.subscribe({ tag: tag => { heard += tag.size }, end: () => {} })?.close
      if (config === 'remux+tap+stitch') {
        const body = stitchLive({ tap, connect: async () => undefined, stop: new AbortController().signal, release: () => {}, now: () => ms })
        if (!body) throw new Error('the tap had nothing to start from')
        reading = readAll(body)
      }
    }
    const chunk = feed.chunk()
    ms += step
    tap?.push(chunk)
    remux.push(chunk)
    await nextTurn()
    if (tap) {
      const bytes = tap.held.bytes
      if (ms >= ATTACH_MS) held.push(bytes)
      secondMin = Math.min(secondMin, bytes)
      secondMax = Math.max(secondMax, bytes)
    }
    if (ms >= (maxBySecond.length + 1) * 1000) {
      minBySecond.push(secondMin)
      maxBySecond.push(secondMax)
      secondMin = Infinity
      secondMax = 0
      if (tap) retainedBySecond.push(retainedBytes(tap))
    }
    if (ms >= afterGc.length * CHECKPOINT_MS && afterGc.length * CHECKPOINT_MS < cycles * CYCLE_MS) { await settle(); afterGc.push(heapNow(Math.round(ms / 1000))) }
  }
  await settle()
  afterGc.push(heapNow(Math.round(ms / 1000)))
  const alive = (): number => startChunks.filter(ref => ref.deref() !== undefined).length
  const startChunksAliveAtEnd = alive(), streamError = describeError(reading?.error)
  close?.()
  tap?.end()
  await reading?.cancel()
  await settle()
  const ended = heapNow(Math.round(ms / 1000))
  const first = afterGc[0], last = afterGc[afterGc.length - 1]
  return {
    config, chunkBytes: size, remuxedBytes: written, listenerBytes: close ? heard : undefined, stitchedBytes: reading?.bytes, streamErrorBeforeEnd: streamError,
    tapHeldMB: tap ? { min: mb(held.reduce((a, b) => Math.min(a, b))), median: mb(median(held)), max: mb(held.reduce((a, b) => Math.max(a, b))),
      ...(config === 'remux+tap' ? { minBySecond: minBySecond.map(mb), maxBySecond: maxBySecond.map(mb) } : {}) } : undefined,
    chunksTapKeepsAliveMB: tap ? { max: mb(Math.max(...retainedBySecond)), median: mb(median(retainedBySecond.slice(ATTACH_MS / 1000))) } : undefined,
    afterFullGc: afterGc, growthOverRun: { heapMB: round(last.heapMB - first.heapMB, 2), buffersMB: round(last.buffersMB - first.buffersMB, 2), objects: last.objects - first.objects },
    afterTapEnded: ended,
    startChunks: tap ? { count: startChunks.length, aliveAtEnd: startChunksAliveAtEnd, aliveAfterTapEnded: alive() } : undefined,
  }
}

/** fingerprint() of a 250 KB keyframe as the reader hands it over: whole in one view, and in views of 16 KB chunks. */
function fingerprintCost() {
  const keyframe = (chunk: number): FlvTag => {
    const bytes = concat([flvHeaderBytes(5), broadcast.tag({ kind: 'video', index: 0, ms: 0, key: true }, 2)])
    let found: FlvTag | undefined
    const reader = new FlvTagReader(tag => { found = tag })
    for (let at = 0; at < bytes.length; at += chunk) reader.push(bytes.slice(at, at + chunk))
    if (!found) throw new Error('no keyframe read')
    return found
  }
  const variants: [string, FlvTag][] = [['oneView', keyframe(1 << 20)], ['views16KB', keyframe(16 << 10)]]
  const samples = variants.map(() => [] as number[])
  for (let i = 0; i < 2200; i++) {
    // Turn about, first one then the other; the first 200 rounds warm up.
    for (let k = 0; k < variants.length; k++) {
      const v = i % 2 ? k : variants.length - 1 - k, tag = variants[v][1]
      tag.fp = undefined
      const at = Bun.nanoseconds()
      fingerprint(tag)
      if (i >= 200) samples[v].push(Bun.nanoseconds() - at)
    }
  }
  return Object.fromEntries(variants.map(([name, tag], v) => {
    const sorted = samples[v].sort((a, b) => a - b), at = (share: number): number => sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))] / 1000
    return [name, { tagBytes: tag.size, parts: tag.parts.length, calls: sorted.length, medianUs: round(at(0.5)), p10Us: round(at(0.1)), p90Us: round(at(0.9)), maxUs: round(sorted[sorted.length - 1] / 1000), mbPerSecond: Math.round(tag.size / at(0.5)) }]
  }))
}

/** The stitched output of a short run, read back frame by frame: the bench measures a stitch that works. */
async function checkStitch(size: number) {
  const run = await ownRun(true, size, 2, true)
  const { tags, rest } = readFrames(concat(run.kept ?? []))
  const video = tags.filter(tag => tag.type === TAG_VIDEO && !tag.config), audio = tags.filter(tag => tag.type === TAG_AUDIO && !tag.config)
  const first = video[0]?.index ?? -1, firstSound = audio[0]?.index ?? -1
  return {
    chunkBytes: size, behindMsAtSwitch: run.start?.report.behindMs, outputError: run.error,
    // The recording's keyframe at 30 s: the newest at least 0.8 s behind its newest picture when the player asked.
    firstPicture: first, expectedFirstPicture: 30 * FPS,
    pictures: video.length,
    picturesOneEachInOrder: video.every((tag, i) => tag.index === first + i),
    pictureTimesOnRecordingClock: video.every(tag => tag.ts === Math.round(tag.index! * 1000 / FPS) + TAP_CLOCK),
    soundOneEachInOrder: audio.every((tag, i) => tag.index === firstSound + i),
    soundTimesOnRecordingClock: audio.every(tag => tag.ts === Math.round(tag.index! * AUDIO_MS) + TAP_CLOCK),
    configurations: tags.filter(tag => tag.config).length,
    bytesAfterLastTag: rest,
  }
}

const round = (value: number, digits = 1): number => Number(value.toFixed(digits))
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b), mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}
const spread = (values: number[]) => ({ median: round(median(values)), min: round(Math.min(...values)), max: round(Math.max(...values)), runs: values.map(value => round(value)) })
/** A against B, run for run: B's run came right after A's in each round. */
function compare(a: number[], b: number[]) {
  const added = b.map((value, i) => value - a[i])
  return { a: spread(a), b: spread(b), added: spread(added), addedPercentOfA: round(100 * median(added) / median(a)), addedShareOfOneCorePercent: round(median(added) / 1e4, 4) }
}

function cpuTimes(): { busy: number; idle: number } {
  let busy = 0, idle = 0
  for (const cpu of cpus()) { busy += cpu.times.user + cpu.times.sys + cpu.times.irq + cpu.times.nice; idle += cpu.times.idle }
  return { busy, idle }
}
/** How busy the whole machine was, this script included (one thread is 1/32 of it here). */
function busyPercent(from: { busy: number; idle: number }): number | null {
  const now = cpuTimes(), busy = now.busy - from.busy, idle = now.idle - from.idle
  return busy + idle > 0 ? round(100 * busy / (busy + idle)) : null
}
/** Seconds since the last keyboard or mouse input: numbers taken while someone works at the machine read high. */
const userIdle = await (async (): Promise<() => number | null> => {
  if (process.platform !== 'win32') return () => null
  try {
    const { dlopen, FFIType, ptr } = await import('bun:ffi')
    const user32 = dlopen('user32.dll', { GetLastInputInfo: { args: [FFIType.ptr], returns: FFIType.bool } })
    const kernel32 = dlopen('kernel32.dll', { GetTickCount: { args: [], returns: FFIType.u32 } })
    const info = new Uint32Array(2)
    info[0] = 8
    return () => user32.symbols.GetLastInputInfo(ptr(info)) ? round(((kernel32.symbols.GetTickCount() - info[1]) >>> 0) / 1000) : null
  } catch { return () => null }
})()

// The code measured, by content: it may not be committed yet.
const sources = Object.fromEntries(['src/main/flv-tags.ts', 'src/main/live-tap.ts', 'src/main/live-stitch.ts', 'src/main/recorder/flv.ts', 'tests/support/flv-broadcast.ts']
  .map(file => [file, createHash('sha1').update(readFileSync(join(import.meta.dir, '../..', file))).digest('hex').slice(0, 12)]))
const began = Bun.nanoseconds(), idleAtStart = userIdle(), sections: Record<string, { busyPercent: number | null; userIdleSeconds: number | null; seconds: number }> = {}
async function section<T>(name: string, run: () => Promise<T> | T): Promise<T> {
  const cpu = cpuTimes(), at = Bun.nanoseconds()
  const result = await run()
  const seconds = round((Bun.nanoseconds() - at) / 1e9)
  // os.cpus() reads the same until the event loop has turned.
  await settle()
  sections[name] = { busyPercent: busyPercent(cpu), userIdleSeconds: userIdle(), seconds }
  console.error(`${name}: ${sections[name].seconds} s`)
  return result
}
const kb = (size: number): string => `${size >> 10}KB`

const checks = await section('checks', async () => {
  const stitch = []
  for (const size of SIZES) stitch.push(await checkStitch(size))
  return { stitch }
})

const recorder = await section('recorder', () => {
  for (const size of SIZES) for (const withTap of [false, true]) recorderRun(withTap, size, WARM_CYCLES)
  const runs = new Map(SIZES.map(size => [size, { a: [] as number[], b: [] as number[], written: [] as number[] }]))
  for (let pass = 0; pass < ROUNDS; pass++) for (const size of SIZES) for (const withTap of [false, true]) {
    fullGc()
    const run = recorderRun(withTap, size, RUN_CYCLES), entry = runs.get(size)!
    entry[withTap ? 'b' : 'a'].push(run.usPerSecond)
    entry.written.push(run.written)
  }
  return Object.fromEntries(SIZES.map(size => {
    const { a, b, written } = runs.get(size)!
    return [kb(size), { ...compare(a, b), aIs: 'FlvRemuxer.push', bIs: 'LiveTap.push + FlvRemuxer.push', remuxedBytesSameEveryRun: written.every(bytes => bytes === written[0]) }]
  }))
})

const own = await section('own', async () => {
  for (const size of SIZES) for (const stitched of [false, true]) await ownRun(stitched, size, WARM_CYCLES)
  const runs = new Map(SIZES.map(size => [size, { a: [] as OwnRun[], b: [] as OwnRun[] }]))
  for (let pass = 0; pass < ROUNDS; pass++) for (const size of SIZES) for (const stitched of [false, true]) {
    fullGc()
    runs.get(size)![stitched ? 'b' : 'a'].push(await ownRun(stitched, size, RUN_CYCLES))
  }
  return Object.fromEntries(SIZES.map(size => {
    const { a, b } = runs.get(size)!, all = [...a, ...b]
    return [kb(size), {
      ...compare(a.map(run => run.usPerSecond), b.map(run => run.usPerSecond)),
      aIs: 'own connection passed on (stream-proxy.ts passThrough)', bIs: 'stitchLive after the switch: FlvTagReader, setTagTime, sends batched per turn',
      start: { openUs: spread(b.map(run => run.start!.openUs)), ownBacklogUs: spread(b.map(run => run.start!.backlogUs)), switchUs: spread(b.map(run => run.start!.switchUs)),
        behindMsAtSwitch: b.map(run => run.start!.report.behindMs ?? null) },
      everyChunkRead: all.every(run => run.unread === 0), outputErrors: all.flatMap(run => run.error ?? []),
      bytesOutPerIn: { passThrough: a.map(run => round(run.bytesOut / run.bytesIn, 4)), stitched: b.map(run => round(run.bytesOut / run.bytesIn, 4)) },
    }]
  }))
})

const stay = await section('stay', async () => {
  for (const size of SIZES) for (const stitched of [false, true]) await tapPhaseRun(stitched, size, WARM_CYCLES)
  const runs = new Map(SIZES.map(size => [size, { a: [] as number[], b: [] as number[], out: [] as number[], errors: [] as string[] }]))
  for (let pass = 0; pass < ROUNDS; pass++) for (const size of SIZES) for (const stitched of [false, true]) {
    fullGc()
    const run = await tapPhaseRun(stitched, size, RUN_CYCLES), entry = runs.get(size)!
    entry[stitched ? 'b' : 'a'].push(run.usPerSecond)
    if (stitched) entry.out.push(round(run.bytesOut / run.bytesIn, 4))
    if (run.error) entry.errors.push(run.error)
  }
  return Object.fromEntries(SIZES.map(size => {
    const { a, b, out, errors } = runs.get(size)!
    return [kb(size), { ...compare(a, b), aIs: 'LiveTap.push, a chunk a turn', bIs: 'the same with a stitch staying on the tap (own never connected), output read', bytesOutPerIn: out, outputErrors: errors }]
  }))
})

const digest = await section('fingerprint', () => fingerprintCost())

const memory = await section('memory', async () => {
  const out = []
  for (const size of SIZES) for (const config of ['remux', 'remux+tap', 'remux+tap+listener', 'remux+tap+stitch'] as MemoryConfig[]) out.push(await memoryRun(config, size, RUN_CYCLES))
  return out
})

const mbps = round(template.bytes.length * 8 / (CYCLE_MS / 1000) / 1e6, 2)
const report = {
  at: new Date().toISOString(),
  command: 'bun tests/research/live-tap-bench.ts',
  seconds: round((Bun.nanoseconds() - began) / 1e9),
  sourcesSha1: sources,
  machine: { cpu: cpus()[0]?.model, threads: cpus().length, platform: `${process.platform} ${process.arch}`, bun: Bun.version, userIdleSecondsAtStart: idleAtStart, userIdleSecondsAtEnd: userIdle(), sections },
  stream: {
    mbps, fps: FPS, keyframeEverySeconds: GOP / FPS, keyframeTagBytes: 20 + KEY_BYTES, pictureTagBytes: 20 + FRAME_BYTES, soundFramesPerSecond: round(1000 / AUDIO_MS, 3), soundTagBytes: 17 + AUDIO_BYTES,
    tagsPerSecond: round((template.video + template.audio) / (CYCLE_MS / 1000), 3), chunkBytes: SIZES, minutesPerRun: RUN_CYCLES * CYCLE_MS / 60000, rounds: ROUNDS,
  },
  units: 'µs of main-thread time per second of stream (µs/s); 10,000 µs/s is 1 % of one core. Medians, min and max over the rounds; `added` is B minus A within each round.',
  method: {
    stream: 'One 8 s stretch of tags from tests/support/flv-broadcast.ts, repeated with its times and frame numbers moved on, so every frame has bytes of its own; cut into fresh chunks every 16 KB or 64 KB wherever the tags fall.',
    recorder: 'The recorder\'s read loop (capture.ts) with a remuxer sink that only counts bytes; B pushes each chunk to the tap first, as capture.ts does. Timed per 8 s of stream, synchronous.',
    playerOwnConnection: 'From a pull stream of the own connection\'s chunks to a reader that throws them away. A: passed on chunk by chunk as stream-proxy.ts passThrough. B: stitchLive, gone over to its own connection before the measured stretch. Timed per 8 s of stream until every microtask has run.',
    start: 'B\'s start, timed apart: open = stitchLive until its first bytes are read (about 2 s of the recording\'s tags, copied); ownBacklog = own\'s first 8 s, from the keyframe at 24 s, read and lined up by fingerprint; switch = the turn, both connections live a chunk each, in which it went over at the keyframe at 32 s.',
    playerStaysOnRecording: 'Beyond (a)-(e): the recording\'s connection a chunk a turn into the tap; B adds a stitch whose own connection never came, so it sends the recording\'s bytes (copied) for the whole run.',
    fingerprint: 'fingerprint() of one keyframe tag, its digest cleared before each call; the two layouts in turn, the first 200 rounds left out.',
    memory: 'One run per layout, chunk by chunk. tapHeldMB: the tap\'s own count (held.bytes) after every chunk from 8 s on; chunksTapKeepsAliveMB: the chunk buffers its tags are views of, each second. afterFullGc: Bun.gc(true), then heapStats: the heap, the chunk buffers in it (JavaScriptCore\'s extra memory; the 8 MB stretch the stream is cut from is always there) and the objects. startChunks: weak references to the chunk buffers a start from the tap sent at 8 s; alive at the end means something still holds them 10 minutes on.',
  },
  recorder, playerOwnConnection: own, playerStaysOnRecording: stay, fingerprint: digest, memory, checks,
  notCovered: [
    'Real CDN chunk sizes: fixed 16 KB and 64 KB chunks here; real reads vary in size and come further apart, so the per-chunk share of the cost (stream reads, the per-turn send) is not the app\'s.',
    'Electron\'s main process: these are Bun (JavaScriptCore) figures; Electron runs V8 with its own JIT, GC and stream implementation, and its network stack hands over the chunks.',
    'GC pauses in a long run: each run is 10 minutes of stream pushed through in well under a second, after a full GC; pauses over hours, with the app\'s other allocations, are not measured.',
    'The recorder\'s disk writes (PartFile) and the player\'s decoding: the remuxer\'s sink only counts bytes and the player\'s reads are thrown away.',
    'The withFlvPrefix step every live FLV start passes through, on both sides of the comparison.',
    'Several rooms or players at once, network stalls and host drops, and the hold timers firing (the start here lines up within the first keyframe).',
    `A hybrid CPU (${cpus()[0]?.model}): the thread may move between performance and efficiency cores between or within runs; the min-max shows how much that and other load moved the numbers.`,
  ],
}

const output = join(import.meta.dir, '../../test-results/research')
mkdirSync(output, { recursive: true })
writeFileSync(join(output, 'live-tap-bench.json'), JSON.stringify(report, null, 2))

const us = (s: { median: number; min: number; max: number }): string => `${s.median} (${s.min}–${s.max})`
console.log(`Stream ${mbps} Mb/s, ${FPS} fps, ${round((20 + KEY_BYTES) / 1024)} KB keyframe every ${GOP / FPS} s, AAC ${round(1000 / AUDIO_MS)}/s; ${RUN_CYCLES * CYCLE_MS / 60000} min a run, ${ROUNDS} rounds A/B/A/B.`)
console.log('µs of main thread per second of stream, median (min–max); 10,000 µs/s = 1 % of a core.')
for (const size of SIZES) {
  const r = recorder[kb(size)], o = own[kb(size)], s = stay[kb(size)]
  console.log(`${kb(size)} chunks`)
  console.log(`  recorder: remux ${us(r.a)}, tap + remux ${us(r.b)}; the tap adds ${us(r.added)} (${r.addedPercentOfA} %)`)
  console.log(`  player on own connection: passed on ${us(o.a)}, stitched ${us(o.b)}; the stitch adds ${us(o.added)}`)
  console.log(`  player staying on the recording: tap ${us(s.a)}, tap + stitch ${us(s.b)}; the stitch adds ${us(s.added)}`)
  console.log(`  stitched start: open ${o.start.openUs.median} µs, own's 8 s backlog ${o.start.ownBacklogUs.median} µs, switching chunk ${o.start.switchUs.median} µs`)
}
console.log(`fingerprint of a ${round((20 + KEY_BYTES) / 1024)} KB keyframe: one view ${digest.oneView.medianUs} µs, 16 KB views ${digest.views16KB.medianUs} µs (median of ${digest.oneView.calls})`)
for (const run of memory) {
  const held = run.tapHeldMB ? `tap holds ${run.tapHeldMB.min}–${run.tapHeldMB.max} MB, median ${run.tapHeldMB.median} (chunks it keeps alive max ${run.chunksTapKeepsAliveMB!.max} MB), ` : ''
  const start = run.startChunks ? `; a start's ${run.startChunks.count} chunks alive at the end ${run.startChunks.aliveAtEnd}, after the tap ended ${run.startChunks.aliveAfterTapEnded}` : ''
  const buffers = run.afterFullGc.map(point => point.buffersMB).join(' ')
  console.log(`memory ${kb(run.chunkBytes)} ${run.config}: ${held}buffers after full GCs ${buffers} MB, objects ${run.growthOverRun.objects >= 0 ? '+' : ''}${run.growthOverRun.objects} over the run${start}`)
}
for (const check of checks.stitch) console.log(`check ${kb(check.chunkBytes)}: first picture ${check.firstPicture} (expected ${check.expectedFirstPicture}), pictures in order ${check.picturesOneEachInOrder}, times ${check.pictureTimesOnRecordingClock}, sound ${check.soundOneEachInOrder && check.soundTimesOnRecordingClock}`)
const busiest = Math.max(...Object.values(sections).map(entry => entry.busyPercent ?? 0))
console.log(`user idle ${idleAtStart ?? '?'} s at start, ${report.machine.userIdleSecondsAtEnd ?? '?'} s at end; machine busy up to ${busiest} % (all threads, this script included); ${report.seconds} s in all → test-results/research/live-tap-bench.json`)

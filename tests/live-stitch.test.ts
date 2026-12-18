import { expect, test } from 'bun:test'
import { stitchLive, type OwnStream, type StitchOptions, type StitchReport } from '../src/main/live-stitch'
import { LiveTap } from '../src/main/live-tap'
import { Broadcast, TAG_AUDIO, TAG_VIDEO, chunked, concat, flvHeaderBytes, readFrames, type Connection, type ConnectionOptions, type ReadTag } from './support/flv-broadcast'

// 回到最新 from the recording's connection (live-stitch.ts) end to end: a real LiveTap fed by the recording's connection,
// and the player's own connection as a stream written here, both cut from one broadcast that behaves as Bilibili's
// connections were seen to (tests/support/flv-broadcast.ts). The broadcast goes on by hand in 50 ms steps on an injected
// clock. Within a step the recording's bytes come first: a frame both bring at once reaches the stitch from the tap
// first, the order in which a switch has to wait. The stitch's timers are real; scenarios that need one make it small.

const STEP_MS = 50
/** The recorder has been on the room for an hour: its clock is nowhere near the one a new connection starts. */
const RECORDING: ConnectionOptions = { firstTs: 3_600_002 }
/** The player asks at 9.1 s: the tap holds the keyframes at 6 s and 8 s and starts it from 8 s, picture 200. */
const START_MS = 9100
const START_FRAME = 200
const HOST = 'own.example'
/** Uneven chunks, so that tags and their headers are split across them as on a real connection. */
const TAP_CHUNKS = [1, 7, 300, 2900, 11, 64 << 10, 5, 1400]
const OWN_CHUNKS = [3, 1500, 9, 4096, 2, 700]
/** The response holds 1 MB by itself; more than 64 MB past that waiting unread and the player counts as gone. */
const UNREAD_LIMIT = 65 << 20

const settle = (): Promise<void> => new Promise(resolve => setImmediate(resolve))
const sum = (values: number[]): number => values.reduce((total, value) => total + value, 0)

/** The player: one read outstanding from the first byte to the end, as mpegts.js reads a response. */
class Player {
  readonly chunks: Uint8Array[] = []
  closed = false
  error: unknown
  readonly reader: ReadableStreamDefaultReader<Uint8Array>
  readonly done: Promise<void>

  constructor(stream: ReadableStream<Uint8Array>) {
    this.reader = stream.getReader()
    this.done = this.read()
  }

  private async read(): Promise<void> {
    try {
      for (;;) {
        const next = await this.reader.read()
        if (next.done) { this.closed = true; return }
        this.chunks.push(next.value)
      }
    } catch (error) { this.error = error }
  }

  get over(): boolean { return this.closed || this.error !== undefined }
  get message(): string | undefined { return this.error instanceof Error ? this.error.message : undefined }
}

interface OwnPlan {
  /** How far the own connection is ahead of the recording's, in broadcast ms (below 0: behind). */
  skew?: number
  /** The host's backlog on joining (default 6 s: Bilibili sends 6-10 s within the first second). */
  backlogMs?: number
  drops?: ConnectionOptions['drops']
  /** Another encode of the room: the same broadcast in other bytes. */
  broadcast?: Broadcast
  /** How `connect` answers: at once, when `connectNow` is called, with nothing, or with an error. */
  connect?: 'now' | 'later' | 'none' | 'throw'
}

class Scene {
  /** The injected clock: the broadcast time of the step being delivered. */
  clock = 0
  /** Broadcast time delivered so far. */
  t = 0
  readonly tap = new LiveTap(7, 10000, 'avc', () => this.clock)
  readonly recording: Connection
  /** Every buffer the recording's bytes came in: none may be handed to the player. */
  readonly tapBuffers = new Set<ArrayBufferLike>()
  tapBytes = 0
  tapOn = true
  own?: Connection
  ownOn = true
  ownCancelled = false
  private ownOver = false
  private ownController?: ReadableStreamDefaultController<Uint8Array>
  connectSignal?: AbortSignal
  private answer?: (own: OwnStream) => void
  readonly stop = new AbortController()
  readonly switched: { host: string; report: StitchReport; at: number; listeners: number }[] = []
  readonly stayed: string[] = []
  released = 0
  player?: Player

  constructor(readonly plan: OwnPlan = {}, readonly broadcast = new Broadcast(), recording: ConnectionOptions = RECORDING) {
    this.recording = broadcast.connection(0, recording)
  }

  /** The broadcast goes on to `toMs`: each step reaches the tap, then the player's own connection. */
  async run(toMs: number): Promise<void> {
    while (this.t < toMs) {
      this.t = this.clock = Math.min(toMs, this.t + STEP_MS)
      if (this.tapOn) this.feedTap()
      if (this.ownOn) this.feedOwn()
      await settle()
    }
  }

  private feedTap(): void {
    const bytes = this.recording.upTo(this.t)
    this.tapBuffers.add(bytes.buffer)
    this.tapBytes += bytes.length
    for (const chunk of chunked(bytes, TAP_CHUNKS)) this.tap.push(chunk)
  }

  /** What the own connection has sent through broadcast time `ms`. */
  feedOwn(ms = this.t + (this.plan.skew ?? 0)): void {
    if (!this.own || this.ownCancelled || this.ownOver) return
    for (const chunk of chunked(this.own.upTo(ms), OWN_CHUNKS)) this.ownController!.enqueue(chunk)
  }

  /** The recording's connection ends: capture.ts ends the tap when its read loop does. */
  endTap(): void { this.tapOn = false; this.tap.end() }
  ownFails(error: Error): void { this.ownOver = true; this.ownController!.error(error) }
  ownCloses(): void { this.ownOver = true; this.ownController!.close() }

  start(options: Partial<StitchOptions> = {}, read = true): ReadableStream<Uint8Array> | undefined {
    const stream = stitchLive({
      tap: this.tap,
      stop: this.stop.signal,
      now: () => this.clock,
      connect: signal => this.connect(signal),
      release: () => { this.released++ },
      switched: (host, report) => { this.switched.push({ host, report, at: this.clock, listeners: this.tap.held.listeners }) },
      stayed: reason => { this.stayed.push(reason) },
      ...options,
    })
    if (stream && read) this.player = new Player(stream)
    return stream
  }

  private connect(signal: AbortSignal): Promise<OwnStream | undefined> {
    this.connectSignal = signal
    switch (this.plan.connect ?? 'now') {
      case 'none': return Promise.resolve(undefined)
      case 'throw': return Promise.reject(new Error('no host answered'))
      case 'later': return new Promise(resolve => { this.answer = resolve })
      default: return Promise.resolve(this.joinOwn())
    }
  }

  /** A connect that was waiting answers now, its host having sent through broadcast time `ms` so far (default: all it has). */
  connectNow(ms?: number): void { this.answer!(this.joinOwn(ms)) }

  /** The own connection joins the broadcast now: the host's backlog first, from a keyframe. */
  private joinOwn(ms?: number): OwnStream {
    this.own = (this.plan.broadcast ?? this.broadcast).connection(this.t + (this.plan.skew ?? 0), { backlogMs: this.plan.backlogMs ?? 6000, drops: this.plan.drops })
    const body = new ReadableStream<Uint8Array>({ start: controller => { this.ownController = controller }, cancel: () => { this.ownCancelled = true } })
    this.feedOwn(ms)
    return { body, host: HOST }
  }

  /** The player goes away if it is still reading. Whatever the ending: released once, nothing left on the tap or open to own's host. */
  async finish(): Promise<void> {
    if (this.player && !this.player.over) await this.player.reader.cancel()
    await this.player?.done
    await settle()
    expect(this.released).toBe(1)
    expect(this.tap.held.listeners).toBe(0)
    if (this.own && !this.ownOver) expect(this.ownCancelled).toBe(true)
    if (this.connectSignal) expect(this.connectSignal.aborted).toBe(true)
  }
}

const kind = (tag: ReadTag): string => tag.script ? 'description' : tag.config ? (tag.type === TAG_VIDEO ? 'picture config' : 'sound config')
  : tag.key ? 'keyframe' : tag.type === TAG_VIDEO ? 'picture' : 'sound'

/**
 * The player's bytes as tags, checked for what every response must be: an FLV header, then the description and both
 * configurations at the first keyframe's time, then media only.
 */
function received(scene: Scene): ReadTag[] {
  const player = scene.player!
  // The recorder writes its chunks to disk after the tap has seen them: the player is only ever given copies.
  expect(player.chunks.filter(chunk => scene.tapBuffers.has(chunk.buffer)).length).toBe(0)
  const bytes = concat(player.chunks)
  expect([...bytes.subarray(0, 13)]).toEqual([...flvHeaderBytes(5)])
  const { tags, rest } = readFrames(bytes)
  expect(rest).toBe(0)
  expect(tags.slice(0, 4).map(kind)).toEqual(['description', 'picture config', 'sound config', 'keyframe'])
  expect(tags.slice(0, 3).map(tag => tag.ts)).toEqual([tags[3].ts, tags[3].ts, tags[3].ts])
  // Own's configurations are the recording's: nothing configures the player again.
  expect(tags.slice(4).filter(tag => tag.script || tag.config).map(kind)).toEqual([])
  return tags
}

interface Picture { index: number; ts: number }

/** Pictures by number. A still picture's keyframe carries none: it is the one before the picture after it. */
function pictures(tags: ReadTag[]): Picture[] {
  const video = tags.filter(tag => tag.type === TAG_VIDEO && !tag.config)
  const numbers = video.map(tag => tag.index!)
  for (let i = numbers.length - 2; i >= 0; i--) if (numbers[i] === -1 && numbers[i + 1] !== -1) numbers[i] = numbers[i + 1] - 1
  for (let i = 1; i < numbers.length; i++) if (numbers[i] === -1) numbers[i] = numbers[i - 1] + 1
  return video.map((tag, i) => ({ index: numbers[i], ts: tag.ts }))
}

interface Expected {
  /** Broadcast time of the keyframe the player went over at: the one place a sound frame may be missing. */
  switchMs?: number
  /** Pictures left out on purpose: the numbers either side of each gap. */
  gaps?: [number, number][]
  /** Sound frames left out on purpose, the same way. */
  soundGaps?: [number, number][]
  /** The player's time for a frame at broadcast time `ms`: the recording's clock, which the player started on. */
  clock?: (ms: number) => number
  /** Every sound frame is the same bytes: they are numbered by their times. */
  silence?: boolean
  /** The newest picture the player has. */
  lastFrame?: number
}

/**
 * Each picture the one after the one before, each sound frame newer than the one before, every one at its time on the
 * player's clock: nothing twice, nothing missing but where expected, no time going back on either track.
 */
function expectPlayable(scene: Scene, tags: ReadTag[], expected: Expected = {}): void {
  const { frameMs, audioMs } = scene.broadcast
  const clock = expected.clock ?? ((ms: number): number => scene.recording.timeOf(ms))
  const allowed = (gaps: [number, number][] | undefined, from: number, to: number): boolean => gaps?.some(gap => gap[0] === from && gap[1] === to) ?? false
  const problems: string[] = []
  const video = pictures(tags)
  expect(video[0].index).toBe(START_FRAME)
  video.forEach((picture, i) => {
    const ts = clock(Math.round(picture.index * frameMs))
    if (picture.ts !== ts) problems.push(`picture ${picture.index} at ${picture.ts}, not ${ts}`)
    const before = video[i - 1]
    if (!before) return
    if (picture.ts <= before.ts) problems.push(`picture ${picture.index} at ${picture.ts} after ${before.index} at ${before.ts}`)
    if (picture.index !== before.index + 1 && !allowed(expected.gaps, before.index, picture.index)) problems.push(`picture ${before.index} then ${picture.index}`)
  })
  const sound = tags.filter(tag => tag.type === TAG_AUDIO && !tag.config)
  const number = (tag: ReadTag): number => expected.silence ? (tag.ts - clock(0)) / audioMs : tag.index!
  const lost: number[] = []
  sound.forEach((tag, i) => {
    if (!expected.silence && tag.ts !== clock(tag.index! * audioMs)) problems.push(`sound ${tag.index} at ${tag.ts}, not ${clock(tag.index! * audioMs)}`)
    const before = sound[i - 1]
    if (!before) return
    const from = number(before), to = number(tag)
    if (tag.ts <= before.ts || to <= from) problems.push(`sound ${to} at ${tag.ts} after ${from} at ${before.ts}`)
    else if (to !== from + 1 && !allowed(expected.soundGaps, from, to)) for (let k = from + 1; k < to; k++) lost.push(k)
  })
  expect(problems.slice(0, 10)).toEqual([])
  // Own's sound before its keyframe goes out where the player has not had it: at most one frame lost, at the switch.
  expect(lost.length).toBeLessThanOrEqual(1)
  for (const index of lost) expect(Math.abs(index * audioMs - (expected.switchMs ?? -Infinity))).toBeLessThan(2 * audioMs)
  if (expected.lastFrame !== undefined) expect(video.at(-1)!.index).toBe(expected.lastFrame)
}

test('level with the recording, a fresh host\'s 6 s or 8 s of backlog first: over at the next keyframe, nothing twice, nothing missing', async () => {
  for (const backlogMs of [6000, 8000]) {
    const scene = new Scene({ backlogMs })
    await scene.run(START_MS)
    scene.start()
    await settle()
    // The start reaches the player as one chunk, which it parses on its own: all the tap had from 8 s through 9.1 s.
    expect(scene.player!.chunks.length).toBe(1)
    expect(pictures(readFrames(scene.player!.chunks[0]).tags).map(picture => picture.index)).toEqual(Array.from({ length: 28 }, (_, i) => START_FRAME + i))
    await scene.run(12_000)
    // Own brings the keyframe at 10 s just after the recording does: the picture waits for it within the step.
    expect(scene.switched).toMatchObject([{ host: HOST, at: 10_000, listeners: 0, report: { behindMs: 0, heldMs: 0 } }])
    expect(scene.stayed).toEqual([])
    // From then on the recording is not used: its end does not touch the picture.
    scene.endTap()
    await scene.run(16_000)
    expect(scene.player!.over).toBe(false)
    expect(scene.released).toBe(0)
    expectPlayable(scene, received(scene), { switchMs: 10_000, lastFrame: 400 })
    await scene.finish()
  }
})

test('ahead of the recording by 0.5 s or 2 s: over at the recording\'s next keyframe at once, with what own has after it', async () => {
  for (const [skew, behindMs] of [[500, -442], [2000, -1937]]) {
    const scene = new Scene({ skew })
    await scene.run(START_MS)
    scene.start()
    await scene.run(12_000)
    expect(scene.switched).toMatchObject([{ host: HOST, at: 10_000, listeners: 0, report: { behindMs, heldMs: 0 } }])
    expectPlayable(scene, received(scene), { switchMs: 10_000, lastFrame: Math.floor((12_000 + skew) / 40) })
    await scene.finish()
  }
})

test('behind the recording by 0.3 s or 0.6 s: the recording\'s keyframe is held until own brings it, then over', async () => {
  for (const [skew, heldMs, behindMs] of [[-300, 300, 281], [-600, 600, 600]]) {
    const scene = new Scene({ skew })
    await scene.run(START_MS)
    scene.start()
    await scene.run(12_000)
    expect(scene.switched).toMatchObject([{ host: HOST, at: 10_000 - skew, listeners: 0, report: { behindMs, heldMs } }])
    expectPlayable(scene, received(scene), { switchMs: 10_000, lastFrame: Math.floor((12_000 + skew) / 40) })
    await scene.finish()
  }
})

test('6 s behind when the recording ends: after the longest wait the response fails for the player to reconnect, nothing shown twice', async () => {
  // Lined up by the sound once own reaches the recording's start (8 s, at 14 s on the clock); the recording ends at 14.5 s.
  const scene = new Scene({ skew: -6000 })
  await scene.run(START_MS)
  scene.start()
  await scene.run(14_500)
  expect(scene.switched).toEqual([])
  scene.endTap()
  await scene.run(19_600)
  // The look again (every 250 ms) finds 5 s gone and own at 13.5 s, short of the last picture sent (14.48 s).
  await Bun.sleep(300)
  await settle()
  expect(scene.player!.closed).toBe(false)
  expect(scene.player!.message).toBe('录像连接已断开')
  expect(scene.switched).toEqual([])
  expectPlayable(scene, received(scene), { lastFrame: 362 })
  await scene.finish()
})

test('8 s behind and never lined up, the recording ending 0.3 s after the start: after the longest wait the response fails, nothing shown twice', async () => {
  // Own's backlog reaches back to 0 s and it is at 6.5 s by 14.5 s: none of what the player has (8 s on) to line up on.
  const scene = new Scene({ skew: -8000 })
  await scene.run(START_MS)
  scene.start()
  await scene.run(9400)
  scene.endTap()
  // 4.9 s after the end: still waited for.
  await scene.run(14_300)
  await Bun.sleep(300)
  await settle()
  expect(scene.player!.over).toBe(false)
  // 5.1 s: going on at any of own's keyframes would show seconds again.
  await scene.run(14_500)
  await Bun.sleep(300)
  await settle()
  expect(scene.player!.message).toBe('录像连接已断开')
  expect(scene.switched).toEqual([])
  expectPlayable(scene, received(scene), { lastFrame: 235 })
  await scene.finish()
})

test('0.7 s behind with a start of 1.08 s: no hold that would leave the player under 0.4 s, the picture stays on the recording', async () => {
  // The start gave the player from the keyframe at 8 s through 9.085 s; holding 0.7 s for own would use all but 0.39 s.
  const scene = new Scene({ skew: -700 })
  await scene.run(START_MS)
  scene.start()
  await scene.run(12_500)
  expect(scene.switched).toEqual([])
  expect(scene.stayed).toEqual(['own connection too far behind'])
  expect(scene.ownCancelled).toBe(false)
  // When the recording ends, own's copy of the last picture sent carries the picture on.
  scene.endTap()
  await scene.run(14_000)
  expect(scene.switched).toMatchObject([{ host: HOST, report: { heldMs: 0 } }])
  expectPlayable(scene, received(scene), { lastFrame: Math.floor((14_000 - 700) / 40) })
  await scene.finish()
})

test('1.5 s behind: the picture stays on the recording; when that ends, it goes on right after the last picture sent, from own\'s copy of it', async () => {
  const scene = new Scene({ skew: -1500 })
  await scene.run(START_MS)
  scene.start()
  await scene.run(12_500)
  // Too far behind to hold the picture for, yet in line: said once, and kept open, not given up.
  expect(scene.switched).toEqual([])
  expect(scene.stayed).toEqual(['own connection too far behind'])
  expect(scene.ownCancelled).toBe(false)
  expect(scene.tap.held.listeners).toBe(1)
  scene.endTap()
  await scene.run(16_000)
  // The last picture sent is 312 (12.48 s), which own brings at 13.98 s: the picture goes on with 313, nothing missing.
  expect(scene.switched).toMatchObject([{ host: HOST, at: 14_000, report: { heldMs: 0 } }])
  expectPlayable(scene, received(scene), { lastFrame: 362 })
  await scene.finish()
})

test('own\'s host drops 1.5 s before the switch: lined up again by a keyframe both have, nothing twice, nothing missing', async () => {
  // In its backlog, before the two are first lined up; and after, over the recording's keyframe at 10 s, which own does
  // not have: lined up again by the sound after the drop, it goes over at the next keyframe, 12 s.
  for (const [drop, switchMs] of [[{ fromMs: 5000, toMs: 6500 }, 10_000], [{ fromMs: 9000, toMs: 10_500 }, 12_000]] as const) {
    const scene = new Scene({ drops: [drop] })
    await scene.run(START_MS)
    scene.start()
    await scene.run(16_000)
    expect(scene.switched).toMatchObject([{ host: HOST, at: switchMs, report: { behindMs: 0, heldMs: 0 } }])
    expectPlayable(scene, received(scene), { switchMs, lastFrame: 400 })
    await scene.finish()
  }
})

test('own\'s host drops 1.5 s after the switch: those frames are missing and the times close up over them, never going back', async () => {
  const scene = new Scene({ drops: [{ fromMs: 11_000, toMs: 12_500 }] })
  await scene.run(START_MS)
  scene.start()
  await scene.run(16_000)
  expect(scene.switched).toMatchObject([{ host: HOST, at: 10_000 }])
  expect(scene.player!.over).toBe(false)
  // Own's times after the drop are 1.5 s less, and the player's with them: moved by the same amount as before it.
  expectPlayable(scene, received(scene), {
    gaps: [[274, 313]], soundGaps: [[478, 544]], switchMs: 10_000, lastFrame: 400,
    clock: ms => scene.recording.timeOf(ms) - (ms >= 12_500 ? 1500 : 0),
  })
  await scene.finish()
})

// 0.665 s ahead: a real room with a still picture went over to a wrong keyframe this way once (2026-12-15, the sound
// then came 10 s off); the sound, which a still picture does not repeat, now lines the two up.
for (const [skew, own] of [[0, 'level'], [-300, '0.3 s behind'], [665, '0.665 s ahead']] as const) {
  test(`a still picture, its keyframes all the same bytes, own ${own}: never over to an older keyframe like the one due`, async () => {
    const scene = new Scene({ skew }, new Broadcast({ stillKeys: true }))
    await scene.run(START_MS)
    scene.start()
    await scene.run(12_000)
    // Lined up by the sound, it goes over at the recording's next keyframe, and never to pictures the player already had.
    expect(scene.switched.length).toBe(1)
    expectPlayable(scene, received(scene), { switchMs: 10_000, lastFrame: scene.switched.length ? Math.floor((12_000 + skew) / 40) : 300 })
    await scene.finish()
  })
}

test('a still picture, own\'s backlog in two parts with the recording\'s next keyframe between them: never over on a keyframe that only looked unique', async () => {
  // What a real room did (2026-12-15): keyframes in two patterns by turns (A at 4 s and 8 s, B at 6 s and 10 s). Own's
  // backlog so far holds 4 s (A) and 6 s (B): 4 s looks like the recording's start at 8 s, which puts own's 6 s where
  // the recording's 10 s is, and the bytes agree. Going over there would show 4 s again.
  const scene = new Scene({ skew: 665, connect: 'later' }, new Broadcast({ stillKeys: 2 }))
  await scene.run(START_MS)
  scene.start()
  await scene.run(9_900)
  scene.ownOn = false
  scene.connectNow(6_600)
  await settle()
  await scene.run(10_100)
  expect(scene.switched).toEqual([])
  scene.ownOn = true
  scene.feedOwn()
  await scene.run(13_000)
  // Lined up by the sound once the backlog reaches the recording's, over at the recording's next keyframe.
  expect(scene.switched).toMatchObject([{ host: HOST, at: 12_000 }])
  expectPlayable(scene, received(scene), { switchMs: 12_000, lastFrame: Math.floor((13_000 + 665) / 40) })
  await scene.finish()
})

test('silence, every sound frame the same bytes: no sound twice or out of place across the switch', async () => {
  for (const skew of [0, -300]) {
    const scene = new Scene({ skew }, new Broadcast({ silence: true }))
    await scene.run(START_MS)
    scene.start()
    await scene.run(12_000)
    expect(scene.switched).toMatchObject([{ host: HOST, at: 10_000 - skew }])
    expectPlayable(scene, received(scene), { switchMs: 10_000, silence: true, lastFrame: Math.floor((12_000 + skew) / 40) })
    await scene.finish()
  }
})

test('no own connection to be had: the picture stays on the recording, and the response fails when that ends', async () => {
  for (const connect of ['none', 'throw'] as const) {
    const scene = new Scene({ connect })
    await scene.run(START_MS)
    scene.start()
    await scene.run(12_000)
    expect(scene.stayed).toEqual(['own connection failed'])
    expect(scene.player!.over).toBe(false)
    scene.endTap()
    await settle()
    // An error, not an end: the player reconnects on an error only.
    expect(scene.player!.closed).toBe(false)
    expect(scene.player!.message).toBe('录像连接已断开')
    expect(scene.switched).toEqual([])
    expectPlayable(scene, received(scene), { lastFrame: 300 })
    await scene.finish()
  }
})

test('the recording ends while its own connection is still connecting: the longest wait holds, the response fails for the player to reconnect', async () => {
  // Own's hosts may take up to the connect timeout (10 s), and then a new address: the player is not left on a stopped picture.
  const scene = new Scene({ connect: 'later' })
  await scene.run(START_MS)
  scene.start({ closeUpMs: 30, closeUpMaxMs: 300 })
  await scene.run(9_600)
  scene.endTap()
  await Bun.sleep(150)
  expect(scene.player!.over).toBe(false)
  scene.clock += 300
  await Bun.sleep(300)
  expect(scene.player!.message).toBe('录像连接已断开')
  expect(scene.connectSignal!.aborted).toBe(true)
  expect(scene.switched).toEqual([])
  await scene.finish()
})

test('the recording ends while own is connecting, and own answers inside the longest wait: it goes on from own as before', async () => {
  const scene = new Scene({ connect: 'later' })
  await scene.run(START_MS)
  scene.start({ closeUpMs: 30, closeUpMaxMs: 60_000 })
  await scene.run(11_100)
  scene.endTap()
  await scene.run(11_300)
  scene.connectNow()
  await scene.run(13_000)
  expect(scene.switched).toMatchObject([{ host: HOST, at: 11_350 }])
  expect(scene.player!.over).toBe(false)
  expectPlayable(scene, received(scene), { lastFrame: 325 })
  await scene.finish()
})

test('a hold starts only in the player\'s first 7 s: own 0.3 s behind, lined up later, stays on the recording and goes on from own\'s copy of the last picture sent', async () => {
  const scene = new Scene({ skew: -300, connect: 'later' })
  await scene.run(START_MS)
  scene.start()
  await scene.run(16_600)
  scene.connectNow()
  await scene.run(20_500)
  // The recording's keyframes at 18 s and 20 s came 8.9 s and 10.9 s after the start: not held for own.
  expect(scene.switched).toEqual([])
  expect(scene.stayed).toEqual(['own connection behind after the start'])
  scene.endTap()
  await scene.run(21_500)
  // Own brings the last picture sent (512, 20.48 s) at 20.8 s.
  expect(scene.switched).toMatchObject([{ host: HOST, at: 20_800 }])
  expectPlayable(scene, received(scene), { lastFrame: Math.floor((21_500 - 300) / 40) })
  await scene.finish()
})

test('own answers only after the recording\'s connection ended: it goes on right after the last picture sent, from own\'s copy of it', async () => {
  const scene = new Scene({ connect: 'later' })
  await scene.run(START_MS)
  scene.start({ closeUpMs: 30 })
  await scene.run(11_100)
  scene.endTap()
  await scene.run(11_300)
  expect(scene.player!.over).toBe(false)
  scene.connectNow()
  await scene.run(13_000)
  // Own's backlog has the last picture sent (277, 11.08 s): over at once, with what follows it, nothing missing.
  expect(scene.switched).toMatchObject([{ host: HOST, at: 11_350 }])
  expectPlayable(scene, received(scene), { lastFrame: 325 })
  await scene.finish()
})

test('own answers after the recording\'s connection ended and nothing lines up: on at its newest keyframe once closeUpMs is up, never an older picture', async () => {
  // It joins at 12.1 s with no backlog: its only keyframe, at 12 s, is newer than any the recording sent.
  const scene = new Scene({ connect: 'later', backlogMs: 0 })
  await scene.run(START_MS)
  scene.start({ closeUpMs: 30 })
  await scene.run(11_100)
  scene.endTap()
  await scene.run(12_100)
  scene.connectNow()
  await scene.run(12_500)
  await Bun.sleep(60)
  expect(scene.switched).toMatchObject([{ host: HOST }])
  await scene.run(13_000)
  // The last picture sent is 277 (11.08 s); own's keyframe (300) follows a step of 20 ms later, its sound with it.
  expectPlayable(scene, received(scene), {
    gaps: [[277, 300]], soundGaps: [[482, 522]], lastFrame: 325,
    clock: ms => scene.recording.timeOf(ms < 12_000 ? ms : ms - 900),
  })
  await scene.finish()
})

test('own answers after the recording\'s connection ended, its backlog slower than closeUpMs: the cut is still never to an older picture', async () => {
  const scene = new Scene({ connect: 'later' })
  await scene.run(START_MS)
  scene.start({ closeUpMs: 30 })
  await scene.run(11_100)
  scene.endTap()
  await scene.run(11_300)
  // The host answers with the start of its 6 s backlog (the keyframe at 4 s) and takes longer than closeUpMs for the
  // rest, as a high-rate stream does over a slow line: its keyframes at 8 s and 10 s, in line with the recording's, come after.
  scene.ownOn = false
  scene.connectNow(4500)
  await settle()
  await Bun.sleep(60)
  scene.feedOwn()
  scene.ownOn = true
  await scene.run(13_000)
  const video = pictures(received(scene))
  const back = video.filter((picture, i) => i > 0 && (picture.index <= video[i - 1].index || picture.ts <= video[i - 1].ts))
  expect(back.slice(0, 3)).toEqual([])
  await scene.finish()
})

test('own\'s connection breaks or ends before the switch: the picture stays on the recording while that lasts', async () => {
  for (const [end, reason] of [['error', 'own connection broke'], ['close', 'own connection ended']] as const) {
    const scene = new Scene({ skew: -1500 })
    await scene.run(START_MS)
    scene.start()
    await scene.run(10_500)
    if (end === 'error') scene.ownFails(new Error('host reset')); else scene.ownCloses()
    await scene.run(12_000)
    // Said once: own was already too far behind at the keyframe at 10 s, before it broke.
    expect(scene.stayed).toEqual(['own connection too far behind'])
    expect(reason).toMatch(/^own connection (broke|ended)$/)
    expect(scene.player!.over).toBe(false)
    scene.endTap()
    await settle()
    expect(scene.player!.message).toBe('录像连接已断开')
    expect(scene.switched).toEqual([])
    expectPlayable(scene, received(scene), { lastFrame: 300 })
    await scene.finish()
  }
})

test('own\'s connection breaks or ends after the switch: the response fails, never ends cleanly, so the player reconnects', async () => {
  for (const [end, message] of [['error', 'host reset'], ['close', '直播流已结束']] as const) {
    const scene = new Scene()
    await scene.run(START_MS)
    scene.start()
    await scene.run(10_500)
    expect(scene.switched).toMatchObject([{ host: HOST, at: 10_000 }])
    if (end === 'error') scene.ownFails(new Error('host reset')); else scene.ownCloses()
    await settle()
    expect(scene.player!.closed).toBe(false)
    expect(scene.player!.message).toBe(message)
    expectPlayable(scene, received(scene), { switchMs: 10_000, lastFrame: 262 })
    await scene.finish()
  }
})

test('the recording ends while its keyframe is held: over when own brings it, or after the hold at own\'s next keyframe', async () => {
  // Own brings the held keyframe after the recording's connection ended.
  let scene = new Scene({ skew: -300 })
  await scene.run(START_MS)
  scene.start()
  await scene.run(10_000)
  scene.endTap()
  await scene.run(11_000)
  expect(scene.switched).toMatchObject([{ host: HOST, at: 10_300, report: { behindMs: 0, heldMs: 300 } }])
  expectPlayable(scene, received(scene), { switchMs: 10_000, lastFrame: 267 })
  await scene.finish()

  // Own stalls: the hold runs out on the real clock (0.4 s past how far own was behind), and the held keyframe is sent.
  // When own comes on again it brings its copy of that keyframe, and the picture goes on right after it.
  scene = new Scene({ skew: -100 })
  await scene.run(START_MS)
  scene.start()
  await scene.run(10_000)
  scene.endTap()
  scene.ownOn = false
  scene.t = scene.clock = 10_600
  await Bun.sleep(700)
  expect(pictures(received(scene)).at(-1)!.index).toBe(250)
  expect(scene.switched).toEqual([])
  scene.ownOn = true
  await scene.run(12_500)
  expect(scene.switched).toMatchObject([{ host: HOST, at: 10_650, report: { heldMs: 600 } }])
  expectPlayable(scene, received(scene), { lastFrame: 310 })
  await scene.finish()
})

test('own never in line with the recording (another encode of the room): given up after alignMs, the picture stays on the recording', async () => {
  const scene = new Scene({ broadcast: new Broadcast({ keyBytes: 4001 }) })
  await scene.run(START_MS)
  scene.start({ alignMs: 40 })
  await scene.run(10_500)
  await Bun.sleep(60)
  expect(scene.stayed).toEqual(['no keyframe in common'])
  expect(scene.ownCancelled).toBe(true)
  await scene.run(12_000)
  expect(scene.switched).toEqual([])
  expect(scene.player!.over).toBe(false)
  scene.endTap()
  await settle()
  expect(scene.player!.message).toBe('录像连接已断开')
  expectPlayable(scene, received(scene), { lastFrame: 300 })
  await scene.finish()
})

test('the player goes away: its tap listener is removed, its own connection cancelled, and it is released once', async () => {
  // While it stays on the recording, after it went over, and before its own connection answered.
  for (const [plan, toMs] of [[{ skew: -1500 }, 10_500], [{}, 10_500], [{ connect: 'later' }, 9500]] as const) {
    const scene = new Scene(plan)
    await scene.run(START_MS)
    scene.start()
    await scene.run(toMs)
    expect(scene.tap.held.listeners).toBe(scene.switched.length ? 0 : 1)
    expect(scene.released).toBe(0)
    await scene.player!.reader.cancel()
    await settle()
    expect(scene.released).toBe(1)
    expect(scene.tap.held.listeners).toBe(0)
    // A connection that answers after all is not read.
    if ('connect' in plan) { scene.connectNow(); await settle() }
    expect(scene.ownCancelled).toBe(true)
    await scene.finish()
  }
})

test('the room\'s stream is stopped (another player took it, the room closed): the response fails and everything is let go', async () => {
  const scene = new Scene({ skew: -1500 })
  await scene.run(START_MS)
  scene.start()
  await scene.run(10_500)
  scene.stop.abort()
  await settle()
  expect((scene.player!.error as DOMException).name).toBe('AbortError')
  expect(scene.ownCancelled).toBe(true)
  await scene.finish()

  // Stopped before it began, or a tap with nothing to start from: no response, nothing kept on the tap, nothing to release.
  for (const ended of [false, true]) {
    const late = new Scene()
    await late.run(START_MS)
    if (ended) late.endTap(); else late.stop.abort()
    expect(late.start()).toBeUndefined()
    expect(late.tap.held.listeners).toBe(0)
    expect(late.released).toBe(0)
    expect(late.connectSignal).toBeUndefined()
  }
})

test('a player that stops reading: the response fails once more than 64 MB waits for it, and not before', async () => {
  // A megabyte a picture and a keyframe every 0.2 s: the limit is reached in under 3 s of broadcast, the tap under its cap.
  const scene = new Scene({ connect: 'none' }, new Broadcast({ gop: 5, keyBytes: 1 << 20, frameBytes: 1 << 20, audioMs: 0 }))
  await scene.run(1000)
  // The start is what a subscription at this moment is given: the header, the opening and the tags from its keyframe.
  const probe = scene.tap.subscribe({ tag: () => {}, end: () => {} })!
  probe.close()
  const start = 13 + sum(probe.opening.map(bytes => bytes.length)) + sum(probe.tags.map(tag => tag.size))
  const pushed = scene.tapBytes
  const stream = scene.start({}, false)!
  await settle()
  for (;;) {
    await scene.run(scene.t + STEP_MS)
    const waiting = start + scene.tapBytes - pushed
    expect(scene.released).toBe(waiting > UNREAD_LIMIT ? 1 : 0)
    if (waiting > UNREAD_LIMIT) break
  }
  await expect(stream.getReader().read()).rejects.toThrow('播放器没有读取直播流')
  await scene.finish()
})

test('before the switch, a player that stops reading counts as gone after about 12 s of the stream unread, not at 64 MB', async () => {
  for (const jumps of [undefined, [{ atMs: 10_000, byMs: 600_000 }]]) await goneAfterTwelveSeconds(jumps)
})

/**
 * 2 MB a second (16 Mb/s): 12 s of it is 24 MB, well under 64 MB. With `jumps`, the recording's tag times leap ten
 * minutes ahead soon after the start (an encoder restarted): the bitrate is still told by the time gone by, not
 * taken as 24 MB over ten minutes (which would let 8 MB, 4 s of it, count as gone).
 */
async function goneAfterTwelveSeconds(jumps: ConnectionOptions['jumps']): Promise<void> {
  const scene = new Scene({ connect: 'none' }, new Broadcast({ gop: 50, keyBytes: 80_000, frameBytes: 80_000, audioMs: 0 }), { ...RECORDING, jumps })
  await scene.run(START_MS)
  const probe = scene.tap.subscribe({ tag: () => {}, end: () => {} })!
  probe.close()
  const start = 13 + sum(probe.opening.map(bytes => bytes.length)) + sum(probe.tags.map(tag => tag.size))
  const pushed = scene.tapBytes
  const stream = scene.start({}, false)!
  await settle()
  const perSecond = 25 * (80_000 + 15)
  let waiting = 0
  while (!scene.released) {
    await scene.run(scene.t + STEP_MS)
    waiting = start + scene.tapBytes - pushed
    expect(waiting).toBeLessThan(UNREAD_LIMIT)
  }
  // Gone once 12 s of the stream (and the 1 MB the response holds) waits, not before.
  expect(waiting / perSecond).toBeGreaterThan(12)
  expect(waiting / perSecond).toBeLessThan(13.6)
  await expect(stream.getReader().read()).rejects.toThrow('播放器没有读取直播流')
  await scene.finish()
}

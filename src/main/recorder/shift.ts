import { randomUUID } from 'node:crypto'
import { open, type FileHandle } from 'node:fs/promises'
import { SHIFT_GAP_MS, type ShiftPiece } from '../../shared/recorder'
import { STREAM_SCHEME } from '../../shared/player'
import type { PartFile } from './part'
import { advanceFragments } from './fmp4'
import { transportPicture } from './ts-preview'
import { MAX_FRAME, MAX_METADATA, previewCodec, fragmentPicture, initVideo, type Picture, type ReadBytes } from './preview'

/**
 * 回看: looking back in a broadcast that is, or was, being recorded. The recorder's FLV files are whole up
 * to their last tag at every moment and never change behind it, so what is on disk can be sent again from any keyframe
 * as one more live stream: a file header, the configurations in force there, and the tags from that keyframe on, each
 * with its time moved onto one clock that runs through all the files of the broadcast. When the sending reaches what
 * is being written it goes on as the file grows. Nothing is decoded and nothing is asked of the CDN.
 *
 * The clock counts what was saved: the cut between two files of a split costs nothing on it, and time that no file
 * holds (a reconnect, or the recording stopped and started again later in the same broadcast) is closed up, because a
 * player cannot play across time that has no picture. Where that time was long the file after it is marked (`gap`),
 * and each file knows when its last picture arrived, so the pages can still say what time of day a place is from.
 */

/** How far past real time the sending may run: what a player holds ahead of its picture. It takes all it is given. */
export const SHIFT_LEAD_MS = 10_000
/** The step from the end of one connection's last file to the start of the next one's: about one frame. */
export const SHIFT_JOIN_MS = 20
const READ_BYTES = 1 << 20
/** Larger than any tag a live stream sends (as in flv.ts): a bigger size on disk is not a tag. */
const MAX_TAG = 32 << 20
/** How long to wait for a growing file, and between the pieces of a paced answer. */
const TAIL_MS = 100

/** File positions increase even when a time stamp repeats. */
function lowerBound(positions: readonly number[], at: number): number {
  let low = 0, high = positions.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (positions[middle] < at) low = middle + 1
    else high = middle
  }
  return low
}

/** One file of a recording as it grows: where it lies on the recording's clock and where it can be played from. */
export class ShiftPart {
  /** Only a rolling tape removes old files while it plays. Keep the original HLS
   * addresses, sequence numbers and decode epoch after each removal. */
  rolling?: { serial: number; sequence: number; breaks: number; origin?: ReadonlyMap<number, bigint> }
  /** Where this file's zero lies on the recording's clock; `offset` counts from the start of its own connection. */
  base = 0
  /** Milliseconds of picture taken for it, on disk or about to be. */
  ms = 0
  /** Every video keyframe: where its tag starts in the file, and its time in the file. */
  readonly keyAt: number[] = []
  readonly keyMs: number[] = []
  /** The configuration tags (whole, at time zero) in force from a place in the file on. */
  readonly configs: { from: number; video?: Uint8Array; audio?: Uint8Array }[] = []
  /** Nothing more is written to it, and all of it is on disk. */
  closed = false
  /** When its newest picture arrived, by the clock on the wall. */
  endAt = 0
  /** Before it lies time that cannot be looked back into (see `ShiftPiece.gap`). */
  gap?: ShiftPiece['gap']
  /** The room's name for the quality it was saved at. */
  quality?: string
  /**
   * How the file is laid out: FLV tags, or the segments of an HLS stream one behind the other (fragmented MP4 after
   * their init segment, or MPEG-TS). Of a segmented file `keyAt` and `keyMs` are the segments a picture can start on.
   */
  kind: 'flv' | 'fmp4' | 'ts' = 'flv'
  /** Segmented: the bytes its init segment takes at the start of the file; none in MPEG-TS. */
  init = 0
  /**
   * Fragmented MP4: what the file's fragment times lost so that it begins at zero, track by track (fmp4.ts). Two files
   * of one connection differ in it by exactly the time between their starts.
   */
  zero?: ReadonlyMap<number, bigint>
  scales?: ReadonlyMap<number, number>
  /** Only an ordinary split can keep the preceding file's decoder clock. */
  continuous = false
  /** Segments from the first decodable one: file position, bytes, playback time and length in ms. */
  readonly segAt: number[] = []
  readonly segSize: number[] = []
  readonly segMs: number[] = []
  readonly segLength: number[] = []
  constructor(readonly path: string, readonly offset: number, readonly flags: number, private readonly disk:
    Pick<PartFile, 'written'> & Partial<Pick<PartFile, 'complete' | 'completeMs' | 'flush'>>) {}
  /** A segment was added to the file; `entry`: it starts on a keyframe, as far as the playlist said. */
  segment(position: number, size: number, ms: number, length: number, entry: boolean): void {
    this.segAt.push(position); this.segSize.push(size); this.segMs.push(ms); this.segLength.push(length)
    this.ms = ms + length
    if (entry) { this.keyAt.push(position); this.keyMs.push(ms) }
  }
  /** Bytes on disk: always the end of a whole tag. */
  get written(): number { return this.disk.written }
  get complete(): number { return this.disk.complete ?? this.written }
  get completeMs(): number { return this.disk.completeMs ?? this.ms }
  flush(): Promise<void> { return this.disk.flush?.() ?? Promise.resolve() }
  /** Keyframes whose tags are on disk. */
  get keys(): number { return lowerBound(this.keyAt, this.written) }
  segmentAt(position: number): number {
    const index = lowerBound(this.segAt, position)
    return this.segAt[index] === position ? index : -1
  }
  /** The same entry test is used for the timeline, the first seek and a file-to-file handoff. */
  get playable(): boolean { return this.keyAt.length > 0 && this.keyAt[0] < this.written && this.ms > this.keyMs[0] }
  note(position: number, ms: number, opening: { video?: Uint8Array; audio?: Uint8Array }): void {
    this.keyAt.push(position); this.keyMs.push(ms)
    this.ms = Math.max(this.ms, ms)
    const last = this.configs.at(-1)
    if (!last || last.video !== opening.video || last.audio !== opening.audio) this.configs.push({ from: position, video: opening.video, audio: opening.audio })
  }
}

/** A broadcast's files so far, oldest first (more are added while it is recorded), and whether nothing is adding to them now. */
export interface ShiftSource { tape?: string; parts: readonly ShiftPart[]; ended: () => boolean }

/**
 * 回看: everything saved of one broadcast of one room, on one clock. It outlives the recordings that fill it: stopped
 * and started again during the same broadcast, the new files go behind the old ones, with a gap marked between them.
 */
export class ShiftTape {
  /** A room and a time on its own do not identify a recording across broadcasts. */
  readonly id = randomUUID()
  readonly parts: ShiftPart[] = []
  /** A recording is adding to it (between two of its connections too). */
  growing = false
  /** When the broadcast ended. Already issued players can still use this tape during its retention period. */
  overAt?: number
  /** When a recording last stopped adding to it; cleared while one adds to it again. */
  stoppedAt?: number
  offline = false
  /** `liveTime`: when the broadcast began, as the site says it; what tells one broadcast of a room from its next. */
  constructor(public liveTime?: number) {}
  /**
   * Whether a recording of the broadcast that began at `liveTime` belongs on this tape. Where the site did not say when
   * either began, it does unless the room was seen to go offline in between.
   */
  holds(liveTime: number | undefined): boolean { return liveTime !== undefined && this.liveTime !== undefined ? liveTime === this.liveTime : this.overAt === undefined && !this.offline }
  /** A connection begins: where its files go on the clock. Each is then given with `add` once it holds picture. */
  join(quality?: string): (part: ShiftPart) => void {
    const before = this.parts.findLast(part => !part.closed || part.playable), joined = before ? before.base + before.ms + SHIFT_JOIN_MS : 0
    return part => {
      part.base = joined + part.offset; part.quality = quality
      const last = this.parts.at(-1)
      if (last && !part.offset && part.endAt - last.endAt >= SHIFT_GAP_MS) part.gap = 'unsaved'
      this.parts.push(part)
    }
  }
  /** Assign the new file a permanent number before the prefix can be discarded. */
  rollingJoin(quality?: string): (part: ShiftPart) => void {
    const join = this.join(quality)
    let serial = 0
    return part => {
      const previous = this.parts.at(-1)
      join(part)
      const continuous = follows(this.parts, this.parts.length - 1)
      part.rolling = {
        serial: serial++,
        sequence: (previous?.rolling?.sequence ?? 0) + (previous?.segAt.length ?? 0),
        breaks: (previous?.rolling?.breaks ?? 0) + (previous && !continuous ? 1 : 0),
        origin: continuous ? previous?.rolling?.origin : part.zero,
      }
    }
  }

  source(): ShiftSource { return { tape: this.id, parts: this.parts, ended: () => !this.growing } }
  /** As the pages are told of it: the files a picture can be started in, each from its first keyframe on disk. */
  pieces(): ShiftPiece[] {
    const out: ShiftPiece[] = []
    let gap: ShiftPiece['gap']
    for (const part of this.parts) {
      gap = part.gap ?? gap
      if (!part.playable) continue
      const from = part.base + part.keyMs[0], to = part.base + part.ms
      out.push({ from, to, end: part.endAt, preview: part.kind !== 'fmp4' || (part.init > 0 && part.init <= MAX_METADATA), ...(gap && out.length ? { gap } : {}), ...(part.quality ? { quality: part.quality } : {}) })
      gap = undefined
    }
    return out
  }
}
/** A keyframe to send from: the file, the place in it, and its time on the recording's clock. */
export interface ShiftStart { index: number; at: number; ms: number }

/** How much of the recording can be looked back into, in milliseconds on its clock; nothing while no keyframe is on disk. */
export function shiftLength(parts: readonly ShiftPart[]): number | undefined {
  for (let index = parts.length - 1; index >= 0; index--) if (parts[index].playable) return parts[index].base + parts[index].ms
  return undefined
}

/** The last keyframe on disk at or before `t`; the first one there is when `t` lies before it. */
export function locateShift(parts: readonly ShiftPart[], t: number): ShiftStart | undefined {
  let found: ShiftStart | undefined
  for (let index = 0; index < parts.length; index++) {
    const part = parts[index]
    if (!part.playable) continue
    const keys = part.keys
    if (found && part.base + part.keyMs[0] > t) break
    let low = 0, high = keys
    while (low < high) { const middle = (low + high) >> 1; if (part.base + part.keyMs[middle] <= t) low = middle + 1; else high = middle }
    const key = Math.max(0, low - 1)
    found = { index, at: part.keyAt[key], ms: part.base + part.keyMs[key] }
  }
  return found
}

/** A closed file cannot acquire a first keyframe. An open one can, so do not overtake it. */
function following(source: ShiftSource, after: number): number | undefined {
  for (let index = after + 1; index < source.parts.length; index++) {
    const part = source.parts[index]
    if (part.playable) return index
    if (!part.closed && !source.ended()) break
  }
  return undefined
}

/** Continue after the last file actually sent, including if recording resumed while its last pictures played. */
export function nextShift(source: ShiftSource, startMs: number, endedAtIndex?: number): number | undefined {
  const start = locateShift(source.parts, startMs)
  if (!start) return undefined
  let index = endedAtIndex ?? start.index
  for (;;) {
    const next = following(source, index)
    if (next === undefined) return undefined
    const part = source.parts[next]
    if (endedAtIndex !== undefined || part.kind !== source.parts[start.index].kind) return part.base + part.keyMs[0]
    index = next
  }
}

const setTime = (bytes: Uint8Array, at: number, ms: number): void => { bytes[at + 4] = (ms >>> 16) & 0xff; bytes[at + 5] = (ms >>> 8) & 0xff; bytes[at + 6] = ms & 0xff; bytes[at + 7] = (ms >>> 24) & 0xff }
const tagTime = (bytes: Uint8Array, at: number): number => ((bytes[at + 7] << 24) | (bytes[at + 4] << 16) | (bytes[at + 5] << 8) | bytes[at + 6]) >>> 0
const tagSize = (bytes: Uint8Array, at: number): number => 11 + ((bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) + 4
const sleep = (ms: number, signal: AbortSignal): Promise<void> => new Promise(resolve => {
  if (signal.aborted) { resolve(); return }
  const done = (): void => { clearTimeout(timer); signal.removeEventListener('abort', done); resolve() }
  const timer = setTimeout(done, ms)
  signal.addEventListener('abort', done, { once: true })
})

export interface ShiftDeps {
  now?: () => number
  /** Absolute tape position last reported by this player. Its clock stops while the picture does. */
  position?: () => number | undefined
  /** Last file sent to this player. A new format, or another recording after a stop, needs a fresh request. */
  onEnd?: (index: number) => void
  wait?: (ms: number, signal: AbortSignal) => Promise<void>
  open?: (path: string) => Promise<Pick<FileHandle, 'read' | 'close'>>
  leadMs?: number
}

function elapsed(start: ShiftStart, began: number, deps: ShiftDeps): number {
  const at = deps.position?.()
  if (at !== undefined && Number.isFinite(at)) return Math.max(0, at - start.ms)
  // No position yet: hold the initial window. An injected clock is for standalone, paced reads without a player.
  return !deps.position && deps.now ? Math.max(0, deps.now() - began) : 0
}

/** The configurations in force at `at` in `part`, as tags at `ms`. */
function configsAt(part: ShiftPart, at: number, ms: number): Uint8Array[] {
  const entry = part.configs.findLast(item => item.from <= at) ?? part.configs[0]
  return [entry?.video, entry?.audio].flatMap(tag => { if (!tag) return []; const copy = tag.slice(); setTime(copy, 0, ms); return [copy] })
}

/**
 * The recording from `start` on, as the pieces of one FLV stream. It is sent no faster than it plays, `leadMs` ahead
 * at most: a player in live mode takes whatever arrives, and hours of a file would fill its memory. Ends when the
 * recording is over and all of it was sent, or when `stopped`.
 */
export async function* shiftBytes(source: ShiftSource, start: ShiftStart, stopped: AbortSignal, deps: ShiftDeps = {}): AsyncGenerator<Uint8Array, void, undefined> {
  if (stopped.aborted) return
  const wait = deps.wait ?? sleep, lead = deps.leadMs ?? SHIFT_LEAD_MS
  const reader = deps.open ?? ((path: string) => open(path, 'r'))
  let index = start.index, part = source.parts[index], cursor = start.at
  let bytes: Uint8Array = new Uint8Array(0), offset = 0
  let handle: Awaited<ReturnType<typeof reader>> | undefined = await reader(part.path)
  try {
    if (stopped.aborted) return
    yield Uint8Array.of(0x46, 0x4c, 0x56, 1, part.flags, 0, 0, 0, 9, 0, 0, 0, 0)
    yield* configsAt(part, cursor, start.ms)
    const began = deps.now?.() ?? 0
    while (!stopped.aborted) {
      // Asked in this order: once it is closed, what is on disk is all there will be.
      const closed = part.closed, end = part.written
      if (cursor < end) {
        // Keep the unread suffix while paced. Only a tag spanning two blocks needs copying. Never overwrite
        // a yielded block, which may still be queued in the response or in the player's network stack.
        const left = bytes.length - offset, need = left < 15 ? 15 : tagSize(bytes, offset)
        if (left < need) {
          // The writer publishes complete tags only. An indexed byte that cannot be read is a broken file.
          if (need > MAX_TAG + 15 || end - cursor < need) throw new Error('录像读取失败')
          const block = new Uint8Array(Math.min(end - cursor, Math.max(READ_BYTES, need)))
          if (left) block.set(bytes.subarray(offset))
          for (let filled = left; filled < block.length;) {
            const { bytesRead } = await handle.read(block, filled, block.length - filled, cursor + filled)
            if (stopped.aborted) return
            if (!bytesRead) throw new Error('录像读取失败')
            filled += bytesRead
          }
          bytes = block; offset = 0
        }
        const allowed = start.ms + elapsed(start, began, deps) + lead
        let through = offset, held = false
        while (through + 15 <= bytes.length) {
          const size = tagSize(bytes, through)
          if (through + size > bytes.length) break
          const stamp = tagTime(bytes, through), type = bytes[through] & 0x1f
          // Do not wait for a corrupt timestamp that the file can never reach.
          if (stamp > part.ms || (type !== 8 && type !== 9 && type !== 18)) throw new Error('录像读取失败')
          const ms = part.base + stamp
          if (ms > allowed) { held = true; break }
          setTime(bytes, through, ms)
          through += size
        }
        if (through > offset) {
          const chunk = bytes.subarray(offset, through)
          cursor += chunk.length; offset = through
          yield chunk
        }
        if (held) await wait(TAIL_MS, stopped)
        continue
      }
      if (closed) {
        // A rolling tape may have shed files before this one while the decoder read it.
        if (part.rolling) index = source.parts.indexOf(part)
        const next = following(source, index)
        if (next !== undefined) {
          // Saved another way from here on (the room's stream came over HLS): that is another player's to read, and
          // the one this was sent to asks again from there once it has played what it has.
          const upcoming = source.parts[next]
          if (upcoming.kind !== 'flv') { deps.onEnd?.(index); return }
          await handle.close().catch(() => {})
          handle = undefined
          part = upcoming; index = next; cursor = part.keyAt[0]
          handle = await reader(part.path)
          if (stopped.aborted) return
          yield* configsAt(part, cursor, part.base + part.keyMs[0])
          continue
        }
        if (source.ended()) { deps.onEnd?.(index); return }
      }
      await wait(TAIL_MS, stopped)
    }
  } finally { await handle?.close().catch(() => {}) }
}

/** One picture of a recording as a decoder takes it: a keyframe, what the decoder is set up with, and where on the recording's clock it is. */
export interface ShiftFrame extends Picture { ms: number; until: number }
/**
 * A video configuration tag and a keyframe's tag (both whole) as a decoder's setup and one frame for it. H.264 and
 * H.265, in the classic form of the tag (codec 7 and Bilibili's 12) and the enhanced one (`avc1`, `hvc1`); anything
 * else gives nothing.
 */
export function shiftFrameOf(config: Uint8Array, key: Uint8Array): (Picture & { description: Uint8Array }) | undefined {
  const setup = config.subarray(11, config.length - 4), frame = key.subarray(11, key.length - 4)
  if (setup.length < 9 || frame.length < 9) return undefined
  let kind: 'avc' | 'hevc' | undefined, from = 5
  if (frame[0] & 0x80) {
    const name = String.fromCharCode(frame[1], frame[2], frame[3], frame[4]), packet = frame[0] & 0x0f
    kind = name === 'avc1' ? 'avc' : name === 'hvc1' ? 'hevc' : undefined
    // Packet 1 has the frame behind three bytes of composition time, packet 3 has it at once.
    if (packet !== 1 && packet !== 3) return undefined
    if (packet === 1) from = 8
  } else kind = (frame[0] & 0x0f) === 7 ? 'avc' : (frame[0] & 0x0f) === 12 ? 'hevc' : undefined
  const description = setup.slice(5), data = frame.slice(from)
  const codec = kind && previewCodec(kind, description)
  return codec && data.length ? { codec, description, data } : undefined
}

/** 回看: the keyframe on disk at or before `t`, for a small picture of that place. Nothing when it cannot be had. */
export async function shiftFrame(source: ShiftSource, t: number, deps: Pick<ShiftDeps, 'open'> = {}): Promise<ShiftFrame | undefined> {
  const start = locateShift(source.parts, t)
  if (!start) return undefined
  const part = source.parts[start.index], committed = part.written
  let handle: Pick<FileHandle, 'read' | 'close'> | undefined
  try {
    handle = await (deps.open ?? ((path: string) => open(path, 'r')))(part.path)
    const file = handle
    const readInto = async (at: number, bytes: Uint8Array): Promise<Uint8Array> => {
      const size = bytes.length
      if (size <= 0 || at < 0 || at + size > committed) throw new RangeError('录像片段不完整')
      for (let filled = 0; filled < size;) {
        const { bytesRead } = await file.read(bytes, filled, size - filled, at + filled)
        if (!bytesRead) throw new Error('录像读取失败')
        filled += bytesRead
      }
      return bytes
    }
    const read: ReadBytes = (at, size) => readInto(at, new Uint8Array(size))
    let frame: Picture | undefined
    if (part.kind === 'flv') {
      const config = (part.configs.findLast(item => item.from <= start.at) ?? part.configs[0])?.video
      if (!config) return
      const head = await read(start.at, 11), size = tagSize(head, 0)
      if (size > MAX_FRAME || start.at + size > committed) return
      const tag = new Uint8Array(size)
      tag.set(head)
      await readInto(start.at + head.length, tag.subarray(head.length))
      frame = shiftFrameOf(config, tag)
    } else {
      const segment = part.segmentAt(start.at), size = part.segSize[segment]
      if (!size || start.at < part.init || start.at + size > committed) return
      const within: ReadBytes = (at, count) => read(start.at + at, count)
      if (part.kind === 'ts') frame = await transportPicture(size, within)
      else if (part.init > 0 && part.init <= MAX_METADATA) {
        const video = initVideo(await read(0, part.init))
        if (video) frame = await fragmentPicture(video, size, within)
      }
    }
    if (!frame) return
    const next = lowerBound(part.keyAt, start.at) + 1
    const after = part.closed && next >= part.keys ? following(source, start.index) : undefined
    const until = after !== undefined ? source.parts[after].base + source.parts[after].keyMs[0]
      : part.base + (part.keyMs[next] ?? part.ms)
    return { ms: start.ms, until, ...frame }
  } catch { return undefined } finally { await handle?.close().catch(() => {}) }
}

const failure = (status: number, message: string): Response => new Response(message, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Access-Control-Allow-Origin': '*' } })

/** Answers a player's request for the recording from `t` on; the body ends with the request, or with the recording. */
export function shiftResponse(source: ShiftSource | undefined, t: number, request: AbortSignal, deps: ShiftDeps = {}): Response {
  const start = source && locateShift(source.parts, t)
  if (!source || !start || source.parts[start.index].kind !== 'flv') return failure(404, '这场直播没有可回看的录像')
  const stop = new AbortController()
  const pieces = shiftBytes(source, start, stop.signal, deps)
  const onAbort = (): void => { stop.abort(); void pieces.return().catch(() => {}) }
  if (request.aborted) onAbort(); else request.addEventListener('abort', onAbort, { once: true })
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try { const next = await pieces.next(); if (next.done) { request.removeEventListener('abort', onAbort); controller.close() } else controller.enqueue(next.value) }
      catch (error) { request.removeEventListener('abort', onAbort); controller.error(error) }
    },
    async cancel() { stop.abort(); request.removeEventListener('abort', onAbort); await pieces.return() },
  })
  return new Response(body, { status: 200, headers: { 'Content-Type': 'video/x-flv', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' } })
}

/**
 * 回看 of what was saved from an HLS stream. Its files are that stream's own segments one behind the other, so they
 * are given back as what they were: a playlist of pieces of the files, for the player that plays HLS. Like the FLV
 * sending it is a live stream that begins at the place asked for: the list holds what a player `elapsedMs` into it
 * can use (some way behind where it is taken to be, some way ahead), and moves on with the clock, so hours of a
 * recording are neither listed nor loaded at once. Where a file ends and the next begins it says so (the next one's
 * time starts over), and it ends where the recording does, or where it goes on in a form this player does not read.
 */
export const SHIFT_LIST_AHEAD_MS = 20_000, SHIFT_LIST_BEHIND_MS = 120_000
/**
 * Whether `part` plays straight on from the file before it: the next file of the same connection (a split), whose
 * pictures followed the other's in the stream. Its times, which start over in every file, are put back as they were
 * when it is read (`shiftPiece`), so a player meets no step there. Anything else (another connection: the stream was
 * away, or the recording was stopped) is a place where time starts over, and is listed as one.
 */
export function follows(parts: readonly ShiftPart[], index: number): boolean {
  const part = parts[index], before = parts[index - 1]
  if (!before || !part.continuous || !before.playable || before.kind !== part.kind) return false
  if (part.kind === 'ts') return true
  if (!part.zero?.size || before.zero?.size !== part.zero.size) return false
  for (const [track, at] of part.zero) {
    const previous = before.zero.get(track)
    if (previous === undefined || at <= previous) return false
  }
  return true
}
export function shiftPlaylist(source: ShiftSource, start: ShiftStart, elapsedMs: number, address: (part: number, from: number, to: number) => string, onEnd?: (index: number) => void): string | undefined {
  const kind = source.parts[start.index]?.kind
  if (!kind || kind === 'flv') return undefined
  const from = start.ms + elapsedMs - SHIFT_LIST_BEHIND_MS, to = start.ms + elapsedMs + SHIFT_LIST_AHEAD_MS
  const lines: string[] = []
  // `number`: segments from the one the list began with; `steps`: places since where time starts over; both go on
  // counting past what is no longer listed.
  const initial = source.parts[start.index]
  let number = initial.rolling ? initial.rolling.sequence + initial.segmentAt(start.at) : 0, steps = initial.rolling?.breaks ?? 0, first: number | undefined, firstStep = 0, longest = 1000, listed = -1, more = false, over = false
  outer: for (let index = start.index; index < source.parts.length; index++) {
    const part = source.parts[index]
    if (!part.playable) { if (!part.closed && !source.ended()) break; continue }
    if (part.kind !== kind) { over = true; break }
    const discontinuous = index > start.index && !follows(source.parts, index)
    if (discontinuous) steps++
    const closed = part.closed, written = part.written
    // After a gap or a new init segment, keep dependent pictures on disk but start the playlist at a keyframe.
    const entry = part.segmentAt(index === start.index ? start.at : part.keyAt[0])
    if (entry < 0) continue
    for (let item = entry; item < part.segAt.length; item++) {
      const at = part.segAt[item], end = at + part.segSize[item], ms = part.base + part.segMs[item]
      if (end > written) break outer
      longest = Math.max(longest, part.segLength[item])
      if (ms >= to) { more = true; break outer }
      if (ms + part.segLength[item] > from) {
        const key = part.rolling?.serial ?? index
        if (first === undefined) { first = number; firstStep = steps }
        if (listed !== index) {
          if (listed >= 0 && discontinuous) lines.push('#EXT-X-DISCONTINUITY')
          if (part.init) lines.push(`#EXT-X-MAP:URI="${address(key, 0, part.init)}"`)
          listed = index
        }
        lines.push(`#EXTINF:${(part.segLength[item] / 1000).toFixed(3)},`, address(key, at, end))
      }
      number++
    }
    // The next file is only begun once this one is closed; until its last bytes are on disk it is not gone on to.
    if (!closed) break
  }
  if (first === undefined) return undefined
  const head = ['#EXTM3U', '#EXT-X-VERSION:6', `#EXT-X-TARGETDURATION:${Math.ceil(longest / 1000)}`, `#EXT-X-MEDIA-SEQUENCE:${first}`, `#EXT-X-DISCONTINUITY-SEQUENCE:${firstStep}`]
  if (!more && (over || source.ended())) { lines.push('#EXT-X-ENDLIST'); onEnd?.(listed) }
  return [...head, ...lines, ''].join('\n')
}

/** A piece of one of the recording's segmented files, as a playlist from `shiftPlaylist` names it. */
export async function shiftPiece(source: ShiftSource | undefined, index: number, from: number, to: number, deps: Pick<ShiftDeps, 'open'> = {}): Promise<Response> {
  if (source?.parts[0]?.rolling) index = source.parts.findIndex(p => p.rolling?.serial === index)
  const part = source?.parts[index]
  if (!part || part.kind === 'flv' || !Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to <= from || to > part.written || to - from > MAX_PIECE) return failure(404, '这场直播没有可回看的录像')
  let handle: Pick<FileHandle, 'read' | 'close'> | undefined
  try {
    handle = await (deps.open ?? ((path: string) => open(path, 'r')))(part.path)
    const bytes = new Uint8Array(to - from)
    if ((await handle.read(bytes, 0, bytes.length, from)).bytesRead < bytes.length) return failure(404, '录像读取失败')
    // A later file of a connection: its times as they were in the stream, counted from the connection's first file
    // (see `follows`). Whatever list names the piece, it reads the same.
    let head = index
    if (!part.rolling) while (follows(source!.parts, head)) head--
    const zero = part.zero, origin = part.rolling ? part.rolling.origin : source!.parts[head].zero
    if (zero && origin && zero !== origin && from >= part.init)
      advanceFragments(bytes, new Map([...zero].map(([track, lost]) => [track, lost - (origin.get(track) ?? lost)])), part.scales)
    return new Response(bytes, { status: 200, headers: { 'Content-Type': part.kind === 'ts' ? 'video/mp2t' : 'video/mp4', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' } })
  } catch { return failure(404, '录像读取失败') } finally { await handle?.close().catch(() => {}) }
}
/** Larger than any segment the recorder takes (capture.ts). */
const MAX_PIECE = 64 << 20

/** Answers what a player that looks back asked for (`parseShiftUrl`), from `source`, the room's recording, if it may have it. */
export function answerShift(ask: ShiftAsk, source: ShiftSource | undefined, request: AbortSignal, deps: ShiftDeps = {}): Response | Promise<Response> {
  if (!ask.tape || ask.tape !== source?.tape) return failure(404, '这场直播没有可回看的录像')
  if (ask.what === 'stream') return shiftResponse(source, ask.t, request, deps)
  if (ask.what === 'piece') return shiftPiece(source, ask.part, ask.from, ask.to, deps)
  const start = locateShift(source.parts, ask.t)
  const owner = encodeURIComponent(ask.owner), tape = encodeURIComponent(ask.tape)
  // The original keyframe may have rolled off. Keep the requested playhead in
  // absolute media time even as locateShift returns a later starting file.
  const progress = start && source.parts[start.index].rolling && start.ms > ask.t
    ? Math.max(0, ask.t + elapsed({ ...start, ms: ask.t }, ask.since, deps) - start.ms)
    : start ? elapsed(start, ask.since, deps) : 0
  const list = start && shiftPlaylist(source, start, progress, (part, from, to) => `${STREAM_SCHEME}://shift/${ask.roomId}/piece?part=${part}&from=${from}&to=${to}&owner=${owner}&tape=${tape}`, deps.onEnd)
  if (!list) return failure(404, '这场直播没有可回看的录像')
  return new Response(list, { status: 200, headers: { 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' } })
}

/** What a player asks for when it looks back: the recording as one FLV stream, as a playlist, or a piece of one of its files. */
export type ShiftAsk = { roomId: number; owner: string; tape: string } & ({ what: 'stream'; t: number } | { what: 'list'; t: number; since: number } | { what: 'piece'; part: number; from: number; to: number })
const NO_ASK: ShiftAsk = { what: 'stream', roomId: 0, owner: '', tape: '', t: 0 }
/**
 * `kaleido-stream://shift/<roomId>?t=<ms>` (FLV), `…/<roomId>/list.m3u8?t=<ms>&since=<when the player
 * began>` and `…/<roomId>/piece?part=<n>&from=<byte>&to=<byte>` (HLS), each with owner and tape. One that is none of them but is
 * addressed here comes back with room 0: to be refused, not passed on as a live stream.
 */
export function parseShiftUrl(address: string): ShiftAsk | undefined {
  try {
    const url = new URL(address)
    if (url.hostname !== 'shift') return undefined
    const [room, what, ...rest] = url.pathname.slice(1).split('/'), roomId = Number(room), owner = url.searchParams.get('owner') ?? ''
    const number = (name: string): number => { const value = url.searchParams.get(name); return value === null || value === '' ? NaN : Number(value) }
    const tape = url.searchParams.get('tape')
    if (!Number.isSafeInteger(roomId) || roomId <= 0 || rest.length || !tape) return NO_ASK
    if (what === 'piece') {
      const part = number('part'), from = number('from'), to = number('to')
      return [part, from, to].every(value => Number.isSafeInteger(value) && value >= 0) ? { what: 'piece', roomId, owner, tape, part, from, to } : NO_ASK
    }
    const t = number('t'), since = number('since')
    if (!Number.isFinite(t) || t < 0) return NO_ASK
    if (what === 'list.m3u8') return Number.isFinite(since) ? { what: 'list', roomId, owner, tape, t, since } : NO_ASK
    return what === undefined ? { what: 'stream', roomId, owner, tape, t } : NO_ASK
  } catch { return undefined }
}

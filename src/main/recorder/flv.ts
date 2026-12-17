/**
 * 录像: a live HTTP-FLV stream made into files that play from zero.
 *
 * A live stream's tag times count from wherever its sender began them: on Bilibili each connection starts near 2 ms
 * (three connections to one room, 2026-12-15), elsewhere they may count from the start of the broadcast, hours in, and a
 * split file would start in the middle either way. Here the tags are walked as they arrive: each timestamp is moved so the file
 * starts at zero, a jump in the stream's clock (the streamer's own reconnect) is closed up, and the three tags a player
 * needs first (the description, the video and the audio configuration) are remembered so a later file can start with
 * them. Nothing is decoded or re-encoded: the 11 bytes at the head of each tag are copied and corrected, the rest
 * passes through as the views it arrived in.
 *
 * A live stream's description has no length and no list of keyframes, and a player without them reads the whole file
 * to find its length and to move in it. So each file's description is written with room for both (`describe`), and
 * `patches()` gives the bytes to put there while the file grows and when it is finished: nothing is rewritten or moved.
 */

const TAG_AUDIO = 8, TAG_VIDEO = 9, TAG_SCRIPT = 18
/** Larger than any tag a live stream sends (a 4K keyframe is a few MB); a bigger size means the stream is not FLV here. */
const MAX_TAG = 32 << 20
/** The stream's clock going back by more than this, or forward by more than `JUMP_FORWARD_MS`, is a break, not jitter. */
const JUMP_BACK_MS = 1000
const JUMP_FORWARD_MS = 10_000
/** The step given to the first tag after a break: about one frame. */
const STEP_MS = 20
/**
 * Keyframes a file's index has room for: 18 bytes each, 108 KB a file. When they are used up every other one is
 * dropped and the spacing doubles, so the index covers a file of any length: 1 s apart up to 100 minutes, 2 s up to
 * 200, and so on.
 */
export const KEYFRAME_SLOTS = 6000
const INDEX_GAP_MS = 1000

export interface FlvPatch { at: number; bytes: Uint8Array }

export interface FlvSink {
  /** Bytes for the current file. Views into the pushed chunks may be kept; `own` bytes are the remuxer's and stay valid. */
  write(bytes: Uint8Array): void
  /** A tag is complete: the file may be cut or flushed here. `ms` is the file's length so far. */
  tag(ms: number): void
  /**
   * Asked before each video keyframe (never the first tag of a file), and before each sound tag while the connection has
   * had no picture: return true after starting a new file, and the tag opens it behind a fresh header. `at` is the
   * tag's own time in the file it would leave, which is where the new file's zero lies on that file's clock.
   */
  split?(ms: number, at: number): boolean
  /** A video keyframe's tag starts at `position` in the current file, at `ms`: a place the file can be played from. */
  keyframe?(position: number, ms: number): void
}

export class FlvError extends Error {}

export class FlvRemuxer {
  private stage: 'file' | 'head' | 'peek' | 'body' | 'keep' = 'file'
  private readonly fixed = new Uint8Array(13)
  private filled = 0
  private need = 13
  private flags = 5
  private bodyLeft = 0
  private keep?: Uint8Array
  private keepKind: 'script' | 'video' | 'audio' = 'script'
  /** The three opening tags, whole (header, body, trailing size), with their time set to zero. */
  private script?: Uint8Array
  private videoConfig?: Uint8Array
  private audioConfig?: Uint8Array
  /** Raw time minus this is the time in the file; unset until the first picture or sound. */
  private offset?: number
  private lastRaw = 0
  private lastOut = 0
  private opened = false
  /** Bytes given to the sink for the current file. */
  private position = 0
  /** Where in the current file the description's `duration` number is, if it has one. */
  durationAt?: number
  /** Tags written to the current file that carry picture or sound. */
  mediaTags = 0
  keyframes = 0
  /** Where in the current file the keyframe index is, if the description has room for one. */
  private indexAt?: number
  private indexPositions: number[] = []
  private indexTimes: number[] = []
  private indexGap = INDEX_GAP_MS
  private firstMediaAt = 0
  /** A picture tag came on this connection: from then on files are cut at keyframes only (see `passTag`). */
  private pictured = false

  constructor(private readonly sink: FlvSink, private readonly slots = KEYFRAME_SLOTS) {}

  /** What to write over the current file's description for its length and keyframes as they are now. */
  patches(): FlvPatch[] {
    const out: FlvPatch[] = []
    if (this.durationAt !== undefined) out.push({ at: this.durationAt, bytes: durationBytes(this.lastOut) })
    if (this.indexAt !== undefined) out.push({ at: this.indexAt, bytes: keyframesBlock(this.indexPositions, this.indexTimes, this.slots, this.firstMediaAt) })
    return out
  }

  private noteKeyframe(ms: number): void {
    const count = this.indexTimes.length
    if (this.indexAt === undefined || (count && ms - this.indexTimes[count - 1] < this.indexGap)) return
    if (count >= this.slots) {
      this.indexPositions = this.indexPositions.filter((_, index) => index % 2 === 0)
      this.indexTimes = this.indexTimes.filter((_, index) => index % 2 === 0)
      this.indexGap *= 2
      if (ms - this.indexTimes[this.indexTimes.length - 1] < this.indexGap) return
    }
    this.indexPositions.push(this.position); this.indexTimes.push(ms)
  }

  /** Length of the current file in milliseconds. */
  get ms(): number { return this.lastOut }
  /** The stream's header flags (sound, picture), and its configurations as they are now: whole tags at time zero. */
  get opening(): { flags: number; video?: Uint8Array; audio?: Uint8Array } { return { flags: this.flags, video: this.videoConfig, audio: this.audioConfig } }
  /** Where the current file's first picture or sound tag starts, once it has one. */
  get firstMedia(): number | undefined { return this.mediaTags > 0 ? this.firstMediaAt : undefined }

  push(chunk: Uint8Array): void {
    let at = 0
    while (at < chunk.length) {
      if (this.stage === 'body') {
        const take = Math.min(this.bodyLeft, chunk.length - at)
        this.emit(chunk.subarray(at, at + take))
        at += take
        if ((this.bodyLeft -= take) === 0) { this.stage = 'head'; this.need = 11; this.filled = 0; this.sink.tag(this.lastOut) }
        continue
      }
      if (this.stage === 'keep') {
        const keep = this.keep!, take = Math.min(keep.length - this.filled, chunk.length - at)
        keep.set(chunk.subarray(at, at + take), this.filled)
        at += take
        if ((this.filled += take) === keep.length) this.kept()
        continue
      }
      const take = Math.min(this.need - this.filled, chunk.length - at)
      this.fixed.set(chunk.subarray(at, at + take), this.filled)
      at += take
      if ((this.filled += take) < this.need) continue
      if (this.stage === 'file') this.fileHeader()
      else if (this.stage === 'head') this.tagHead()
      else this.tagPeeked()
    }
  }

  private fileHeader(): void {
    const f = this.fixed
    if (this.need === 13 && this.filled === 13) {
      if (f[0] !== 0x46 || f[1] !== 0x4c || f[2] !== 0x56 || f[3] !== 1) throw new FlvError('不是 FLV 直播流')
      this.flags = f[4] & 5
      const dataOffset = ((f[5] << 24) | (f[6] << 16) | (f[7] << 8) | f[8]) >>> 0
      if (dataOffset !== 9) throw new FlvError('不支持的 FLV 文件头')
    }
    this.stage = 'head'; this.need = 11; this.filled = 0
  }

  private size(): number { return (this.fixed[1] << 16) | (this.fixed[2] << 8) | this.fixed[3] }
  private rawTime(): number { return ((this.fixed[7] << 24) | (this.fixed[4] << 16) | (this.fixed[5] << 8) | this.fixed[6]) >>> 0 }

  private tagHead(): void {
    const type = this.fixed[0] & 0x1f, size = this.size()
    if ((type !== TAG_AUDIO && type !== TAG_VIDEO && type !== TAG_SCRIPT) || size > MAX_TAG) throw new FlvError('直播流数据已损坏')
    if (type === TAG_SCRIPT) { this.startKeep('script', size); return }
    if (size < 2) { this.passTag(false); return }
    this.stage = 'peek'; this.need = 13
  }

  /** The first two bytes of a picture or sound tag say whether it is a configuration, and whether a picture is a keyframe. */
  private tagPeeked(): void {
    const type = this.fixed[0] & 0x1f, first = this.fixed[11], second = this.fixed[12]
    if (type === TAG_VIDEO) {
      // Classic tags: frame type in the high nibble, codec in the low one, then 0 for a configuration. Enhanced tags
      // (bit 7 set): packet type in the low nibble, 0 for a configuration.
      const enhanced = (first & 0x80) !== 0, frame = (first >> 4) & 7
      const config = enhanced ? (first & 0x0f) === 0 : ((first & 0x0f) === 7 || (first & 0x0f) === 12) && second === 0
      if (config) { this.startKeep('video', this.size(), 2); return }
      this.pictured = true
      this.passTag(frame === 1, 2)
    } else {
      const config = (first >> 4) === 10 && second === 0
      if (config) { this.startKeep('audio', this.size(), 2); return }
      // A stream of sound alone has no keyframes: any sound tag is a place to cut it, so splitting holds for it too
      // (2026-12-17; before, such a recording was one file however long). Sound before the first picture of a stream
      // that has one is never that long.
      this.passTag(false, 2, !this.pictured)
    }
  }

  /** A tag kept whole: the description or a configuration. They are small, and a later file starts with a copy. */
  private startKeep(kind: 'script' | 'video' | 'audio', size: number, peeked = 0): void {
    const keep = new Uint8Array(11 + size + 4)
    keep.set(this.fixed.subarray(0, 11 + peeked))
    this.keep = keep; this.keepKind = kind; this.filled = 11 + peeked; this.stage = 'keep'
    if (this.filled === keep.length) this.kept()
  }

  private kept(): void {
    const tag = this.keep!
    this.keep = undefined
    // Stored at time zero for the head of a later file; written here at the time the file has reached.
    const stored = tag.slice()
    setTime(stored, 0)
    if (this.keepKind === 'script') this.script = stored
    else if (this.keepKind === 'video') this.videoConfig = stored
    else this.audioConfig = stored
    const described = this.opened
    this.open()
    // The description is written by `open()`, once a file and with room for the length and the keyframes. One that
    // arrives later is kept for the next file: a second one here would take the place of the first in a player.
    if (this.keepKind !== 'script' || (described && !startsWith(tag, META_NAME, 11))) { setTime(tag, this.lastOut); this.emit(tag) }
    this.stage = 'head'; this.need = 11; this.filled = 0
    this.sink.tag(this.lastOut)
  }

  /** `cuttable`: a file may begin with this tag though it is no keyframe (sound, in a stream without picture). */
  private passTag(keyframe: boolean, peeked = 0, cuttable = false): void {
    const raw = this.rawTime(), size = this.size()
    if (this.offset === undefined) this.offset = raw
    else if (raw < this.lastRaw - JUMP_BACK_MS || raw > this.lastRaw + JUMP_FORWARD_MS) this.offset = raw - (this.lastOut + STEP_MS)
    this.lastRaw = raw
    let out = Math.max(0, raw - this.offset)
    if ((keyframe || cuttable) && this.opened && this.mediaTags > 0 && this.sink.split?.(this.lastOut, out)) {
      // A new file: its own header and opening tags, and this tag at zero.
      this.opened = false; this.position = 0; this.mediaTags = 0; this.keyframes = 0
      this.offset = raw; this.lastOut = 0; out = 0
      this.open(true)
    } else this.open()
    if (out > this.lastOut) this.lastOut = out
    const head = this.fixed.slice(0, 11 + peeked)
    setTime(head, out)
    if (this.mediaTags === 0) this.firstMediaAt = this.position
    if (keyframe) { this.noteKeyframe(out); this.sink.keyframe?.(this.position, out) }
    this.emit(head)
    this.mediaTags++
    if (keyframe) this.keyframes++
    this.bodyLeft = size - peeked + 4
    this.stage = 'body'
  }

  /** The file header and the description, once per file; a file after the first also gets the remembered configurations. */
  private open(withOpening = false): void {
    if (this.opened) return
    this.opened = true
    this.emit(Uint8Array.of(0x46, 0x4c, 0x56, 1, this.flags, 0, 0, 0, 9, 0, 0, 0, 0))
    const description = describe(this.script, this.slots)
    this.durationAt = description.durationAt === undefined ? undefined : this.position + description.durationAt
    this.indexAt = description.indexAt === undefined ? undefined : this.position + description.indexAt
    this.indexPositions = []; this.indexTimes = []; this.indexGap = INDEX_GAP_MS; this.firstMediaAt = 0
    this.emit(description.tag)
    if (!withOpening) return
    for (const tag of [this.videoConfig, this.audioConfig]) if (tag) this.emit(tag.slice())
  }

  private emit(bytes: Uint8Array): void { this.position += bytes.length; this.sink.write(bytes) }
}

function setTime(tag: Uint8Array, ms: number): void {
  tag[4] = (ms >>> 16) & 0xff; tag[5] = (ms >>> 8) & 0xff; tag[6] = ms & 0xff; tag[7] = (ms >>> 24) & 0xff
}

const DURATION_KEY = Uint8Array.of(0, 8, 0x64, 0x75, 0x72, 0x61, 0x74, 0x69, 0x6f, 0x6e, 0) // length 8, "duration", number
/** Offset in a description tag of the 8-byte number after its `duration` key. */
function durationOffset(tag: Uint8Array): number | undefined {
  const end = tag.length - 4 - 8 - DURATION_KEY.length
  outer: for (let at = 11; at <= end; at++) {
    for (let i = 0; i < DURATION_KEY.length; i++) if (tag[at + i] !== DURATION_KEY[i]) continue outer
    return at + DURATION_KEY.length
  }
  return undefined
}

const text = (value: string): number[] => Array.from(value, char => char.charCodeAt(0))
const META_NAME = Uint8Array.of(2, 0, 10, ...text('onMetaData'))
const KEYFRAMES_KEY = Uint8Array.of(0, 9, ...text('keyframes'))
const POSITIONS_KEY = Uint8Array.of(0, 13, ...text('filepositions'))
const TIMES_KEY = Uint8Array.of(0, 5, ...text('times'))
const OBJECT_END = Uint8Array.of(0, 0, 9)

function startsWith(bytes: Uint8Array, prefix: Uint8Array, at = 0): boolean {
  if (bytes.length < at + prefix.length) return false
  for (let i = 0; i < prefix.length; i++) if (bytes[at + i] !== prefix[i]) return false
  return true
}
function find(bytes: Uint8Array, key: Uint8Array, from = 0): number {
  for (let at = from; at <= bytes.length - key.length; at++) if (startsWith(bytes, key, at)) return at
  return -1
}

/**
 * The `keyframes` value of a description: where each listed keyframe's tag starts in the file and its time in seconds.
 * Always `slots` long, so it can be written over the one before; the room not used yet repeats the last entry, which
 * players read as one keyframe.
 */
export function keyframesBlock(positions: readonly number[], times: readonly number[], slots: number, emptyPosition = 0): Uint8Array {
  const out = new Uint8Array(1 + POSITIONS_KEY.length + 5 + 9 * slots + TIMES_KEY.length + 5 + 9 * slots + 3), view = new DataView(out.buffer)
  let at = 0
  const list = (key: Uint8Array, values: readonly number[], scale: number, empty: number): void => {
    out.set(key, at); at += key.length
    out[at++] = 10; view.setUint32(at, slots); at += 4
    const last = values.length ? values[values.length - 1] * scale : empty
    for (let i = 0; i < slots; i++) { at++; view.setFloat64(at, i < values.length ? values[i] * scale : last); at += 8 }
  }
  out[at++] = 3
  list(POSITIONS_KEY, positions, 1, emptyPosition)
  list(TIMES_KEY, times, 1 / 1000, 0)
  out.set(OBJECT_END, at)
  return out
}

/**
 * A file's description tag at time zero: the stream's own with a length and a keyframe index added to it, both still
 * empty, and where in the tag they are. A stream without a description, or with one in a form not known here, gets one
 * holding only those two; one that already lists keyframes is left as it is.
 */
function describe(script: Uint8Array | undefined, slots: number): { tag: Uint8Array; durationAt?: number; indexAt?: number } {
  const body = script?.subarray(11, script.length - 4)
  const known = !!body && startsWith(body, META_NAME) && (body[13] === 8 || body[13] === 3) && body.length >= 17 + (body[13] === 8 ? 4 : 0) && startsWith(body, OBJECT_END, body.length - 3)
  if (script && known && find(body!, KEYFRAMES_KEY) >= 0) return { tag: script.slice(), durationAt: durationOffset(script) }
  const array = known ? body![13] === 8 : true
  const fields = known ? body!.subarray(14 + (array ? 4 : 0), body!.length - 3) : new Uint8Array(0)
  const hasDuration = known && durationOffset(script!) !== undefined
  const duration = hasDuration ? new Uint8Array(0) : Uint8Array.of(...DURATION_KEY, 0, 0, 0, 0, 0, 0, 0, 0)
  const index = slots > 0 ? keyframesBlock([], [], slots) : new Uint8Array(0)
  const size = META_NAME.length + 1 + (array ? 4 : 0) + fields.length + duration.length + (index.length ? KEYFRAMES_KEY.length + index.length : 0) + 3
  const tag = new Uint8Array(11 + size + 4), view = new DataView(tag.buffer)
  tag[0] = TAG_SCRIPT; tag[1] = size >> 16; tag[2] = (size >> 8) & 0xff; tag[3] = size & 0xff
  let at = 11
  const put = (bytes: Uint8Array): void => { tag.set(bytes, at); at += bytes.length }
  put(META_NAME)
  tag[at++] = array ? 8 : 3
  if (array) { view.setUint32(at, (known ? new DataView(body!.buffer, body!.byteOffset).getUint32(14) : 0) + (hasDuration ? 0 : 1) + (index.length ? 1 : 0)); at += 4 }
  put(fields); put(duration)
  let indexAt: number | undefined
  if (index.length) { put(KEYFRAMES_KEY); indexAt = at; put(index) }
  put(OBJECT_END)
  view.setUint32(at, 11 + size)
  return { tag, durationAt: durationOffset(tag), indexAt }
}

/** The 8 bytes to put at `durationAt` when a file is finished. */
export function durationBytes(ms: number): Uint8Array {
  const bytes = new Uint8Array(8)
  new DataView(bytes.buffer).setFloat64(0, ms / 1000)
  return bytes
}

export interface FlvSummary { tags: number; media: number; keyframes: number; firstMs: number; lastMs: number; backwards: number; hasVideoConfig: boolean; hasAudioConfig: boolean; duration?: number; complete: boolean
  /** Descriptions in the file; a player takes the last one. */
  descriptions: number
  /** The keyframe index: how many different keyframes it lists, the time of the last, and whether every entry is the start of a keyframe's tag at that time. */
  index?: { entries: number; lastMs: number; sound: boolean } }
/** Reads a finished file's structure: used by the tests and the research runs to say whether a recording is sound. */
export function inspectFlv(file: Uint8Array): FlvSummary {
  if (file.length < 13 || file[0] !== 0x46 || file[1] !== 0x4c || file[2] !== 0x56) throw new FlvError('不是 FLV 文件')
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength)
  const summary: FlvSummary = { tags: 0, media: 0, keyframes: 0, firstMs: -1, lastMs: 0, backwards: 0, hasVideoConfig: false, hasAudioConfig: false, complete: true, descriptions: 0 }
  const keyframeAt = new Map<number, number>()
  let listed: { positions: number[]; times: number[] } | undefined
  let at = 13, previous = 0
  while (at < file.length) {
    if (at + 11 > file.length) { summary.complete = false; break }
    const type = file[at] & 0x1f, size = (file[at + 1] << 16) | (file[at + 2] << 8) | file[at + 3]
    const ms = ((file[at + 7] << 24) | (file[at + 4] << 16) | (file[at + 5] << 8) | file[at + 6]) >>> 0
    if (at + 11 + size + 4 > file.length || view.getUint32(at + 11 + size) !== 11 + size) { summary.complete = false; break }
    summary.tags++
    if (type === TAG_SCRIPT) {
      const whole = file.subarray(at, at + 11 + size + 4)
      if (startsWith(whole, META_NAME, 11)) summary.descriptions++
      const offset = durationOffset(whole); if (offset !== undefined && summary.duration === undefined) summary.duration = view.getFloat64(at + offset)
      const key = find(whole, KEYFRAMES_KEY, 11)
      if (key >= 0 && !listed) {
        const read = (name: Uint8Array): number[] => { const from = find(whole, name, key); if (from < 0 || whole[from + name.length] !== 10) return []; const count = view.getUint32(at + from + name.length + 1); return Array.from({ length: count }, (_, i) => view.getFloat64(at + from + name.length + 5 + 9 * i + 1)) }
        listed = { positions: read(POSITIONS_KEY), times: read(TIMES_KEY) }
      }
    }
    else {
      const first = file[at + 11], second = file[at + 12]
      const config = type === TAG_VIDEO ? ((first & 0x80) ? (first & 0x0f) === 0 : second === 0 && ((first & 0x0f) === 7 || (first & 0x0f) === 12)) : (first >> 4) === 10 && second === 0
      if (config) { if (type === TAG_VIDEO) summary.hasVideoConfig = true; else summary.hasAudioConfig = true }
      else {
        summary.media++
        if (type === TAG_VIDEO && ((first >> 4) & 7) === 1) { summary.keyframes++; keyframeAt.set(at, ms) }
        if (summary.firstMs < 0) summary.firstMs = ms
        if (ms < previous - JUMP_BACK_MS) summary.backwards++
        previous = ms
        if (ms > summary.lastMs) summary.lastMs = ms
      }
    }
    at += 11 + size + 4
  }
  if (listed) {
    const pairs = new Map(listed.positions.map((position, i) => [position, listed!.times[i]]))
    summary.index = { entries: pairs.size, lastMs: Math.round(Math.max(0, ...listed.times) * 1000),
      sound: listed.positions.length === listed.times.length && listed.times.every((time, i) => i === 0 || time >= listed!.times[i - 1]) && [...pairs].every(([position, time]) => keyframeAt.get(position) === Math.round(time * 1000)) }
  }
  return summary
}

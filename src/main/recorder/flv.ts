/**
 * 录像: a live HTTP-FLV stream made into files that play from zero.
 *
 * A live stream joined in the middle carries the time since the broadcast began in every tag, so a plain copy plays
 * with a progress bar that starts hours in. Here the tags are walked as they arrive: each timestamp is moved so the file
 * starts at zero, a jump in the stream's clock (the streamer's own reconnect) is closed up, and the three tags a player
 * needs first (the description, the video and the audio configuration) are remembered so a later file can start with
 * them. Nothing is decoded or re-encoded: the 11 bytes at the head of each tag are copied and corrected, the rest
 * passes through as the views it arrived in.
 */

const TAG_AUDIO = 8, TAG_VIDEO = 9, TAG_SCRIPT = 18
/** Larger than any tag a live stream sends (a 4K keyframe is a few MB); a bigger size means the stream is not FLV here. */
const MAX_TAG = 32 << 20
/** The stream's clock going back by more than this, or forward by more than `JUMP_FORWARD_MS`, is a break, not jitter. */
const JUMP_BACK_MS = 1000
const JUMP_FORWARD_MS = 10_000
/** The step given to the first tag after a break: about one frame. */
const STEP_MS = 20

export interface FlvSink {
  /** Bytes for the current file. Views into the pushed chunks may be kept; `own` bytes are the remuxer's and stay valid. */
  write(bytes: Uint8Array): void
  /** A tag is complete: the file may be cut or flushed here. `ms` is the file's length so far. */
  tag(ms: number): void
  /**
   * Asked before each video keyframe (never the first tag of a file): return true after starting a new file, and the
   * keyframe opens it behind a fresh header.
   */
  split?(ms: number): boolean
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

  constructor(private readonly sink: FlvSink) {}

  /** Length of the current file in milliseconds. */
  get ms(): number { return this.lastOut }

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
      this.passTag(frame === 1, 2)
    } else {
      const config = (first >> 4) === 10 && second === 0
      if (config) { this.startKeep('audio', this.size(), 2); return }
      this.passTag(false, 2)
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
    this.open()
    setTime(tag, this.lastOut)
    if (this.keepKind === 'script' && this.durationAt === undefined) { const at = durationOffset(tag); if (at !== undefined) this.durationAt = this.position + at }
    this.emit(tag)
    this.stage = 'head'; this.need = 11; this.filled = 0
    this.sink.tag(this.lastOut)
  }

  private passTag(keyframe: boolean, peeked = 0): void {
    const raw = this.rawTime(), size = this.size()
    if (this.offset === undefined) this.offset = raw
    else if (raw < this.lastRaw - JUMP_BACK_MS || raw > this.lastRaw + JUMP_FORWARD_MS) this.offset = raw - (this.lastOut + STEP_MS)
    this.lastRaw = raw
    let out = Math.max(0, raw - this.offset)
    if (keyframe && this.opened && this.mediaTags > 0 && this.sink.split?.(this.lastOut)) {
      // A new file: its own header and opening tags, and this keyframe at zero.
      this.opened = false; this.position = 0; this.durationAt = undefined; this.mediaTags = 0; this.keyframes = 0
      this.offset = raw; this.lastOut = 0; out = 0
      this.open(true)
    } else this.open()
    if (out > this.lastOut) this.lastOut = out
    const head = this.fixed.slice(0, 11 + peeked)
    setTime(head, out)
    this.emit(head)
    this.mediaTags++
    if (keyframe) this.keyframes++
    this.bodyLeft = size - peeked + 4
    this.stage = 'body'
  }

  /** The file header, once per file; a file after the first also gets the remembered opening tags. */
  private open(withOpening = false): void {
    if (this.opened) return
    this.opened = true
    this.emit(Uint8Array.of(0x46, 0x4c, 0x56, 1, this.flags, 0, 0, 0, 9, 0, 0, 0, 0))
    if (!withOpening) return
    for (const tag of [this.script, this.videoConfig, this.audioConfig]) {
      if (!tag) continue
      if (tag === this.script) { const at = durationOffset(tag); if (at !== undefined) this.durationAt = this.position + at }
      this.emit(tag.slice())
    }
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

/** The 8 bytes to put at `durationAt` when a file is finished. */
export function durationBytes(ms: number): Uint8Array {
  const bytes = new Uint8Array(8)
  new DataView(bytes.buffer).setFloat64(0, ms / 1000)
  return bytes
}

export interface FlvSummary { tags: number; media: number; keyframes: number; firstMs: number; lastMs: number; backwards: number; hasVideoConfig: boolean; hasAudioConfig: boolean; duration?: number; complete: boolean }
/** Reads a finished file's structure: used by the tests and the research runs to say whether a recording is sound. */
export function inspectFlv(file: Uint8Array): FlvSummary {
  if (file.length < 13 || file[0] !== 0x46 || file[1] !== 0x4c || file[2] !== 0x56) throw new FlvError('不是 FLV 文件')
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength)
  const summary: FlvSummary = { tags: 0, media: 0, keyframes: 0, firstMs: -1, lastMs: 0, backwards: 0, hasVideoConfig: false, hasAudioConfig: false, complete: true }
  let at = 13, previous = 0
  while (at < file.length) {
    if (at + 11 > file.length) { summary.complete = false; break }
    const type = file[at] & 0x1f, size = (file[at + 1] << 16) | (file[at + 2] << 8) | file[at + 3]
    const ms = ((file[at + 7] << 24) | (file[at + 4] << 16) | (file[at + 5] << 8) | file[at + 6]) >>> 0
    if (at + 11 + size + 4 > file.length || view.getUint32(at + 11 + size) !== 11 + size) { summary.complete = false; break }
    summary.tags++
    if (type === TAG_SCRIPT) { const offset = durationOffset(file.subarray(at, at + 11 + size + 4)); if (offset !== undefined && summary.duration === undefined) summary.duration = view.getFloat64(at + offset) }
    else {
      const first = file[at + 11], second = file[at + 12]
      const config = type === TAG_VIDEO ? ((first & 0x80) ? (first & 0x0f) === 0 : second === 0 && ((first & 0x0f) === 7 || (first & 0x0f) === 12)) : (first >> 4) === 10 && second === 0
      if (config) { if (type === TAG_VIDEO) summary.hasVideoConfig = true; else summary.hasAudioConfig = true }
      else {
        summary.media++
        if (type === TAG_VIDEO && ((first >> 4) & 7) === 1) summary.keyframes++
        if (summary.firstMs < 0) summary.firstMs = ms
        if (ms < previous - JUMP_BACK_MS) summary.backwards++
        previous = ms
        if (ms > summary.lastMs) summary.lastMs = ms
      }
    }
    at += 11 + size + 4
  }
  return summary
}

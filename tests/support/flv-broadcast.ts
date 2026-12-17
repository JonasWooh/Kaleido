/**
 * A synthetic live broadcast for FLV tests, built the way Bilibili's connections were seen to behave (2026-12-15):
 * every frame has bytes of its own, the same on every connection; each connection numbers its tags from its own first
 * picture (about 2 ms); a connection begins with the CDN's backlog from a keyframe; a host may drop a stretch and close
 * its clock up over it.
 *
 * Frames are numbered from 0 for video and audio each. Video payloads carry their number, so `readFrames` can say which
 * picture a tag holds whatever its time (keyframes of a still picture can be made identical with `stillKeys`).
 */

export const TAG_AUDIO = 8
export const TAG_VIDEO = 9
export const TAG_SCRIPT = 18

export interface BroadcastOptions {
  /** Pictures a second (default 25: a picture every 40 ms). */
  fps?: number
  /** Pictures from one keyframe to the next (default 50: 2 s at 25 fps). */
  gop?: number
  /** Milliseconds per sound frame (default 23, about AAC at 44.1 kHz); 0 for no sound. */
  audioMs?: number
  /** Body sizes (default 4000 for a keyframe, 600 for other pictures, 200 for sound). */
  keyBytes?: number
  frameBytes?: number
  audioBytes?: number
  /**
   * Every keyframe has the same bytes, like a still picture; with a number, keyframes take that many patterns in turn
   * (an encoder that alternates the IDR picture id 0/1 sends two).
   */
  stillKeys?: boolean | number
  /** Every sound frame has the same bytes, like silence. */
  silence?: boolean
}

export interface Frame {
  kind: 'video' | 'audio'
  /** Number within its kind, from 0. */
  index: number
  /** Broadcast time of the frame. */
  ms: number
  key: boolean
}

export interface ConnectionOptions {
  /** How far before the join the CDN's backlog reaches back (default 0): it starts at the keyframe at or before `joinMs - backlogMs`. */
  backlogMs?: number
  /** Stretches of broadcast time this host leaves out; its clock closes up over each (later tags come earlier by its length). */
  drops?: { fromMs: number; toMs: number }[]
  /** From broadcast time `atMs` on, its tag times leap ahead by `byMs` (an encoder restarted). */
  jumps?: { atMs: number; byMs: number }[]
  /** Tag time of the first picture (default 2). */
  firstTs?: number
  /** Header flags (default 5: picture and sound). */
  flags?: number
}

const tagBytes = (type: number, ts: number, body: Uint8Array): Uint8Array => {
  const out = new Uint8Array(11 + body.length + 4)
  out[0] = type
  out[1] = (body.length >>> 16) & 0xff; out[2] = (body.length >>> 8) & 0xff; out[3] = body.length & 0xff
  out[4] = (ts >>> 16) & 0xff; out[5] = (ts >>> 8) & 0xff; out[6] = ts & 0xff; out[7] = (ts >>> 24) & 0xff
  out.set(body, 11)
  const size = 11 + body.length
  out[11 + body.length] = (size >>> 24) & 0xff; out[12 + body.length] = (size >>> 16) & 0xff; out[13 + body.length] = (size >>> 8) & 0xff; out[14 + body.length] = size & 0xff
  return out
}

export const flvHeaderBytes = (flags = 5): Uint8Array => Uint8Array.of(0x46, 0x4c, 0x56, 1, flags, 0, 0, 0, 9, 0, 0, 0, 0)

export class Broadcast {
  readonly fps: number
  readonly gop: number
  readonly audioMs: number
  private readonly o: Required<Omit<BroadcastOptions, 'stillKeys' | 'silence'>> & Pick<BroadcastOptions, 'stillKeys' | 'silence'>

  constructor(options: BroadcastOptions = {}) {
    this.fps = options.fps ?? 25
    this.gop = options.gop ?? 50
    this.audioMs = options.audioMs ?? 23
    this.o = { fps: this.fps, gop: this.gop, audioMs: this.audioMs, keyBytes: options.keyBytes ?? 4000, frameBytes: options.frameBytes ?? 600, audioBytes: options.audioBytes ?? 200, stillKeys: options.stillKeys, silence: options.silence }
  }

  get frameMs(): number { return 1000 / this.fps }
  get gopMs(): number { return this.gop * this.frameMs }

  /** Video and sound frames with broadcast time in [fromMs, toMs), in time order (the picture first on a tie). */
  frames(fromMs: number, toMs: number): Frame[] {
    const out: Frame[] = []
    for (let index = Math.max(0, Math.ceil(fromMs / this.frameMs - 1e-9)); index * this.frameMs < toMs; index++) {
      const ms = Math.round(index * this.frameMs)
      if (ms >= fromMs) out.push({ kind: 'video', index, ms, key: index % this.gop === 0 })
    }
    if (this.audioMs > 0) for (let index = Math.max(0, Math.ceil(fromMs / this.audioMs)); index * this.audioMs < toMs; index++) out.push({ kind: 'audio', index, ms: index * this.audioMs, key: false })
    return out.sort((a, b) => a.ms - b.ms || (a.kind === b.kind ? a.index - b.index : a.kind === 'video' ? -1 : 1))
  }

  /** Broadcast time of the keyframe at or before `ms`. */
  keyAtOrBefore(ms: number): number {
    const index = Math.floor(Math.max(0, ms) / this.frameMs + 1e-9)
    return Math.round(Math.floor(index / this.gop) * this.gop * this.frameMs)
  }

  /** The body of a frame: the same bytes on every connection. */
  body(frame: Frame): Uint8Array {
    if (frame.kind === 'audio') {
      const body = new Uint8Array(2 + this.o.audioBytes)
      body[0] = 0xaf; body[1] = 1
      if (!this.o.silence) { new DataView(body.buffer).setUint32(2, frame.index); for (let i = 6; i < body.length; i++) body[i] = (frame.index * 7 + i) & 0xff }
      return body
    }
    const size = frame.key ? this.o.keyBytes : this.o.frameBytes
    const body = new Uint8Array(5 + size)
    body[0] = frame.key ? 0x17 : 0x27; body[1] = 1
    const still = frame.key && this.o.stillKeys
    const pattern = typeof this.o.stillKeys === 'number' ? Math.floor(frame.index / this.gop) % this.o.stillKeys : 0
    new DataView(body.buffer).setUint32(5, still ? 0xffffffff : frame.index)
    for (let i = 9; i < body.length; i++) body[i] = still ? (i + pattern * 7) & 0xff : (frame.index * 31 + i) & 0xff
    return body
  }

  tag(frame: Frame, ts: number): Uint8Array { return tagBytes(frame.kind === 'video' ? TAG_VIDEO : TAG_AUDIO, ts, this.body(frame)) }
  /** A small onMetaData description. */
  script(ts = 0): Uint8Array {
    const name = new TextEncoder().encode('onMetaData')
    const body = new Uint8Array(3 + name.length + 1 + 4 + 3)
    body[0] = 2; body[1] = 0; body[2] = name.length; body.set(name, 3)
    body[3 + name.length] = 8 // ECMA array, no entries, then the end marker
    body.set([0, 0, 9], body.length - 3)
    return tagBytes(TAG_SCRIPT, ts, body)
  }
  videoConfig(ts = 0, variant = 0): Uint8Array { return tagBytes(TAG_VIDEO, ts, Uint8Array.of(0x17, 0, 0, 0, 0, 1, 0x42, 0xc0, 0x1f + variant, 0xff, 0xe1, 0, 4, 0x67, 0x42, 0xc0, 0x1f)) }
  audioConfig(ts = 0): Uint8Array { return tagBytes(TAG_AUDIO, ts, Uint8Array.of(0xaf, 0, 0x12, 0x10)) }

  /** A connection that joins at broadcast time `joinMs`. */
  connection(joinMs: number, options: ConnectionOptions = {}): Connection { return new Connection(this, joinMs, options) }
}

/** One connection's bytes, handed out as the broadcast goes on (`upTo`). */
export class Connection {
  /** Broadcast time of its first picture: its clock's zero (less `firstTs`). */
  readonly base: number
  private sentTo: number
  private started = false
  constructor(private readonly broadcast: Broadcast, readonly joinMs: number, private readonly options: ConnectionOptions) {
    this.base = broadcast.keyAtOrBefore(joinMs - (options.backlogMs ?? 0))
    this.sentTo = this.base
  }

  /** The tag time this connection gives broadcast time `ms`. */
  timeOf(ms: number): number {
    let dropped = 0
    for (const drop of this.options.drops ?? []) if (ms >= drop.toMs) dropped += drop.toMs - drop.fromMs
    for (const jump of this.options.jumps ?? []) if (ms >= jump.atMs) dropped -= jump.byMs
    return Math.round(ms - this.base - dropped + (this.options.firstTs ?? 2))
  }

  /** What it sends from where it was through broadcast time `ms` (the first call: header, description, configurations and the backlog). */
  upTo(ms: number): Uint8Array {
    const parts: Uint8Array[] = []
    if (!this.started) {
      this.started = true
      parts.push(flvHeaderBytes(this.options.flags ?? 5), this.broadcast.script(0), this.broadcast.videoConfig(0), this.broadcast.audioConfig(0))
    }
    // Sound frames before the first picture are left out, as a CDN starts at the keyframe.
    for (const frame of this.broadcast.frames(this.sentTo, ms + 1e-6)) {
      if ((this.options.drops ?? []).some(drop => frame.ms >= drop.fromMs && frame.ms < drop.toMs)) continue
      parts.push(this.broadcast.tag(frame, this.timeOf(frame.ms)))
    }
    if (ms + 1e-6 > this.sentTo) this.sentTo = ms + 1e-6
    return concat(parts)
  }
}

export function concat(parts: Uint8Array[]): Uint8Array {
  let size = 0
  for (const part of parts) size += part.length
  const out = new Uint8Array(size)
  let at = 0
  for (const part of parts) { out.set(part, at); at += part.length }
  return out
}

/** `bytes` cut into pieces of these sizes, over and over (default: every size from 1 to 97 bytes in turn). */
export function chunked(bytes: Uint8Array, sizes: number[] = Array.from({ length: 97 }, (_, i) => i + 1)): Uint8Array[] {
  const out: Uint8Array[] = []
  for (let at = 0, i = 0; at < bytes.length; i++) { const size = sizes[i % sizes.length]; out.push(bytes.subarray(at, at + size)); at += size }
  return out
}

export interface ReadTag {
  type: number
  ts: number
  /** For a picture or a sound frame: its number in the broadcast (-1 for a still keyframe, which carries none). */
  index?: number
  key: boolean
  config: boolean
  script: boolean
  size: number
}

/** The tags of FLV bytes (which start at the header), with the frame each carries. */
export function readFrames(bytes: Uint8Array): { flags: number; tags: ReadTag[]; rest: number } {
  if (bytes[0] !== 0x46 || bytes[1] !== 0x4c || bytes[2] !== 0x56) throw new Error('not FLV')
  const tags: ReadTag[] = []
  let at = 13
  while (at + 11 <= bytes.length) {
    const type = bytes[at] & 0x1f, size = (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]
    if (at + 15 + size > bytes.length) break
    const ts = ((bytes[at + 7] << 24) | (bytes[at + 4] << 16) | (bytes[at + 5] << 8) | bytes[at + 6]) >>> 0
    const body = bytes.subarray(at + 11, at + 11 + size)
    const config = (type === TAG_VIDEO || type === TAG_AUDIO) && body[1] === 0
    const key = type === TAG_VIDEO && !config && (body[0] >> 4) === 1
    let index: number | undefined
    if (!config && type === TAG_VIDEO) {
      index = body.length >= 9 ? new DataView(body.buffer, body.byteOffset).getUint32(5) : undefined
      if (index === 0xffffffff) index = -1
    }
    if (!config && type === TAG_AUDIO) index = body.length >= 6 ? new DataView(body.buffer, body.byteOffset).getUint32(2) : undefined
    tags.push({ type, ts, index, key, config, script: type === TAG_SCRIPT, size: 15 + size })
    at += 15 + size
  }
  return { flags: bytes[4], tags, rest: bytes.length - at }
}

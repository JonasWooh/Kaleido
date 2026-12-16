import { createHash } from 'node:crypto'
import { FlvError } from './recorder/flv'

/**
 * A live HTTP-FLV connection as tags, read from the chunks as they arrive and never copied: a tag is the views of the
 * chunks it came in (most fit in one). Nothing here writes to a chunk, so the chunks can be shared with the recorder.
 * Used by the recorder's live tap (live-tap.ts) and by a player's start from it (live-stitch.ts).
 *
 * Each connection has its own clock: every Bilibili FLV connection starts its tags near 0 (seen on three connections to
 * one room, 2026-12-15), so the same picture carries a different time on each. Its bytes are the same on all of them.
 */

export const TAG_AUDIO = 8
export const TAG_VIDEO = 9
export const TAG_SCRIPT = 18
/** Larger than any tag a live stream sends (a 4K keyframe is a few MB), as in recorder/flv.ts. */
const MAX_TAG = 32 << 20

export interface FlvTag {
  type: number
  /** On the clock of the connection it came from. */
  ts: number
  /** A picture that decodes on its own; never a configuration. */
  key: boolean
  /** A video or audio configuration (sequence header). */
  config: boolean
  /** The whole tag: 11-byte header, body and the 4-byte size after it, as views of the chunks it arrived in. */
  parts: Uint8Array[]
  /** 11 + body + 4. */
  size: number
  /** When its last byte arrived, on the reader's clock. */
  at: number
  /** Digest of the body, once asked for (`fingerprint`). */
  fp?: string
}

/** The two bytes after the header tell a configuration and a keyframe, read the way recorder/flv.ts reads them. */
function classify(type: number, size: number, first: number, second: number): { key: boolean; config: boolean } {
  if (size < 17) return { key: false, config: false }
  if (type === TAG_VIDEO) {
    // Classic tags: frame type in the high nibble, codec in the low one (7 H.264, 12 H.265), then 0 for a
    // configuration. Enhanced tags (bit 7 set): packet type in the low nibble, 0 for a configuration.
    const enhanced = (first & 0x80) !== 0
    const config = enhanced ? (first & 0x0f) === 0 : ((first & 0x0f) === 7 || (first & 0x0f) === 12) && second === 0
    return { key: !config && ((first >> 4) & 7) === 1, config }
  }
  if (type === TAG_AUDIO) return { key: false, config: (first >> 4) === 10 && second === 0 }
  return { key: false, config: false }
}

export class FlvTagReader {
  /** The header's flags (1 picture, 4 sound), once the header is in. */
  flags: number | undefined
  private readonly header = new Uint8Array(13)
  private headerFilled = 0
  /** The first 13 bytes of a tag that spans chunks: its header and the two bytes that classify it. */
  private readonly head = new Uint8Array(13)
  private headFilled = 0
  private parts: Uint8Array[] = []
  private have = 0
  /** Length of the tag being collected; 0 while its header is still incomplete. */
  private size = 0

  constructor(private readonly onTag: (tag: FlvTag) => void, private readonly now: () => number = Date.now) {}

  /** Lets go of a tag half read: its parts are views of chunks that are someone else's. */
  clear(): void { this.parts = []; this.have = 0; this.size = 0; this.headFilled = 0 }

  /** Throws `FlvError` on bytes that are not FLV tags; the reader is of no use after that. */
  push(chunk: Uint8Array): void {
    let at = 0
    if (this.flags === undefined) {
      const take = Math.min(13 - this.headerFilled, chunk.length)
      this.header.set(chunk.subarray(0, take), this.headerFilled)
      this.headerFilled += take
      at = take
      if (this.headerFilled < 13) return
      const h = this.header
      if (h[0] !== 0x46 || h[1] !== 0x4c || h[2] !== 0x56 || h[3] !== 1) throw new FlvError('不是 FLV 直播流')
      if (((h[5] << 24) | (h[6] << 16) | (h[7] << 8) | h[8]) >>> 0 !== 9) throw new FlvError('不支持的 FLV 文件头')
      this.flags = h[4] & 5
    }
    let now: number | undefined
    while (at < chunk.length) {
      if (this.size === 0) {
        const left = chunk.length - at
        if (this.headFilled === 0 && left >= 11) {
          // The usual case: the header is here, and most often the whole tag.
          const size = sizeOf(chunk, at)
          if (left >= size) {
            const { key, config } = classify(chunk[at] & 0x1f, size, chunk[at + 11], chunk[at + 12])
            this.onTag({ type: chunk[at] & 0x1f, ts: timeOf(chunk, at), key, config, parts: [chunk.subarray(at, at + size)], size, at: now ??= this.now() })
            at += size
            continue
          }
          this.size = size
          this.headFilled = Math.min(13, left)
          this.head.set(chunk.subarray(at, at + this.headFilled))
          this.parts.push(chunk.subarray(at))
          this.have = left
          return
        }
        // The header itself is split between chunks.
        const take = Math.min(11 - this.headFilled, left)
        this.head.set(chunk.subarray(at, at + take), this.headFilled)
        this.headFilled += take
        this.parts.push(chunk.subarray(at, at + take))
        this.have += take
        at += take
        if (this.headFilled < 11) return
        this.size = sizeOf(this.head, 0)
      }
      const take = Math.min(this.size - this.have, chunk.length - at)
      if (this.headFilled < 13) {
        const extra = Math.min(13 - this.headFilled, take)
        this.head.set(chunk.subarray(at, at + extra), this.headFilled)
        this.headFilled += extra
      }
      this.parts.push(chunk.subarray(at, at + take))
      this.have += take
      at += take
      if (this.have < this.size) return
      const h = this.head, { key, config } = classify(h[0] & 0x1f, this.size, h[11], h[12])
      const tag: FlvTag = { type: h[0] & 0x1f, ts: timeOf(h, 0), key, config, parts: this.parts, size: this.size, at: now ??= this.now() }
      this.parts = []; this.have = 0; this.size = 0; this.headFilled = 0
      this.onTag(tag)
    }
  }
}

function sizeOf(bytes: Uint8Array, at: number): number {
  const type = bytes[at] & 0x1f, body = (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]
  if ((type !== TAG_AUDIO && type !== TAG_VIDEO && type !== TAG_SCRIPT) || body > MAX_TAG) throw new FlvError('直播流数据已损坏')
  return 15 + body
}
const timeOf = (bytes: Uint8Array, at: number): number => ((bytes[at + 7] << 24) | (bytes[at + 4] << 16) | (bytes[at + 5] << 8) | bytes[at + 6]) >>> 0

/** The tag as one array: a copy, for the few that are kept (configurations, the description). */
export function tagBytes(tag: FlvTag): Uint8Array {
  if (tag.parts.length === 1) return tag.parts[0].slice()
  const out = new Uint8Array(tag.size)
  let at = 0
  for (const part of tag.parts) { out.set(part, at); at += part.length }
  return out
}

/** A copy of a whole tag (`tagBytes`) with its time set to `ms`. */
export function retimed(bytes: Uint8Array, ms: number): Uint8Array {
  const copy = bytes.slice()
  writeTime(copy, 0, ms)
  return copy
}
function writeTime(bytes: Uint8Array, at: number, ms: number): void {
  bytes[at + 4] = (ms >>> 16) & 0xff; bytes[at + 5] = (ms >>> 8) & 0xff; bytes[at + 6] = ms & 0xff; bytes[at + 7] = (ms >>> 24) & 0xff
}

/**
 * Sets a tag's time in place, its header possibly split between chunks. Only for chunks no one else holds: the player's
 * own connection, never the recorder's.
 */
export function setTagTime(tag: FlvTag, ms: number): void {
  tag.ts = ms
  if (tag.parts[0].length >= 8) { writeTime(tag.parts[0], 0, ms); return }
  let part = 0, offset = 4
  for (const value of [(ms >>> 16) & 0xff, (ms >>> 8) & 0xff, ms & 0xff, (ms >>> 24) & 0xff]) {
    while (offset >= tag.parts[part].length) { offset -= tag.parts[part].length; part++ }
    tag.parts[part][offset++] = value
  }
}

/**
 * The body's digest: the same picture has the same one on every connection, whatever its time. Asked of keyframes only
 * (a few hundred KB, under a millisecond), and kept on the tag.
 */
export function fingerprint(tag: FlvTag): string {
  if (tag.fp !== undefined) return tag.fp
  const hash = createHash('sha1')
  // The body: after the 11-byte header, before the 4-byte size.
  let skip = 11, left = tag.size - 15
  for (const part of tag.parts) {
    if (left <= 0) break
    if (skip >= part.length) { skip -= part.length; continue }
    const take = Math.min(part.length - skip, left)
    hash.update(part.subarray(skip, skip + take))
    left -= take
    skip = 0
  }
  return tag.fp = hash.digest('base64')
}

/** An FLV file header (and the zero size before the first tag) with these flags. */
export const flvHeader = (flags: number): Uint8Array => Uint8Array.of(0x46, 0x4c, 0x56, 1, flags, 0, 0, 0, 9, 0, 0, 0, 0)

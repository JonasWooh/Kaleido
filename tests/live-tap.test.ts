import { expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { FlvTagReader, TAG_AUDIO, TAG_SCRIPT, TAG_VIDEO, fingerprint, flvHeader, retimed, setTagTime, tagBytes, type FlvTag } from '../src/main/flv-tags'
import { stitchLive } from '../src/main/live-stitch'
import { LiveTap, TAP_FRESH_MS, TAP_LEAD_MS, isMedia, type TapListener } from '../src/main/live-tap'
import { FlvError, FlvRemuxer } from '../src/main/recorder/flv'
import { Broadcast, chunked, concat, flvHeaderBytes, readFrames, type Frame } from './support/flv-broadcast'

/** A tag as a muxer writes it: the header (the time's high byte last), the body, then the size of the two. */
function flvTag(type: number, ts: number, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(11 + body.length + 4)
  out[0] = type
  out[1] = (body.length >>> 16) & 0xff; out[2] = (body.length >>> 8) & 0xff; out[3] = body.length & 0xff
  out[4] = (ts >>> 16) & 0xff; out[5] = (ts >>> 8) & 0xff; out[6] = ts & 0xff; out[7] = (ts >>> 24) & 0xff
  out.set(body, 11)
  new DataView(out.buffer).setUint32(11 + body.length, 11 + body.length)
  return out
}
/** A body that starts with `head`, then bytes of its own. */
function body(head: readonly number[], length: number): Uint8Array {
  const out = new Uint8Array(Math.max(length, head.length))
  for (let i = head.length; i < out.length; i++) out[i] = (length * 131 + i * 7) & 0xff
  out.set(head)
  return out
}
const ascii = (text: string): Uint8Array => Uint8Array.from(text, char => char.charCodeAt(0))
const sha1 = (bytes: Uint8Array, encoding: 'hex' | 'base64' = 'hex'): string => createHash('sha1').update(bytes).digest(encoding)
const same = (a: Uint8Array, b: Uint8Array): boolean => Buffer.compare(a, b) === 0
const sizeOf = (tags: readonly FlvTag[]): number => tags.reduce((sum, tag) => sum + tag.size, 0)

function read(chunks: Iterable<Uint8Array>, now: () => number = () => 0): FlvTag[] {
  const tags: FlvTag[] = []
  const reader = new FlvTagReader(tag => tags.push(tag), now)
  for (const chunk of chunks) reader.push(chunk)
  return tags
}

/** Seeded cuts: mostly a few bytes (headers split anywhere), some empty, some across many tags. */
function randomCuts(bytes: Uint8Array, seed: number): Uint8Array[] {
  // mulberry32: the same cuts on every run.
  let state = seed >>> 0
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), state | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
  }
  const out: Uint8Array[] = []
  for (let at = 0; at < bytes.length;) {
    const roll = next(), size = roll < 0.05 ? 0 : Math.ceil(next() * (roll < 0.6 ? 16 : roll < 0.9 ? 600 : 8000))
    out.push(bytes.subarray(at, at + size))
    at += size
  }
  return out
}

const HVC1 = [0x68, 0x76, 0x63, 0x31], AV01 = [0x61, 0x76, 0x30, 0x31]
interface Spec { name: string; type: number; ts: number; body: Uint8Array; key?: boolean; config?: boolean }
/** Each kind of tag a live FLV may carry; the large ones span many chunks, and some times are past 2^24 ms. */
const MIXED: Spec[] = [
  { name: 'description', type: TAG_SCRIPT, ts: 0, body: Uint8Array.of(2, 0, 10, ...ascii('onMetaData'), 8, 0, 0, 0, 0, 0, 0, 9) },
  { name: 'AVC configuration', type: TAG_VIDEO, ts: 0, body: body([0x17, 0, 0, 0, 0, 1, 0x64, 0, 0x28], 48), config: true },
  { name: 'AAC configuration', type: TAG_AUDIO, ts: 0, body: Uint8Array.of(0xaf, 0, 0x12, 0x10), config: true },
  { name: 'AVC keyframe', type: TAG_VIDEO, ts: 2, body: body([0x17, 1, 0, 0, 0], 5000), key: true },
  { name: 'AAC frame', type: TAG_AUDIO, ts: 2, body: body([0xaf, 1], 210) },
  { name: 'AVC picture', type: TAG_VIDEO, ts: 42, body: body([0x27, 1, 0, 0, 0x50], 600) },
  // Only AAC has a configuration among sound formats: MP3 with a zero second byte is a frame.
  { name: 'MP3 frame', type: TAG_AUDIO, ts: 48, body: body([0x2f, 0], 120) },
  { name: 'HEVC configuration', type: TAG_VIDEO, ts: 80, body: body([0x1c, 0, 0, 0, 0, 1], 70), config: true },
  { name: 'HEVC keyframe', type: TAG_VIDEO, ts: 82, body: body([0x1c, 1, 0, 0, 0], 3000), key: true },
  { name: 'HEVC picture', type: TAG_VIDEO, ts: 122, body: body([0x2c, 1, 0, 0, 0x50], 500) },
  // Enhanced tags: packet type in the low nibble (0 a configuration, whatever the frame type), frame type in bits 4-6.
  { name: 'enhanced configuration', type: TAG_VIDEO, ts: 160, body: body([0x90, ...HVC1], 64), config: true },
  { name: 'enhanced configuration, frame type 2', type: TAG_VIDEO, ts: 160, body: body([0xa0, ...AV01], 32), config: true },
  { name: 'enhanced keyframe', type: TAG_VIDEO, ts: 162, body: body([0x91, ...HVC1, 0, 0, 0], 2500), key: true },
  { name: 'enhanced keyframe without composition time', type: TAG_VIDEO, ts: 202, body: body([0x93, ...AV01], 2000), key: true },
  { name: 'enhanced picture', type: TAG_VIDEO, ts: 242, body: body([0xa1, ...HVC1, 0, 0, 0], 400) },
  { name: 'enhanced picture without composition time', type: TAG_VIDEO, ts: 282, body: body([0xa3, ...HVC1], 300) },
  { name: 'description with the bytes of a keyframe', type: TAG_SCRIPT, ts: 290, body: body([0x17, 1, 0, 0, 0], 40) },
  // Fewer than two body bytes say nothing; two are enough.
  { name: 'empty picture', type: TAG_VIDEO, ts: 300, body: new Uint8Array(0) },
  { name: 'one-byte picture', type: TAG_VIDEO, ts: 300, body: Uint8Array.of(0x17) },
  { name: 'one-byte sound', type: TAG_AUDIO, ts: 300, body: Uint8Array.of(0xaf) },
  { name: 'two-byte configuration', type: TAG_VIDEO, ts: 320, body: Uint8Array.of(0x17, 0), config: true },
  { name: 'two-byte keyframe', type: TAG_VIDEO, ts: 320, body: Uint8Array.of(0x17, 1), key: true },
  { name: 'picture at 2^24 ms', type: TAG_VIDEO, ts: 2 ** 24, body: body([0x27, 1, 0, 0, 0x50], 300) },
  { name: 'sound past 2^24 ms', type: TAG_AUDIO, ts: 0x12345678, body: body([0xaf, 1], 150) },
  { name: 'keyframe at the last millisecond', type: TAG_VIDEO, ts: 0xffffffff, body: body([0x17, 1, 0, 0, 0], 4000), key: true },
]
const mixedBytes = (flags = 5): Uint8Array => concat([flvHeaderBytes(flags), ...MIXED.map(spec => flvTag(spec.type, spec.ts, spec.body))])

/** What reading MIXED must give: each tag's fields and bytes, where it lies in the stream, and that it is views of it. */
function wanted(): object[] {
  let at = 13
  return MIXED.map(spec => {
    const bytes = flvTag(spec.type, spec.ts, spec.body), from = at
    at += bytes.length
    return { name: spec.name, type: spec.type, ts: spec.ts, key: spec.key ?? false, config: spec.config ?? false, size: bytes.length, bytes: sha1(bytes), span: [from, at], views: true }
  })
}
function described(tags: readonly FlvTag[], source: Uint8Array): object[] {
  return tags.map((tag, i) => {
    const first = tag.parts[0], last = tag.parts[tag.parts.length - 1]
    // Views of the source, one after another: the reader copied nothing.
    const views = tag.parts.every((part, j) => part.buffer === source.buffer && (j === 0 || part.byteOffset === tag.parts[j - 1].byteOffset + tag.parts[j - 1].length))
    return { name: MIXED[i]?.name, type: tag.type, ts: tag.ts, key: tag.key, config: tag.config, size: tag.size, bytes: sha1(tagBytes(tag)),
      span: [first.byteOffset - source.byteOffset, last.byteOffset + last.length - source.byteOffset], views }
  })
}

test('a tag is a keyframe or a configuration by the two bytes after its header, as recorder/flv.ts reads them', () => {
  const bytes = mixedBytes()
  const want = MIXED.map(spec => ({ name: spec.name, key: spec.key ?? false, config: spec.config ?? false, media: spec.type !== TAG_SCRIPT && !spec.config }))
  for (const chunks of [[bytes], chunked(bytes, [1])]) {
    expect(read(chunks).map((tag, i) => ({ name: MIXED[i]?.name, key: tag.key, config: tag.config, media: isMedia(tag) }))).toEqual(want)
  }
})

test('the same bytes make the same tags however they are cut: each size from 1 to 97, all of them in turn, seeded random cuts', () => {
  const bytes = mixedBytes(), want = wanted()
  const cuts: [string, Uint8Array[]][] = [['whole', [bytes]], ['1 to 97 in turn', chunked(bytes)]]
  for (let size = 1; size <= 97; size++) cuts.push([`${size} bytes`, chunked(bytes, [size])])
  for (let seed = 1; seed <= 64; seed++) cuts.push([`seed ${seed}`, randomCuts(bytes, seed)])
  for (const [cut, chunks] of cuts) expect({ cut, tags: described(read(chunks), bytes) }).toEqual({ cut, tags: want })
})

test('the FLV header may come a byte at a time; a wrong one, or a tag of no known type, is an FlvError', () => {
  const bytes = concat([flvHeaderBytes(0xff), ...MIXED.slice(0, 4).map(spec => flvTag(spec.type, spec.ts, spec.body))])
  const tags: FlvTag[] = []
  const reader = new FlvTagReader(tag => tags.push(tag), () => 0)
  for (let at = 0; at < 12; at++) {
    reader.push(bytes.subarray(at, at + 1))
    expect(reader.flags).toBeUndefined()
  }
  // The header's last byte with the first bytes of a tag: the flags are in, without the reserved bits.
  reader.push(bytes.subarray(12, 20))
  expect(reader.flags).toBe(5)
  reader.push(bytes.subarray(20))
  expect(tags.map(tag => tag.type)).toEqual([TAG_SCRIPT, TAG_VIDEO, TAG_AUDIO, TAG_VIDEO])
  for (const flags of [1, 4, 5]) {
    expect(flvHeader(flags)).toEqual(flvHeaderBytes(flags))
    const own = new FlvTagReader(() => {}, () => 0)
    own.push(flvHeader(flags))
    expect(own.flags).toBe(flags)
  }
  // Not FLV, another version, another header length: an error once the header is complete, not before.
  for (const [at, value] of [[0, 0x47], [1, 0x4d], [2, 0x57], [3, 2], [5, 1], [8, 13]]) {
    const bad = flvHeaderBytes(5)
    bad[at] = value
    const other = new FlvTagReader(() => {}, () => 0)
    other.push(bad.subarray(0, 12))
    expect(() => other.push(bad.subarray(12))).toThrow(FlvError)
  }
  // A type other than sound, picture or description, its header whole in one chunk or split over two.
  for (const type of [0, 1, 7, 10, 17, 19, 31]) {
    const bad = concat([flvHeaderBytes(5), flvTag(TAG_VIDEO, 0, body([0x17, 0], 20)), flvTag(type, 40, body([1, 2], 20))])
    expect(() => read([bad])).toThrow(FlvError)
    const other = new FlvTagReader(() => {}, () => 0), second = 13 + 35
    other.push(bad.subarray(0, second + 10))
    expect(() => other.push(bad.subarray(second + 10))).toThrow(FlvError)
  }
})

test('a keyframe over hundreds of chunks is views of them, timed by the push that brought its last byte', () => {
  const key = flvTag(TAG_VIDEO, 2, body([0x17, 1, 0, 0, 0], 300_000))
  const after = [flvTag(TAG_AUDIO, 5, body([0xaf, 1], 200)), flvTag(TAG_VIDEO, 42, body([0x27, 1, 0, 0, 0], 600))]
  const bytes = concat([flvHeaderBytes(5), key, ...after])
  // Each chunk in a buffer of its own, as a connection hands them out.
  const chunks = chunked(bytes, [1400, 3, 4096, 1]).map(chunk => chunk.slice())
  const buffers = new Set<ArrayBufferLike>(chunks.map(chunk => chunk.buffer))
  const ends: number[] = []
  for (const chunk of chunks) ends.push((ends.at(-1) ?? 0) + chunk.length)
  // The clock moves 10 ms a push: a tag's time is that of the push holding its last byte.
  const pushTime = (at: number): number => 10 * (ends.findIndex(end => end > at) + 1)
  let clock = 0
  const tags: FlvTag[] = []
  const reader = new FlvTagReader(tag => tags.push(tag), () => clock)
  for (const chunk of chunks) { clock += 10; reader.push(chunk) }
  const [first] = tags
  expect(first).toMatchObject({ type: TAG_VIDEO, ts: 2, key: true, config: false, size: key.length })
  expect(first.parts.length).toBeGreaterThan(200)
  expect(first.parts.every(part => buffers.has(part.buffer))).toBe(true)
  expect(same(tagBytes(first), key)).toBe(true)
  expect(fingerprint(first)).toBe(sha1(key.subarray(11, key.length - 4), 'base64'))
  let end = 13
  expect(tags.map(tag => tag.at)).toEqual([key, ...after].map(tag => pushTime((end += tag.length) - 1)))
})

test('tagBytes and retimed are copies; a time past 2^24 ms has its high byte last', () => {
  const original = flvTag(TAG_VIDEO, 40, body([0x27, 1, 0, 0, 0], 100))
  const bytes = concat([flvHeaderBytes(1), original, original])
  const [whole] = read([bytes]), [, split] = read(chunked(bytes, [5]))
  expect([whole.parts.length, split.parts.length > 20]).toEqual([1, true])
  for (const tag of [whole, split]) {
    const copy = tagBytes(tag)
    expect(copy).toEqual(original)
    expect(copy.buffer).not.toBe(bytes.buffer)
  }
  for (const [ms, time] of [[0, [0, 0, 0, 0]], [0xabcdef, [0xab, 0xcd, 0xef, 0]], [2 ** 24, [0, 0, 0, 1]], [0x12345678, [0x34, 0x56, 0x78, 0x12]], [0xffffffff, [0xff, 0xff, 0xff, 0xff]]] as const) {
    const out = retimed(original, ms)
    expect([...out.subarray(4, 8)]).toEqual([...time])
    expect(concat([out.subarray(0, 4), out.subarray(8)])).toEqual(concat([original.subarray(0, 4), original.subarray(8)]))
    expect(read([concat([flvHeaderBytes(1), out])])[0].ts).toBe(ms)
  }
  expect(same(bytes, concat([flvHeaderBytes(1), original, original]))).toBe(true)
})

test('setTagTime writes the time where the tag lies, however its header is split', () => {
  // 121 bytes, prime to every chunk size below, so that one after another the tags fall at every offset into a chunk.
  const original = flvTag(TAG_VIDEO, 2, body([0x17, 1, 0, 0, 0], 106)), ms = 0x12345678
  expect(original.length).toBe(121)
  // Every way to cut the eight bytes through the end of the time, the rest in one more part.
  for (let cuts = 0; cuts < 1 << 7; cuts++) {
    const bytes = original.slice(), parts: Uint8Array[] = []
    let from = 0
    for (let at = 1; at <= 8; at++) if (at === 8 || cuts & (1 << (at - 1))) { parts.push(bytes.subarray(from, at)); from = at }
    parts.push(bytes.subarray(8))
    const tag: FlvTag = { type: TAG_VIDEO, ts: 2, key: true, config: false, parts, size: bytes.length, at: 0 }
    setTagTime(tag, ms + cuts)
    expect({ cuts, ts: tag.ts, written: same(bytes, retimed(original, ms + cuts)) }).toEqual({ cuts, ts: ms + cuts, written: true })
  }
  // As the reader leaves them: chunks of 1 to 7 bytes.
  for (let size = 1; size <= 7; size++) {
    const bytes = concat([flvHeaderBytes(1), ...Array.from({ length: 7 }, () => original)])
    const tags = read(chunked(bytes, [size]))
    tags.forEach((tag, i) => setTagTime(tag, ms + i))
    const want = concat([flvHeaderBytes(1), ...tags.map((_, i) => retimed(original, ms + i))])
    expect({ size, ts: tags.map(tag => tag.ts), written: same(bytes, want) }).toEqual({ size, ts: tags.map((_, i) => ms + i), written: true })
  }
})

test('fingerprint is the digest of the body alone: the same picture at any time and in any parts, worked out once', () => {
  const b = new Broadcast()
  const key = (index: number, ts: number): Uint8Array => b.tag({ kind: 'video', index, ms: index * b.frameMs, key: true }, ts)
  // Picture 0 as two connections send it, each on a clock of its own; picture 50 is another one.
  const bytes = concat([flvHeaderBytes(5), key(0, 2), key(0, 2 ** 24 + 7), key(50, 2002)])
  const whole = read([bytes]), pieces = read(chunked(bytes, [3, 11, 1, 4096]))
  expect(whole[0].fp).toBeUndefined()
  const prints = whole.map(fingerprint)
  expect([prints[1] === prints[0], prints[2] === prints[0]]).toEqual([true, false])
  expect(pieces.map(fingerprint)).toEqual(prints)
  expect(prints[0]).toBe(sha1(b.body({ kind: 'video', index: 0, ms: 0, key: true }), 'base64'))
  // The size after the body is no part of it.
  const trailer = key(0, 2)
  trailer[trailer.length - 1] ^= 0xff
  expect(fingerprint(read([concat([flvHeaderBytes(5), trailer])])[0])).toBe(prints[0])
  // Kept on the tag: asked again after its bytes changed, the answer is the one worked out before.
  const tag = pieces[2]
  expect(tag.fp).toBe(prints[2])
  for (const part of tag.parts) part.fill(0)
  expect(fingerprint(tag)).toBe(prints[2])
})

interface Heard extends TapListener { tags: FlvTag[]; ends: number }
function listener(): Heard {
  const heard: Heard = { tags: [], ends: 0, tag: tag => { heard.tags.push(tag) }, end: () => { heard.ends++ } }
  return heard
}
/** All the tap holds: a start from its oldest kept keyframe, let go at once. */
function kept(tap: LiveTap): FlvTag[] {
  const start = tap.subscribe(listener(), Infinity)
  start?.close()
  return start?.tags ?? []
}
/** Tags by the broadcast's numbers: K50 a keyframe, v51 another picture, a12 a sound frame; the rest by what they are. */
function labels(tags: readonly FlvTag[]): string[] {
  return readFrames(concat([flvHeaderBytes(), ...tags.map(tagBytes)])).tags.map(tag =>
    tag.script ? 'script' : tag.config ? (tag.type === TAG_VIDEO ? 'video config' : 'audio config') : `${tag.type === TAG_AUDIO ? 'a' : tag.key ? 'K' : 'v'}${tag.index}`)
}
const frameLabels = (frames: readonly Frame[]): string[] => frames.map(frame => `${frame.kind === 'audio' ? 'a' : frame.key ? 'K' : 'v'}${frame.index}`)
const picture = (b: Broadcast, index: number, ts: number): Uint8Array => b.tag({ kind: 'video', index, ms: index * b.frameMs, key: index % b.gop === 0 }, ts)
const sound = (b: Broadcast, index: number, ts: number): Uint8Array => b.tag({ kind: 'audio', index, ms: index * b.audioMs, key: false }, ts)
const opening = (b: Broadcast, variant = 0): Uint8Array[] => [b.script(0), b.videoConfig(0, variant), b.audioConfig(0)]
const NOTHING = { tags: 0, bytes: 0, keys: 0, listeners: 0 }

test('the tap keeps nothing before the first keyframe, then every tag from the newest keyframe TAP_LEAD_MS behind the newest picture on', () => {
  const b = new Broadcast(), ts = (ms: number): number => ms - 398
  const tap = new LiveTap(1, 10_000, 'avc', () => 0)
  expect(tap.flags).toBe(0)
  // A connection that began at picture 10, in the middle of a group.
  tap.push(concat([flvHeaderBytes(5), ...opening(b), ...b.frames(400, 2000).map(frame => b.tag(frame, ts(frame.ms)))]))
  expect({ flags: tap.flags, picture: tap.picture, held: tap.held, ready: tap.ready(0) }).toEqual({ flags: 5, picture: true, held: NOTHING, ready: false })
  expect(tap.subscribe(listener())).toBeUndefined()
  // From the first keyframe on, in chunks of a typical read: what is held is always what a start from the oldest kept keyframe gets.
  for (const chunk of chunked(concat(b.frames(2000, 9000 + 1e-6).map(frame => b.tag(frame, ts(frame.ms)))), [1400])) {
    tap.push(chunk)
    const tags = kept(tap)
    expect({ tags: tap.held.tags, bytes: tap.held.bytes }).toEqual({ tags: tags.length, bytes: sizeOf(tags) })
  }
  // Keyframes at 2, 4, 6 and 8 s, the newest picture at 9 s: the keyframe at 8 s is far enough back, and only its group is kept.
  const last = b.frames(8000, 9000 + 1e-6)
  expect(tap.held).toEqual({ tags: last.length, bytes: last.reduce((sum, frame) => sum + b.tag(frame, 0).length, 0), keys: 1, listeners: 0 })
  expect(labels(kept(tap))).toEqual(frameLabels(last))
  // Before that keyframe is that far back, the group before it is kept too (pictures through 8.96 s).
  const younger = new LiveTap(1, 10_000, 'avc', () => 0)
  younger.push(concat([flvHeaderBytes(5), ...opening(b), ...b.frames(2000, 8999).map(frame => b.tag(frame, ts(frame.ms)))]))
  expect({ keys: younger.held.keys, first: labels(kept(younger))[0] }).toEqual({ keys: 2, first: 'K150' })
})

test('with no picture of the room open nothing is kept, the tags only walked; keeping starts again at the next keyframe', () => {
  const b = new Broadcast(), c = b.connection(0)
  let wanted = false
  const tap = new LiveTap(1, 10_000, 'avc', () => 0, () => wanted)
  tap.push(c.upTo(5000))
  expect({ held: tap.held, start: tap.subscribe(listener()), flags: tap.flags }).toEqual({ held: NOTHING, start: undefined, flags: 5 })
  // A picture opens between keyframes: nothing until the next one (6 s), then from it on.
  wanted = true
  tap.push(c.upTo(5900))
  expect(tap.held.keys).toBe(0)
  tap.push(c.upTo(7500))
  expect(labels(kept(tap))[0]).toBe('K150')
  // Closed again: let go at the next keyframe (8 s), and nothing kept after it.
  wanted = false
  tap.push(c.upTo(8500))
  expect(tap.held).toEqual(NOTHING)
})

test('a start is the newest keyframe at least TAP_LEAD_MS behind the newest picture or sound, else the oldest kept', () => {
  const b = new Broadcast()
  const tap = new LiveTap(1, 10_000, undefined, () => 0)
  tap.push(concat([flvHeaderBytes(5), ...opening(b)]))
  const startAt = (leadMs?: number): number => {
    const start = tap.subscribe(listener(), leadMs)!
    start.close()
    return start.tags[0].ts
  }
  // One keyframe: the start, however near the edge.
  tap.push(concat(Array.from({ length: 10 }, (_, i) => picture(b, i, i * 40))))
  expect(startAt()).toBe(0)
  // Keyframes at 0 and 2000 ms, pictures through 2760: the second is too near the edge.
  tap.push(concat(Array.from({ length: 60 }, (_, i) => picture(b, 10 + i, (10 + i) * 40))))
  expect(startAt()).toBe(0)
  // A lead of the caller's own: none; just met by the first keyframe; more than any has, which leaves the oldest kept.
  expect([startAt(0), startAt(2760), startAt(60_000)]).toEqual([2000, 0, 0])
  // A configuration's time is not the edge.
  tap.push(b.videoConfig(9000))
  expect(startAt()).toBe(0)
  // Sound moves the edge as well: the second keyframe 1 ms short of the lead, at it (from then on the keyframe before it
  // is not kept), and 1 ms past it.
  tap.push(sound(b, 0, 2000 + TAP_LEAD_MS - 1))
  expect(startAt()).toBe(0)
  tap.push(sound(b, 1, 2000 + TAP_LEAD_MS))
  expect(startAt()).toBe(2000)
  expect(startAt(60_000)).toBe(2000)
  tap.push(sound(b, 2, 2000 + TAP_LEAD_MS + 1))
  expect(startAt()).toBe(2000)
  expect(tap.held.listeners).toBe(0)
})

test('a start opens with the description and configurations in force at its keyframe, at its time', () => {
  // Past 2^24 ms, so the opening's times need their high byte as well.
  const b = new Broadcast(), base = 2 ** 24
  const tags = (from: number, to: number): Uint8Array[] => b.frames(from, to).map(frame => b.tag(frame, base + frame.ms))
  const at = (bytes: Uint8Array[], ms: number): Uint8Array[] => bytes.map(tag => retimed(tag, base + ms))
  const tap = new LiveTap(1, 10_000, undefined, () => 0)
  tap.push(concat([flvHeaderBytes(5), ...opening(b), ...tags(0, 2100)]))
  // The picture's configuration changes just before the keyframe at 4 s.
  tap.push(concat([...tags(2100, 3990), b.videoConfig(0, 1), ...tags(3990, 4100)]))

  const before = tap.subscribe(listener(), 1000)!
  expect(before.tags[0].ts).toBe(base + 2000)
  expect(before.opening).toEqual(at(opening(b), 2000))
  // The new configuration comes in its place, just before the keyframe that needs it.
  const names = labels(before.tags)
  expect(names.filter(name => name.endsWith('config'))).toEqual(['video config'])
  expect(names[names.indexOf('K100') - 1]).toBe('video config')

  const after = tap.subscribe(listener(), 0)!
  expect(after.tags[0].ts).toBe(base + 4000)
  expect(after.opening).toEqual(at(opening(b, 1), 4000))
  // Copies: one start's opening changed is no other's.
  after.opening[1][20] ^= 0xff
  const again = tap.subscribe(listener(), 0)!
  expect(again.opening).toEqual(at(opening(b, 1), 4000))
  for (const start of [before, after, again]) start.close()
  expect(tap.held.listeners).toBe(0)

  // A stream without a description opens with its configurations alone.
  const bare = new LiveTap(1, 10_000, undefined, () => 0)
  bare.push(concat([flvHeaderBytes(5), b.videoConfig(0), b.audioConfig(0), picture(b, 0, 2)]))
  expect(bare.subscribe(listener())!.opening).toEqual([retimed(b.videoConfig(0), 2), retimed(b.audioConfig(0), 2)])
})

test('tags after a start reach its listener in order; a listener that throws is dropped and told; close() stops them', () => {
  const b = new Broadcast(), c = b.connection(30_000)
  const tap = new LiveTap(1, 10_000, undefined, () => 0)
  for (const chunk of chunked(c.upTo(34_000), [1400])) tap.push(chunk)
  const good = listener()
  const start = tap.subscribe(good)!
  const taken = start.tags.length
  for (const chunk of chunked(c.upTo(36_000), [977])) tap.push(chunk)
  // From the keyframe at 32 s (the one at 34 s is too near the edge), each tag once and in order.
  expect(labels([...start.tags, ...good.tags])).toEqual(frameLabels(b.frames(32_000, 36_000 + 1e-6)))
  expect(start.tags.length).toBe(taken)

  const calls: string[] = []
  tap.subscribe({ tag: () => { calls.push('tag'); throw new Error('player gone') }, end: () => { calls.push('end'); throw new Error('already closed') } })
  const heard = good.tags.length, more = b.frames(36_000 + 1e-6, 36_100 + 1e-6).length
  tap.push(c.upTo(36_100))
  // Dropped at its first tag and told once; the other listener still gets that tag and the rest.
  expect({ calls, listeners: tap.held.listeners, more: good.tags.length - heard }).toEqual({ calls: ['tag', 'end'], listeners: 1, more })

  start.close()
  tap.push(c.upTo(37_000))
  tap.end()
  // Closed: nothing more, not even the end.
  expect({ listeners: tap.held.listeners, more: good.tags.length - heard, ends: good.ends, calls }).toEqual({ listeners: 0, more, ends: 0, calls: ['tag', 'end'] })
})

test('end() tells each listener once and lets go of what was kept; nothing starts or arrives after it', () => {
  const b = new Broadcast(), c = b.connection(0)
  const tap = new LiveTap(1, 10_000, undefined, () => 0)
  tap.push(c.upTo(5000))
  const first = listener(), second = listener()
  // A listener whose end() throws does not keep the others from being told.
  tap.subscribe({ tag: first.tag, end: () => { first.end(); throw new Error('already closed') } })
  const start = tap.subscribe(second)!
  tap.end()
  tap.end()
  expect({ first: first.ends, second: second.ends, ended: tap.ended, held: tap.held }).toEqual({ first: 1, second: 1, ended: true, held: NOTHING })
  expect(tap.subscribe(listener())).toBeUndefined()
  expect(tap.ready(tap.lastAt)).toBe(false)
  tap.push(c.upTo(8000))
  expect({ tags: second.tags.length, held: tap.held }).toEqual({ tags: 0, held: NOTHING })
  start.close()
})

/** Views of these buffers reachable from `root` through properties, arrays, sets and maps (not through closures). */
function viewsInto(root: unknown, buffers: ReadonlySet<ArrayBufferLike>): number {
  const seen = new Set<object>()
  let found = 0
  const walk = (value: unknown): void => {
    if (value === null || typeof value !== 'object' || seen.has(value)) return
    seen.add(value)
    if (ArrayBuffer.isView(value)) { if (buffers.has(value.buffer)) found++; return }
    if (value instanceof Map) for (const [key, item] of value) { walk(key); walk(item) }
    else if (value instanceof Set) for (const item of value) walk(item)
    else for (const key of Reflect.ownKeys(value)) walk((value as Record<PropertyKey, unknown>)[key])
  }
  walk(root)
  return found
}

test('after end() the tap keeps no view of a chunk the recorder pushed, a tag half read included', () => {
  const b = new Broadcast({ keyBytes: 200_000 }), c = b.connection(0)
  const tap = new LiveTap(1, 10_000, undefined, () => 0)
  const buffers = new Set<ArrayBufferLike>()
  const push = (bytes: Uint8Array): void => {
    for (const piece of chunked(bytes, [16_384])) {
      const chunk = piece.slice()
      buffers.add(chunk.buffer)
      tap.push(chunk)
    }
  }
  push(c.upTo(4100))
  // The connection breaks halfway through the keyframe at 6 s, the last tag up to then.
  const rest = c.upTo(6000)
  push(rest.subarray(0, rest.length - 100_000))
  expect(viewsInto(tap, buffers)).toBeGreaterThan(0)
  tap.end()
  // An ended tap stays referenced while a player started from it plays on (the stitch and its connect keep it).
  expect(viewsInto(tap, buffers)).toBe(0)
})

test('bytes that are not FLV end the tap at once: its listeners are told and nothing starts from it', () => {
  const b = new Broadcast(), c = b.connection(0)
  const tap = new LiveTap(1, 10_000, undefined, () => 0)
  tap.push(c.upTo(3000))
  const heard = listener()
  tap.subscribe(heard)
  tap.push(flvTag(7, 3040, body([1, 2, 3], 30)))
  expect({ ended: tap.ended, ends: heard.ends, held: tap.held, ready: tap.ready(0) }).toEqual({ ended: true, ends: 1, held: NOTHING, ready: false })
  // An answer that is not FLV at all ends it before anything is kept.
  const page = new LiveTap(1, 10_000, undefined, () => 0)
  page.push(ascii('<!DOCTYPE html><html>'))
  expect({ ended: page.ended, held: page.held }).toEqual({ ended: true, held: NOTHING })
})

test('ready: a keyframe kept and a tag finished within TAP_FRESH_MS on the tap clock, until the end', () => {
  const b = new Broadcast(), clock = { now: 5000 }
  const tap = new LiveTap(1, 10_000, undefined, () => clock.now)
  expect(tap.ready(clock.now)).toBe(false)
  tap.push(concat([flvHeaderBytes(5), b.videoConfig(0), b.audioConfig(0), picture(b, 49, 2)]))
  // Fresh, but no keyframe to start from.
  expect({ lastAt: tap.lastAt, ready: tap.ready(5000) }).toEqual({ lastAt: 5000, ready: false })
  clock.now = 6000
  tap.push(picture(b, 50, 42))
  expect([tap.ready(6000), tap.ready(6000 + TAP_FRESH_MS - 1), tap.ready(6000 + TAP_FRESH_MS)]).toEqual([true, true, false])
  // Sound keeps it fresh as well.
  clock.now = 7400
  tap.push(sound(b, 0, 50))
  expect(tap.ready(7400 + TAP_FRESH_MS - 1)).toBe(true)
  expect(tap.ready(6000 + TAP_FRESH_MS - 1, true)).toBe(true)
  expect(tap.ready(6000 + TAP_FRESH_MS, true)).toBe(false)
  // Part of a tag is nothing new yet: the time is that of the newest finished tag.
  const next = picture(b, 51, 82)
  clock.now = 9000
  tap.push(next.subarray(0, 20))
  expect(tap.lastAt).toBe(7400)
  clock.now = 9100
  tap.push(next.subarray(20))
  expect(tap.lastAt).toBe(9100)
  expect(tap.ready(9100, true)).toBe(true)
  tap.end()
  expect(tap.ready(9100)).toBe(false)
})

test('the stream clock going back over 1 s or forward over 10 s starts the tap over from the next keyframe', () => {
  const b = new Broadcast({ audioMs: 0 })
  /** Keyframes at 0 and 2000 ms, pictures through 3000 ms. */
  const running = (): LiveTap => {
    const tap = new LiveTap(1, 10_000, undefined, () => 0)
    tap.push(concat([flvHeaderBytes(1), b.script(0), b.videoConfig(0), ...Array.from({ length: 76 }, (_, i) => picture(b, i, i * 40))]))
    return tap
  }
  // Just within the bounds: the same stream, kept from the keyframe at 2 s (1 s behind the newest picture).
  for (const ts of [3000 - 1000, 3000 + 10_000]) {
    const tap = running()
    tap.push(picture(b, 76, ts))
    expect({ ts, held: tap.held }).toMatchObject({ ts, held: { keys: 1, tags: 27 } })
  }
  // Descriptions and configurations carry no time of the stream's: at 0 mid-stream they are no jump.
  const configured = running()
  configured.push(concat([b.script(0), b.videoConfig(0, 1)]))
  expect(configured.held).toMatchObject({ keys: 1, tags: 28 })
  // Past them: nothing until the next keyframe, which starts the tap over on the new clock.
  for (const ts of [3000 - 1001, 3000 + 10_001]) {
    const tap = running()
    tap.push(picture(b, 76, ts))
    expect({ ts, held: tap.held, start: tap.subscribe(listener()), ready: tap.ready(0) }).toEqual({ ts, held: NOTHING, start: undefined, ready: false })
    tap.push(picture(b, 77, ts + 40))
    expect(tap.held.tags).toBe(0)
    tap.push(concat([picture(b, 100, ts + 80), picture(b, 101, ts + 120)]))
    const start = tap.subscribe(listener())!
    expect({ ts, tags: labels(start.tags), opening: start.opening }).toEqual({ ts, tags: ['K100', 'v101'], opening: [retimed(b.script(0), ts + 80), retimed(b.videoConfig(0), ts + 80)] })
    start.close()
  }
  // A keyframe that jumps is the new start itself.
  const jumped = running()
  jumped.push(picture(b, 100, 5))
  expect(labels(kept(jumped))).toEqual(['K100'])
})

test('past 16 MB only the newest keyframe group is kept, and a group over it alone is let go until the next keyframe', () => {
  const CAP = 16 << 20 // TAP_BYTES in live-tap.ts
  const LEAD = TAP_LEAD_MS
  // Pictures of about 1 MB, 40 ms apart: groups of 10 (keyframes 0.4 s apart, so up to four are kept to have one 1 s back)
  // go over the cap before the third ends; a group of 20 is over it alone, like a stream that stops sending keyframes.
  for (const [gop, pictures] of [[10, 30], [20, 41]]) {
    const b = new Broadcast({ gop, audioMs: 0, keyBytes: 1_000_000, frameBytes: 1_000_000 })
    const tap = new LiveTap(1, 10_000, undefined, () => 0)
    tap.push(concat([flvHeaderBytes(1), b.script(0), b.videoConfig(0)]))
    const sizes: number[] = [], times: number[] = []
    let keys: number[] = []
    const from = (index: number): number => sizes.slice(index).reduce((sum, size) => sum + size, 0)
    for (const frame of b.frames(0, pictures * b.frameMs)) {
      const bytes = b.tag(frame, frame.ms + 2)
      for (const chunk of chunked(bytes, [1 << 16])) tap.push(chunk)
      sizes.push(bytes.length); times.push(frame.ms)
      // The model: past the cap, from the newest keyframe, or nothing at all while the newest is the only one; within it,
      // from the newest keyframe at least LEAD behind the newest picture.
      if (frame.key) keys.push(sizes.length - 1)
      if (keys.length && from(keys[0]) > CAP) keys = keys.length > 1 ? keys.slice(-1) : []
      else for (let i = keys.length - 1; i > 0; i--) if (frame.ms - times[keys[i]] >= LEAD) { keys = keys.slice(i); break }
      const tags = kept(tap)
      expect({ gop, picture: frame.index, keys: tap.held.keys, first: labels(tags.slice(0, 1))[0], tags: tags.length, held: tap.held.bytes, sum: sizeOf(tags) })
        .toEqual({ gop, picture: frame.index, keys: keys.length, first: keys.length ? `K${keys[0]}` : undefined, tags: keys.length ? sizes.length - keys[0] : 0, held: keys.length ? from(keys[0]) : 0, sum: keys.length ? from(keys[0]) : 0 })
    }
  }
})

/** Reads a stream as it comes, keeping each chunk. */
function collect(stream: ReadableStream<Uint8Array>): { chunks: Uint8Array[]; cancel: () => Promise<void> } {
  const reader = stream.getReader(), chunks: Uint8Array[] = []
  void (async () => { for (;;) { const next = await reader.read(); if (next.done) return; chunks.push(next.value) } })().catch(() => {})
  return { chunks, cancel: () => reader.cancel() }
}
const settle = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0))

test('neither the reader, the tap nor a start from it writes into a chunk the recorder pushed', async () => {
  // Times cross 2^24 ms on the way, so all four bytes of a tag's time are in play.
  const b = new Broadcast(), c = b.connection(60_000, { firstTs: 2 ** 24 - 3000 })
  const tap = new LiveTap(1, 10_000, 'avc', () => 0)
  // As in captureFlv: each chunk goes to the tap and then to the file's remuxer, which keeps views of it.
  const remux = new FlvRemuxer({ write: () => {}, tag: () => {} })
  const pushed: Uint8Array[] = [], copies: Uint8Array[] = []
  const push = (bytes: Uint8Array, sizes?: number[]): void => {
    for (const piece of chunked(bytes, sizes)) {
      // A buffer of its own, as a connection hands them out.
      const chunk = piece.slice()
      pushed.push(chunk); copies.push(chunk.slice())
      tap.push(chunk); remux.push(chunk)
    }
  }
  push(c.upTo(65_000))
  const mine = listener()
  const start = tap.subscribe(mine)!
  for (const tag of start.tags) fingerprint(tag)
  let released = 0
  // An own connection that never comes: the player stays on the tap's tags.
  const response = stitchLive({ tap, connect: () => new Promise(() => {}), stop: new AbortController().signal, release: () => { released++ } })!
  const out = collect(response)
  await settle()
  push(c.upTo(70_000), [1400, 3, 977])
  await settle()
  // The player got the start and what followed, one chunk a turn, each a copy of its own.
  const buffers = new Set(pushed.map(chunk => chunk.buffer))
  expect({ chunks: out.chunks.length, shared: out.chunks.some(chunk => buffers.has(chunk.buffer)) }).toEqual({ chunks: 2, shared: false })
  expect(same(concat(out.chunks), concat([flvHeader(start.flags), ...start.opening, ...start.tags.map(tagBytes), ...mine.tags.map(tagBytes)]))).toBe(true)
  expect({ key: start.tags[0].key, opening: start.opening.length, live: mine.tags.length > 100 }).toEqual({ key: true, opening: 3, live: true })
  await out.cancel()
  expect({ released, listeners: tap.held.listeners }).toEqual({ released: 1, listeners: 1 })
  start.close()
  expect(pushed.flatMap((chunk, i) => same(chunk, copies[i]) ? [] : [i])).toEqual([])
})

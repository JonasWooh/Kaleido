import { expect, test } from 'bun:test'
import { fragmentPicture, initVideo, MAX_FRAME, MAX_METADATA } from '../src/main/recorder/preview'
import { transportPicture } from '../src/main/recorder/ts-preview'
import { ShiftPart, ShiftTape, shiftFrame } from '../src/main/recorder/shift'

const bytes = (...values: number[]) => Uint8Array.from(values)
const join = (...parts: Uint8Array[]) => new Uint8Array(Buffer.concat(parts))
const words = (...values: number[]) => {
  const out = Buffer.alloc(4 * values.length)
  values.forEach((value, i) => out.writeUInt32BE(value, i * 4))
  return out
}
const box = (type: string, ...payload: Uint8Array[]) => {
  const body = join(...payload)
  return join(words(body.length + 8), Buffer.from(type), body)
}
const avc = bytes(1, 0x64, 0, 31, 0xff)
const sample = bytes(0, 0, 0, 2, 0x65, 8)
function init(entry = 'avc1', config = box('avcC', avc), defaults = words(1, 0, sample.length, 0x02000000)) {
  const track = box('trak', box('tkhd', words(0x1000000, 0, 0, 0, 0, 42)), box('mdia',
    box('hdlr', words(0, 0), Buffer.from('vide')), box('minf', box('stbl',
      box('stsd', words(0, 1), box(entry, new Uint8Array(78), config))))))
  return box('moov', track, box('mvex', box('trex', words(0, 42), defaults)))
}

const audio = box('traf', box('tfhd', words(0x20000, 2)))
function fragment({ tf = words(0x20000, 42), tr = 1, fields = bytes(), count = 1, extra = 0, pad = 0, data = sample } = {}) {
  const build = (offset: number) => box('moof', audio, box('traf', box('tfhd', tf),
    box('free', new Uint8Array(pad)), box('trun', words(tr, count, offset), fields)))
  const header = build(0).length + 16
  return join(build(header + extra), words(1), Buffer.from('mdat'), words(0, data.length + 16), data)
}
const read = (source: Uint8Array) => async (at: number, size: number) => source.slice(at, at + size)
const preview = (body: Uint8Array, config = init()) => fragmentPicture(initVideo(config)!, body.length, read(body))

test('HLS preview uses the video track, trex, tfhd and per-sample overrides, including large boxes', async () => {
  expect(initVideo(init('hvc1', box('hvcC', bytes(1, 1, 0x60, 0, 0, 0, 0x90, 0, 0, 0, 0, 0, 93))))?.codec).toBe('hvc1.1.6.L93.90')
  expect(initVideo(init('av01', box('av1C', bytes(0x81, 5, 0x40, 0))))?.codec).toBe('av01.0.05M.10')
  const picture = { codec: 'avc1.64001f', description: avc, data: sample }
  expect(await preview(fragment())).toEqual(picture)
  const config = init('avc3', box('avcC', avc), words(2, 0, 0, 0x10000))
  const tf = words(0x2003a, 42, 1, 90, sample.length, 0x1010000)
  expect(await preview(fragment({ tf, tr: 5, fields: words(0x2000000), pad: 16384 }), config)).toEqual(picture)
  expect(await preview(fragment({ tf, tr: 0x01000f01, fields: words(90, sample.length, 0x2000000, 0) }), config)).toEqual(picture)
})

test('HLS preview bounds reads to a committed sample even across partial reads and a large audio fragment', async () => {
  const headers = init(), sound = join(box('moof', audio), box('mdat', new Uint8Array(2 << 20)))
  const media = join(box('styp'), sound, fragment()), file = join(headers, media), disk = { written: file.length }
  const tape = new ShiftTape(), part = new ShiftPart('first', 0, 1, disk)
  part.kind = 'fmp4'; part.init = headers.length
  part.segment(part.init, media.length, 0, 1000, true)
  part.segment(file.length, 2048, 1000, 1000, false)
  part.segment(file.length + 2048, 2048, 2000, 1000, true)
  tape.join()(part)
  let readBytes = 0, closed = 0
  const open = async () => ({
    read: async (buffer: Uint8Array, offset: number, length: number, position: number) => {
      const data = file.subarray(position, position + Math.min(length, 113))
      buffer.set(data, offset); readBytes += data.length
      return { buffer, bytesRead: data.length }
    },
    close: async () => { closed++ },
  })
  expect(await shiftFrame(tape.source(), 1250, { open: open as never })).toMatchObject({ ms: 0, until: 2000, data: sample })
  expect(readBytes).toBeLessThan(10000)
  disk.written--
  const before = readBytes
  expect(await shiftFrame(tape.source(), 0, { open: open as never })).toBeUndefined()
  expect(readBytes).toBe(before)
  disk.written = file.length + 4096
  expect(await shiftFrame(tape.source(), 2400, { open: open as never })).toBeUndefined()
  expect(closed).toBe(3)
  part.init = MAX_METADATA + 1
  expect(tape.pieces()[0].preview).toBe(false)
})

test('HLS preview rejects dependent, encrypted, inconsistent and out-of-range fragments', async () => {
  for (const config of [init('encv'), init('avc1', box('free')), init('avc1', box('avcC', bytes(1))), init().slice(0, -1)]) {
    expect(initVideo(config)).toBeUndefined()
  }
  const media = fragment()
  for (const bad of [
    media.slice(0, -1), words(1, 1, 0xffffffff, 0xffffffff), fragment({ extra: 1 }), fragment({ extra: -1 }),
    fragment({ tf: words(0, 42) }), fragment({ tf: words(0x20001, 42, 0, 0) }), fragment({ tf: words(0x20010, 42) }),
    fragment({ count: 0 }), fragment({ tr: 0 }), fragment({ tr: 0x201, fields: words(MAX_FRAME + 1) }),
    fragment({ tr: 5, fields: words(0x01000000) }), fragment({ tr: 0x401, fields: words(0x10000) }),
    fragment({ tr: 0x201, count: 0xffffffff, fields: words(6) }), fragment({ pad: MAX_METADATA }),
  ]) expect(await preview(bad)).toBeUndefined()
})

// PAT and PMT for one HLS program with AVC and AAC, as emitted by FFmpeg.
// Use adaptation fields to split the tables and the access unit at chosen bytes.
function packet(pid: number, payload: Uint8Array, first = true, counter = 0): Uint8Array {
  const out = new Uint8Array(188).fill(255)
  out.set([0x47, (pid >>> 8) | (first ? 0x40 : 0), pid & 255, 0x30 | counter, 183 - payload.length, 0])
  out.set(payload, 188 - payload.length)
  return out
}
const pat = packet(0, Buffer.from('0000b00d0001c100000001f0002ab104b2', 'hex'))
const map = Buffer.from('0002b0170001c10000e100f0001be100f0000fe101f0002f44b99b', 'hex')
const tables = join(pat, packet(4096, map.subarray(0, 11)), packet(4096, map.subarray(11), false, 1))
const head = bytes(0, 0, 1, 0xe0, 0, 0, 0x80, 0x80, 5, 0x21, 0, 1, 0, 1)
const sps = bytes(0, 0, 0, 1, 0x67, 100, 0, 31), pps = bytes(0, 0, 1, 0x68, 1), idr = bytes(0, 0, 1, 0x65, 9)
const ts = (body: Uint8Array) => transportPicture(body.length, read(body))

test('TS preview keeps all IDR slices in Annex B across packets, pages and a counter wrap', async () => {
  const first = join(sps, pps, idr, new Uint8Array(53000).fill(2), idr)
  const pes = join(head, first), packets: Uint8Array[] = []
  for (let i = 0; i * 180 < pes.length; i++) packets.push(packet(256, pes.subarray(i * 180, (i + 1) * 180), i === 0, i & 15))
  const next = packet(256, join(head, bytes(0, 0, 1, 0x41)), true, packets.length & 15)
  const media = join(tables, ...packets, packet(257, head), next)
  expect(await ts(media)).toEqual({ codec: 'avc1.64001f', data: first })
  expect(await ts(join(tables, packet(256, join(head, sps, pps, idr, bytes(0, 0, 0, 1, 9, 0)))))).toEqual({
    codec: 'avc1.64001f', data: join(sps, pps, idr),
  })
})

test('TS preview requires a complete, independent picture and integral packets', async () => {
  const video = packet(256, join(head, sps, pps, idr))
  const bad = video.slice()
  bad[1] |= 0x80
  for (const media of [
    video, join(pat, video), join(tables, video.subarray(1)), join(tables, bad), join(tables, packet(256, idr, false)),
    join(tables, packet(256, join(head, sps, pps, bytes(0, 0, 1, 0x41, 9)))),
    join(tables, packet(256, join(head, pps, idr))), join(tables, packet(256, join(head, sps, idr))),
    join(tables, video, packet(256, idr, false, 2)), join(tables, packet(256, join(head, sps, pps, idr.subarray(0, 4)))),
  ]) expect(await ts(media)).toBeUndefined()
})

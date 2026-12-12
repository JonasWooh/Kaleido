import { expect, test } from 'bun:test'
import { flvHasPicture, withFlvPrefix } from '../src/main/stream-readiness'

const flv = () => new Uint8Array([70, 76, 86, 1, 5, 0, 0, 0, 9, 0, 0, 0, 0, 8, 9, 10])
const signal = () => new AbortController().signal

test('fragmented FLV prefixes and accompanying payload are replayed byte for byte', async () => {
  const bytes = flv()
  const response = new Response(new ReadableStream({ start(c) { for (const byte of bytes) c.enqueue(new Uint8Array([byte])); c.close() } }))
  const ready = await withFlvPrefix(response, signal())
  expect(new Uint8Array(await ready.arrayBuffer())).toEqual(bytes)
})

test('extended FLV headers and single-track flags remain valid', async () => {
  for (const flags of [1, 4, 5]) {
    const bytes = new Uint8Array([70, 76, 86, 1, flags, 0, 0, 0, 12, 100, 101, 102, 0, 0, 0, 0, 8, 9])
    const response = new Response(new ReadableStream({ start(c) { c.enqueue(bytes.slice(0, 10)); c.enqueue(bytes.slice(10)); c.close() } }))
    expect(new Uint8Array(await (await withFlvPrefix(response, signal())).arrayBuffer())).toEqual(bytes)
  }
})

test('malformed FLV versions, flags, offsets and initial tag sizes are rejected', async () => {
  for (const [offset, value] of [[0, 0], [3, 2], [4, 0], [4, 8], [8, 8], [5, 1], [12, 1]]) {
    const bytes = flv(); bytes[offset] = value
    await expect(withFlvPrefix(new Response(bytes), signal())).rejects.toThrow('Invalid')
  }
  await expect(withFlvPrefix(new Response(flv().slice(0, 12)), signal())).rejects.toThrow('Truncated')
})

test('cancelling a ready response still cancels its original body', async () => {
  let cancelled = false
  const response = new Response(new ReadableStream({ start(c) { c.enqueue(flv()) }, cancel() { cancelled = true } }))
  await (await withFlvPrefix(response, signal())).body!.cancel()
  expect(cancelled).toBe(true)
})

/** An FLV tag with its trailing PreviousTagSize: 8 sound, 9 picture, 18 script. */
const tag = (type: number, size: number) => { const bytes = new Uint8Array(11 + size + 4); bytes[0] = type; bytes[1] = size >> 16; bytes[2] = (size >> 8) & 255; bytes[3] = size & 255; return bytes }
const start = (flags: number) => new Uint8Array([70, 76, 86, 1, flags, 0, 0, 0, 9, 0, 0, 0, 0])
const join = (...parts: Uint8Array[]) => { const all = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0)); let at = 0; for (const part of parts) { all.set(part, at); at += part.length }; return all }

test('a stream with a picture is not held back: its first video tag settles it, and a caller that does not ask is not held at all', async () => {
  // The streams stay open and send nothing more: a wait for more bytes would show as a wait here.
  const pictured = new Response(new ReadableStream({ start(c) { c.enqueue(join(start(5), tag(18, 300), tag(9, 46), tag(8, 7))) } }))
  let began = performance.now()
  const ready = await withFlvPrefix(pictured, signal(), true)
  expect(performance.now() - began).toBeLessThan(500)
  expect(flvHasPicture(ready)).toBe(true)
  expect(flvHasPicture(new Response('other'))).toBeUndefined()
  await ready.body!.cancel()
  // 仅听声音 does not ask: sound alone passes at once, and nothing is said about it.
  const sound = new Response(new ReadableStream({ start(c) { c.enqueue(join(start(4), tag(8, 20))) } }))
  began = performance.now()
  const unasked = await withFlvPrefix(sound, signal())
  expect(performance.now() - began).toBeLessThan(500)
  expect(flvHasPicture(unasked)).toBeUndefined()
  await unasked.body!.cancel()
})

test('a header that announces a picture is not believed against 64 KB of sound and nothing else', async () => {
  const bytes = join(start(5), tag(18, 600), tag(8, 7), ...Array.from({ length: 200 }, () => tag(8, 420)))
  const ready = await withFlvPrefix(new Response(bytes), signal(), true)
  expect(flvHasPicture(ready)).toBe(false)
  expect(new Uint8Array(await ready.arrayBuffer())).toEqual(bytes)
})

test('a header that announces a picture is believed when the time runs out first: the picture is taken to be on its way', async () => {
  const first = join(start(5), tag(18, 300), tag(8, 7)), later = join(tag(9, 46), tag(8, 400))
  let send!: (bytes: Uint8Array) => void, close!: () => void
  const response = new Response(new ReadableStream({ start(c) { c.enqueue(first); send = bytes => c.enqueue(bytes); close = () => c.close() } }))
  const began = performance.now()
  const ready = await withFlvPrefix(response, signal(), true)
  expect(performance.now() - began).toBeGreaterThan(1200)
  expect(flvHasPicture(ready)).toBe(true)
  send(later); close()
  expect(new Uint8Array(await ready.arrayBuffer())).toEqual(join(first, later))
  // …and so is one that ends before anything can be told.
  const short = join(start(5), tag(8, 7))
  const ended = await withFlvPrefix(new Response(short), signal(), true)
  expect(flvHasPicture(ended)).toBe(true)
  expect(new Uint8Array(await ended.arrayBuffer())).toEqual(short)
})

test('sound alone (room 24904525, 2026-12-08): no video flag and no video tag means no picture, every byte still replayed', async () => {
  // As that room sends it: a script tag, the sound configuration, then nothing but sound.
  const bytes = join(start(4), tag(18, 600), tag(8, 7), ...Array.from({ length: 200 }, () => tag(8, 420)))
  const pieces = Array.from({ length: Math.ceil(bytes.length / 7000) }, (_, index) => bytes.slice(index * 7000, index * 7000 + 7000))
  const ready = await withFlvPrefix(new Response(new ReadableStream({ start(c) { for (const piece of pieces) c.enqueue(piece); c.close() } })), signal(), true)
  expect(flvHasPicture(ready)).toBe(false)
  expect(new Uint8Array(await ready.arrayBuffer())).toEqual(bytes)
})

test('a header that forgot its video flag is not believed once a video tag turns up', async () => {
  const bytes = join(start(4), tag(18, 300), tag(8, 7), tag(9, 46), tag(8, 400))
  const ready = await withFlvPrefix(new Response(bytes), signal(), true)
  expect(flvHasPicture(ready)).toBe(true)
  expect(new Uint8Array(await ready.arrayBuffer())).toEqual(bytes)
})

test('what follows the header is not tags: nothing is concluded and the stream passes as before', async () => {
  const bytes = join(start(4), new Uint8Array([3, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]))
  const ready = await withFlvPrefix(new Response(bytes), signal(), true)
  expect(flvHasPicture(ready)).toBe(true)
  expect(new Uint8Array(await ready.arrayBuffer())).toEqual(bytes)
})

test('a sound-only stream that trickles is settled by the time limit, and the read left waiting is not lost', async () => {
  const first = join(start(4), tag(8, 7), tag(8, 400)), later = tag(8, 400)
  let send!: (bytes: Uint8Array) => void, close!: () => void
  const response = new Response(new ReadableStream({ start(c) { c.enqueue(first); send = bytes => c.enqueue(bytes); close = () => c.close() } }))
  const began = performance.now()
  const ready = await withFlvPrefix(response, signal(), true)
  expect(performance.now() - began).toBeGreaterThan(1200)
  expect(performance.now() - began).toBeLessThan(2500)
  expect(flvHasPicture(ready)).toBe(false)
  send(later); close()
  expect(new Uint8Array(await ready.arrayBuffer())).toEqual(join(first, later))
})

test('stopping while a sound-only stream is being looked at rejects and cancels the body', async () => {
  let cancelled = false
  const abort = new AbortController()
  const response = new Response(new ReadableStream({ start(c) { c.enqueue(join(start(4), tag(8, 7))) }, cancel() { cancelled = true } }))
  const pending = withFlvPrefix(response, abort.signal, true)
  await Bun.sleep(20); abort.abort()
  await expect(pending).rejects.toBeDefined()
  expect(cancelled).toBe(true)
})
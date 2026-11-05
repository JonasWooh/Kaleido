import { expect, test } from 'bun:test'
import { withFlvPrefix } from '../src/main/stream-readiness'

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

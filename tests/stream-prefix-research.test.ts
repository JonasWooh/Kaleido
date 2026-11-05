import { expect, test } from 'bun:test'
import { withFlvPrefix } from './research/stream-prefix'

const bytes = () => new Uint8Array([70, 76, 86, 1, 5, 0, 0, 0, 9, 0, 0, 0, 0, 8, 9, 10])
test('research prefix adapter preserves fragmented header and every payload byte', async () => {
  const expected = bytes()
  let at = 0
  const response = new Response(new ReadableStream<Uint8Array>({ pull(c) { if (at === expected.length) c.close(); else c.enqueue(expected.slice(at, ++at)) } }))
  expect(new Uint8Array(await (await withFlvPrefix(response)).arrayBuffer())).toEqual(expected)
})
test('research prefix adapter rejects error pages, bad flags/offset/PreviousTagSize and truncation', async () => {
  const bad = [new TextEncoder().encode('<html>failed</html>'), bytes().slice(0, 7)]
  for (const [at, value] of [[3, 2], [4, 0], [4, 7], [8, 8], [5, 127], [12, 1]]) { const b = bytes(); b[at] = value; bad.push(b) }
  for (const b of bad) await expect(withFlvPrefix(new Response(b))).rejects.toThrow()
})
test('research prefix adapter timeout and explicit cancellation release a stalled body', async () => {
  for (const manual of [false, true]) {
    let cancelled = 0
    const stop = new AbortController()
    const response = new Response(new ReadableStream({ cancel() { cancelled++ } }))
    const waiting = withFlvPrefix(response, stop.signal, 15)
    if (manual) stop.abort()
    await expect(waiting).rejects.toThrow()
    expect(cancelled).toBe(1)
  }
})
test('soft readiness does not kill a valid late prefix and still cancels an empty pending stream', async () => {
  const response = new Response(new ReadableStream<Uint8Array>({ start(c) { setTimeout(() => { c.enqueue(bytes()); c.close() }, 30) } }))
  expect(new Uint8Array(await (await withFlvPrefix(response, undefined, null)).arrayBuffer())).toEqual(bytes())
  const stop = new AbortController()
  let cancelled = false
  const pending = withFlvPrefix(new Response(new ReadableStream({ cancel() { cancelled = true } })), stop.signal, null)
  stop.abort()
  await expect(pending).rejects.toThrow()
  expect(cancelled).toBe(true)
})

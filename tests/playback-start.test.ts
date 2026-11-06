import { expect, test } from 'bun:test'
import { awaitPlaybackStart } from '../src/renderer/src/playbackStart'

test('a player that never starts times out, and late completion cannot restore that attempt', async () => {
  let finish!: () => void
  const play = new Promise<void>(resolve => { finish = resolve })
  await expect(awaitPlaybackStart(() => play, new AbortController().signal, 5)).rejects.toThrow('连接超时')
  finish()
})

test('startup cancellation unblocks a pending play and prevents an already cancelled play from starting', async () => {
  const stopped = new AbortController(); stopped.abort()
  let called = false
  await expect(awaitPlaybackStart(() => { called = true }, stopped.signal)).rejects.toMatchObject({ name: 'AbortError' })
  expect(called).toBe(false)
  const active = new AbortController()
  const pending = awaitPlaybackStart(() => new Promise<void>(() => {}), active.signal)
  active.abort()
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  await awaitPlaybackStart(async () => {}, new AbortController().signal, 10)
  await expect(awaitPlaybackStart(async () => { throw Error('codec failed') }, new AbortController().signal)).rejects.toThrow('codec failed')
})

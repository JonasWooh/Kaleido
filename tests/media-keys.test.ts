import { expect, jest, test } from 'bun:test'
import { claimMediaKeys, watchOutputPause } from '../src/renderer/src/mediaKeys'

function controls() {
  const handlers = new Map<string, MediaSessionActionHandler>()
  const session = {
    metadata: null as MediaMetadata | null,
    setActionHandler(action: MediaSessionAction, handler: MediaSessionActionHandler | null) {
      if (!['nexttrack', 'pause', 'play'].includes(action)) throw new Error('unsupported action')
      if (handler) handlers.set(action, handler)
      else handlers.delete(action)
    },
  }
  const press = (action: MediaSessionAction) => handlers.get(action)?.({ action })
  return { session, key: () => press('nexttrack'), pause: () => press('pause'), play: () => press('play'), active: () => handlers.size > 0, handlers }
}
/** A room as LivePlayer claims the keys: the 暂停 key pauses it and hands back what plays it again. */
function room(log: string[], name: string, state = { paused: false }) {
  return {
    next: () => log.push(`next ${name}`),
    pause: () => {
      log.push(`pause ${name}`); state.paused = true
      return () => { if (state.paused) { log.push(`play ${name}`); state.paused = false } }
    },
  }
}

test('next track follows the newest audible room, then returns to the previous room with its latest title', () => {
  const { session, key, active } = controls(), calls: number[] = []
  const first = claimMediaKeys(session, { next: () => calls.push(1), pause: () => {} })
  first.update({ title: 'first' } as MediaMetadata)
  key()
  const second = claimMediaKeys(session, { next: () => calls.push(2), pause: () => {} })
  second.update({ title: 'second' } as MediaMetadata)
  first.update({ title: 'changed' } as MediaMetadata)
  expect(session.metadata?.title).toBe('second')
  key()
  second.release()
  expect(session.metadata?.title).toBe('changed')
  key()
  first.release()
  key()
  expect(calls).toEqual([1, 2, 1])
  expect(active()).toBe(false)
  expect(session.metadata).toBeNull()
})

test('a background room leaving cannot clear the keys of another player or window', () => {
  const main = controls(), other = controls(), calls: number[] = []
  const first = claimMediaKeys(main.session, { next: () => calls.push(1), pause: () => {} })
  const second = claimMediaKeys(main.session, { next: () => calls.push(2), pause: () => {} })
  const separate = claimMediaKeys(other.session, { next: () => calls.push(3), pause: () => {} })
  first.release()
  main.key()
  other.key()
  second.release()
  const reopened = claimMediaKeys(main.session, { next: () => calls.push(4), pause: () => {} })
  second.release()
  main.key()
  expect(calls).toEqual([2, 3, 4])
  separate.release()
  reopened.release()
})

test('the 暂停 key stops every room heard, as the bar does, and the 播放 key brings back just those', () => {
  const { session, pause, play, active } = controls(), log: string[] = []
  // Registered at once: without a handler of its own Chromium pauses the media elements behind the app's back.
  const a = claimMediaKeys(session, room(log, 'a')), b = claimMediaKeys(session, room(log, 'b'))
  expect(active()).toBe(true)
  pause()
  expect(log).toEqual(['pause a', 'pause b'])
  // The paused rooms stop being heard; the keys stay, so 播放 can bring them back.
  a.release(); b.release()
  expect(active()).toBe(true)
  play()
  expect(log).toEqual(['pause a', 'pause b', 'play a', 'play b'])
  // Nothing heard and nothing held: the keys are the browser's again.
  expect(active()).toBe(false)
  play()
  expect(log.length).toBe(4)
})

test('a room played again some other way is not what the 播放 key brings back', () => {
  const { session, pause, play } = controls(), log: string[] = []
  const stateA = { paused: false }
  const a = claimMediaKeys(session, room(log, 'a', stateA)), b = claimMediaKeys(session, room(log, 'b'))
  pause(); a.release(); b.release()
  // The bar plays a again: it is heard, so what the key stopped is no longer what 播放 brings back.
  stateA.paused = false
  const again = claimMediaKeys(session, room(log, 'a', stateA))
  play()
  expect(log).toEqual(['pause a', 'pause b'])
  again.release()
})

test('the 暂停 key with nothing heard keeps what the last one stopped', () => {
  const { session, pause, play } = controls(), log: string[] = []
  const a = claimMediaKeys(session, room(log, 'a'))
  pause(); a.release()
  pause()
  play()
  expect(log).toEqual(['pause a', 'play a'])
})

class Output extends EventTarget {
  paused = false
  isConnected = true
  ended = false
  error = null
  seeking = false
  currentTime = 0
  starts = 0
  play = async (): Promise<void> => { this.starts++; this.paused = false }
  interrupt(): void { this.paused = true; this.dispatchEvent(new Event('pause')) }
  advance(): void { this.currentTime += 0.25; this.dispatchEvent(new Event('timeupdate')) }
}

test('a recovered live stream can survive more than three Mac interruptions in three seconds', () => {
  jest.useFakeTimers()
  const el = new Output()
  const stop = watchOutputPause(el, () => true)
  try {
    for (let i = 1; i <= 6; i++) {
      el.interrupt()
      jest.advanceTimersByTime(100)
      expect(el.starts).toBe(i)
      jest.advanceTimersByTime(250)
      el.advance()
    }
  } finally { stop(); jest.useRealTimers() }
})

test('repeated direct pauses without playback stop retrying even when play resolves', () => {
  jest.useFakeTimers()
  const el = new Output()
  const stop = watchOutputPause(el, () => true)
  try {
    for (let i = 0; i < 8; i++) {
      el.interrupt()
      el.dispatchEvent(new Event('timeupdate'))
      jest.advanceTimersByTime(1000)
      el.dispatchEvent(new Event('timeupdate'))
    }
    expect(el.starts).toBe(3)
    el.paused = false
    el.advance()
    el.interrupt()
    jest.advanceTimersByTime(100)
    expect(el.starts).toBe(4)
  } finally { stop(); jest.useRealTimers() }
})

test('a superseded play failure, a change of intent or disposal cannot restart the room', async () => {
  jest.useFakeTimers()
  const el = new Output()
  let allowed = true, reject!: () => void
  el.play = () => new Promise((_resolve, fail) => { el.starts++; reject = () => fail(new Error('interrupted')) })
  const stop = watchOutputPause(el, () => allowed)
  try {
    el.interrupt()
    jest.advanceTimersByTime(100)
    el.interrupt()
    reject()
    await Promise.resolve()
    allowed = false
    jest.advanceTimersByTime(100)
    allowed = true
    jest.advanceTimersByTime(600)
    expect(el.starts).toBe(1)
    el.interrupt()
    stop()
    jest.advanceTimersByTime(1000)
    expect(el.starts).toBe(1)
  } finally { stop(); jest.useRealTimers() }
})

test('a rejected Mac restart retries once and still obeys a manual pause', async () => {
  jest.useFakeTimers()
  const el = new Output()
  let allowed = true
  el.play = async () => { el.starts++; throw new Error('audio output unavailable') }
  const stop = watchOutputPause(el, () => allowed)
  try {
    el.interrupt()
    jest.advanceTimersByTime(100)
    await Promise.resolve()
    jest.advanceTimersByTime(500)
    await Promise.resolve()
    jest.advanceTimersByTime(5000)
    expect(el.starts).toBe(2)
    el.interrupt()
    jest.advanceTimersByTime(100)
    await Promise.resolve()
    allowed = false
    jest.advanceTimersByTime(500)
    expect(el.starts).toBe(3)
  } finally { stop(); jest.useRealTimers() }
})

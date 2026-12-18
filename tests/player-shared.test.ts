import { describe, expect, test } from 'bun:test'
import { parseHeight, parseLatency, PLAYER_HEIGHT, sharedPreference } from '../src/renderer/src/playerPreferences'
import { embeddedEffect } from '../src/renderer/src/playerPresentation'
import { FRAME_MS, IDLE_MS, QUIET_MS, seekCadence } from '../src/renderer/src/seekCadence'

class MemoryStorage {
  items = new Map<string, string>()
  failing = false
  getItem(key: string) { return this.items.get(key) ?? null }
  setItem(key: string, value: string) { if (this.failing) throw Error('quota'); this.items.set(key, value) }
}
function setup() {
  const storage = new MemoryStorage(), events = new EventTarget()
  const latency = sharedPreference('player.latency.v1', parseLatency, { storage: () => storage as unknown as Storage, events: () => events })
  const storageEvent = (key: string | null) => { const event = new Event('storage') as Event & { key: string | null }; event.key = key; events.dispatchEvent(event) }
  return { storage, events, latency, storageEvent }
}

describe('player settings every picture shares (height, 延迟模式)', () => {
  test('a change made on one picture reaches every other one at once', () => {
    const { latency, storage } = setup()
    const heard: string[] = []
    const offA = latency.subscribe(() => heard.push(`a:${latency.read()}`))
    latency.subscribe(() => heard.push(`b:${latency.read()}`))
    expect(latency.read()).toBe('normal')
    latency.write('low')
    expect(storage.getItem('player.latency.v1')).toBe('low')
    expect(heard).toEqual(['a:low', 'b:low'])
    offA()
    latency.write('stable')
    expect(heard).toEqual(['a:low', 'b:low', 'b:stable'])
  })

  test('another page writing it (a native picture, a settings import there) is heard; other keys are not', () => {
    const { latency, storage, storageEvent, events } = setup()
    let heard = 0
    const off = latency.subscribe(() => heard++)
    storage.items.set('player.latency.v1', 'stable'); storageEvent('player.latency.v1')
    storageEvent('player.volume.v1')
    expect(heard).toBe(1)
    expect(latency.read()).toBe('stable')
    storageEvent(null)
    expect(heard).toBe(2)
    off()
    storageEvent('player.latency.v1')
    expect(heard).toBe(2)
    // Without listeners nothing is left on the window.
    const listen = events.addEventListener.bind(events)
    let added = 0
    events.addEventListener = ((...args: Parameters<typeof listen>) => { added++; return listen(...args) }) as typeof events.addEventListener
    const offAgain = latency.subscribe(() => {}); latency.subscribe(() => {})
    expect(added).toBe(1)
    offAgain()
  })

  test('read anew each time: what a settings import wrote in this page is what the next reader gets', () => {
    const { latency, storage } = setup()
    storage.items.set('player.latency.v1', 'low')
    expect(latency.read()).toBe('low')
    storage.items.set('player.latency.v1', 'nonsense')
    expect(latency.read()).toBe('normal')
  })

  test('a choice that cannot be saved still holds while the app runs', () => {
    const { latency, storage } = setup()
    storage.failing = true
    latency.write('low')
    expect(latency.read()).toBe('low')
    storage.failing = false
    latency.write('stable')
    expect(latency.read()).toBe('stable')
    expect(storage.getItem('player.latency.v1')).toBe('stable')
  })

  test('the height keeps its range and its default', () => {
    expect(parseHeight(null)).toBe(PLAYER_HEIGHT.default)
    expect(parseHeight('0')).toBe(PLAYER_HEIGHT.default)
    expect(parseHeight('95')).toBe(PLAYER_HEIGHT.default)
    expect(parseHeight('96')).toBe(96)
    expect(parseHeight('900')).toBe(900)
    expect(parseHeight('901')).toBe(PLAYER_HEIGHT.default)
    expect(parseHeight('abc')).toBe(PLAYER_HEIGHT.default)
  })
})

test('pictures in the page: only a strong modal over a picture in this window stops 超分 and 补帧', () => {
  expect(embeddedEffect('focus', false, 'conceal')).toBe('conceal')
  expect(embeddedEffect('column', false, 'conceal')).toBe('conceal')
  // The list drawer and the like leave the picture in view, and the page draws no blur of its own.
  expect(embeddedEffect('focus', false, 'blur')).toBe('clear')
  expect(embeddedEffect('focus', false, 'clear')).toBe('clear')
  // Shown in a window of its own, or in fullscreen above the modal.
  expect(embeddedEffect('popout', false, 'conceal')).toBe('clear')
  expect(embeddedEffect('overlay', false, 'conceal')).toBe('clear')
  expect(embeddedEffect('focus', true, 'conceal')).toBe('clear')
})

test('the 回看 bar is drawn by a timer while it is up only because the picture is not playing', () => {
  const quiet = { shown: false, handled: false, animating: false, moving: false }
  // Paused on a recording still being written: once a second, not on every frame of a 360 Hz display.
  expect(seekCadence({ ...quiet, moving: true })).toEqual({ by: 'timer', every: QUIET_MS })
  expect(seekCadence(quiet)).toEqual({ by: 'timer', every: QUIET_MS })
  // A glide, a refit, a place asked for or the tip: on the display's frames until it is over.
  expect(seekCadence({ ...quiet, animating: true })).toEqual({ by: 'frame', every: FRAME_MS })
  expect(seekCadence({ ...quiet, handled: true })).toEqual({ by: 'frame', every: FRAME_MS })
  // Under the pointer: as before.
  expect(seekCadence({ ...quiet, shown: true })).toEqual({ by: 'frame', every: IDLE_MS })
  expect(seekCadence({ ...quiet, shown: true, moving: true })).toEqual({ by: 'frame', every: FRAME_MS })
})

import { expect, test } from 'bun:test'
import { createWindowFullscreen } from '../src/renderer/src/windowFullscreenState'

// The page's one view of the main window's full screen (windowFullscreen.ts), against a stand-in main process that
// reports every change the way index.ts does (`window:fullscreen-changed`), whoever caused it. Its own copy, with a
// stand-in window and toast: nothing global is replaced for the test files that run after this one.
const toasts: string[] = []
let report: (on: boolean) => void = () => {}
let windowOn = true
let failing = false
const asked: (boolean | undefined)[] = []
/** The main window changing by itself (a picture's own full screen ending), not asked by the page. */
const external = (on: boolean): void => { windowOn = on; report(on) }
const api = {
  onFullscreen: (listener: (on: boolean) => void) => { report = listener; return () => {} },
  fullscreen: async (on?: boolean): Promise<boolean> => {
    asked.push(on)
    if (failing) throw new Error('主窗口不可用')
    if (on !== undefined && on !== windowOn) external(on)
    return windowOn
  },
}
const fullscreen = createWindowFullscreen(() => api, text => { toasts.push(text) })
const { release: releaseWindowFullscreen, subscribe: subscribeWindowFullscreen, toggle: toggleWindowFullscreen, now: windowFullscreenNow } = fullscreen
const settle = () => new Promise(resolve => setTimeout(resolve, 0))

test('the window full screen is one state, owned by a stretch of use rather than by a mounted button', async () => {
  let changes = 0
  subscribeWindowFullscreen(() => { changes++ })
  // A page loaded again while the window is full screen reads it once.
  await settle()
  expect(asked).toEqual([undefined])
  expect(windowFullscreenNow()).toBe(true)
  external(false)
  expect(windowFullscreenNow()).toBe(false)

  // Focus turns it on. Switching the focused room releases nothing (a new stage simply shows the same state), so the
  // window stays full screen; only leaving focus ends it. Until 2026-12-17 the old room's stage left it on unmounting.
  toggleWindowFullscreen('focus')
  await settle()
  expect(windowFullscreenNow()).toBe(true)
  releaseWindowFullscreen('wall')
  await settle()
  expect(windowFullscreenNow()).toBe(true)
  releaseWindowFullscreen('focus')
  await settle()
  expect(windowFullscreenNow()).toBe(false)

  // The wall turns it on; focusing a tile shows the window as full screen, and leaving focus keeps the wall's.
  toggleWindowFullscreen('wall')
  await settle()
  releaseWindowFullscreen('focus')
  await settle()
  expect(windowFullscreenNow()).toBe(true)
  // The focus stage's button turns it off: nobody's full screen is left, so leaving the wall asks for nothing.
  toggleWindowFullscreen('focus')
  await settle()
  expect(windowFullscreenNow()).toBe(false)
  const before = asked.length
  releaseWindowFullscreen('wall')
  await settle()
  expect(asked.length).toBe(before)

  // Left without the page asking (a picture's own full screen ending): the owner goes with it, so a later full
  // screen nobody here turned on is not ended by leaving the wall.
  toggleWindowFullscreen('wall')
  await settle()
  external(false)
  external(true)
  releaseWindowFullscreen('wall')
  await settle()
  expect(windowFullscreenNow()).toBe(true)
  external(false)
  expect(changes).toBeGreaterThan(0)
})

test('a failed request is said, and leaves nobody owning a full screen', async () => {
  failing = true
  toggleWindowFullscreen('focus')
  await settle()
  expect(toasts.at(-1)).toBe('窗口全屏失败：主窗口不可用')
  expect(windowFullscreenNow()).toBe(false)
  failing = false
  external(true)
  const before = asked.length
  releaseWindowFullscreen('focus')
  await settle()
  expect(asked.length).toBe(before)
  expect(windowFullscreenNow()).toBe(true)
  external(false)
})

test('an answer to an older request does not undo a newer report', async () => {
  let answer: (on: boolean) => void = () => {}
  const real = api.fullscreen
  api.fullscreen = () => new Promise<boolean>(resolve => { answer = resolve })
  toggleWindowFullscreen('wall')
  // The window went full screen and came back out before the request was answered.
  external(true)
  external(false)
  answer(true)
  await settle()
  expect(windowFullscreenNow()).toBe(false)
  api.fullscreen = real
})

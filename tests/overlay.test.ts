import { describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fitBounds, OverlayService } from '../src/main/overlay'
import { PopoutService } from '../src/main/popout'
import { DEFAULT_DISPLAY } from '../src/shared/display'
import { IPC } from '../src/shared/ipc'
import { DEFAULT_OVERLAY_PREFERENCES, normalizeOverlayPreferences, validOverlayPatch } from '../src/shared/overlay'
import type { ChatEvent } from '../src/shared/types'

const primary = { x: 0, y: 0, width: 1920, height: 1040 }
const second = { x: 1920, y: 0, width: 1280, height: 1000 }

describe('overlay helpers', () => {
  test('a saved position is kept while it is on a display, otherwise placed bottom-right', () => {
    expect(fitBounds({ x: 2000, y: 100, width: 400, height: 300 }, [primary, second], primary)).toEqual({ x: 2000, y: 100, width: 400, height: 300 })
    expect(fitBounds({ x: 2000, y: 100, width: 400, height: 300 }, [primary], primary)).toEqual({ x: 1516, y: 556, width: 380, height: 460 })
    expect(fitBounds({ x: 10, y: 10, width: 50, height: 50 }, [primary], primary)).toEqual({ x: 10, y: 10, width: 240, height: 120 })
    expect(fitBounds(undefined, [primary], primary).width).toBe(380)
  })

  test('forwarding preserves order and uses the current room, overlay switches and display rules', () => {
    const { overlay, windows } = service()
    overlay.open(1, '主播')
    const base = { roomId: 1, ts: 0 }
    const events = [
      { ...base, kind: 'danmaku', id: 'd', uid: 1, uname: 'a', text: 'hi', guardLevel: 0, isAdmin: false },
      { ...base, kind: 'gift', id: 'g1', uid: 1, uname: 'a', action: '投喂', giftName: '辣条', num: 1, coinType: 'silver', totalCoin: 100 },
      { ...base, kind: 'gift', id: 'g2', uid: 1, uname: 'a', action: '投喂', giftName: '小花花', num: 1, coinType: 'gold', totalCoin: 100 },
      { ...base, kind: 'superchat', id: 's', uid: 1, uname: 'a', text: 'sc', price: 30 },
      { ...base, kind: 'system', id: 'x', text: '系统' },
    ] as ChatEvent[]
    const forward = () => overlay.forward([
      { roomId: 1, events: events.slice(0, 3) },
      { roomId: 2, events: [] },
      { roomId: 1, events: events.slice(3) },
    ])
    const delivered = () => windows[0].sent.filter(([name]) => name === IPC.overlayEvents)
      .map(([, payload]) => (payload as ChatEvent[]).map(e => e.id))
    forward()
    overlay.setDisplay({ ...DEFAULT_DISPLAY, blockedKeywords: ['HI'] })
    forward()
    overlay.update({ showDanmaku: false, showGift: false })
    forward()
    expect(delivered()).toEqual([['d', 'g2', 's'], ['g2', 's'], ['s']])
    overlay.dispose()
  })

  test('preferences are clamped to known values', () => {
    expect(normalizeOverlayPreferences({ mode: 'x', fontSize: 99, background: 0.5, fadeSeconds: 7.4 }))
      .toEqual({ ...DEFAULT_OVERLAY_PREFERENCES, background: 0.5, fadeSeconds: 7 })
    expect(validOverlayPatch({ mode: 'scroll', fontSize: 20 })).toBe(true)
    expect(validOverlayPatch({ fontSize: 2 })).toBe(false)
    expect(validOverlayPatch({ showGift: 'yes' })).toBe(false)
    expect(validOverlayPatch({ bounds: {} })).toBe(false)
  })
  test('video positions preserve drag coordinates and migrate the previous alignment menu', () => {
    expect(normalizeOverlayPreferences({}).videoPosition).toEqual({ x: 0.5, y: 0.5 })
    for (const x of [0, 0.37, 1]) for (const y of [0, 0.72, 1]) {
      expect(validOverlayPatch({ videoPosition: { x, y } })).toBe(true)
      expect(normalizeOverlayPreferences({ videoPosition: { x, y } }).videoPosition).toEqual({ x, y })
    }
    for (const x of ['left', 'center', 'right']) for (const y of ['top', 'center', 'bottom']) {
      expect(normalizeOverlayPreferences({ videoPosition: `${x} ${y}` }).videoPosition).toEqual({ x: x === 'left' ? 0 : x === 'right' ? 1 : 0.5, y: y === 'top' ? 0 : y === 'bottom' ? 1 : 0.5 })
    }
    for (const videoPosition of ['invalid', 'toString', 0, null, { x: -1, y: 0 }, { x: 0, y: 2 }, { x: NaN, y: 0 }, { x: 0 }]) {
      expect(validOverlayPatch({ videoPosition })).toBe(false)
      expect(normalizeOverlayPreferences({ videoPosition }).videoPosition).toEqual({ x: 0.5, y: 0.5 })
    }
  })
})

class FakeWindow {
  sent: [string, unknown][] = []
  ignore = false
  focusable = true
  closed = false
  bounds = { x: 0, y: 0, width: 0, height: 0 }
  private handlers = new Map<string, (() => void)[]>()
  reloads = 0
  pageHandlers = new Map<string, ((event: unknown, details: unknown) => void)[]>()
  webContents = { isDestroyed: () => false, send: (channel: string, payload?: unknown) => { this.sent.push([channel, payload]) },
    on: (event: string, fn: (event: unknown, details: unknown) => void) => { this.pageHandlers.set(event, [...(this.pageHandlers.get(event) ?? []), fn]) },
    reload: () => { this.reloads++ } }
  /** The page's process ending, as Electron reports it. */
  pageGone(reason: string) { for (const fn of this.pageHandlers.get('render-process-gone') ?? []) fn({}, { reason, exitCode: 1 }) }
  contentView = {
    children: [{ webContents: this.webContents }] as unknown[],
    addChildView: (view: unknown, index?: number) => { this.contentView.children.splice(index ?? this.contentView.children.length, 0, view) },
    removeChildView: (view: unknown) => { this.contentView.children = this.contentView.children.filter(child => child !== view) },
  }
  constructor(bounds: typeof this.bounds) { this.bounds = bounds }
  getContentSize() { return [this.bounds.width, this.bounds.height] }
  on(event: string, fn: () => void) { this.handlers.set(event, [...(this.handlers.get(event) ?? []), fn]); return this }
  emit(event: string) { for (const fn of this.handlers.get(event) ?? []) fn() }
  isDestroyed() { return this.closed }
  isFullScreen() { return false }
  close() { this.closed = true; this.emit('closed') }
  destroy() { this.close() }
  blur() {}
  setIgnoreMouseEvents(value: boolean) { this.ignore = value }
  setFocusable(value: boolean) { this.focusable = value }
  getBounds() { return { ...this.bounds } }
  setBounds(value: typeof this.bounds) { this.bounds = value }
}

function service() {
  const windows: FakeWindow[] = []
  const published: unknown[] = []
  const shortcuts = new Map<string, () => void>()
  const file = join(mkdtempSync(join(tmpdir(), 'overlay-test-')), 'overlay.json')
  const overlay = new OverlayService({ file, publish: (s) => published.push(s),
    createWindow: (bounds) => { const w = new FakeWindow(bounds); windows.push(w); return w as never },
    displays: () => ({ workAreas: [primary], primary }),
    shortcuts: { register: (key, run) => { shortcuts.set(key, run); return true }, unregister: (key) => { shortcuts.delete(key) } } })
  return { overlay, windows, published, shortcuts, file }
}

describe('PopoutService', () => {
  test.skipIf(process.platform !== 'win32')('picture drags never reuse Windows rounding, even between drags or after reopening', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'popout-test-')), 'popout.json')
    const deps = { file, publish: () => {}, displays: () => ({ workAreas: [primary], primary }) }
    const popout = new PopoutService(deps)
    popout.open({ roomId: 1, title: '甲' })
    const initial = popout.childBounds()!
    const win = new FakeWindow(initial)
    // Reading back the same requested size can add a pixel to either dimension.
    win.getBounds = () => ({ ...win.bounds, width: win.bounds.width + 1, height: win.bounds.height + 1 })
    popout.adopt(win as never, initial)
    for (let drag = 1; drag <= 6; drag++) {
      for (let step = 1; step <= 10; step++) {
        popout.drag(1, -step, step, step === 1)
        expect(win.bounds).toEqual({ ...initial, x: initial.x - (drag - 1) * 10 - step, y: initial.y + (drag - 1) * 10 + step })
      }
      win.emit('moved')
    }
    win.bounds = { x: 100, y: 120, width: 639, height: 359 }
    win.emit('resized')
    popout.drag(1, 10, 20, true)
    const expected = { x: 110, y: 140, width: 640, height: 360 }
    expect(win.bounds).toEqual(expected)
    popout.dispose()
    const reopened = new PopoutService(deps)
    await reopened.load()
    reopened.open({ roomId: 2, title: '乙' })
    expect(reopened.childBounds()).toEqual(expected)
    reopened.dispose()
  })

  test('one window: switches rooms, follows status, closes with its room, saves only the position', async () => {
    const windows: FakeWindow[] = []
    const published: unknown[] = []
    const file = join(mkdtempSync(join(tmpdir(), 'popout-test-')), 'popout.json')
    const popout = new PopoutService({ file, publish: (s) => published.push(s), displays: () => ({ workAreas: [primary], primary }) })
    popout.open({ roomId: 1, title: '甲', liveStatus: 1 })
    windows.push(new FakeWindow(popout.childBounds()!))
    expect(windows[0].bounds).toEqual({ x: 1416, y: 746, width: 480, height: 270 })
    popout.adopt(windows[0] as never)
    expect(popout.state()).toEqual({ open: true, roomId: 1, title: '甲', liveStatus: 1 })
    popout.open({ roomId: 2, title: '乙', liveStatus: 0 })
    expect(popout.childBounds()).toBeUndefined()
    const count = published.length
    popout.observe(1, 1)
    popout.observe(2, 0)
    expect(published).toHaveLength(count)
    popout.observe(2, 1, '新标题')
    expect(popout.state()).toMatchObject({ roomId: 2, liveStatus: 1, subtitle: '新标题' })
    expect(published.at(-1)).toMatchObject({ roomId: 2, liveStatus: 1, subtitle: '新标题' })
    // The main page draws the window and hears it from the main process; the window has no page of its own to tell.
    expect(windows[0].sent).toHaveLength(0)
    windows[0].bounds = { x: 10, y: 20, width: 640, height: 360 }
    windows[0].emit('resized')
    popout.roomClosed(1)
    expect(popout.state().open).toBe(true)
    popout.roomClosed(2)
    expect(popout.state()).toEqual({ open: false })
    popout.dispose()
    await new Promise((r) => setTimeout(r, 50))
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ bounds: { x: 10, y: 20, width: 640, height: 360 } })
  })

  // The main page opens the window itself; see src/main/player-dom.ts.
  test('a room is only noted until the page\'s own window arrives, and a window nobody asked for is closed', () => {
    const published: { open: boolean; roomId?: number }[] = []
    const popout = new PopoutService({ file: join(mkdtempSync(join(tmpdir(), 'popout-test-')), 'popout.json'), publish: (s) => published.push(s),
      displays: () => ({ workAreas: [primary], primary }) })
    expect(popout.childBounds()).toBeUndefined()
    const stray = new FakeWindow(primary)
    popout.adopt(stray as never)
    expect(stray.closed).toBe(true)
    // Asked for, but the window never comes: nothing was published as open, and closing forgets the request.
    expect(popout.open({ roomId: 1, title: '甲', liveStatus: 1 })).toEqual({ open: false })
    expect(popout.childBounds()).toEqual({ x: 1416, y: 746, width: 480, height: 270 })
    expect(published.some(state => state.open)).toBe(false)
    popout.close()
    expect(popout.childBounds()).toBeUndefined()
    // The room closes before the page's window arrives: the window is refused, and another room's request is kept.
    popout.open({ roomId: 5, title: '戊', liveStatus: 1 })
    popout.roomClosed(6)
    expect(popout.childBounds()).toBeDefined()
    popout.roomClosed(5)
    expect(popout.childBounds()).toBeUndefined()
    const late = new FakeWindow(primary)
    popout.adopt(late as never)
    expect(late.closed).toBe(true)
    expect(published.some(state => state.open)).toBe(false)
    // Asked for and opened by the page.
    popout.open({ roomId: 1, title: '甲', liveStatus: 1 })
    const child = new FakeWindow(popout.childBounds()!)
    popout.adopt(child as never)
    expect(popout.state()).toEqual({ open: true, roomId: 1, title: '甲', liveStatus: 1 })
    expect(popout.childBounds()).toBeUndefined()
    expect(child.sent).toHaveLength(0)
    expect(popout.open({ roomId: 2, title: '乙', liveStatus: 1 })).toMatchObject({ open: true, roomId: 2 })
    // The page goes (a reload, a crash): its window goes with it, and the next page gets the room back once.
    popout.releaseWindow()
    expect(child.closed).toBe(true)
    expect(popout.state()).toEqual({ open: false })
    expect(popout.takeRestore()).toBe(2)
    expect(popout.takeRestore()).toBeUndefined()
    // Closed by the user first: nothing to bring back.
    popout.open({ roomId: 4, title: '丁', liveStatus: 1 })
    const closedByHand = new FakeWindow(popout.childBounds()!)
    popout.adopt(closedByHand as never)
    popout.close()
    popout.releaseWindow()
    expect(popout.takeRestore()).toBeUndefined()
    // A request the page never followed up goes with the page; nothing is opened here.
    popout.open({ roomId: 3, title: '丙', liveStatus: 1 })
    popout.releaseWindow()
    expect(popout.childBounds()).toBeUndefined()
    expect(popout.takeRestore()).toBeUndefined()
    expect(popout.state()).toEqual({ open: false })
    popout.dispose()
  })
})

/** The page the main page opens for the overlay's picture, as Electron hands it over. */
class FakePicture {
  destroyed = false
  throttling = true
  sent: string[] = []
  openHandler?: () => unknown
  private handlers = new Map<string, ((...args: unknown[]) => void)[]>()
  on(event: string, fn: (...args: unknown[]) => void) { this.handlers.set(event, [...(this.handlers.get(event) ?? []), fn]); return this }
  once(event: string, fn: (...args: unknown[]) => void) { return this.on(event, fn) }
  emit(event: string, ...args: unknown[]) { for (const fn of this.handlers.get(event) ?? []) fn(...args) }
  isDestroyed() { return this.destroyed }
  close() { if (this.destroyed) return; this.destroyed = true; this.emit('destroyed') }
  send(channel: string) { this.sent.push(channel) }
  setBackgroundThrottling(value: boolean) { this.throttling = value }
  setWindowOpenHandler(fn: () => unknown) { this.openHandler = fn }
}
class FakeView {
  bounds?: unknown
  background?: string
  constructor(readonly webContents: FakePicture) {}
  setBounds(value: unknown) { this.bounds = value }
  setBackgroundColor(value: string) { this.background = value }
}

describe("OverlayService and the main page's picture", () => {
  test('the saved picture choice stays in force', async () => {
    const { overlay, published, file } = service()
    overlay.update({ showVideo: true })
    expect(overlay.state()).toMatchObject({ preferences: { showVideo: true } })
    expect(published.at(-1)).toMatchObject({ preferences: { showVideo: true } })
    expect(overlay.update({ showVideo: false, fontSize: 22 }).preferences).toMatchObject({ showVideo: false, fontSize: 22 })
    overlay.update({ showVideo: true })
    overlay.open(1, '甲')
    expect(overlay.previewVideoPosition({ x: 0.2, y: 0.2 }).videoPositionPreview).toEqual({ x: 0.2, y: 0.2 })
    overlay.dispose()
    expect(JSON.parse(readFileSync(file, 'utf8')).preferences).toMatchObject({ showVideo: true, fontSize: 22 })
  })

  test('the picture page goes under the messages and fills the window; it goes when the picture, the window or the page that drew it does', async () => {
    const windows: FakeWindow[] = [], published: unknown[] = [], views: FakeView[] = []
    const file = join(mkdtempSync(join(tmpdir(), 'overlay-test-')), 'overlay.json')
    const overlay = new OverlayService({ file, publish: (s) => published.push(s),
      createWindow: (bounds) => { const w = new FakeWindow(bounds); windows.push(w); return w as never },
      displays: () => ({ workAreas: [primary], primary }), shortcuts: { register: () => true, unregister: () => {} },
      pictureView: (contents) => { const view = new FakeView(contents as never); views.push(view); return view as never } })
    const adopt = (picture: FakePicture): FakePicture => overlay.adoptPicture(picture as never) as never
    expect(overlay.wantsPicture()).toBe(false)
    overlay.open(1, '甲')
    // Not asked for (the picture is off): handed back as Electron requires, then closed.
    const unwanted = new FakePicture()
    expect(adopt(unwanted)).toBe(unwanted)
    expect(views).toHaveLength(0)
    await new Promise(resolve => setImmediate(resolve))
    expect(unwanted.destroyed).toBe(true)

    overlay.update({ showVideo: true })
    expect(overlay.wantsPicture()).toBe(true)
    const first = new FakePicture()
    adopt(first)
    const win = windows[0]
    expect(win.contentView.children[0]).toBe(views[0])
    expect(win.contentView.children.at(-1)).toEqual({ webContents: win.webContents })
    expect(views[0]).toMatchObject({ background: '#00000000', bounds: { x: 0, y: 0, width: 380, height: 460 } })
    expect(first.throttling).toBe(false)
    expect(first.openHandler?.()).toEqual({ action: 'deny' })
    let prevented = false
    first.emit('will-navigate', { preventDefault: () => { prevented = true } })
    expect(prevented).toBe(true)
    win.bounds = { ...win.bounds, width: 500, height: 300 }
    win.emit('resize')
    expect(views[0].bounds).toEqual({ x: 0, y: 0, width: 500, height: 300 })
    // The overlay's state is for its own page only; the picture page reads it in the main page.
    overlay.update({ fontSize: 20 })
    expect(first.sent).toEqual([])
    expect(win.sent.some(([channel]) => channel === IPC.overlayChanged)).toBe(true)

    // A second page replaces the first; a page that closes by itself leaves the window.
    const second = new FakePicture()
    adopt(second)
    expect(first.destroyed).toBe(true)
    expect(win.contentView.children.filter(child => child instanceof FakeView)).toEqual([views[1]])
    second.close()
    expect(win.contentView.children.some(child => child instanceof FakeView)).toBe(false)
    expect(overlay.wantsPicture()).toBe(true)

    // Turned off, the window closed, the page that drew it gone: the page is closed each time.
    const third = new FakePicture()
    adopt(third)
    overlay.update({ showVideo: false })
    expect(third.destroyed).toBe(true)
    expect(overlay.wantsPicture()).toBe(false)
    overlay.update({ showVideo: true })
    const fourth = new FakePicture()
    adopt(fourth)
    win.close()
    expect(fourth.destroyed).toBe(true)
    overlay.open(2, '乙')
    const fifth = new FakePicture()
    adopt(fifth)
    overlay.releasePicture()
    expect(fifth.destroyed).toBe(true)
    // The window still wants one, from the next page.
    expect(overlay.wantsPicture()).toBe(true)
    expect(windows[1].contentView.children.some(child => child instanceof FakeView)).toBe(false)
    overlay.dispose()
  })
})

describe('OverlayService', () => {
  test('opens unlocked, switches rooms in the same window, and forwards only its room', () => {
    const { overlay, windows } = service()
    expect(overlay.open(1, '甲')).toMatchObject({ open: true, roomId: 1, locked: false, shortcutRegistered: true })
    overlay.open(2, '乙')
    expect(windows).toHaveLength(1)
    expect(windows[0].sent.some(([c]) => c === 'overlay:reset')).toBe(true)
    overlay.forward([{ roomId: 1, events: [{ kind: 'system', roomId: 1, id: 'a', ts: 0, text: 'x' }] },
      { roomId: 2, events: [{ kind: 'danmaku', roomId: 2, id: 'b', ts: 0, uid: 1, uname: 'u', text: 't', guardLevel: 0, isAdmin: false }] }])
    const forwarded = windows[0].sent.filter(([c]) => c === 'overlay:events')
    expect(forwarded).toHaveLength(1)
    expect((forwarded[0][1] as ChatEvent[]).map((e) => e.id)).toEqual(['b'])
  })

  test('lock makes the window click-through; the global shortcut toggles it; closing frees the shortcut', () => {
    const { overlay, windows, shortcuts } = service()
    overlay.open(1, '甲')
    overlay.setLocked(true)
    expect(windows[0]).toMatchObject({ ignore: true, focusable: false })
    shortcuts.get('CommandOrControl+Alt+L')!()
    expect(overlay.state().locked).toBe(false)
    expect(windows[0].ignore).toBe(false)
    overlay.setLocked(true)
    overlay.resize(1000, 1000)
    expect(windows[0].bounds.width).not.toBe(1000)
    overlay.setLocked(false)
    overlay.resize(10, 5000)
    expect(windows[0].bounds).toMatchObject({ width: 240, height: 4000 })
    overlay.roomClosed(2)
    expect(overlay.state().open).toBe(true)
    overlay.roomClosed(1)
    expect(overlay.state()).toMatchObject({ open: false, roomId: undefined })
    expect(shortcuts.size).toBe(0)
    expect(() => overlay.setLocked(true)).toThrow('没有打开')
  })

  test('preferences and position are saved; the room is not', async () => {
    const { overlay, windows, file } = service()
    overlay.open(1, '甲')
    overlay.update({ mode: 'scroll', videoPosition: { x: 0.37, y: 0.72 } })
    expect(() => overlay.update({ fontSize: 1 })).toThrow()
    windows[0].bounds = { x: 5, y: 6, width: 300, height: 200 }
    windows[0].emit('moved')
    overlay.dispose()
    await new Promise((r) => setTimeout(r, 50))
    const saved = JSON.parse(readFileSync(file, 'utf8'))
    expect(saved).toEqual({ preferences: { ...DEFAULT_OVERLAY_PREFERENCES, mode: 'scroll', videoPosition: { x: 0.37, y: 0.72 } }, bounds: { x: 5, y: 6, width: 300, height: 200 } })
  })
  test('a size from the page\'s grip is saved without the window reporting `resized`', async () => {
    const { overlay, windows, file } = service()
    overlay.open(1, '甲')
    windows[0].bounds = { x: 5, y: 6, width: 300, height: 200 }
    // Electron raises only `resize` for a size set by the app (checked on Windows); nothing is emitted here at all.
    overlay.resize(520, 380)
    overlay.dispose()
    await new Promise((r) => setTimeout(r, 50))
    expect(JSON.parse(readFileSync(file, 'utf8')).bounds).toEqual({ x: 5, y: 6, width: 520, height: 380 })
  })
  test('preview reaches the overlay and the main page that draws its picture without changing saved preferences; save, cancel and locking end it', () => {
    const { overlay, windows, published } = service()
    overlay.open(1, '甲'); overlay.update({ showVideo: true })
    overlay.previewVideoPosition({ x: 0.23, y: 0.87 })
    const previewed = { videoPositionPreview: { x: 0.23, y: 0.87 }, preferences: { videoPosition: { x: 0.5, y: 0.5 } } }
    expect(published.at(-1)).toMatchObject(previewed)
    expect(windows[0].sent.filter(([channel]) => channel === IPC.overlayChanged).at(-1)?.[1]).toMatchObject(previewed)
    overlay.previewVideoPosition(null)
    expect(overlay.state().videoPositionPreview).toBeUndefined()
    overlay.previewVideoPosition({ x: 0.23, y: 0.87 })
    overlay.update({ videoPosition: { x: 0.23, y: 0.87 } })
    expect(overlay.state()).toMatchObject({ preferences: { videoPosition: { x: 0.23, y: 0.87 } } })
    expect(overlay.state().videoPositionPreview).toBeUndefined()
    overlay.previewVideoPosition({ x: 0, y: 0 }); overlay.setLocked(true)
    expect(overlay.state().videoPositionPreview).toBeUndefined()
    expect(() => overlay.previewVideoPosition({ x: 0, y: 0 })).toThrow()
    overlay.dispose()
  })
})

describe('overlay and picture window, lifecycle', () => {
  test('the picture yielded to the picture window is for this opening only: saved as on, back on reopening or another room', () => {
    const { overlay, file, published } = service()
    overlay.update({ showVideo: true })
    overlay.open(1, '甲')
    // Another room's picture window takes nothing.
    overlay.yieldPicture(2)
    expect(overlay.state().preferences.showVideo).toBe(true)
    const before = published.length
    overlay.yieldPicture(1)
    expect(overlay.state().preferences.showVideo).toBe(false)
    expect(published.length).toBe(before + 1)
    // Other changes meanwhile are saved, with the picture still on.
    overlay.update({ fontSize: 22 })
    overlay.dispose()
    expect(JSON.parse(readFileSync(file, 'utf8')).preferences).toMatchObject({ showVideo: true, fontSize: 22 })

    const again = service()
    again.overlay.update({ showVideo: true })
    again.overlay.open(1, '甲')
    again.overlay.yieldPicture(1)
    // Opened again on the same room (its picture window is still up): still given up.
    again.overlay.open(1, '甲')
    expect(again.overlay.state().preferences.showVideo).toBe(false)
    // Another room: back.
    again.overlay.open(2, '乙')
    expect(again.overlay.state().preferences.showVideo).toBe(true)
    // Closed and opened again: back.
    again.overlay.yieldPicture(2)
    again.overlay.close()
    expect(again.overlay.open(3, '丙').preferences.showVideo).toBe(true)
    // The user's own choice while it is given up is kept, and saved.
    again.overlay.yieldPicture(3)
    again.overlay.update({ showVideo: false })
    again.overlay.close()
    expect(again.overlay.open(3, '丙').preferences.showVideo).toBe(false)
    again.overlay.dispose()
    expect(JSON.parse(readFileSync(again.file, 'utf8')).preferences.showVideo).toBe(false)
  })

  test('the connection of the shown room is published on a change only, and starts from what the room reports', () => {
    const { overlay, published } = service()
    expect(overlay.open(1, '甲', 1, 'reconnecting').connection).toBe('reconnecting')
    const count = published.length
    overlay.observe(1, undefined, 'reconnecting')
    overlay.observe(2, undefined, 'closed')
    expect(published.length).toBe(count)
    overlay.observe(1, 1, 'connected')
    expect(published.length).toBe(count + 1)
    expect(overlay.state().connection).toBe('connected')
    // Heartbeats repeat it.
    overlay.observe(1, 1, 'connected')
    expect(published.length).toBe(count + 1)
    overlay.observe(1, undefined, 'closed')
    expect(overlay.state()).toMatchObject({ connection: 'closed', liveStatus: 1 })
    overlay.open(2, '乙')
    expect(overlay.state().connection).toBeUndefined()
    overlay.close()
    expect(overlay.state().connection).toBeUndefined()
    overlay.dispose()
  })

  test('a page that goes is reloaded once; going again within a minute closes its window', () => {
    const { overlay, windows } = service()
    overlay.open(1, '甲')
    overlay.update({ showVideo: true })
    overlay.previewVideoPosition({ x: 0.1, y: 0.1 })
    windows[0].pageGone('clean-exit')
    expect(windows[0].reloads).toBe(0)
    windows[0].pageGone('crashed')
    expect(windows[0].reloads).toBe(1)
    // The drag went with the page.
    expect(overlay.state()).toMatchObject({ open: true, videoPositionPreview: undefined })
    windows[0].pageGone('oom')
    expect(windows[0].reloads).toBe(1)
    expect(windows[0].closed).toBe(true)
    expect(overlay.state().open).toBe(false)
    overlay.dispose()

    const popout = new PopoutService({ file: join(mkdtempSync(join(tmpdir(), 'popout-test-')), 'popout.json'), publish: () => {},
      displays: () => ({ workAreas: [primary], primary }) })
    // The picture window is the main page's own, which recovers by itself: nothing is attached to it.
    popout.open({ roomId: 2, title: '乙' })
    const child = new FakeWindow(popout.childBounds()!)
    popout.adopt(child as never)
    expect(child.pageHandlers.size).toBe(0)
    popout.dispose()
  })

  test('the picture window\'s position is written whole before dispose returns, and only once on the way out', () => {
    const dir = mkdtempSync(join(tmpdir(), 'popout-test-')), file = join(dir, 'popout.json')
    const created: FakeWindow[] = []
    const popout = new PopoutService({ file, publish: () => {}, displays: () => ({ workAreas: [primary], primary }) })
    popout.open({ roomId: 1, title: '甲' })
    created.push(new FakeWindow(popout.childBounds()!))
    popout.adopt(created[0] as never)
    created[0].bounds = { x: 10, y: 20, width: 640, height: 360 }
    created[0].emit('moved')
    popout.dispose()
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ bounds: { x: 10, y: 20, width: 640, height: 360 } })
    expect(readdirSync(dir)).toEqual(['popout.json'])
    // before-quit and the main window closing both dispose; the second has nothing new to write.
    rmSync(file)
    popout.dispose()
    expect(existsSync(file)).toBe(false)
  })
})
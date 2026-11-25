import { describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync } from 'node:fs'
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
  webContents = { isDestroyed: () => false, send: (channel: string, payload?: unknown) => { this.sent.push([channel, payload]) } }
  contentView = { children: [{ webContents: this.webContents }] }
  constructor(bounds: typeof this.bounds) { this.bounds = bounds }
  on(event: string, fn: () => void) { this.handlers.set(event, [...(this.handlers.get(event) ?? []), fn]); return this }
  emit(event: string) { for (const fn of this.handlers.get(event) ?? []) fn() }
  isDestroyed() { return this.closed }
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
  test('one window: switches rooms, follows status, closes with its room, saves only the position', async () => {
    const windows: FakeWindow[] = []
    const published: unknown[] = []
    const file = join(mkdtempSync(join(tmpdir(), 'popout-test-')), 'popout.json')
    const popout = new PopoutService({ file, publish: (s) => published.push(s),
      createWindow: (bounds) => { const w = new FakeWindow(bounds); windows.push(w); return w as never },
      displays: () => ({ workAreas: [primary], primary }) })
    expect(popout.open({ roomId: 1, title: '甲', liveStatus: 1 })).toEqual({ open: true, roomId: 1, title: '甲', liveStatus: 1 })
    expect(windows[0].bounds).toEqual({ x: 1416, y: 746, width: 480, height: 270 })
    popout.open({ roomId: 2, title: '乙', liveStatus: 0 })
    expect(windows).toHaveLength(1)
    const count = published.length
    popout.observe(1, 1)
    popout.observe(2, 0)
    expect(published).toHaveLength(count)
    popout.observe(2, 1, '新标题')
    expect(popout.state()).toMatchObject({ roomId: 2, liveStatus: 1, subtitle: '新标题' })
    expect(windows[0].sent.at(-1)![0]).toBe('popout:changed')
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
  test('preview reaches the attached decoder without changing saved preferences; save, cancel and locking end it', () => {
    const { overlay, windows } = service()
    overlay.open(1, '甲'); overlay.update({ showVideo: true })
    const decoded: unknown[] = []
    windows[0].contentView.children.push({ webContents: { isDestroyed: () => false, send: (_channel, state) => { decoded.push(state) } } })
    overlay.previewVideoPosition({ x: 0.23, y: 0.87 })
    expect(decoded.at(-1)).toMatchObject({ videoPositionPreview: { x: 0.23, y: 0.87 }, preferences: { videoPosition: { x: 0.5, y: 0.5 } } })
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

import { beforeAll, describe, expect, mock, test } from 'bun:test'
import { IPC } from '../src/shared/ipc'
import { OVERLAY_PICTURE_WINDOW_NAME } from '../src/shared/overlay'
import { POPOUT_WINDOW_NAME } from '../src/shared/player'

// player-dom.ts marks the picture window through layered-window.ts, which imports Electron at run time.
// Every test file shares one process and one module record for `electron`: the names it exports are fixed by whichever
// file is loaded first, and that order follows the file system (alphabetical on NTFS, not on APFS). So this stand-in
// lists `ipcMain` as well, which only ipc-handler.test.ts uses; loaded after this file, it could not add the name.
// The window list is shared with the other test files that mock Electron (player-view-commands.test.ts), whichever loads first.
mock.module('electron', () => ({ app: {}, Menu: {}, BaseWindow: { getAllWindows: () => (globalThis as { __kaleidoTestWindows?: unknown[] }).__kaleidoTestWindows ?? [] }, BrowserWindow: class {}, WebContentsView: class {},
  ipcMain: { handle: () => {} } }))
let createDomPlayerHost: typeof import('../src/main/player-dom').createDomPlayerHost
beforeAll(async () => { ({ createDomPlayerHost } = await import('../src/main/player-dom')) })

type Handler = (...args: unknown[]) => void
class Emitter {
  handlers = new Map<string, Handler[]>()
  on(event: string, fn: Handler) { this.handlers.set(event, [...(this.handlers.get(event) ?? []), fn]); return this }
  once(event: string, fn: Handler) { return this.on(event, fn) }
  emit(event: string, ...args: unknown[]) { for (const fn of this.handlers.get(event) ?? []) fn(...args) }
}
const PAGE = 'file:///C:/app/renderer/index.html'
class Contents extends Emitter {
  sent: [string, unknown][] = []
  throttling = true
  destroyed = false
  openHandler?: () => unknown
  constructor(readonly id: number) { super() }
  send(channel: string, payload?: unknown) { this.sent.push([channel, payload]) }
  setBackgroundThrottling(value: boolean) { this.throttling = value }
  setWindowOpenHandler(fn: () => unknown) { this.openHandler = fn }
  isDestroyed() { return this.destroyed }
  getURL() { return PAGE }
}
class Win extends Emitter {
  minimized = false
  visible = true
  destroyed = false
  constructor(readonly webContents: Contents) { super() }
  isDestroyed() { return this.destroyed }
  isMinimized() { return this.minimized }
  isVisible() { return this.visible }
}
class Child extends Emitter {
  webContents = new Contents(99)
  destroyed = false
  calls: string[] = []
  bounds?: unknown
  destroy() { this.destroyed = true }
  isDestroyed() { return this.destroyed }
  setAspectRatio(value: number) { this.calls.push(`aspect ${value.toFixed(3)}`) }
  setAlwaysOnTop(on: boolean, level: string) { this.calls.push(`top ${on} ${level}`) }
  setVisibleOnAllWorkspaces(on: boolean, options: { visibleOnFullScreen?: boolean; skipTransformProcessType?: boolean }) {
    this.calls.push(`workspaces ${on} ${options.visibleOnFullScreen} ${options.skipTransformProcessType}`)
  }
  setBounds(bounds: unknown) { this.bounds = bounds }
  showInactive() { this.calls.push('show') }
}

function setup() {
  const contents = new Contents(7), win = new Win(contents)
  const log: string[] = []
  let requested: { x: number; y: number; width: number; height: number } | undefined
  const adopted: unknown[] = [], pictures: unknown[] = []
  const overlay = { wants: false }, popout = { restore: undefined as number | undefined }
  const host = createDomPlayerHost({
    window: () => win as never,
    playerView: { setDomHost: (value) => log.push(`host ${value ? (value as unknown as Contents).id : 'none'}`) },
    playback: { releaseClient: (id) => log.push(`release ${id}`) },
    popout: { releaseWindow: () => log.push('popout window released'),
      takeRestore: () => { const roomId = popout.restore; popout.restore = undefined; return roomId },
      childBounds: () => requested, adopt: (child) => { adopted.push(child); requested = undefined } },
    overlay: { releasePicture: () => log.push('overlay picture released'),
      wantsPicture: () => overlay.wants, adoptPicture: (picture) => { pictures.push(picture); return picture } },
  })
  return { host, contents, win, log, adopted, pictures, overlay, popout, request: (bounds = { x: 10, y: 20, width: 480, height: 270 }) => { requested = bounds } }
}

describe('pictures in the page: the main process side (player-dom.ts)', () => {
  test('only the main window may declare itself the host, and declaring sets up the round', () => {
    const { host, contents, log } = setup()
    expect(() => host.declare(new Contents(8) as never)).toThrow('仅主窗口')
    expect(host.host).toBeUndefined()
    expect(log).toEqual([])
    expect(host.declare(contents as never)).toEqual({ hidden: false })
    expect(host.host as unknown).toBe(contents)
    expect(contents.throttling).toBe(false)
    expect(log).toEqual(['host 7'])
  })

  test('the next page hears which picture window the page before had open, once', () => {
    const { host, contents, popout, log } = setup()
    popout.restore = 201
    expect(host.declare(contents as never)).toEqual({ hidden: false, popout: 201 })
    log.length = 0
    // Declaring again (a new load of the page) ends the round before it starts the next one.
    expect(host.declare(contents as never)).toEqual({ hidden: false })
    expect(log).toEqual(['popout window released', 'overlay picture released', 'host none', 'release 7', 'host 7'])
  })

  test('the open handler lets through exactly the picture window the main process expects', () => {
    const { host, contents, request } = setup()
    // Other requests (links) are not this handler's: app-window.ts goes on to open https links in the browser.
    expect(host.windowOpen({ url: 'https://example.com/', frameName: '' })).toBeUndefined()
    expect(host.windowOpen({ url: 'about:blank', frameName: POPOUT_WINDOW_NAME })).toEqual({ action: 'deny' })
    host.declare(contents as never)
    expect(host.windowOpen({ url: 'about:blank', frameName: POPOUT_WINDOW_NAME })).toEqual({ action: 'deny' })
    request()
    expect(host.windowOpen({ url: 'https://example.com/', frameName: POPOUT_WINDOW_NAME })).toEqual({ action: 'deny' })
    const allowed = host.windowOpen({ url: 'about:blank', frameName: POPOUT_WINDOW_NAME }) as { action: string; overrideBrowserWindowOptions: Record<string, unknown> }
    expect(allowed.action).toBe('allow')
    expect(allowed.overrideBrowserWindowOptions).toMatchObject({ x: 10, y: 20, width: 480, height: 270, frame: false, alwaysOnTop: true, skipTaskbar: true, show: false, webPreferences: { backgroundThrottling: false } })
  })

  test("the overlay's picture is let through only while the overlay wants one, as a page the overlay takes, not a window", () => {
    const { host, contents, overlay, pictures } = setup()
    const ask = (url = 'about:blank') => host.windowOpen({ url, frameName: OVERLAY_PICTURE_WINDOW_NAME }) as { action: string; createWindow?: (options: unknown) => unknown }
    overlay.wants = true
    expect(ask()).toEqual({ action: 'deny' })
    host.declare(contents as never)
    overlay.wants = false
    expect(ask()).toEqual({ action: 'deny' })
    overlay.wants = true
    expect(ask('https://example.com/')).toEqual({ action: 'deny' })
    const allowed = ask()
    expect(allowed.action).toBe('allow')
    const page = new Contents(42)
    expect(allowed.createWindow?.({ webContents: page, show: true })).toBe(page)
    expect(pictures).toEqual([page])
  })

  test('the window made for an allowed request is set up and handed to the picture window service; any other is closed', () => {
    const { host, contents, request, adopted } = setup()
    host.declare(contents as never)
    const stray = new Child()
    host.adopt(stray as never, { frameName: 'elsewhere' })
    expect(stray.destroyed).toBe(true)
    request({ x: 1, y: 2, width: 640, height: 360 })
    const child = new Child()
    host.adopt(child as never, { frameName: POPOUT_WINDOW_NAME })
    expect(adopted).toEqual([child])
    expect(child.bounds).toEqual({ x: 1, y: 2, width: 640, height: 360 })
    expect(child.calls).toEqual(['aspect 1.778', 'top true screen-saver',
      ...(process.platform === 'darwin' ? ['workspaces true true true'] : []), 'show'])
    expect(child.webContents.throttling).toBe(false)
    expect(child.webContents.openHandler?.()).toEqual({ action: 'deny' })
    let prevented = false
    child.webContents.emit('will-navigate', { preventDefault: () => { prevented = true } })
    expect(prevented).toBe(true)
    let reloadBlocked = false
    const mac = process.platform === 'darwin'
    const reload = { type: 'keyDown', control: !mac, meta: mac, alt: false, code: 'KeyR' }
    child.webContents.emit('before-input-event', { preventDefault: () => { reloadBlocked = true } }, reload)
    expect(reloadBlocked).toBe(true)
    if (mac) {
      reloadBlocked = false
      child.webContents.emit('before-input-event', { preventDefault: () => { reloadBlocked = true } }, { ...reload, alt: true })
      expect(reloadBlocked).toBe(false)
    }
  })

  // The overlay keeps its messages only until the next page declares itself and gives it a picture again.
  test('a reload, a crash or the end of the page takes the round back; a same-document navigation does not', () => {
    for (const end of [
      (c: Contents) => c.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url: `${PAGE}#room` }),
      (c: Contents) => c.emit('render-process-gone', {}, { reason: 'crashed' }),
      (c: Contents) => c.emit('destroyed'),
    ]) {
      const { host, contents, log } = setup()
      host.declare(contents as never)
      contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true, url: PAGE })
      contents.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false, url: PAGE })
      // Electron announces a navigation before the window refuses it (a file dropped on it): that page keeps its pictures.
      contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url: 'file:///C:/dropped.txt' })
      contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url: 'https://example.com/' })
      expect(host.host as unknown).toBe(contents)
      log.length = 0
      end(contents)
      expect(host.host).toBeUndefined()
      expect(log).toEqual(['popout window released', 'overlay picture released', 'host none', 'release 7'])
      expect(contents.throttling).toBe(true)
      log.length = 0
      end(contents)
      expect(log).toEqual([])
    }
  })

  test('the page hears when its window is minimized, hidden or back, after the window has changed', async () => {
    const { host, contents, win } = setup()
    host.declare(contents as never)
    win.minimized = true; win.visible = false
    win.emit('minimize')
    expect(contents.sent).toEqual([])
    await new Promise(resolve => setImmediate(resolve))
    win.minimized = false; win.visible = true
    win.emit('restore')
    await new Promise(resolve => setImmediate(resolve))
    expect(contents.sent).toEqual([[IPC.windowVisibility, true], [IPC.windowVisibility, false]])
    // A hidden window is said at once to the next page that declares itself.
    win.minimized = true; win.visible = false
    expect(host.declare(contents as never)).toEqual({ hidden: true })
  })

  test('on a Mac a window with nothing of it on screen is out of sight, and the page hears both ways', async () => {
    const { watchCover } = await import('../src/main/window-cover')
    const tick = () => new Promise(resolve => setImmediate(resolve))
    const mac = setup()
    watchCover(mac.win as never, 'darwin')
    mac.host.declare(mac.contents as never)
    // Covered whole by another window, or on another Space: macOS says so, and the window is still open.
    mac.win.emit('hide'); await tick()
    expect(mac.contents.sent).toEqual([[IPC.windowVisibility, true]])
    // A page loaded meanwhile starts out knowing.
    expect(mac.host.declare(mac.contents as never)).toEqual({ hidden: true })
    mac.win.emit('show'); await tick()
    expect(mac.contents.sent).toEqual([[IPC.windowVisibility, true], [IPC.windowVisibility, false]])
    // Minimized and restored: both reports arrive, and the state follows each.
    mac.win.minimized = true; mac.win.emit('minimize'); mac.win.emit('hide'); await tick()
    mac.win.minimized = false; mac.win.emit('restore'); mac.win.emit('show'); await tick()
    expect(mac.contents.sent.slice(2).map(([, hidden]) => hidden)).toEqual([true, true, false, false])

    // Elsewhere the same two events say only what `isVisible()` says.
    const other = setup()
    watchCover(other.win as never, 'win32')
    other.host.declare(other.contents as never)
    other.win.emit('hide'); await tick()
    expect(other.contents.sent).toEqual([[IPC.windowVisibility, false]])
    expect(other.host.declare(other.contents as never)).toEqual({ hidden: false })
  })

  test('after a crash nothing plays until the next page declares itself', () => {
    const { host, contents, log } = setup()
    host.declare(contents as never)
    log.length = 0
    contents.emit('render-process-gone', {}, { reason: 'crashed' })
    expect(log).toEqual(['popout window released', 'overlay picture released', 'host none', 'release 7'])
    expect(host.host).toBeUndefined()
    log.length = 0
    host.declare(contents as never)
    expect(log).toEqual(['host 7'])
  })
})

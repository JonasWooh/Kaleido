// Closing and quitting (app-lifecycle.ts): a start during the final save opens the app again afterwards, and the
// question before leaving is never asked from a minimized window.
import { beforeAll, expect, mock, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import { tmpdir } from 'node:os'

const app = Object.assign(new EventEmitter(), {
  quits: 0, relaunches: 0,
  getPath: tmpdir,
  relaunch() { this.relaunches++ },
  quit() {
    this.quits++
    let prevented = false
    this.emit('before-quit', { preventDefault: () => { prevented = true } })
    return prevented
  },
})
const steps: string[] = []
const dialog = { showMessageBox: async () => { steps.push('dialog'); return { response: 1 } }, showErrorBox: () => { steps.push('error box') } }
// The same stand-ins as the other main-process tests, plus what the lifecycle itself reaches.
mock.module('electron', () => ({ safeStorage: {}, app, dialog, powerMonitor: new EventEmitter(), Menu: {}, ipcMain: { handle: () => {}, on: () => {} },
  BaseWindow: { getAllWindows: () => (globalThis as { __kaleidoTestWindows?: unknown[] }).__kaleidoTestWindows ?? [] }, BrowserWindow: class {}, WebContentsView: class {} }))
let installAppLifecycle: typeof import('../src/main/app-lifecycle').installAppLifecycle
beforeAll(async () => { ({ installAppLifecycle } = await import('../src/main/app-lifecycle')) })

/** Any service the lifecycle only tells to stop: every method is there and does nothing. */
const idle = (values: Record<string, unknown> = {}): never => new Proxy(values, { get: (target, key) => key in target ? target[key as string] : () => undefined }) as never

function install(work = { recordings: 0 }) {
  app.removeAllListeners(); app.quits = 0; app.relaunches = 0; steps.length = 0
  const state = { minimized: false, visible: true, fullScreen: false, byPage: true }
  const window = Object.assign(new EventEmitter(), {
    webContents: new EventEmitter(),
    isDestroyed: () => false,
    isMinimized: () => state.minimized,
    isVisible: () => state.visible,
    isFullScreen: () => state.fullScreen,
    setFullScreen: (on: boolean) => { steps.push(`full screen ${on}`); state.fullScreen = on },
    restore: () => { steps.push('restore'); state.minimized = false; state.visible = true },
    show: () => { steps.push('show'); state.visible = true },
    focus: () => { steps.push('focus') },
    close: () => { steps.push('close') },
  })
  const lifecycle = installAppLifecycle({
    mainWindow: window as never, onClosed: () => {}, onPageReplaced: () => {}, fullscreenByPage: () => state.byPage, manualSendRooms: new Map(),
    autoSend: idle(), reservations: idle({ list: () => [] }), revenue: idle({ hasSubmitted: () => false, isAnyPaying: () => false }),
    paymentConsent: idle({ flush: async () => {} }), playerView: idle(), streams: idle(), overlay: idle(), popout: idle(), lottery: idle(),
    liveMonitor: idle(), dynamics: idle(), dynamicsStore: idle({ flush: async () => {} }), riskPlanner: idle(), notifications: new Set(),
    rooms: idle(), archive: idle({ close: async () => {} }), archiveClient: idle({ terminate: async () => {} }), ledger: idle(),
    recorder: { active: () => work.recordings, stopAll: async () => {} },
  })
  return { lifecycle, window, state }
}
const settle = async (): Promise<void> => { for (let i = 0; i < 20; i++) await new Promise(resolve => setTimeout(resolve, 0)) }

test('started again while the app saves before quitting: it opens again once, after the save', async () => {
  const { lifecycle } = install()
  // Not quitting: the caller brings the window forward instead.
  expect(lifecycle.reopenAfterQuit()).toBe(false)
  expect(app.relaunches).toBe(0)
  app.quit()
  expect(lifecycle.reopenAfterQuit()).toBe(true)
  expect(lifecycle.reopenAfterQuit()).toBe(true)
  expect(app.relaunches).toBe(1)
  await settle()
  expect(app.quits).toBe(2) // the final quit, after the save
  expect(app.relaunches).toBe(1)
})

test('the restart button and a start during its save open one copy, not two', async () => {
  const { lifecycle } = install()
  expect(await lifecycle.relaunch()).toBe(true)
  expect(app.relaunches).toBe(1)
  expect(lifecycle.reopenAfterQuit()).toBe(true)
  expect(app.relaunches).toBe(1)
  await settle()
})

test('closing from a minimized window brings it back before asking, and never takes the focus itself', async () => {
  const { window, state } = install({ recordings: 1 })
  state.minimized = true; state.visible = false
  let prevented = false
  window.emit('close', { preventDefault: () => { prevented = true } })
  await settle()
  expect(prevented).toBe(true)
  expect(steps).toEqual(['restore', 'dialog'])
  // Hidden but not minimized: shown.
  state.visible = false; steps.length = 0
  window.emit('close', { preventDefault: () => {} })
  await settle()
  expect(steps).toEqual(['show', 'dialog'])
  // Nothing to lose: no question and nothing moves.
  const plain = install()
  plain.state.minimized = true
  plain.window.emit('close', { preventDefault: () => { throw new Error('asked') } })
  await settle()
  expect(steps).toEqual([])
})

test('a page replaced while the window is full screen (Ctrl+R in the focus stage, a reload after a crash) leaves full screen', () => {
  const { window, state } = install()
  // A step within the page, or a frame inside it, is no new page.
  state.fullScreen = true
  window.webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true })
  window.webContents.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false })
  expect(state.fullScreen).toBe(true)
  // The new page opens on the room strip, where nothing leaves full screen.
  window.webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
  expect(state.fullScreen).toBe(false)
  // Not full screen: nothing is changed.
  window.webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
  expect(steps).toEqual(['full screen false'])
})

test('a full screen the page did not ask for (the green button of a Mac window) stays when the page is replaced', () => {
  const { window, state } = install()
  state.fullScreen = true
  state.byPage = false
  window.webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
  expect(state.fullScreen).toBe(true)
  expect(steps).toEqual([])
})

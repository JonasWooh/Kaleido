import { readFile } from 'node:fs/promises'
import type { Rectangle } from 'electron'
import type { UiWindow } from './layered-window'
import { replaceSmallFileSync } from './atomic-file'
import { IPC } from '../shared/ipc'
import { POPOUT_DEFAULT_SIZE, POPOUT_MIN_SIZE, type PopoutState } from '../shared/player'
import type { LiveStatus } from '../shared/types'
import { fitBounds, reloadAfterCrash } from './overlay'

interface Deps {
  /** Position and size only; the room is not remembered. */
  file: string
  createWindow: (bounds: Rectangle) => UiWindow
  displays: () => { workAreas: Rectangle[]; primary: Rectangle }
  publish: (state: PopoutState) => void
}

/**
 * Our own picture-in-picture: an always-on-top window that plays one room. Chromium's built-in one cannot hide its
 * seek bar or choose its buttons, and Document Picture-in-Picture is not available in Electron.
 */
export class PopoutService {
  private win?: UiWindow
  private room?: Omit<PopoutState, 'open'>
  private bounds?: Partial<Rectangle>
  private saveTimer?: ReturnType<typeof setTimeout>
  /**
   * Option B: the main page opens the window itself (`window.open`) and draws it, so `open` only notes the room and
   * `adopt` receives the window Electron made for that page. The room is not published until the window exists, so a
   * window that never comes leaves the picture where it was.
   */
  private hosted = false
  private requested?: Omit<PopoutState, 'open'>
  /**
   * The room the window showed when its page went (a reload, a crash). The next page gets it back: in option B it opens
   * the window again itself (`takeRestore`); in the native mode the window is opened here. As in the native mode before,
   * where the picture window outlived a reload of the main page.
   */
  private restore?: Omit<PopoutState, 'open'>

  constructor(private readonly deps: Deps) {}

  /** The mode of the next page. Its window belongs to the page that opened it; a room left to restore comes back. */
  setHosted(hosted: boolean): void {
    if (this.hosted === hosted) return
    this.requested = undefined
    if (this.win && this.room) this.restore = { ...this.room }
    if (this.win && !this.win.isDestroyed()) this.win.destroy()
    this.hosted = hosted
    const room = this.restore
    if (!hosted && room?.roomId !== undefined) { this.restore = undefined; this.open({ ...room, roomId: room.roomId, title: room.title ?? `直播间 ${room.roomId}` }) }
  }

  /** The page that drew the window is gone: the window goes with it, and its room is kept for the next page. */
  releaseWindow(): void {
    this.requested = undefined
    if (!this.hosted || !this.win) return
    if (this.room) this.restore = { ...this.room }
    if (!this.win.isDestroyed()) this.win.destroy()
  }

  /** For the next page in option B: the room to open its picture window for again, once. */
  takeRestore(): number | undefined {
    const room = this.restore
    this.restore = undefined
    return this.hosted ? room?.roomId : undefined
  }

  /** Where the page's window may open; nothing unless a room was asked for and no window is up. */
  childBounds(): Rectangle | undefined {
    if (!this.hosted || !this.requested || this.win) return undefined
    const { workAreas, primary } = this.deps.displays()
    return fitBounds(this.bounds, workAreas, primary, POPOUT_DEFAULT_SIZE, POPOUT_MIN_SIZE)
  }

  /** The window the page opened. One that nobody asked for is closed again. */
  adopt(win: UiWindow): void {
    const room = this.requested
    if (!this.hosted || !room || this.win) { win.destroy(); return }
    this.requested = undefined
    this.track(win)
    this.room = room
    this.publish()
  }

  async load(): Promise<void> {
    try { this.bounds = (JSON.parse(await readFile(this.deps.file, 'utf8')) as { bounds?: Partial<Rectangle> }).bounds }
    catch { /* first run */ }
  }

  state(): PopoutState { return { open: !!this.win, ...this.room } }

  open(room: { roomId: number; title: string; subtitle?: string; liveStatus?: LiveStatus }): PopoutState {
    if (!this.win) {
      if (this.hosted) { this.requested = { ...room }; return this.state() }
      const { workAreas, primary } = this.deps.displays()
      const win = this.deps.createWindow(fitBounds(this.bounds, workAreas, primary, POPOUT_DEFAULT_SIZE, POPOUT_MIN_SIZE))
      this.track(win)
      // A page of its own (option B's window shares the main page's, which recovers on its own).
      reloadAfterCrash(win, { giveUp: () => { if (this.win === win && !win.isDestroyed()) win.destroy() } })
    }
    this.room = { ...room }
    this.publish()
    return this.state()
  }

  private track(win: UiWindow): void {
    this.win = win
    const remember = (): void => {
      if (win.isDestroyed()) return
      this.bounds = win.getBounds()
      clearTimeout(this.saveTimer)
      this.saveTimer = setTimeout(() => this.save(), 500)
      // `dispose` writes whatever is pending, so this timer alone never needs to keep the process alive.
      this.saveTimer.unref?.()
    }
    win.on('moved', remember)
    win.on('resized', remember)
    win.on('closed', () => {
      if (this.win !== win) return
      this.win = undefined
      this.room = undefined
      this.publish()
    })
  }

  close(): PopoutState {
    this.requested = undefined
    this.restore = undefined
    if (this.win && !this.win.isDestroyed()) this.win.close()
    return this.state()
  }

  /** Live status / title pushes for the room being shown (it starts and stops with the room). */
  observe(roomId: number, liveStatus?: LiveStatus, title?: string): void {
    if (!this.win || this.room?.roomId !== roomId) return
    if ((liveStatus === undefined || liveStatus === this.room.liveStatus) && (title === undefined || title === this.room.subtitle)) return
    this.room = { ...this.room, ...(liveStatus !== undefined ? { liveStatus } : {}), ...(title !== undefined ? { subtitle: title } : {}) }
    this.publish()
  }

  roomClosed(roomId: number): void {
    if (this.restore?.roomId === roomId) this.restore = undefined
    if (this.room?.roomId === roomId) this.close()
  }

  /** Called twice on the way out (before-quit, the main window closing); only a position not yet written is written. */
  dispose(): void {
    if (this.saveTimer !== undefined) this.save()
    if (this.win && !this.win.isDestroyed()) this.win.destroy()
    this.win = undefined
  }

  private publish(): void {
    const state = this.state()
    this.deps.publish(state)
    // A window the main page draws has no page of its own to tell.
    if (!this.hosted && this.win && !this.win.isDestroyed()) this.win.webContents.send(IPC.popoutChanged, state)
  }

  /** Synchronous and replacing the file whole (replaceSmallFileSync), as the overlay's: a few dozen bytes. */
  private save(): void {
    clearTimeout(this.saveTimer)
    this.saveTimer = undefined
    if (!replaceSmallFileSync(this.deps.file, JSON.stringify({ bounds: this.bounds }, null, 2))) console.warn('[popout] position not saved')
  }
}

import { readFile } from 'node:fs/promises'
import type { Rectangle } from 'electron'
import type { UiWindow } from './layered-window'
import { replaceSmallFileSync } from './atomic-file'
import { POPOUT_DEFAULT_SIZE, POPOUT_MIN_SIZE, type PopoutState } from '../shared/player'
import type { LiveStatus } from '../shared/types'
import { fitBounds } from './overlay'

interface Deps {
  /** Position and size only; the room is not remembered. */
  file: string
  displays: () => { workAreas: Rectangle[]; primary: Rectangle }
  publish: (state: PopoutState) => void
}

/**
 * Our own picture-in-picture: an always-on-top window that plays one room. Chromium's built-in one cannot hide its
 * seek bar or choose its buttons, and Document Picture-in-Picture is not available in Electron.
 */
export class PopoutService {
  private win?: UiWindow
  private dragOrigin?: Rectangle
  private room?: Omit<PopoutState, 'open'>
  private bounds?: Partial<Rectangle>
  private saveTimer?: ReturnType<typeof setTimeout>
  /**
   * The main page opens the window itself (`window.open`) and draws it, so `open` only notes the room and `adopt`
   * receives the window Electron made for that page. The room is not published until the window exists, so a window
   * that never comes leaves the picture where it was.
   */
  private requested?: Omit<PopoutState, 'open'>
  /**
   * The room the window showed when its page went (a reload, a crash). The next page gets it back and opens the window
   * again itself (`takeRestore`), so the picture window outlives a reload of the main page.
   */
  private restore?: Omit<PopoutState, 'open'>

  constructor(private readonly deps: Deps) {}

  /** The page that drew the window is gone: the window goes with it, and its room is kept for the next page. */
  releaseWindow(): void {
    this.requested = undefined
    if (!this.win) return
    if (this.room) this.restore = { ...this.room }
    if (!this.win.isDestroyed()) this.win.destroy()
  }

  /** For the next page: the room to open its picture window for again, once. */
  takeRestore(): number | undefined {
    const room = this.restore
    this.restore = undefined
    return room?.roomId
  }

  /** Where the page's window may open; nothing unless a room was asked for and no window is up. */
  childBounds(): Rectangle | undefined {
    if (!this.requested || this.win) return undefined
    const { workAreas, primary } = this.deps.displays()
    return fitBounds(this.bounds, workAreas, primary, POPOUT_DEFAULT_SIZE, POPOUT_MIN_SIZE)
  }

  /** The window the page opened. One that nobody asked for is closed again. */
  adopt(win: UiWindow, initialBounds?: Rectangle): void {
    const room = this.requested
    if (!room || this.win) { win.destroy(); return }
    this.requested = undefined
    if (initialBounds) this.bounds = initialBounds
    this.track(win)
    this.dragOrigin = undefined
    this.room = room
    this.publish()
  }

  async load(): Promise<void> {
    try { this.bounds = (JSON.parse(await readFile(this.deps.file, 'utf8')) as { bounds?: Partial<Rectangle> }).bounds }
    catch { /* first run */ }
  }

  state(): PopoutState { return { open: !!this.win, ...this.room } }

  open(room: { roomId: number; title: string; subtitle?: string; liveStatus?: LiveStatus }): PopoutState {
    if (!this.win) { this.requested = { ...room }; return this.state() }
    this.dragOrigin = undefined
    this.room = { ...room }
    this.publish()
    return this.state()
  }

  private remember(bounds: Rectangle): void {
    this.bounds = bounds
    clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => this.save(), 500)
    // `dispose` writes whatever is pending, so this timer alone never needs to keep the process alive.
    this.saveTimer.unref?.()
  }

  // On fractional Windows scales even the same requested size reads back differently at
  // different positions. Only a user resize should replace the size used for the next move.
  private moveBounds(current: Rectangle): Rectangle {
    if (process.platform !== 'win32') return current
    return { ...current, width: this.bounds?.width ?? current.width, height: this.bounds?.height ?? current.height }
  }

  private track(win: UiWindow): void {
    this.win = win
    win.on('moved', () => { if (!win.isDestroyed()) this.remember(this.moveBounds(win.getBounds())) })
    win.on('resized', () => { if (!win.isDestroyed()) this.remember(win.getBounds()) })
    win.on('closed', () => {
      if (this.win !== win) return
      this.win = undefined
      this.room = undefined
      this.publish()
    })
  }

  /** Deltas are measured from pointer-down, never from the moving window or the previous frame. */
  drag(roomId: unknown, dx: unknown, dy: unknown, first: unknown): void {
    const win = this.win
    if (!win || win.isDestroyed() || this.room?.roomId !== roomId || win.isFullScreen()) return
    if (typeof first !== 'boolean' || typeof dx !== 'number' || typeof dy !== 'number') return
    const origin = first ? this.moveBounds(win.getBounds()) : this.dragOrigin
    if (!origin) return
    const x = origin.x + dx, y = origin.y + dy
    if (![x, y].every(n => Number.isInteger(n) && n >= -2147483648 && n <= 2147483647)) return
    this.dragOrigin = origin
    if (process.platform !== 'win32') { win.setPosition(x, y); return }
    // setPosition feeds the rounded size back on each pointer move. setBounds does
    // not send the native end-of-move event, so also persist the new position here.
    const next = { ...origin, x, y }
    win.setBounds(next)
    this.remember(next)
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
    // Closed between `open` and the page's `window.open`: that window is refused rather than shown for a room that is gone.
    if (this.requested?.roomId === roomId) this.requested = undefined
    if (this.room?.roomId === roomId) this.close()
  }

  /** Called twice on the way out (before-quit, the main window closing); only a position not yet written is written. */
  dispose(): void {
    if (this.saveTimer !== undefined) this.save()
    if (this.win && !this.win.isDestroyed()) this.win.destroy()
    this.win = undefined
  }

  /** The window is drawn by the main page, which hears it here; it has no page of its own to tell. */
  private publish(): void { this.deps.publish(this.state()) }

  /** Synchronous and replacing the file whole (replaceSmallFileSync), as the overlay's: a few dozen bytes. */
  private save(): void {
    clearTimeout(this.saveTimer)
    this.saveTimer = undefined
    if (!replaceSmallFileSync(this.deps.file, JSON.stringify({ bounds: this.bounds }, null, 2))) console.warn('[popout] position not saved')
  }
}

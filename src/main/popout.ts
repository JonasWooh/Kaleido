import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { Rectangle } from 'electron'
import type { UiWindow } from './layered-window'
import { IPC } from '../shared/ipc'
import { POPOUT_DEFAULT_SIZE, POPOUT_MIN_SIZE, type PopoutState } from '../shared/player'
import type { LiveStatus } from '../shared/types'
import { fitBounds } from './overlay'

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

  constructor(private readonly deps: Deps) {}

  async load(): Promise<void> {
    try { this.bounds = (JSON.parse(await readFile(this.deps.file, 'utf8')) as { bounds?: Partial<Rectangle> }).bounds }
    catch { /* first run */ }
  }

  state(): PopoutState { return { open: !!this.win, ...this.room } }

  open(room: { roomId: number; title: string; subtitle?: string; liveStatus?: LiveStatus }): PopoutState {
    this.room = { ...room }
    if (!this.win) {
      const { workAreas, primary } = this.deps.displays()
      const win = this.deps.createWindow(fitBounds(this.bounds, workAreas, primary, POPOUT_DEFAULT_SIZE, POPOUT_MIN_SIZE))
      this.win = win
      const remember = (): void => {
        if (win.isDestroyed()) return
        this.bounds = win.getBounds()
        clearTimeout(this.saveTimer)
        this.saveTimer = setTimeout(() => void this.save(), 500)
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
    this.publish()
    return this.state()
  }

  close(): PopoutState {
    if (this.win && !this.win.isDestroyed()) this.win.close()
    return this.state()
  }

  /** Live status / title pushes for the room being shown (it starts and stops with the room). */
  observe(roomId: number, liveStatus?: LiveStatus, title?: string): void {
    if (!this.win || this.room?.roomId !== roomId) return
    if ((liveStatus === undefined || liveStatus === this.room.liveStatus) && (!title || title === this.room.subtitle)) return
    this.room = { ...this.room, ...(liveStatus !== undefined ? { liveStatus } : {}), ...(title ? { subtitle: title } : {}) }
    this.publish()
  }

  roomClosed(roomId: number): void { if (this.room?.roomId === roomId) this.close() }

  dispose(): void {
    clearTimeout(this.saveTimer)
    void this.save()
    if (this.win && !this.win.isDestroyed()) this.win.destroy()
    this.win = undefined
  }

  private publish(): void {
    const state = this.state()
    this.deps.publish(state)
    if (this.win && !this.win.isDestroyed()) this.win.webContents.send(IPC.popoutChanged, state)
  }

  private async save(): Promise<void> {
    try {
      await mkdir(dirname(this.deps.file), { recursive: true })
      await writeFile(this.deps.file, JSON.stringify({ bounds: this.bounds }, null, 2), 'utf8')
    } catch (error) { console.warn('[popout] position not saved', error) }
  }
}

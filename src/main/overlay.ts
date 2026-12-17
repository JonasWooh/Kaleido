import { DEFAULT_DISPLAY, displayFilter, normalizeDisplay } from '../shared/display'
import type { DisplayPreferences } from '../shared/community'
import { readFile } from 'node:fs/promises'
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Rectangle, WebContents, WebContentsView } from 'electron'
import type { UiWindow } from './layered-window'
import {
  normalizeOverlayPreferences, overlayShowsEvent, OVERLAY_MIN_SIZE, OVERLAY_SHORTCUT, type OverlayPreferences, type OverlayState, type OverlayVideoPosition, validOverlayPatch, validOverlayVideoPosition,
} from '../shared/overlay'
import { IPC } from '../shared/ipc'
import type { ChatEvent, LiveStatus, RoomEventBatch } from '../shared/types'

/** How much of a saved window must still be on some display, otherwise it is placed again. */
const MIN_VISIBLE = 80
const SAVE_DELAY_MS = 500

/**
 * Keeps the saved position when it is still on a display (monitors change); otherwise bottom-right of the primary one.
 * Shared by the overlay and the picture window, which pass their own default and minimum sizes.
 */
export function fitBounds(saved: Partial<Rectangle> | undefined, workAreas: Rectangle[], primary: Rectangle,
  size: { width: number; height: number } = { width: 380, height: 460 }, min: { width: number; height: number } = OVERLAY_MIN_SIZE): Rectangle {
  const valid = saved && [saved.x, saved.y, saved.width, saved.height].every((n) => Number.isSafeInteger(n))
  if (valid) {
    const b = { x: saved.x!, y: saved.y!, width: Math.max(min.width, saved.width!), height: Math.max(min.height, saved.height!) }
    const visible = workAreas.some((a) =>
      Math.min(b.x + b.width, a.x + a.width) - Math.max(b.x, a.x) >= MIN_VISIBLE &&
      Math.min(b.y + b.height, a.y + a.height) - Math.max(b.y, a.y) >= MIN_VISIBLE)
    if (visible) return b
  }
  const width = Math.min(size.width, primary.width), height = Math.min(size.height, primary.height)
  return { x: primary.x + primary.width - width - 24, y: primary.y + primary.height - height - 24, width, height }
}

interface Deps {
  /** Settings file (position, size, style); the room itself is not remembered. */
  file: string
  createWindow: (bounds: Rectangle) => UiWindow
  displays: () => { workAreas: Rectangle[]; primary: Rectangle }
  shortcuts: { register: (accelerator: string, run: () => void) => boolean; unregister: (accelerator: string) => void }
  publish: (state: OverlayState) => void
  /** Option B: puts the page the main page opened for the picture into a view (`new WebContentsView({ webContents })`). */
  pictureView?: (contents: WebContents) => WebContentsView
}

export class OverlayService {
  private display = DEFAULT_DISPLAY
  private matchesDisplay = displayFilter(this.display).event
  setDisplay(value: DisplayPreferences): void {
    this.display = normalizeDisplay(value)
    this.matchesDisplay = displayFilter(this.display).event
    this.publish()
  }
  private win?: UiWindow
  private roomId?: number
  private roomName?: string
  private liveStatus?: LiveStatus
  private locked = false
  private shortcutRegistered = false
  private prefs: OverlayPreferences = normalizeOverlayPreferences(undefined)
  private bounds?: Partial<Rectangle>
  private saveTimer?: ReturnType<typeof setTimeout>
  private videoPositionPreview?: OverlayVideoPosition
  /**
   * Option B (player-dom.ts): the main page plays every room itself, so it also draws this window's picture, into a
   * page of its own that becomes `picture`, a view under this window's page. This page draws the controls over it.
   */
  private hosted = false
  /** The contents are kept apart: a view no longer gives its contents once they are destroyed. */
  private picture?: { view: WebContentsView; contents: WebContents }

  constructor(private readonly deps: Deps) {}

  setHosted(hosted: boolean): void {
    if (this.hosted === hosted) return
    this.hosted = hosted
    this.videoPositionPreview = undefined
    this.dropPicture()
    this.publish()
  }

  /** Whether the main page may give this window its picture now: open on a room, set to show the picture. */
  wantsPicture(): boolean {
    return this.hosted && !!this.deps.pictureView && !!this.win && !this.win.isDestroyed() && this.roomId !== undefined && this.prefs.showVideo
  }

  /**
   * The page the main page opened for the picture. It fills the window under the messages and never takes input: the
   * page above gets every click, as it does over a native picture. Returned as Electron's `createWindow` requires, also
   * when it is no longer wanted; it is then closed a moment later.
   */
  adoptPicture(contents: WebContents): WebContents {
    const win = this.win
    if (!win || !this.wantsPicture()) {
      setImmediate(() => { if (!contents.isDestroyed()) contents.close() })
      return contents
    }
    this.dropPicture()
    const view = this.deps.pictureView!(contents)
    const picture = { view, contents }
    view.setBackgroundColor('#00000000')
    // Drawn whatever happens to the main window, which may be minimized under this always-on-top one.
    contents.setBackgroundThrottling(false)
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.on('will-navigate', event => event.preventDefault())
    contents.once('destroyed', () => {
      if (this.picture !== picture) return
      this.picture = undefined
      if (!win.isDestroyed()) win.contentView.removeChildView(view)
    })
    win.contentView.addChildView(view, 0)
    this.picture = picture
    this.fitPicture()
    return contents
  }

  /** The page that drew the picture is gone; the window keeps its mode and shows messages until it gets a new one. */
  releasePicture(): void { this.dropPicture() }

  private dropPicture(): void {
    const picture = this.picture
    if (!picture) return
    this.picture = undefined
    if (this.win && !this.win.isDestroyed()) this.win.contentView.removeChildView(picture.view)
    if (!picture.contents.isDestroyed()) picture.contents.close()
  }

  private fitPicture(): void {
    if (!this.picture || !this.win || this.win.isDestroyed()) return
    const [width, height] = this.win.getContentSize()
    if (width > 0 && height > 0) this.picture.view.setBounds({ x: 0, y: 0, width, height })
  }

  async load(): Promise<void> {
    try {
      const stored = JSON.parse(await readFile(this.deps.file, 'utf8')) as { preferences?: unknown; bounds?: Partial<Rectangle> }
      this.prefs = normalizeOverlayPreferences(stored.preferences)
      this.bounds = stored.bounds
    } catch { /* first run or unreadable: defaults */ }
  }

  state(): OverlayState {
    return { open: !!this.win, roomId: this.roomId, roomName: this.roomName, liveStatus: this.liveStatus, locked: this.locked,
      display: this.display, preferences: { ...this.prefs, videoPosition: { ...this.prefs.videoPosition } },
      ...(this.hosted ? { pagePicture: true } : {}), videoPositionPreview: this.videoPositionPreview && { ...this.videoPositionPreview }, shortcut: OVERLAY_SHORTCUT, shortcutRegistered: this.shortcutRegistered }
  }

  /** Opens the window for a room, or switches it to that room. It starts unlocked so it can be placed. */
  open(roomId: number, roomName: string, liveStatus?: LiveStatus): OverlayState {
    this.videoPositionPreview = undefined
    this.roomId = roomId
    this.roomName = roomName
    this.liveStatus = liveStatus
    if (!this.win) {
      const { workAreas, primary } = this.deps.displays()
      const win = this.deps.createWindow(fitBounds(this.bounds, workAreas, primary))
      this.win = win
      this.locked = false
      const remember = (): void => {
        if (win.isDestroyed()) return
        this.bounds = win.getBounds()
        this.scheduleSave()
      }
      win.on('moved', remember)
      win.on('resized', remember)
      win.on('resize', () => this.fitPicture())
      win.on('closed', () => {
        if (this.win !== win) return
        this.videoPositionPreview = undefined
        this.win = undefined
        this.roomId = undefined
        this.roomName = undefined
        this.liveStatus = undefined
        this.dropPicture()
        this.unregister()
        this.publish()
      })
      this.shortcutRegistered = this.deps.shortcuts.register(OVERLAY_SHORTCUT, () => { if (this.win) this.setLocked(!this.locked) })
    } else {
      this.win.webContents.send(IPC.overlayReset)
    }
    this.publish()
    return this.state()
  }

  close(): OverlayState {
    this.videoPositionPreview = undefined
    if (this.win && !this.win.isDestroyed()) this.win.close()
    return this.state()
  }

  setLocked(locked: unknown): OverlayState {
    if (typeof locked !== 'boolean') throw new Error('无效的锁定状态')
    if (!this.win) throw new Error('置顶弹幕窗没有打开')
    this.locked = locked
    if (locked) this.videoPositionPreview = undefined
    // `forward` keeps hover working for the page, but clicks reach the window underneath.
    this.win.setIgnoreMouseEvents(locked, { forward: true })
    this.win.setFocusable(!locked)
    if (locked) this.win.blur()
    this.publish()
    return this.state()
  }

  update(patch: unknown): OverlayState {
    if (!validOverlayPatch(patch)) throw new Error('无效的置顶弹幕窗设置')
    this.prefs = normalizeOverlayPreferences({ ...this.prefs, ...patch })
    if ('videoPosition' in patch || !this.prefs.showVideo) this.videoPositionPreview = undefined
    if (!this.prefs.showVideo) this.dropPicture()
    // Dragging the background slider sends a patch per step; they share one write.
    this.scheduleSave()
    this.publish()
    return this.state()
  }

  previewVideoPosition(value: unknown): OverlayState {
    if (value !== null && (!validOverlayVideoPosition(value) || !this.win || this.locked || !this.prefs.showVideo)) throw new Error('当前无法调整画面位置')
    this.videoPositionPreview = value === null ? undefined : { ...(value as OverlayVideoPosition) }
    this.publish()
    return this.state()
  }

  /** From the page's own resize grip (a transparent window has no usable system frame). */
  resize(width: unknown, height: unknown): void {
    if (!this.win || this.locked || !Number.isFinite(width) || !Number.isFinite(height)) return
    const b = this.win.getBounds()
    this.win.setBounds({ ...b, width: Math.max(OVERLAY_MIN_SIZE.width, Math.min(4000, Math.round(width as number))),
      height: Math.max(OVERLAY_MIN_SIZE.height, Math.min(4000, Math.round(height as number))) })
    // A size set here raises `resize` but never `resized` (that one follows the system's own sizing), so it is kept
    // here. Read back: the system may clamp what was asked. A drag's steps share one write.
    this.bounds = this.win.getBounds()
    this.scheduleSave()
  }

  forward(batches: readonly RoomEventBatch[]): void {
    if (!this.win || this.win.isDestroyed() || this.roomId === undefined) return
    const events: ChatEvent[] = []
    for (const batch of batches) {
      if (batch.roomId !== this.roomId) continue
      for (const event of batch.events) {
        // The window shows what is being said now; danmaku read back from the recent list are for the column.
        if (event.kind === 'danmaku' && event.recent) continue
        if (overlayShowsEvent(event, this.prefs) && this.matchesDisplay(event)) events.push(event)
      }
    }
    if (events.length) this.win.webContents.send(IPC.overlayEvents, events)
  }

  /** Pushes for the shown room, for the picture's "starts when the stream starts" state. */
  observe(roomId: number, liveStatus?: LiveStatus): void {
    if (!this.win || roomId !== this.roomId || liveStatus === undefined || liveStatus === this.liveStatus) return
    this.liveStatus = liveStatus
    this.publish()
  }

  /** The column closed in the main window: the overlay has nothing left to show. */
  roomClosed(roomId: number): void {
    if (roomId === this.roomId) this.close()
  }

  dispose(): void {
    this.save()
    this.unregister()
    this.dropPicture()
    if (this.win && !this.win.isDestroyed()) this.win.destroy()
    this.win = undefined
  }

  private unregister(): void {
    if (this.shortcutRegistered) this.deps.shortcuts.unregister(OVERLAY_SHORTCUT)
    this.shortcutRegistered = false
  }

  /** Both windows follow the same state: the main window for its buttons, the overlay for its look. */
  private publish(): void {
    const state = this.state()
    this.deps.publish(state)
    // The main page's picture page reads the overlay's state in the main page itself.
    if (this.win && !this.win.isDestroyed()) for (const view of this.win.contentView.children) {
      if (view !== this.picture?.view && 'webContents' in view) {
        // A view gives no contents any more once they are destroyed.
        const contents = (view as WebContentsView).webContents as WebContents | undefined
        if (contents && !contents.isDestroyed()) contents.send(IPC.overlayChanged, state)
      }
    }
  }

  private scheduleSave(): void {
    clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => this.save(), SAVE_DELAY_MS)
    // `dispose` writes whatever is pending, so this timer alone never needs to keep the process alive.
    this.saveTimer.unref?.()
  }

  /**
   * Synchronous on purpose: the file is a few hundred bytes, writes can then never overlap or finish out of order, and
   * the last change is on disk before the app exits. Written beside the file and renamed over it, so a failed write
   * leaves the previous settings readable.
   */
  private save(): void {
    clearTimeout(this.saveTimer)
    this.saveTimer = undefined
    const text = JSON.stringify({ preferences: this.prefs, bounds: this.bounds }, null, 2)
    const temporary = `${this.deps.file}.tmp`
    try {
      mkdirSync(dirname(this.deps.file), { recursive: true })
      writeFileSync(temporary, text, 'utf8')
      renameSync(temporary, this.deps.file)
    } catch (error) {
      // Another program may briefly hold the file open on Windows, which fails the rename.
      try { writeFileSync(this.deps.file, text, 'utf8') } catch { console.warn('[overlay] settings not saved', error) }
      try { rmSync(temporary, { force: true }) } catch { /* nothing to remove */ }
    }
  }
}

import type { BrowserWindow, HandlerDetails, WebContents, WindowOpenHandlerResponse } from 'electron'
import { IPC } from '../shared/ipc'
import { OVERLAY_PICTURE_WINDOW_NAME } from '../shared/overlay'
import { POPOUT_MIN_SIZE, POPOUT_WINDOW_NAME, type PlayerHostState } from '../shared/player'
import { isReloadInput, markAuxiliaryWindow, type UiWindow } from './layered-window'
import { configureFloatingWindow, pictureWindowOptions } from './floating-window'
import { isCovered } from './window-cover'
import type { PlayerViewService } from './player-view'
import type { PlaybackCoordinator } from './playback'
import type { PopoutService } from './popout'
import type { OverlayService } from './overlay'

interface Deps {
  window: () => UiWindow | null
  playerView: Pick<PlayerViewService, 'setDomHost'>
  playback: Pick<PlaybackCoordinator, 'releaseClient'>
  popout: Pick<PopoutService, 'setHosted' | 'releaseWindow' | 'takeRestore' | 'childBounds' | 'adopt'>
  overlay: Pick<OverlayService, 'setHosted' | 'releasePicture' | 'wantsPicture' | 'adoptPicture'>
}

/**
 * Option B of plan-video-in-dom: the main page decodes and draws every picture. The picture window is a window that
 * page opens for itself, and the overlay's picture a page it opens that becomes a view under the overlay's messages.
 * This is the main process's side of one such round: which page hosts, what it may open, and taking everything back
 * when the page reloads, crashes or closes. A page that never declares option B runs as before.
 */
export function createDomPlayerHost(deps: Deps) {
  const watched = new WeakSet<WebContents>()
  let host: WebContents | undefined
  const hidden = (): boolean => {
    const win = deps.window()
    // On a Mac a window that is open with nothing of it on screen (covered whole, on another Space) is out of sight too.
    return !win || win.isDestroyed() || win.isMinimized() || !win.isVisible() || isCovered(win)
  }
  /**
   * The page is gone (or starting over): its picture window, its sessions and its leases go with it. The overlay loses
   * only its picture and stays as it is, messages only, until the next page says how pictures live: falling back to a
   * native picture meanwhile would start a stream of its own on every reload of the main window. The picture window's
   * room is kept, and the next page opens that window again.
   */
  const end = (contents: WebContents): void => {
    if (host !== contents) return
    host = undefined
    deps.popout.releaseWindow()
    deps.overlay.releasePicture()
    deps.playerView.setDomHost(undefined)
    deps.playback.releaseClient(contents.id)
    if (!contents.isDestroyed()) contents.setBackgroundThrottling(true)
  }
  const watch = (contents: WebContents, win: UiWindow): void => {
    if (watched.has(contents)) return
    watched.add(contents)
    contents.on('did-start-navigation', details => { if (details.isMainFrame && !details.isSameDocument) end(contents) })
    contents.on('render-process-gone', () => end(contents))
    contents.once('destroyed', () => end(contents))
    // With throttling off the page always reads as visible, so it is told when its window really is out of sight.
    const visibility = (): void => {
      // The native event comes before the window's own state has changed.
      setImmediate(() => { if (host === contents && !contents.isDestroyed()) contents.send(IPC.windowVisibility, hidden()) })
    }
    for (const name of ['minimize', 'restore', 'hide', 'show'] as const) win.on(name as 'minimize', visibility)
  }
  return {
    get host(): WebContents | undefined { return host },
    /** The main page says, once per load and before it plays anything, where pictures live this round. */
    declare(sender: WebContents, inDom: unknown): PlayerHostState {
      const win = deps.window()
      if (!win || win.isDestroyed() || win.webContents !== sender) throw new Error('仅主窗口可选择画面模式')
      if (host) end(host)
      deps.overlay.setHosted(inDom === true)
      deps.popout.setHosted(inDom === true)
      if (inDom === true) {
        host = sender
        // The page keeps decoding for its picture window while its own window is minimized or hidden.
        sender.setBackgroundThrottling(false)
        deps.playerView.setDomHost(sender)
        watch(sender, win)
      }
      const popout = host === sender ? deps.popout.takeRestore() : undefined
      return { inDom: host === sender, hidden: hidden(), ...(popout !== undefined ? { popout } : {}) }
    },
    /** For the main window's open handler: the answer for the two pages the main page draws, nothing for any other. */
    windowOpen(details: Pick<HandlerDetails, 'url' | 'frameName'>): WindowOpenHandlerResponse | undefined {
      if (details.frameName === OVERLAY_PICTURE_WINDOW_NAME) {
        if (!host || details.url !== 'about:blank' || !deps.overlay.wantsPicture()) return { action: 'deny' }
        // Not a window: Electron hands over the page it made, and the overlay puts it under its messages.
        return { action: 'allow', createWindow: options => deps.overlay.adoptPicture((options as { webContents: WebContents }).webContents) }
      }
      if (details.frameName !== POPOUT_WINDOW_NAME) return undefined
      const bounds = host && details.url === 'about:blank' ? deps.popout.childBounds() : undefined
      if (!bounds) return { action: 'deny' }
      return { action: 'allow', overrideBrowserWindowOptions: {
        ...bounds, minWidth: POPOUT_MIN_SIZE.width, minHeight: POPOUT_MIN_SIZE.height, show: false, frame: false, backgroundColor: '#000000',
        ...pictureWindowOptions,
        resizable: true, maximizable: false, minimizable: false, fullscreenable: true, skipTaskbar: true, alwaysOnTop: true, title: '小窗播放',
        webPreferences: { backgroundThrottling: false },
      } }
    },
    /** The window Electron made for an allowed request. It shows nothing of its own and never navigates. */
    adopt(child: BrowserWindow, details: { frameName: string }): void {
      if (details.frameName !== POPOUT_WINDOW_NAME) { child.destroy(); return }
      markAuxiliaryWindow(child)
      // Said again here: the picture window must keep drawing whatever happens to its opener's window.
      child.webContents.setBackgroundThrottling(false)
      // A frameless window can come out a few pixels off the size it was created with; reopening would then creep
      // larger every time (E6 saw 642×361 come back as 646×364). The remembered bounds are applied exactly.
      const bounds = deps.popout.childBounds()
      if (bounds) child.setBounds(bounds)
      child.setAspectRatio(16 / 9)
      configureFloatingWindow(child)
      child.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      child.webContents.on('will-navigate', event => event.preventDefault())
      // Reloading would replace the document the main page draws into with an empty one.
      child.webContents.on('before-input-event', (event, input) => {
        if (input.type === 'keyDown' && (isReloadInput(input) || input.code === 'F5')) event.preventDefault()
      })
      deps.popout.adopt(child as unknown as UiWindow)
      if (!child.isDestroyed()) child.showInactive()
    },
  }
}
export type DomPlayerHost = ReturnType<typeof createDomPlayerHost>

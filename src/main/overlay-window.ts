import { createLayeredWindow, type UiWindow } from './layered-window'
import type { Rectangle } from 'electron'
import { OVERLAY_MIN_SIZE } from '../shared/overlay'
import { POPOUT_MIN_SIZE } from '../shared/player'

/** The picture window: frameless, always on top, 16:9, out of the taskbar, shown without taking focus. */
export function createPopoutWindow(bounds: Rectangle, options: { preload: string; load: (win: UiWindow) => void; offscreen?: boolean }): UiWindow {
  const win = createLayeredWindow({
    ...bounds,
    minWidth: POPOUT_MIN_SIZE.width,
    minHeight: POPOUT_MIN_SIZE.height,
    show: false,
    frame: false,
    // A macOS panel can float over a different application's fullscreen Space.
    ...(process.platform === 'darwin' ? { type: 'panel', acceptFirstMouse: true } : {}),
    // Opaque, so the system frame resizes it reliably (unlike the transparent overlay).
    backgroundColor: '#000000',
    resizable: true,
    maximizable: false,
    minimizable: false,
    fullscreenable: true,
    skipTaskbar: true,
    alwaysOnTop: true,
    title: '小窗播放',
    webPreferences: {
      preload: options.preload,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      ...(options.offscreen ? { offscreen: true } : {}),
    },
  })
  win.setBounds(bounds)
  win.setAspectRatio(16 / 9)
  win.setAlwaysOnTop(true, 'screen-saver')
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  if (!options.offscreen) win.webContents.once('did-finish-load', () => win.showInactive())
  options.load(win)
  return win
}

/**
 * Transparent, frameless, always on top and kept out of the taskbar; it never steals focus when it appears.
 * `load` puts the renderer's `#overlay` page in it. `offscreen` is for tests only. Layered like the other windows, so
 * the room's picture can sit under the messages: a child of a BrowserWindow's own view would cover its page instead.
 */
export function createOverlayWindow(bounds: Rectangle, options: { preload: string; load: (win: UiWindow) => void; offscreen?: boolean }): UiWindow {
  const win = createLayeredWindow({
    ...bounds,
    minWidth: OVERLAY_MIN_SIZE.width,
    minHeight: OVERLAY_MIN_SIZE.height,
    show: false,
    frame: false,
    // A macOS panel can float over a different application's fullscreen Space.
    ...(process.platform === 'darwin' ? { type: 'panel', acceptFirstMouse: true } : {}),
    transparent: true,
    backgroundColor: '#00000000',
    // Transparent windows resize unreliably through the system frame; the page has its own grip.
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    alwaysOnTop: true,
    title: '置顶弹幕',
    webPreferences: {
      preload: options.preload,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      ...(options.offscreen ? { offscreen: true } : {}),
    },
  })
  // Frameless transparent windows can come out a few pixels off the constructor size on Windows; reopening would then
  // creep wider every time. Apply the same saved bounds on both desktops.
  win.setBounds(bounds)
  // Above full-screen (borderless) games and players; exclusive full-screen apps still cover it.
  win.setAlwaysOnTop(true, 'screen-saver')
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  if (!options.offscreen) win.webContents.once('did-finish-load', () => win.showInactive())
  options.load(win)
  return win
}

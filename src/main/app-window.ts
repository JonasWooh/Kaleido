import { app, screen, shell } from 'electron'
import { join } from 'node:path'
import { createLayeredWindow, type UiWindow } from './layered-window'
import { prepareStartup, traceStartup } from './startup'
import { readWindowState, restoredBounds, trackWindowState } from './window-state'

const MIN_WINDOW = { width: 720, height: 480 }

export function createWindow(): UiWindow {
  const stateFile = join(app.getPath('userData'), 'window-state.json')
  const saved = readWindowState(stateFile)
  const bounds = restoredBounds(saved, screen.getAllDisplays().map(d => d.workArea), screen.getPrimaryDisplay().workArea, MIN_WINDOW)
  if (process.platform === 'darwin' && !app.isPackaged) app.dock?.setIcon(join(app.getAppPath(), 'build/icon-mac.png'))
  const win = createLayeredWindow({
    show: false,
    width: 1280,
    height: 820,
    ...bounds,
    minWidth: MIN_WINDOW.width,
    minHeight: MIN_WINDOW.height,
    title: 'LapChat Nexus',
    backgroundColor: '#14151a',
    // Packaged apps carry their own icon. macOS development uses the Dock icon above.
    ...(app.isPackaged || process.platform === 'darwin' ? {} : { icon: join(__dirname, '../../build/icon.png') }),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  }, traceStartup)
  prepareStartup(win)
  if (saved.maximized) win.once('show', () => win.maximize())
  trackWindowState(win, stateFile)

  // Links (e.g. a streamer's space page) open in the system browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })

  loadRenderer(win)
  return win
}

/** The overlay is the same renderer bundle; `#overlay` makes main.tsx render the overlay page instead of the app. */
export function loadRenderer(win: UiWindow, hash?: string): void {
  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(`${process.env.ELECTRON_RENDERER_URL}${hash ? `#${hash}` : ''}`).catch(error => console.error('[startup] 页面加载失败', error))
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'), hash ? { hash } : undefined).catch(error => console.error('[startup] 页面加载失败', error))
  }
}



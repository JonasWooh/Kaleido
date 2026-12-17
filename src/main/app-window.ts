import { app, screen, shell } from 'electron'
import { join } from 'node:path'
import { createLayeredWindow, type UiWindow } from './layered-window'
import type { DomPlayerHost } from './player-dom'
import { markIpcPage } from './ipc-handler'
import { prepareStartup, traceStartup } from './startup'
import { samePage } from './reconnect'
import { readWindowState, restoredBounds, trackWindowState } from './window-state'

const MIN_WINDOW = { width: 720, height: 480 }

export function createWindow(pictures?: Pick<DomPlayerHost, 'windowOpen' | 'adopt'>): UiWindow {
  const stateFile = join(app.getPath('userData'), 'window-state.json')
  const saved = readWindowState(stateFile)
  const bounds = restoredBounds(saved, screen.getAllDisplays().map(d => d.workArea), screen.getPrimaryDisplay().workArea, MIN_WINDOW)
  const win = createLayeredWindow({
    show: false,
    width: 1280,
    height: 820,
    ...bounds,
    minWidth: MIN_WINDOW.width,
    minHeight: MIN_WINDOW.height,
    title: 'Kaleido',
    backgroundColor: '#14151a',
    // The packaged exe carries its own icon; while developing, the window would show Electron's.
    // On Windows the .ico has hand-rendered small sizes for the title bar and taskbar.
    ...(app.isPackaged ? {} : { icon: join(__dirname, '../../build', process.platform === 'win32' ? 'icon.ico' : 'icon.png') }),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      additionalArguments: ['--kaleido-main-ui'],
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  }, traceStartup)
  prepareStartup(win, saved.maximized === true)
  trackWindowState(win, stateFile)

  // Links (e.g. a streamer's space page) open in the system browser, never inside the app.
  // The one window the page may open is its own picture window (option B), and only while the main process expects it.
  win.webContents.setWindowOpenHandler((details) => {
    const picture = pictures?.windowOpen(details)
    if (picture) return picture
    if (details.url.startsWith('https://')) void shell.openExternal(details.url)
    return { action: 'deny' }
  })
  if (pictures) win.webContents.on('did-create-window', (child, details) => pictures.adopt(child, details))
  // The window only ever shows the app's own page. A file dropped on it, or a link that slipped past the open handler,
  // would otherwise replace the page (ending reservations and 独轮车) and hand that document the preload's API.
  win.webContents.on('will-navigate', (event, url) => { if (!samePage(win.webContents.getURL(), url)) event.preventDefault() })

  // The one page that may call every IPC channel (ipc-handler.ts).
  markIpcPage(win.webContents, 'main')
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



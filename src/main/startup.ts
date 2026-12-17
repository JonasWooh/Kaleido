import { app, ipcMain } from 'electron'
import { IPC } from '../shared/ipc'
import type { UiWindow } from './layered-window'
import { revealWindow } from './window-state'

/** Process-relative timings include the gap before the application entry executes. */
export function traceStartup(stage: string): void {
  if (!app.isPackaged) console.info(`[startup] +${Math.round(performance.now())}ms ${stage}`)
}

traceStartup('入口执行')

/** `maximized`: the window was maximized when it was last closed, and opens that way (window-state.ts). */
export function prepareStartup(win: UiWindow, maximized = false): void {
  const stages = new Set<string>()
  let revealed = false
  const report = (event: Electron.IpcMainEvent, stage: unknown): void => {
    if (event.sender !== win.webContents || stages.has(String(stage))) return
    const labels = { shell: '骨架就绪', paint: '内容首帧', ready: '主界面就绪' } as const
    if (stage !== 'shell' && stage !== 'paint' && stage !== 'ready') return
    stages.add(stage)
    traceStartup(labels[stage])
  }
  ipcMain.on(IPC.startup, report)
  // BaseWindow has no BrowserWindow ready-to-show event. Show once the lightweight HTML is parsed,
  // without waiting for React, login, restored rooms or a throttled hidden-window animation frame.
  const reveal = (): void => {
    if (!revealed && !win.isDestroyed()) { revealed = true; revealWindow(win, maximized); traceStartup('窗口显示') }
  }
  win.webContents.once('dom-ready', reveal)
  // An unavailable dev server must not leave an invisible process behind. Chromium owns the error page.
  win.webContents.on('did-fail-load', (_event, code, _description, _url, isMainFrame) => {
    if (isMainFrame && code !== -3) reveal()
  })
  win.webContents.on('did-start-navigation', (_event, _url, _inPlace, isMainFrame) => {
    if (isMainFrame) { stages.clear(); traceStartup('页面加载') }
  })
  win.once('closed', () => ipcMain.removeListener(IPC.startup, report))
}

import { IPC } from '../shared/ipc'
import type { UiWindow } from './layered-window'

/** macOS completes a Space transition asynchronously. Apply the latest request after the native event. */
export function bindWindowFullscreen(win: UiWindow): (on: boolean) => void {
  let transition: boolean | undefined
  let requested = win.isFullScreen()
  const request = (on: boolean) => {
    requested = on
    if (transition !== undefined || win.isDestroyed() || win.isFullScreen() === on) return
    transition = on
    win.setFullScreen(on)
  }
  const changed = (on: boolean) => {
    if (!win.webContents.isDestroyed()) win.webContents.send(IPC.windowFullscreenChanged, on)
    const completed = transition === on
    transition = undefined
    if (completed && requested !== on) request(requested)
  }
  win.on('enter-full-screen', () => changed(true))
  win.on('leave-full-screen', () => changed(false))
  return request
}

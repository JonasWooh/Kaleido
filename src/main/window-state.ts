import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { BaseWindow, Rectangle } from 'electron'
import { fitBounds } from './overlay'

export interface WindowState { bounds?: Partial<Rectangle>; maximized?: boolean }
const SAVE_DELAY_MS = 500

export function readWindowState(file: string): WindowState {
  try {
    const value = JSON.parse(readFileSync(file, 'utf8')) as WindowState
    return value && typeof value === 'object' ? { bounds: value.bounds, maximized: value.maximized === true } : {}
  } catch { return {} } // First run or an unreadable file: open at the default size.
}

/**
 * Shows the window for the first time. On Windows a hidden window that is maximized comes up maximized at once (Electron
 * shows it in that state); showing it first would draw one frame at the normal size and then jump. Elsewhere maximizing
 * does not show a hidden window, so it is shown first.
 */
export function revealWindow(win: Pick<BaseWindow, 'show' | 'maximize' | 'isVisible'>, maximized: boolean, platform: NodeJS.Platform = process.platform): void {
  if (maximized && platform === 'win32') {
    win.maximize()
    if (!win.isVisible()) win.show()
    return
  }
  win.show()
  if (maximized) win.maximize()
}

/** The saved place when it is still on a display (monitors change), otherwise nothing, so the window opens centered. */
export function restoredBounds(state: WindowState, workAreas: Rectangle[], primary: Rectangle, min: { width: number; height: number }): Rectangle | undefined {
  const b = state.bounds
  if (!b || ![b.x, b.y, b.width, b.height].every(n => Number.isSafeInteger(n))) return undefined
  const fitted = fitBounds(b, workAreas, primary, { width: b.width!, height: b.height! }, min)
  return fitted.x === b.x && fitted.y === b.y ? fitted : undefined
}

/** Follows the window and writes its size, place and maximized state. The normal bounds survive while maximized. */
export function trackWindowState(win: BaseWindow, file: string): void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const write = (): void => {
    clearTimeout(timer)
    if (win.isDestroyed() || win.isMinimized()) return
    try {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, JSON.stringify({ bounds: win.getNormalBounds(), maximized: win.isMaximized() }), 'utf8')
    } catch (error) { console.warn('[window] state not saved', error) }
  }
  const schedule = (): void => { clearTimeout(timer); timer = setTimeout(write, SAVE_DELAY_MS) }
  for (const event of ['resize', 'move', 'maximize', 'unmaximize'] as const) win.on(event as 'resize', schedule)
  win.on('close', write)
}

import type { BaseWindow } from 'electron'

/**
 * Whether nothing of a window is on screen, as macOS reports it: other windows cover it whole, it is on another Space,
 * the app is hidden (⌘H), the display sleeps or is locked. Electron passes each change on as `hide` and `show`
 * (electron_ns_window_delegate.mm, windowDidChangeOcclusionState), while `isVisible()` there goes on answering for a
 * window that is open: it compares the whole occlusion state with one of its bits (native_window_mac.mm). So the two
 * events are remembered here, from the window's creation on.
 *
 * Windows and Linux send no such report: there `hide` and `show` say what `isVisible()` says, and nothing is kept.
 *
 * Kept on the window itself, under a key every copy of this module shares: the test build compiles each main-process
 * module into a file of its own, and the one that watches is not the one that asks.
 */
const COVERED = Symbol.for('kaleido.window.covered')
type Coverable = { [COVERED]?: boolean }

export function watchCover(win: Pick<BaseWindow, 'on'>, platform: NodeJS.Platform = process.platform): void {
  if (platform !== 'darwin') return
  win.on('hide', () => { (win as Coverable)[COVERED] = true })
  win.on('show', () => { (win as Coverable)[COVERED] = false })
}

export const isCovered = (win: object): boolean => (win as Coverable)[COVERED] === true

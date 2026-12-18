import type { BiliApi } from '@shared/types'
import { errorMessage } from './errorText'

/**
 * The main window's full screen, one value for the whole page: the focus stage's and the wall's 窗口全屏 buttons both
 * show it. The main process says when it changes, whoever changed it (either button, a picture's own full screen), so a
 * button never shows what it last asked for instead of what the window is.
 *
 * Who turned it on is kept too, as a stretch of use rather than a mounted component: switching the focused room keeps
 * the window full screen, and only leaving focus (or the wall) leaves a full screen that focus (or the wall) entered.
 */
export type FullscreenOwner = 'focus' | 'wall'
type AppWindow = Pick<BiliApi['appWindow'], 'fullscreen' | 'onFullscreen'>

/** One page's copy. The page uses the one in windowFullscreen.ts; tests make their own with a stand-in window and toast. */
export function createWindowFullscreen(appWindow: () => AppWindow, say: (text: string) => void) {
  let on = false
  let owner: FullscreenOwner | undefined
  let started = false
  /** Counts the main process's reports, so an answer to an older request cannot undo a newer report. */
  let reports = 0
  const listeners = new Set<() => void>()

  const apply = (next: boolean): void => {
    // Left by any means: nobody's full screen is left to end.
    if (!next) owner = undefined
    if (next === on) return
    on = next
    for (const listener of listeners) listener()
  }
  const start = (): void => {
    if (started) return
    started = true
    appWindow().onFullscreen(next => { reports++; apply(next) })
    // A page loaded again while the window is full screen.
    const seen = reports
    void appWindow().fullscreen().then(next => { if (seen === reports) apply(next) }, () => {})
  }
  const request = (next: boolean): void => {
    const seen = reports
    appWindow().fullscreen(next).then(actual => { if (seen === reports) apply(actual) }, error => {
      say(`窗口全屏失败：${errorMessage(error)}`)
      if (next) owner = undefined
    })
  }
  return {
    subscribe(listener: () => void): () => void {
      start()
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    now: (): boolean => on,
    /** The 窗口全屏 button of `by`: whoever turns it on owns it; turning it off ends anyone's. */
    toggle(by: FullscreenOwner): void {
      start()
      const next = !on
      owner = next ? by : undefined
      request(next)
    },
    /** `by` is being left (focus mode, the wall): a full screen it turned on, and nobody took over since, ends with it. */
    release(by: FullscreenOwner): void {
      if (owner !== by) return
      owner = undefined
      if (on) request(false)
    },
  }
}

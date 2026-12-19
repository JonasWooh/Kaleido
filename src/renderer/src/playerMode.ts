/**
 * The main page decodes and draws every picture itself (plan-video-in-dom, option B). It says so to the main process
 * once per load, before anything plays, and hears back whether its window is out of sight and which picture window to
 * open again.
 */
/** The old switch to the native pictures (removed 2026-12-18). Cleared at each start; nothing reads it any more. */
const RETIRED_PICTURE_SWITCH = 'player.inDom.v1'
let windowHidden = false
let popoutRestore: number | undefined
const listeners = new Set<() => void>()

/** Call once, before anything plays. A main process that does not answer leaves the page as it is, with a note in the log. */
export async function declarePlayerHost(): Promise<void> {
  try { localStorage.removeItem(RETIRED_PICTURE_SWITCH) } catch { /* storage unavailable */ }
  document.documentElement.classList.add('players-in-dom')
  try {
    const state = await window.api.player.declareHost()
    windowHidden = state.hidden
    popoutRestore = state.popout
  } catch (error) {
    console.warn('[player] 画面未能接管，暂时无法播放', error)
  }
  document.documentElement.classList.toggle('window-hidden', windowHidden)
  // This page is never throttled, so `document.hidden` stays false while the window is minimized or hidden.
  window.api.appWindow.onVisibility(hidden => {
    if (hidden === windowHidden) return
    windowHidden = hidden
    document.documentElement.classList.toggle('window-hidden', hidden)
    for (const listener of listeners) listener()
  })
}

/** The room whose picture window was open when the page before this one went (a reload, a crash); asked once. */
export function takePopoutRestore(): number | undefined {
  const roomId = popoutRestore
  popoutRestore = undefined
  return roomId
}

/** Nobody can see this page: its document is hidden, or its window is minimized or hidden. */
export const pageHidden = (): boolean => typeof document !== 'undefined' && (document.hidden || windowHidden)

/** Runs when `pageHidden()` may have changed. */
export function onPageVisibility(listener: () => void): () => void {
  listeners.add(listener)
  document.addEventListener('visibilitychange', listener)
  return () => { listeners.delete(listener); document.removeEventListener('visibilitychange', listener) }
}

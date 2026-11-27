import { IN_DOM_KEY } from '@shared/player'

/**
 * Where pictures live this run. By default (option B of plan-video-in-dom, since 2026-11-27) the main page decodes and
 * draws them itself. `localStorage['player.inDom.v1'] = 'off'` (设置 → 播放 → 使用旧版画面) brings back the native
 * views under the page, kept for one release cycle. The main page reads the switch once when it starts and the main
 * process confirms it, so both sides run the same mode until the next load.
 */
let inDom = false
let windowHidden = false
let popoutRestore: number | undefined
const listeners = new Set<() => void>()

export const inDomPlayers = (): boolean => inDom

/** What the switch says, for the setting; it takes effect with the next load of the page. */
export function savedPictureMode(): 'page' | 'native' {
  try { return localStorage.getItem(IN_DOM_KEY) === 'off' ? 'native' : 'page' } catch { return 'page' }
}
export function savePictureMode(mode: 'page' | 'native'): void {
  try { if (mode === 'native') localStorage.setItem(IN_DOM_KEY, 'off'); else localStorage.removeItem(IN_DOM_KEY) } catch { /* storage unavailable */ }
}

/** Call once, before anything plays. A main process that does not answer leaves the page in the native mode. */
export async function declarePlayerHost(): Promise<void> {
  const wanted = savedPictureMode() === 'page'
  // The native mode waits for nothing; the main process only hears of it, for the overlay and the picture window,
  // which keep the mode of the round before until a page says otherwise. Everything else that page hosted was taken
  // back when this load began (player-dom.ts).
  if (!wanted) { void window.api.player.declareHost(false).catch(() => {}); return }
  try {
    const state = await window.api.player.declareHost(true)
    inDom = state.inDom
    windowHidden = inDom && state.hidden
    popoutRestore = inDom ? state.popout : undefined
  } catch (error) {
    inDom = false
    console.warn('[player] 界面内画面模式未能启用，已使用原生视图', error)
  }
  if (!inDom) return
  document.documentElement.classList.add('players-in-dom')
  document.documentElement.classList.toggle('window-hidden', windowHidden)
  // This page is never throttled in option B, so `document.hidden` stays false while the window is minimized or hidden.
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

/** Nobody can see this page: its document is hidden, or (option B) its window is minimized or hidden. */
export const pageHidden = (): boolean => typeof document !== 'undefined' && (document.hidden || windowHidden)

/** Runs when `pageHidden()` may have changed. */
export function onPageVisibility(listener: () => void): () => void {
  listeners.add(listener)
  document.addEventListener('visibilitychange', listener)
  return () => { listeners.delete(listener); document.removeEventListener('visibilitychange', listener) }
}

import { onPageVisibility, pageHidden } from './playerMode'

/**
 * Pauses the looping decorations (connection pulse, live ring, empty-state float) while the window is in the
 * background, by toggling `app-idle` on the root. Entry animations and spinners are not affected.
 */
export function watchIdleMotion(root: HTMLElement = document.documentElement): () => void {
  const update = (): void => { root.classList.toggle('app-idle', pageHidden() || !document.hasFocus()) }
  update()
  window.addEventListener('focus', update)
  window.addEventListener('blur', update)
  const off = onPageVisibility(update)
  return () => {
    window.removeEventListener('focus', update)
    window.removeEventListener('blur', update)
    off()
    root.classList.remove('app-idle')
  }
}

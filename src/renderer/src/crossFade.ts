import { flushSync } from 'react-dom'

let running = 0

/**
 * Cross-fades the whole window across a layout change that has no geometry worth animating, such as entering or
 * leaving focus mode. Sizes and positions are not animated: the picture is a native view under the page and would lag
 * behind. The update runs synchronously inside the transition (one frame later than a plain call); with reduced
 * motion, in a hidden window or without the API it simply runs.
 */
export function crossFade(update: () => void): void {
  const root = document.documentElement
  if (document.hidden || typeof document.startViewTransition !== 'function' || matchMedia('(prefers-reduced-motion: reduce)').matches) { update(); return }
  let ran = false, ended = false
  const run = (): void => { if (!ran) { ran = true; flushSync(update) } }
  // A second switch can start before the first has finished fading; the class stays until the last one ends.
  const done = (): void => { if (!ended) { ended = true; if (--running === 0) root.classList.remove('view-switching') } }
  try {
    // Selects the two-way fade in styles/base.css; a theme change keeps its own one-way fade.
    running++
    root.classList.add('view-switching')
    const transition = document.startViewTransition(run)
    // Chromium may skip the capture. The update still runs.
    void transition.ready.catch(() => {})
    void transition.finished.then(done, done)
  } catch {
    done()
    run()
  }
}

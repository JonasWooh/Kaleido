import { pageHidden } from './playerMode'
import { flushSync } from 'react-dom'

let running = 0

/**
 * Cross-fades the whole window across a layout change that has no geometry worth animating, such as going from one
 * focused room to another. Sizes and positions are not animated: the picture moves to its new place at once and would
 * show two sizes at the same time. `direction` adds a short shift that way: 1 for the next of a row of things, -1 for the previous.
 * The update runs synchronously inside the transition (one frame later than a plain call); with reduced motion, in a
 * hidden window or without the API it simply runs.
 */
export function crossFade(update: () => void, direction: -1 | 0 | 1 = 0): void {
  const root = document.documentElement
  if (pageHidden() || typeof document.startViewTransition !== 'function' || matchMedia('(prefers-reduced-motion: reduce)').matches) { update(); return }
  let ran = false, ended = false
  const run = (): void => { if (!ran) { ran = true; flushSync(update) } }
  // A second switch can start before the first has finished fading; the classes stay until the last one ends.
  const done = (): void => { if (!ended) { ended = true; if (--running === 0) root.classList.remove('view-switching', 'view-forward', 'view-back') } }
  try {
    // Selects the two-way fade in styles/base.css; a theme change keeps its own reveal.
    running++
    root.classList.add('view-switching')
    root.classList.toggle('view-forward', direction > 0)
    root.classList.toggle('view-back', direction < 0)
    const transition = document.startViewTransition(run)
    // Chromium may skip the capture. The update still runs.
    void transition.ready.catch(() => {})
    void transition.finished.then(done, done)
  } catch {
    done()
    run()
  }
}

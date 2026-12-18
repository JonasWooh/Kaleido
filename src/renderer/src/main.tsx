import { DEFAULT_PALETTE, validPalette } from '../../shared/palette'
import { STORAGE_KEYS } from '../../shared/storageKeys'
// Keep this entry free of React, icons and application CSS so the HTML shell can paint first.
const page = location.hash
const main = !['#player', '#overlay', '#popout'].includes(page)
if (page === '#player') document.documentElement.classList.add('player-page')
if (page === '#overlay') document.documentElement.classList.add('overlay-page')
if (page === '#popout') document.documentElement.classList.add('popout-root')
if (main) {
  document.querySelector<HTMLElement>('.startup-shell')!.hidden = false
  try {
    const saved = localStorage.getItem(STORAGE_KEYS.theme)
    document.documentElement.dataset.theme = saved === 'light' || saved === 'dark' ? saved
      : matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
    const palette = localStorage.getItem(STORAGE_KEYS.palette)
    document.documentElement.dataset.palette = validPalette(palette) ? palette : DEFAULT_PALETTE
  } catch { document.documentElement.dataset.palette = DEFAULT_PALETTE }
  performance.mark('startup-shell')
  window.api.startup('shell')
  const paints = new PerformanceObserver(list => {
    if (list.getEntries().some(entry => entry.name === 'first-contentful-paint')) {
      window.api.startup('paint')
      paints.disconnect()
    }
  })
  paints.observe({ type: 'paint', buffered: true })
}

async function mount(): Promise<void> {
  try { await import('./mount').then(module => module.mount()) }
  catch (error) {
    const recovery = error instanceof Error && error.name === 'PreferenceRecoveryError' ? error as Error & { retriable: boolean; discard: () => void } : undefined
    // A failed import recovery is an expected state with its own page, not a loading bug.
    if (recovery) console.warn('[startup] 设置导入恢复未完成', recovery.message)
    else console.error('[startup] 界面加载失败', error)
    const root = document.getElementById('root')!
    root.replaceChildren()
    const message = document.createElement('div')
    message.className = 'startup-error'
    const text = document.createElement('p')
    text.textContent = recovery ? recovery.message : '界面加载失败'
    const actions = document.createElement('div')
    const action = (label: string, run: () => void): void => {
      const button = document.createElement('button')
      button.textContent = label
      button.addEventListener('click', () => { run(); location.reload() })
      actions.append(button)
    }
    // A damaged record cannot be retried; an interrupted import must never keep the whole app from opening.
    if (!recovery) action('重新加载', () => {})
    else if (recovery.retriable) action('重试恢复', () => {})
    if (recovery) action('放弃恢复并进入', recovery.discard)
    message.append(text, actions)
    root.append(message)
  }
}

if (main) {
  // Yield a frame before evaluating the app. A background/hidden window must still finish booting.
  const fallback = setTimeout(() => { cancelAnimationFrame(frame); void mount() }, 80)
  const frame = requestAnimationFrame(() => { clearTimeout(fallback); setTimeout(() => void mount(), 0) })
} else {
  // Transparent overlays and native video views never display the main-window shell.
  void mount()
}

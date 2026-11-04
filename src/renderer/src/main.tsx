// Keep this entry free of React, icons and application CSS so the HTML shell can paint first.
const page = location.hash
const main = !['#player', '#overlay', '#popout'].includes(page)
if (page === '#player') document.documentElement.classList.add('player-page')
if (page === '#overlay') document.documentElement.classList.add('overlay-page')
if (page === '#popout') document.documentElement.classList.add('popout-root')
if (main) {
  document.querySelector<HTMLElement>('.startup-shell')!.hidden = false
  try {
    const saved = localStorage.getItem('themePreference')
    document.documentElement.dataset.theme = saved === 'light' || saved === 'dark' ? saved
      : matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
  } catch { /* Storage may be unavailable; the shell keeps its default palette. */ }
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
    console.error('[startup] 界面加载失败', error)
    const root = document.getElementById('root')!
    root.replaceChildren()
    const message = document.createElement('div')
    message.className = 'startup-error'
    message.textContent = '界面加载失败'
    const retry = document.createElement('button')
    retry.textContent = '重新加载'
    retry.addEventListener('click', () => location.reload())
    message.append(retry)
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

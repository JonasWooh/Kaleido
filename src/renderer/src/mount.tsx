import { StrictMode, useLayoutEffect, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { watchIdleMotion } from './idleMotion'
import './styles.css'

function Ready({ children }: { children: ReactNode }) {
  useLayoutEffect(() => {
    if (performance.getEntriesByName('startup-ready').length) return
    performance.mark('startup-ready')
    window.api.startup('ready')
  }, [])
  return children
}

export async function mount(): Promise<void> {
  let page: ReactNode
  if (location.hash === '#player') {
    const { PlayerHostApp } = await import('./PlayerHostApp')
    page = <PlayerHostApp />
  } else if (location.hash === '#overlay') {
    const { OverlayApp } = await import('./OverlayApp')
    page = <OverlayApp />
  } else if (location.hash === '#popout') {
    const { PopoutApp } = await import('./PopoutApp')
    page = <PopoutApp />
  } else {
    watchIdleMotion()
    const { default: App } = await import('./App')
    page = <Ready><App /></Ready>
  }
  createRoot(document.getElementById('root')!).render(<StrictMode>{page}</StrictMode>)
}

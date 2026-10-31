import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { watchIdleMotion } from './idleMotion'
import './styles.css'

const root = createRoot(document.getElementById('root') as HTMLElement)

// The always-on-top danmaku window (`#overlay`) and picture window (`#popout`) load this same page.
if (location.hash === '#overlay') {
  document.documentElement.classList.add('overlay-page')
  void import('./OverlayApp').then(({ OverlayApp }) => root.render(<StrictMode><OverlayApp /></StrictMode>))
} else if (location.hash === '#popout') {
  document.documentElement.classList.add('popout-root')
  void import('./PopoutApp').then(({ PopoutApp }) => root.render(<StrictMode><PopoutApp /></StrictMode>))
} else {
  watchIdleMotion()
  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}

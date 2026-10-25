import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { watchIdleMotion } from './idleMotion'
import './styles.css'

watchIdleMotion()

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

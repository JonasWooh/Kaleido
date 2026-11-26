import { noticeTitle, type DynamicsState } from '@shared/dynamics'
import { useEffect, useRef, useState } from 'react'
import { toast } from './toasts'

/**
 * Favorites' dynamics, used once in App. The main process polls; this only follows its state and turns its notices
 * into one toast (and a system notification click into opening the 动态 tab).
 */
export function useDynamics(openTab: () => void): DynamicsState | undefined {
  const [state, setState] = useState<DynamicsState>()
  const open = useRef(openTab)
  open.current = openTab
  useEffect(() => {
    let alive = true
    // A pushed state can arrive before the initial read; whichever is newer is kept by the push order itself.
    let pushed = false
    const offChanged = window.api.dynamics.onChanged(next => { pushed = true; setState(next) })
    const offNotice = window.api.dynamics.onNotice(notice => {
      toast(noticeTitle(notice), 'info', { kind: 'dynamic', duration: 7000, action: { label: '查看', run: () => open.current() } })
    })
    const offOpen = window.api.dynamics.onOpen(() => open.current())
    window.api.dynamics.state().then(value => { if (alive && !pushed) setState(value) })
      .catch(error => console.warn('[dynamics] 读取动态状态失败', error))
    return () => { alive = false; offChanged(); offNotice(); offOpen() }
  }, [])
  return state
}

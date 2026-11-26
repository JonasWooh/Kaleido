import { noticeTitle, type DynamicsState } from '@shared/dynamics'
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { toast } from './toasts'

/**
 * Favorites' dynamics, kept outside React state: App only reads the badge number, and the 动态 tab reads the whole
 * state, so a new item re-renders the tab without re-rendering the window around it.
 */
let current: DynamicsState | undefined
const listeners = new Set<() => void>()
const publish = (next: DynamicsState): void => { current = next; for (const listener of listeners) listener() }
const subscribe = (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
const unread = (): number => current && current.status !== 'off' ? current.unread : 0

export const useDynamicsState = (): DynamicsState | undefined => useSyncExternalStore(subscribe, () => current)
/** Re-renders only when the number changes. */
export const useDynamicsUnread = (): number => useSyncExternalStore(subscribe, unread)

/**
 * Used once in App. The main process polls; this follows its state and turns its notices into one toast (and a
 * system notification click into opening the 动态 tab).
 */
export function useDynamics(openTab: () => void): void {
  const open = useRef(openTab)
  open.current = openTab
  useEffect(() => {
    let alive = true
    // A pushed state can arrive before the initial read; the push is the newer one then.
    let pushed = false
    const offChanged = window.api.dynamics.onChanged(next => { pushed = true; publish(next) })
    const offNotice = window.api.dynamics.onNotice(notice => {
      toast(noticeTitle(notice), 'info', { kind: 'dynamic', duration: 7000, action: { label: '查看', run: () => open.current() } })
    })
    const offOpen = window.api.dynamics.onOpen(() => open.current())
    window.api.dynamics.state().then(value => { if (alive && !pushed) publish(value) })
      .catch(error => console.warn('[dynamics] 读取动态状态失败', error))
    return () => { alive = false; offChanged(); offNotice(); offOpen() }
  }, [])
}

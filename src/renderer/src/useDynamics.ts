import { noticeTitle, type DynamicsState } from '@shared/dynamics'
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { keepRendered } from './dynamicsState'
import { toast } from './toasts'

/**
 * Favorites' dynamics, kept outside React state: App only reads the badge number, and the 动态 tab reads the whole
 * state, so a new item re-renders the tab without re-rendering the window around it.
 */
let current: DynamicsState | undefined
let badge = 0, watching = false, revision = 0
/** The top of the whole list is on screen in the 动态 tab: not scrolled away, narrowed by a filter or under comments. */
let topShown = false
const listeners = new Set<() => void>()
const publish = (next: number | DynamicsState): void => {
  revision++
  badge = typeof next === 'number' ? next : next.status === 'off' ? 0 : next.unread
  if (watching && typeof next !== 'number') current = keepRendered(current, next)
  for (const listener of listeners) listener()
}
function watch(open: boolean): void {
  watching = open
  if (!open) current = undefined
  const request = ++revision
  void window.api.dynamics.watch(open).then(next => {
    if (request === revision) publish(next)
  }).catch(error => console.warn('[dynamics] 读取动态状态失败', error))
}
const subscribe = (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
const unread = (): number => badge

export function useDynamicsState(): DynamicsState | undefined {
  useEffect(() => { watch(true); return () => watch(false) }, [])
  return useSyncExternalStore(subscribe, () => current)
}
/** Re-renders only when the number changes. */
export const useDynamicsUnread = (): number => useSyncExternalStore(subscribe, unread)
/** Said by the 动态 tab as it changes; a plain flag, read only when a notice comes. */
export function showListTop(shown: boolean): void { topShown = shown }

/**
 * Used once in App. The main process polls; this follows its state and turns its notices into one toast, except while
 * the top of the 动态 list is in view in a visible, focused window (and a system notification click into opening the
 * 动态 tab).
 */
export function useDynamics(openTab: () => void): void {
  const open = useRef(openTab)
  open.current = openTab
  useEffect(() => {
    let alive = true
    const offChanged = window.api.dynamics.onChanged(next => {
      if (alive && !(watching && typeof next === 'number')) publish(next)
    })
    const offNotice = window.api.dynamics.onNotice(notice => {
      // The top of the list is in front: the new cards come in there with their entrance and the unread marks, said once
      // is enough. With the comments page over it, the list scrolled down or a filter on, the toast still shows.
      // Windows keeps a covered, unfocused window 'visible', so focus decides too: behind another app the toast still shows.
      if (topShown && document.visibilityState === 'visible' && document.hasFocus()) return
      toast(noticeTitle(notice), 'info', { kind: 'dynamic', duration: 7000, action: { label: '查看', run: () => open.current() } })
    })
    const offOpen = window.api.dynamics.onOpen(() => open.current())
    if (!watching) watch(false)
    return () => { alive = false; offChanged(); offNotice(); offOpen() }
  }, [])
}

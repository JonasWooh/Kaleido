import { type RefObject, useLayoutEffect, useRef } from 'react'

/**
 * Replays a short entrance on an element whenever `key` changes, for content that is replaced in place: a tab's page,
 * a list under another filter. Nothing is remounted, so the content keeps its state. Not on first mount and not when
 * there was nothing before (an empty key), when the surrounding panel is already making its own entrance. `offset` is
 * the rise in pixels; pass 0 where a control must not move under the pointer (anything that pays).
 */
export function useSwapIn(ref: RefObject<HTMLElement | null>, key: unknown, offset = 5): void {
  const last = useRef(key)
  useLayoutEffect(() => {
    const from = last.current
    if (Object.is(from, key)) return
    last.current = key
    if (from === undefined || from === null || from === '' || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    ref.current?.animate([{ opacity: 0, transform: offset ? `translateY(${offset}px)` : 'none' }, { opacity: 1, transform: 'none' }],
      { duration: 160, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' })
  }, [ref, key, offset])
}

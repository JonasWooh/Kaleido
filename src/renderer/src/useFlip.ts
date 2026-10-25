import { type RefObject, useCallback, useLayoutEffect, useRef } from 'react'

const EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)'

/**
 * FLIP for a horizontal row: when `orderKey` changes, items matching `selector` slide from their previous offsetLeft
 * to the new one. Items are identified by `data-<idAttribute>`. Positions come from layout (offsetLeft), not
 * getBoundingClientRect, so running slides never feed back into the measurement.
 * Call `capture` right before a change the row cannot see coming (a column about to be removed).
 */
export function useFlip(containerRef: RefObject<HTMLElement | null>, selector: string, idAttribute: string, orderKey: string, duration = 260) {
  const lefts = useRef(new Map<string, number>())
  const lastKey = useRef(orderKey)
  const items = useCallback(() => [...(containerRef.current?.querySelectorAll<HTMLElement>(selector) ?? [])], [containerRef, selector])
  useLayoutEffect(() => {
    const animate = orderKey !== lastKey.current && !matchMedia('(prefers-reduced-motion: reduce)').matches
    const next = new Map<string, number>()
    for (const item of items()) {
      const id = item.dataset[idAttribute] ?? ''
      const left = item.offsetLeft
      const previous = lefts.current.get(id)
      if (animate && previous !== undefined && previous !== left) {
        item.animate([{ transform: `translateX(${previous - left}px)` }, { transform: 'none' }], { duration, easing: EASE, composite: 'add' })
      }
      next.set(id, left)
    }
    lefts.current = next
    lastKey.current = orderKey
  }, [items, idAttribute, orderKey, duration])
  return useCallback(() => {
    for (const item of items()) lefts.current.set(item.dataset[idAttribute] ?? '', item.offsetLeft)
  }, [items, idAttribute])
}

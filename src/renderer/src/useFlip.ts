import { type RefObject, useCallback, useLayoutEffect, useRef } from 'react'
import { watchPlayerMotion } from './playerLayout'

const shifts = new WeakMap<HTMLElement, Animation>()
export function stopShift(element: HTMLElement): void { shifts.get(element)?.cancel(); shifts.delete(element) }
export function animateShift(element: HTMLElement, distance: number, duration = 170): void {
  stopShift(element)
  if (Math.abs(distance) < 0.5 || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const animation = element.animate([{ transform: `translateX(${distance}px)` }, { transform: 'none' }], { duration, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' })
  shifts.set(element, animation)
  animation.onfinish = () => { if (shifts.get(element) === animation) shifts.delete(element) }
  watchPlayerMotion(element, animation)
}

/** Read current visual positions, then replace each old animation with one continuous move. */
export function useFlip(containerRef: RefObject<HTMLElement | null>, selector: string, idAttribute: string, orderKey: string, duration = 170) {
  const lefts = useRef(new Map<string, number>()), lastKey = useRef(orderKey)
  const captured = useRef(false)
  const items = useCallback(() => [...(containerRef.current?.querySelectorAll<HTMLElement>(selector) ?? [])], [containerRef, selector])
  const positions = useCallback(() => {
    const container = containerRef.current
    const origin = container ? container.getBoundingClientRect().left - container.scrollLeft : 0
    return items().map(element => ({ element, id: element.dataset[idAttribute] ?? '', left: element.getBoundingClientRect().left - origin }))
  }, [containerRef, items, idAttribute])
  useLayoutEffect(() => {
    const next = positions()
    if (orderKey !== lastKey.current) {
      const starts = new Map(next.map(item => {
        const shift = !captured.current && shifts.has(item.element) ? new DOMMatrixReadOnly(getComputedStyle(item.element).transform).m41 : 0
        return [item.id, (lefts.current.get(item.id) ?? item.left) + shift]
      }))
      // Cancel all old transforms before measuring the new layout; reads stay ahead of animation writes.
      for (const item of next) stopShift(item.element)
      const offsets = positions()
      for (const item of offsets) animateShift(item.element, (starts.get(item.id) ?? item.left) - item.left, duration)
      lefts.current = new Map(offsets.map(item => [item.id, item.left]))
    } else lefts.current = new Map(next.map(item => [item.id, item.left]))
    lastKey.current = orderKey
    captured.current = false
  }, [positions, orderKey, duration])
  return useCallback(() => { lefts.current = new Map(positions().map(item => [item.id, item.left])); captured.current = true }, [positions])
}

import { type RefObject, useEffect, useState } from 'react'

/** Offscreen columns retain playback and messages; only their message UI subscription sleeps. */
export function useColumnVisibility(element: RefObject<HTMLElement | null>): boolean {
  const [visible, setVisible] = useState(true)
  useEffect(() => {
    const node = element.current
    if (!node) return
    const observer = new IntersectionObserver(entries => setVisible(entries.some(entry => entry.isIntersecting)), { root: node.closest('.rooms'), rootMargin: '0px 80px' })
    observer.observe(node)
    return () => observer.disconnect()
  }, [element])
  return visible
}

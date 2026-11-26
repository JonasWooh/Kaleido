import { type RefObject, useEffect, useState } from 'react'

/** Offscreen columns retain playback and messages; only their message UI subscription sleeps. */
export function useColumnVisibility(element: RefObject<HTMLElement | null>): boolean {
  const [visible, setVisible] = useState(true)
  useEffect(() => {
    const node = element.current
    if (!node) return
    // While the whole row of columns is hidden (the monitor wall in front) there is no answer to give: keeping the last
    // one spares every column a render going in and another, in the middle of the transition, coming back.
    // A column that first mounts behind the wall is out of view until a later reading says otherwise.
    let first = true
    const observer = new IntersectionObserver(entries => {
      const latest = entries.at(-1)
      const shown = Boolean(latest?.rootBounds && latest.rootBounds.width > 0 && latest.rootBounds.height > 0)
      if (shown) setVisible(latest!.isIntersecting)
      else if (first) setVisible(false)
      first = false
    }, { root: node.closest('.rooms'), rootMargin: '0px 80px' })
    observer.observe(node)
    return () => observer.disconnect()
  }, [element])
  return visible
}

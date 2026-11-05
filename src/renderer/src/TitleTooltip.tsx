import { useEffect, useRef, useState } from 'react'

const SHOW_DELAY_MS = 320
/** Moving between neighbouring controls keeps the tooltip up, so it follows instead of flickering. */
const FOLLOW_DELAY_MS = 40
const STORE = 'tipTitle'

/**
 * Replaces the browser's slow, unstyled `title` bubbles everywhere at once. Pages keep writing plain `title` attributes;
 * while hovered, the text is parked in a data attribute so the native bubble stays away.
 */
export function TitleTooltip() {
  const [tip, setTip] = useState<{ text: string; left: number; top: number; below: boolean }>()
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let current: HTMLElement | undefined, timer: ReturnType<typeof setTimeout> | undefined, recentlyShown = 0
    const release = (): void => {
      clearTimeout(timer)
      if (current?.dataset[STORE] !== undefined) {
        if (!current.hasAttribute('title')) current.setAttribute('title', current.dataset[STORE]!)
        delete current.dataset[STORE]
      }
      current = undefined
    }
    const hide = (): void => { release(); setTip(value => { if (value) recentlyShown = performance.now(); return undefined }) }
    const over = (event: PointerEvent): void => {
      if (event.pointerType === 'touch') return
      const target = (event.target as Element | null)?.closest?.<HTMLElement>('[title], [data-tip-title]')
      if (target === current || (!target && !current)) return
      const wasVisible = current !== undefined
      release()
      if (!target) { setTip(value => { if (value) recentlyShown = performance.now(); return undefined }); return }
      const text = target.getAttribute('title')
      if (!text?.trim()) { setTip(undefined); return }
      current = target
      target.dataset[STORE] = text
      target.removeAttribute('title')
      const quick = wasVisible || performance.now() - recentlyShown < 300
      timer = setTimeout(() => {
        const r = target.getBoundingClientRect()
        if (!target.isConnected || r.width === 0) return
        const below = r.top < 56
        setTip({ text, left: r.left + r.width / 2, top: below ? r.bottom + 7 : r.top - 7, below })
      }, quick ? FOLLOW_DELAY_MS : SHOW_DELAY_MS)
    }
    document.addEventListener('pointerover', over, { passive: true })
    for (const name of ['pointerdown', 'keydown', 'blur'] as const) window.addEventListener(name, hide, { passive: true })
    window.addEventListener('scroll', hide, { capture: true, passive: true })
    return () => {
      document.removeEventListener('pointerover', over)
      for (const name of ['pointerdown', 'keydown', 'blur'] as const) window.removeEventListener(name, hide)
      window.removeEventListener('scroll', hide, { capture: true })
      release()
    }
  }, [])
  // The top layer keeps it above open dialogs and popovers.
  useEffect(() => {
    const element = box.current
    if (!element) return
    if (tip && !element.matches(':popover-open')) element.showPopover()
    if (!tip && element.matches(':popover-open')) element.hidePopover()
    if (!tip) return
    // Bring it back above anything opened since, then keep it inside the window.
    const rect = element.getBoundingClientRect()
    const overflow = Math.max(0, rect.right - innerWidth + 8) - Math.max(0, 8 - rect.left)
    element.style.marginLeft = overflow ? `${-overflow}px` : ''
  }, [tip])
  return <div ref={box} popover="manual" role="tooltip" className={`app-tooltip${tip?.below ? ' is-below' : ''}`}
    style={tip ? { left: tip.left, top: tip.top } : undefined}>{tip?.text}</div>
}

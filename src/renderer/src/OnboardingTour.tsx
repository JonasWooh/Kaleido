import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { markTourSeen, tourCardPlace, tourSteps } from './onboarding'
import { usePlayerPresentation } from './playerPresentation'

const SPOTLIGHT_PADDING = 6

/**
 * Lights up one control at a time. The full-window layer takes every click and key, so nothing behind it can be
 * triggered by accident, and any click simply moves on.
 */
export default function OnboardingTour({ loggedIn, onClose }: { loggedIn: boolean; onClose: () => void }) {
  usePlayerPresentation('conceal')
  const [steps] = useState(() => tourSteps(loggedIn))
  const [index, setIndex] = useState(0)
  const [layout, setLayout] = useState<{ spotlight: CSSProperties; card: CSSProperties }>()
  const root = useRef<HTMLDivElement>(null)
  const card = useRef<HTMLDivElement>(null)
  const skip = useRef<HTMLButtonElement>(null)
  const previousFocus = useRef(document.activeElement as HTMLElement | null)
  const step = steps[index]

  // Closing the window halfway also counts as seen: this guide must never come back by itself.
  useEffect(() => markTourSeen(), [])

  useLayoutEffect(() => {
    if (!step) { onClose(); return }
    const target = document.querySelector<HTMLElement>(step.target)
    const measure = (): void => {
      const box = target?.getBoundingClientRect()
      if (!box?.width || !box.height) { setIndex(index + 1); return }
      const lit = { left: box.left - SPOTLIGHT_PADDING, top: box.top - SPOTLIGHT_PADDING, right: box.right + SPOTLIGHT_PADDING, bottom: box.bottom + SPOTLIGHT_PADDING }
      const place = tourCardPlace(lit, card.current?.offsetWidth ?? 0, { width: innerWidth, height: innerHeight })
      setLayout({
        spotlight: { left: lit.left, top: lit.top, width: lit.right - lit.left, height: lit.bottom - lit.top },
        card: 'y' in place ? { left: place.x, top: place.y } : { left: place.x, bottom: place.bottom },
      })
    }
    measure()
    const observer = target ? new ResizeObserver(measure) : undefined
    if (target) observer?.observe(target)
    addEventListener('resize', measure)
    return () => { observer?.disconnect(); removeEventListener('resize', measure) }
  }, [index, step, onClose])

  useEffect(() => {
    root.current?.focus({ preventScroll: true })
    const onKey = (event: KeyboardEvent): void => {
      if (event.isComposing) return
      // The guide owns the keyboard while it is open: no window shortcut may act behind it.
      event.stopPropagation()
      const onSkip = document.activeElement === skip.current
      if ((event.key === 'Enter' || event.key === ' ') && onSkip) return // The focused button handles it as a click.
      event.preventDefault()
      if (event.repeat) return
      if (event.key === 'Escape') onClose()
      else if (event.key === 'Tab') (onSkip ? root.current : skip.current)?.focus({ preventScroll: true })
      else if (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowRight') setIndex(current => current + 1)
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      if (previousFocus.current?.isConnected) previousFocus.current.focus({ preventScroll: true })
    }
  }, [onClose])

  if (!step) return null
  const last = index === steps.length - 1
  return createPortal(
    <div ref={root} className="tour" role="dialog" aria-modal="true" aria-label="新手引导" tabIndex={-1} onClick={() => setIndex(current => current + 1)}>
      {layout && <div className="tour-spotlight" style={layout.spotlight} aria-hidden/>}
      <div ref={card} className="tour-card" style={layout?.card ?? { visibility: 'hidden' }}>
        <div className="tour-card-head">
          <span className="tour-progress">第 {index + 1} / {steps.length} 步</span>
          <button type="button" ref={skip} className="tour-skip" onClick={event => { event.stopPropagation(); onClose() }}>跳过全部</button>
        </div>
        <div key={index} className="tour-card-body" aria-live="polite">
          <h2>{step.title}</h2>
          <p>{step.body}</p>
        </div>
        <p className="tour-hint">{last ? '点击任意位置完成' : '点击任意位置继续'}</p>
      </div>
    </div>,
    document.body,
  )
}

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'

const SHOW_DELAY_MS = 320
const FOLLOW_DELAY_MS = 40
const TITLE_SELECTOR = '[title], [data-tip-title]'

/** One styled tooltip for native title attributes, available from both pointer and keyboard. */
export function TitleTooltip() {
  const id = useId()
  const [tip, setTip] = useState<{ text: string; left: number; top: number; below: boolean }>()
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let current: HTMLElement | undefined, hovered: HTMLElement | undefined, focused: HTMLElement | undefined
    let timer: ReturnType<typeof setTimeout> | undefined, frame = 0, recentlyShown = -Infinity
    const targetOf = (target: EventTarget | null) => target instanceof Element ? target.closest<HTMLElement>(TITLE_SELECTOR) ?? undefined : undefined
    const release = (): void => {
      clearTimeout(timer)
      cancelAnimationFrame(frame)
      if (!current) return
      if (!current.hasAttribute('title') && current.dataset.tipTitle !== undefined) current.setAttribute('title', current.dataset.tipTitle)
      delete current.dataset.tipTitle
      const descriptions = (current.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(token => token && token !== id)
      if (descriptions.length) current.setAttribute('aria-describedby', descriptions.join(' '))
      else current.removeAttribute('aria-describedby')
      current = undefined
    }
    const hide = (): void => { if (current) recentlyShown = performance.now(); release(); setTip(undefined) }
    const show = (target: HTMLElement | undefined, keyboard = false): void => {
      if (target === current && !keyboard) return
      hide()
      const text = target?.getAttribute('title')
      if (!target || !text?.trim()) return
      current = target
      target.dataset.tipTitle = text
      target.removeAttribute('title')
      const draw = (): void => {
        if (target !== current || !target.isConnected) return
        const r = target.getBoundingClientRect()
        if (!r.width) return
        const below = r.top < 56
        const descriptions = target.getAttribute('aria-describedby')
        target.setAttribute('aria-describedby', descriptions ? `${descriptions} ${id}` : id)
        setTip({ text, left: r.left + r.width / 2, top: below ? r.bottom + 7 : r.top - 7, below })
      }
      if (keyboard) frame = requestAnimationFrame(draw)
      else timer = setTimeout(draw, performance.now() - recentlyShown < 300 ? FOLLOW_DELAY_MS : SHOW_DELAY_MS)
    }
    const over = (event: PointerEvent): void => {
      if (event.pointerType === 'touch') return
      hovered = targetOf(event.target)
      show(hovered ?? focused, !hovered && Boolean(focused))
    }
    const leave = (event: PointerEvent): void => {
      if (event.pointerType === 'touch' || event.relatedTarget) return
      hovered = undefined
      show(focused, Boolean(focused))
    }
    const focusIn = (event: FocusEvent): void => { focused = targetOf(event.target); show(focused, true) }
    const focusOut = (): void => { focused = undefined; show(hovered) }
    const keyDown = (event: KeyboardEvent): void => { if (event.key === 'Escape') hide() }
    const scrolled = (): void => { if (!current || current !== focused) hide() }
    document.addEventListener('pointerover', over, { passive: true })
    document.addEventListener('pointerout', leave, { passive: true })
    document.addEventListener('focusin', focusIn)
    document.addEventListener('focusout', focusOut)
    window.addEventListener('keydown', keyDown, true)
    window.addEventListener('blur', hide)
    window.addEventListener('scroll', scrolled, { capture: true, passive: true })
    return () => {
      document.removeEventListener('pointerover', over)
      document.removeEventListener('pointerout', leave)
      document.removeEventListener('focusin', focusIn)
      document.removeEventListener('focusout', focusOut)
      window.removeEventListener('keydown', keyDown, true)
      window.removeEventListener('blur', hide)
      window.removeEventListener('scroll', scrolled, true)
      release()
    }
  }, [id])
  useLayoutEffect(() => {
    const element = box.current
    if (!element) return
    if (tip && !element.matches(':popover-open')) element.showPopover()
    if (!tip && element.matches(':popover-open')) element.hidePopover()
    if (!tip) return
    element.style.marginLeft = ''
    const rect = element.getBoundingClientRect()
    const overflow = Math.max(0, rect.right - innerWidth + 8) - Math.max(0, 8 - rect.left)
    if (overflow) element.style.marginLeft = `${-overflow}px`
  }, [tip])
  return <div id={id} ref={box} popover="manual" role="tooltip" className={`app-tooltip${tip?.below ? ' is-below' : ''}`}
    style={tip ? { left: tip.left, top: tip.top } : undefined}>{tip?.text}</div>
}

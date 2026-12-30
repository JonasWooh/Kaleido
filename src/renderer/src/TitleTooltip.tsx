import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { holdTitle, releaseTitle, retakeTitle } from './titleHold'
import { ARRIVAL_SLIDE } from './arrivalMotion'

const SHOW_DELAY_MS = 320
const FOLLOW_DELAY_MS = 40
/** A pointerover this soon after a scroll is the page moving under a resting pointer, not the hand moving. */
const SCROLL_SETTLE_MS = 150
const TITLE_SELECTOR = '[title], [data-tip-title]'
const LAYER_SELECTOR = '[popover], [role=menu], [role=listbox], dialog'
const OPEN_SELECTOR = '[aria-haspopup][aria-expanded=true], :popover-open'

/**
 * One styled tooltip for native title attributes, available from both pointer and keyboard.
 *
 * The browser draws its own bubble for any `title` under the pointer, so the described element's `title` is held in
 * `data-tip-title` (the title left empty, titleHold.ts) for as long as the pointer or focus stays on it, whether or not
 * our bubble is showing. Giving it back any earlier (on a click, a scroll, Escape) lets the browser's bubble take over.
 */
export function TitleTooltip() {
  const id = useId()
  const [tip, setTip] = useState<{ text: string; anchor?: DOMRect }>()
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // The document this bubble is rendered in. With pictures in the page (option B) the picture window is a second
    // document drawn from this page, with element classes and a frame clock of its own.
    const doc = box.current?.ownerDocument ?? document, view = doc.defaultView ?? window
    let current: HTMLElement | undefined
    let keyboard = true, fromFocus = false, shown = false
    let timer: ReturnType<typeof setTimeout> | undefined, frame = 0, settle = 0, recentlyShown = -Infinity, scrolledAt = -Infinity
    // Where the pointer last was, to find what a scroll brought under it.
    let hovered: Element | undefined, point: { x: number; y: number } | undefined
    const targetOf = (target: EventTarget | null | undefined) => target instanceof view.Element ? target.closest<HTMLElement>(TITLE_SELECTOR) ?? undefined : undefined
    // A menu written inside the control it belongs to is elsewhere on screen: the control's description is not about
    // its items, and a bubble at the control would cover them. The same goes for a control whose menu is open. The
    // title stays held all the while, or the browser would draw its own bubble over the menu instead.
    let wasQuiet = false, redraw: (() => void) | undefined
    const quiet = (target: HTMLElement): boolean => {
      const at = fromFocus ? doc.activeElement : hovered
      const layer = at?.closest(LAYER_SELECTOR)
      return Boolean(layer && layer !== target && target.contains(layer)) || target.matches(OPEN_SELECTOR) || Boolean(target.querySelector(OPEN_SELECTOR))
    }
    /** After the pointer or focus moved within what is described: into its menu ends the bubble, back out brings it. */
    const heed = (): void => {
      if (!current) return
      const now = quiet(current)
      if (now) conceal()
      else if (wasQuiet && !shown && redraw) { clearTimeout(timer); timer = setTimeout(redraw, SHOW_DELAY_MS) }
      wasQuiet = now
    }
    const place = (target: HTMLElement, text: string): boolean => {
      const anchor = target.getBoundingClientRect()
      if (!anchor.width) return false
      shown = true
      setTip({ text, anchor })
      return true
    }
    /** Ends the bubble and any pending one. The element keeps its title held. */
    const conceal = (): void => {
      clearTimeout(timer)
      view.cancelAnimationFrame(frame)
      if (!current || !shown) return
      const descriptions = (current.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(token => token && token !== id)
      if (descriptions.length) current.setAttribute('aria-describedby', descriptions.join(' '))
      else current.removeAttribute('aria-describedby')
      recentlyShown = performance.now()
      shown = false
      // The text and position stay for the exit transition.
      setTip(last => last && { text: last.text })
    }
    // A title whose text changes is written by React while we hold it. Take it again and show the new text; a title
    // taken away ends the bubble.
    const retake = (): void => {
      if (!current) return
      const text = retakeTitle(current)
      rewritten.takeRecords()
      if (text === undefined) { conceal(); return }
      if (!shown) return
      if (!text.trim() || !place(current, text)) conceal()
    }
    const rewritten = new MutationObserver(retake)
    // Enter and Space can open a menu without moving focus off its trigger.
    // Observe just that trigger, never the menu contents or the chat.
    const expanded = new MutationObserver(heed)
    /** The pointer or focus has left: the element gets its title back. */
    const release = (): void => {
      // A change not delivered yet decides what is given back.
      if (current && rewritten.takeRecords().length) retake()
      conceal()
      rewritten.disconnect()
      expanded.disconnect()
      fromFocus = false
      wasQuiet = false
      redraw = undefined
      if (!current) return
      releaseTitle(current)
      current = undefined
    }
    const show = (target: HTMLElement | undefined, focus = false): void => {
      if (target === current) {
        fromFocus = Boolean(target && focus)
        return
      }
      release()
      const title = target?.getAttribute('title')
      if (!target || !title?.trim()) return
      current = target
      fromFocus = focus
      holdTitle(target, title)
      rewritten.observe(target, { attributes: true, attributeFilter: ['title'] })
      if (target.hasAttribute('aria-haspopup')) expanded.observe(target, { attributeFilter: ['aria-expanded'] })
      const draw = (): void => {
        const text = target.dataset.tipTitle
        if (target !== current || !target.isConnected || !text?.trim() || quiet(target) || !place(target, text)) return
        const descriptions = target.getAttribute('aria-describedby')
        target.setAttribute('aria-describedby', descriptions ? `${descriptions} ${id}` : id)
      }
      redraw = draw
      const now = performance.now()
      if (focus) frame = view.requestAnimationFrame(draw)
      // Rows passing under a resting pointer each wait the full delay, so a busy chat does not flash a bubble per batch.
      else timer = setTimeout(draw, now - recentlyShown < 300 && now - scrolledAt > SCROLL_SETTLE_MS ? FOLLOW_DELAY_MS : SHOW_DELAY_MS)
    }
    const track = (event: PointerEvent, over: EventTarget | null): void => {
      point = { x: event.clientX, y: event.clientY }
      hovered = over instanceof view.Element ? over : undefined
    }
    const over = (event: PointerEvent): void => {
      if (event.pointerType === 'touch') return
      keyboard = false
      track(event, event.target)
      show(targetOf(event.target))
      heed()
    }
    const leave = (event: PointerEvent): void => {
      if (event.pointerType === 'touch') return
      track(event, event.relatedTarget)
      if (!event.relatedTarget) point = undefined
      const next = targetOf(event.relatedTarget)
      if (next === targetOf(event.target)) return
      keyboard = false
      show(next)
    }
    // The pointer can start moving within the same element after keyboard navigation.
    const move = (event: PointerEvent): void => {
      if (event.pointerType === 'touch') return
      if (keyboard) over(event)
      else track(event, event.target)
    }
    const press = (): void => { keyboard = false; conceal() }
    const focusIn = (event: FocusEvent): void => { if (keyboard) { show(targetOf(event.target), true); heed() } }
    const focusOut = (): void => { if (fromFocus) release() }
    const keyDown = (event: KeyboardEvent): void => {
      keyboard = true
      if (event.key === 'Escape') conceal()
    }
    const resize = (): void => {
      if (current && shown && !place(current, current.dataset.tipTitle ?? '')) conceal()
    }
    // A followed chat scrolls with every batch. Only a scroll that moves what is under the pointer matters, and the
    // pointer does not have to move for another row's title to arrive under it.
    let slide: { list: Element; animation: Animation } | undefined
    const underPointer = (): void => {
      settle = 0
      if (fromFocus || !point) { slide = undefined; return }
      hovered = doc.elementFromPoint(point.x, point.y) ?? undefined
      const target = targetOf(hovered)
      if (target !== current) show(target)
      // The scroll event runs only once. While the chunks glide, recheck just the pointer's
      // column until it stops moving or the pointer leaves. Never walk the rows.
      if (slide && hovered && slide.list.contains(hovered) && slide.animation.playState === 'running') {
        settle = view.requestAnimationFrame(underPointer)
        return
      }
      slide = undefined
      if (target && shown && !place(target, target.dataset.tipTitle ?? '')) conceal()
    }
    const scrolled = (event: Event): void => {
      if (fromFocus || !point) return
      if (hovered?.isConnected && !(event.target instanceof view.Node && event.target.contains(hovered))) return
      if (event.type === ARRIVAL_SLIDE && event.target instanceof view.Element) {
        slide = { list: event.target, animation: (event as CustomEvent<Animation>).detail }
      }
      scrolledAt = performance.now()
      settle ||= view.requestAnimationFrame(underPointer)
    }
    doc.addEventListener('pointerover', over, { passive: true })
    doc.addEventListener('pointerout', leave, { passive: true })
    doc.addEventListener('pointermove', move, { passive: true })
    doc.addEventListener('pointerdown', press, { capture: true, passive: true })
    doc.addEventListener('focusin', focusIn)
    doc.addEventListener('focusout', focusOut)
    view.addEventListener('keydown', keyDown, true)
    view.addEventListener('blur', conceal)
    view.addEventListener('resize', resize)
    view.addEventListener('scroll', scrolled, { capture: true, passive: true })
    doc.addEventListener(ARRIVAL_SLIDE, scrolled)
    return () => {
      doc.removeEventListener('pointerover', over)
      doc.removeEventListener('pointerout', leave)
      doc.removeEventListener('pointermove', move)
      doc.removeEventListener('pointerdown', press, true)
      doc.removeEventListener('focusin', focusIn)
      doc.removeEventListener('focusout', focusOut)
      view.removeEventListener('keydown', keyDown, true)
      view.removeEventListener('blur', conceal)
      view.removeEventListener('resize', resize)
      view.removeEventListener('scroll', scrolled, true)
      doc.removeEventListener(ARRIVAL_SLIDE, scrolled)
      view.cancelAnimationFrame(settle)
      release()
    }
  }, [id])
  useLayoutEffect(() => {
    const element = box.current
    if (!element) return
    const anchor = tip?.anchor
    if (!anchor) { if (element.matches(':popover-open')) element.hidePopover(); return }
    if (!element.matches(':popover-open')) element.showPopover()
    // Measure the wrapped bubble at full size, even while its entrance or exit is scaling it.
    const view = element.ownerDocument.defaultView ?? window
    const width = element.offsetWidth, height = element.offsetHeight
    const centre = anchor.left + anchor.width / 2, above = anchor.top - 7, below = anchor.bottom + 7
    const placeBelow = above < height + 8 && view.innerHeight - below > above
    const left = Math.max(8, Math.min(view.innerWidth - width - 8, centre - width / 2))
    const top = Math.max(8, Math.min(view.innerHeight - height - 8, placeBelow ? below : above - height))
    element.style.left = `${left}px`
    element.style.top = `${top}px`
    element.style.transformOrigin = `${Math.max(0, Math.min(width, centre - left))}px ${placeBelow ? 'top' : 'bottom'}`
  }, [tip])
  return <div id={id} ref={box} popover="manual" role="tooltip" className="app-tooltip">{tip?.text}</div>
}

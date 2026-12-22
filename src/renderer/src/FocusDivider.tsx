import { firstRowBelow } from './useRoomTimeline'
import { useLayoutEffect, useRef } from 'react'

type Axis = 'width' | 'height'
const stops = [64, 96, 144, 192]

function readSize(key: string): number | undefined {
  try {
    const value = Number(localStorage.getItem(key))
    if (Number.isSafeInteger(value) && value > 0) return value
  } catch { /* Storage is optional. */ }
}

/** Mounted only in focus mode. Keep the preference separate from the size that fits this window. */
export function FocusDivider({ axis }: { axis: Axis }) {
  const ref = useRef<HTMLDivElement>(null)
  const vertical = axis === 'width'
  useLayoutEffect(() => {
    const handle = ref.current!
    const slot = handle.closest<HTMLElement>('.room-slot')!
    const pane = handle.nextElementSibling as HTMLElement
    const key = 'focusLayout.v1.' + axis
    const property = vertical ? '--focus-chat-width' : '--focus-input-height'
    const min = vertical ? 320 : 64
    let preferred = readSize(key)
    let max = min, fallback = min, current = min
    let drag: { id: number; origin: number; start: number; next: number } | undefined
    let frame = 0
    const clamp = (value: number) => Math.max(min, Math.min(max, Math.round(value)))
    const paint = () => {
      frame = 0
      current = clamp(drag?.next ?? preferred ?? fallback)
      // Width changes rewrap earlier messages. Keep the first visible row in place while reading history.
      const list = vertical ? pane.querySelector<HTMLElement>('.event-list:not([data-following])') : null
      const row = list && firstRowBelow(list, list.getBoundingClientRect().top)
      const top = row?.getBoundingClientRect().top
      pane.style.setProperty(property, current + 'px')
      if (list && row && top !== undefined) list.scrollTop += row.getBoundingClientRect().top - top
      if (!vertical) pane.toggleAttribute('data-compact-input', current < 88)
      handle.setAttribute('aria-valuenow', String(current))
    }
    const measure = () => {
      // Leave room for the player toolbar and for messages above the composer.
      max = Math.max(min, Math.floor(vertical ? slot.clientWidth - 480 : slot.clientHeight * 0.4))
      fallback = vertical ? Math.min(440, slot.clientWidth * 0.27) : 96
      handle.setAttribute('aria-valuemax', String(max))
      cancelAnimationFrame(frame)
      paint()
    }
    const save = (value?: number) => {
      preferred = value
      paint()
      try {
        if (value === undefined) localStorage.removeItem(key)
        else localStorage.setItem(key, String(value))
      } catch { /* Still usable in this room. */ }
    }
    const coordinate = (e: PointerEvent) => vertical ? e.clientX : e.clientY
    const down = (e: PointerEvent) => {
      if (drag || e.button !== 0 || !e.isPrimary) return
      e.preventDefault()
      handle.setPointerCapture(e.pointerId)
      drag = { id: e.pointerId, origin: coordinate(e), start: current, next: current }
      handle.classList.add('dragging')
    }
    const move = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return
      const value = clamp(drag.start + drag.origin - coordinate(e))
      drag.next = vertical ? value : stops.find(stop => Math.abs(stop - value) <= 4) ?? value
      if (!frame) frame = requestAnimationFrame(paint)
    }
    const finish = (e?: PointerEvent) => {
      if (!drag || (e && e.pointerId !== drag.id)) return
      const { id, next, start } = drag
      drag = undefined
      cancelAnimationFrame(frame)
      handle.classList.remove('dragging')
      if (handle.hasPointerCapture(id)) handle.releasePointerCapture(id)
      if (e?.type === 'pointerup' && clamp(next) !== start) save(clamp(next))
      else paint()
    }
    const cancel = () => finish()
    const reset = () => save()
    const keydown = (e: KeyboardEvent) => {
      if (drag || e.altKey || e.ctrlKey || e.metaKey) return
      const step = vertical ? 16 : 8
      if (e.key === (vertical ? 'ArrowLeft' : 'ArrowUp')) save(clamp(current + step))
      else if (e.key === (vertical ? 'ArrowRight' : 'ArrowDown')) save(clamp(current - step))
      else if (e.key === 'Home') reset()
      else return
      e.preventDefault()
      e.stopPropagation()
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(slot)
    const listeners = new AbortController()
    const options = { signal: listeners.signal }
    handle.addEventListener('pointerdown', down, options)
    handle.addEventListener('pointermove', move, options)
    handle.addEventListener('pointerup', finish, options)
    handle.addEventListener('pointercancel', finish, options)
    handle.addEventListener('lostpointercapture', finish, options)
    handle.addEventListener('dblclick', reset, options)
    handle.addEventListener('keydown', keydown, options)
    window.addEventListener('blur', cancel, options)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
      listeners.abort()
      pane.style.removeProperty(property)
      if (!vertical) pane.removeAttribute('data-compact-input')
    }
  }, [axis, vertical])

  return <div ref={ref} className={'focus-divider focus-divider-' + axis} role="separator" tabIndex={0}
    aria-label={vertical ? '调整弹幕栏宽度' : '调整输入框高度'} aria-orientation={vertical ? 'vertical' : 'horizontal'}
    aria-valuemin={vertical ? 320 : 64} title="拖动调整，双击恢复默认"/>
}

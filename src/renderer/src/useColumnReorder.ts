import { type KeyboardEvent, type PointerEvent as ReactPointerEvent, type RefObject, useEffect, useRef, useState } from 'react'
import { animateShift, stopShift, useFlip } from './useFlip'
import { addLayoutMotion, schedulePlayerLayout } from './playerLayout'

const EDGE = 64
/** Live transforms during dragging; one actual order update and one save on drop. */
export function useColumnReorder(containerRef: RefObject<HTMLElement | null>, order: number[], move: (roomId: number, to: number) => void) {
  const [draggingId, setDraggingId] = useState<number>()
  const latest = useRef({ order, move }); latest.current = { order, move }
  const cancel = useRef<(() => void) | undefined>(undefined)
  const activeOrder = useRef('')
  const key = order.join(',')
  const capturePositions = useFlip(containerRef, '.room-slot', 'roomId', key)
  useEffect(() => { if (cancel.current && activeOrder.current !== key) cancel.current() }, [key])
  useEffect(() => () => cancel.current?.(), [])

  const startDrag = (roomId: number, event: ReactPointerEvent<HTMLElement>): void => {
    const container = containerRef.current
    if (!container || cancel.current || event.button !== 0 || latest.current.order.length < 2) return
    event.preventDefault()
    const handle = event.currentTarget
    // preventDefault suppresses normal pointer focus; a click must still enable arrow-key sorting.
    handle.focus({ preventScroll: true })
    handle.setPointerCapture(event.pointerId)
    const slots = [...container.querySelectorAll<HTMLElement>('.room-slot')]
    const bounds = container.getBoundingClientRect(), scroll = container.scrollLeft
    const maxScroll = Math.max(0, container.scrollWidth - container.clientWidth)
    const origin = bounds.left - scroll
    const entries = slots.map(element => ({ element, id: Number(element.dataset.roomId), left: element.offsetLeft, width: element.offsetWidth, visual: element.getBoundingClientRect().left - origin, transform: '' }))
    const dragged = entries.find(item => item.id === roomId)
    if (!dragged) return
    const from = entries.indexOf(dragged), startX = event.clientX, pointerId = event.pointerId
    const others = entries.filter(item => item !== dragged)
    const gap = Number.parseFloat(getComputedStyle(container).columnGap) || 0
    let x = startX, to = from
    for (const item of entries) {
      stopShift(item.element)
      item.transform = `translateX(${item.visual - item.left}px)`
      item.element.style.transform = item.transform
      item.element.style.transition = item === dragged || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'none' : 'transform 150ms cubic-bezier(0.2, 0.8, 0.2, 1)'
    }
    dragged.element.classList.add('is-dragging')
    container.classList.add('reordering')
    setDraggingId(roomId)
    const draw = () => {
      const dx = x < bounds.left + EDGE ? -Math.ceil((bounds.left + EDGE - x) / 4) : x > bounds.right - EDGE ? Math.ceil((x - bounds.right + EDGE) / 4) : 0
      if (dx) container.scrollLeft = Math.max(0, Math.min(maxScroll, container.scrollLeft + dx))
      const left = dragged.visual + x - startX + container.scrollLeft - scroll
      const center = left + dragged.width / 2
      to = others.filter(item => item.left + item.width / 2 < center).length
      const preview = others.slice(); preview.splice(to, 0, dragged)
      let nextLeft = entries[0].left
      for (const item of preview) {
        const distance = (item === dragged ? left : nextLeft) - item.left
        const transform = `translateX(${distance}px)`
        if (transform !== item.transform) { item.element.style.transform = transform; item.transform = transform }
        nextLeft += item.width + gap
      }
    }
    const stopMotion = addLayoutMotion(draw)
    const finish = (commit: boolean) => {
      stopMotion()
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      window.removeEventListener('blur', onCancel)
      window.removeEventListener('resize', onCancel)
      window.removeEventListener('keydown', onKey, true)
      cancel.current = undefined
      if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId)
      capturePositions()
      const current = entries.map(item => ({ ...item, visual: item.element.getBoundingClientRect().left - bounds.left + container.scrollLeft }))
      for (const item of entries) { item.element.style.removeProperty('transition'); item.element.style.removeProperty('transform') }
      dragged.element.classList.remove('is-dragging'); container.classList.remove('reordering')
      setDraggingId(undefined)
      if (commit && to !== from) latest.current.move(roomId, to)
      else for (const item of current) animateShift(item.element, item.visual - item.left)
      schedulePlayerLayout()
    }
    const onMove = (e: PointerEvent) => { if (e.pointerId === pointerId) x = e.clientX }
    const onUp = (e: PointerEvent) => { if (e.pointerId === pointerId) { x = e.clientX; draw(); finish(true) } }
    const onCancel = () => finish(false)
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false) } }
    cancel.current = onCancel
    activeOrder.current = latest.current.order.join(',')
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    window.addEventListener('blur', onCancel)
    window.addEventListener('resize', onCancel)
    window.addEventListener('keydown', onKey, true)
  }
  const moveByKey = (roomId: number, event: KeyboardEvent<HTMLElement>): void => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault(); capturePositions()
    latest.current.move(roomId, latest.current.order.indexOf(roomId) + (event.key === 'ArrowLeft' ? -1 : 1))
  }
  return { draggingId, startDrag, moveByKey, capturePositions }
}

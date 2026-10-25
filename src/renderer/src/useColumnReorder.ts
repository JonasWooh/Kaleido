import { type KeyboardEvent, type PointerEvent as ReactPointerEvent, type RefObject, useRef, useState } from 'react'
import { useFlip } from './useFlip'

const EDGE = 64

/**
 * Drag-to-reorder for the room columns. A column swaps places as soon as the pointer crosses a neighbour's
 * midpoint; neighbours slide into place (FLIP), and dragging near the row's edges scrolls it. Positions come from
 * layout (offsetLeft), not getBoundingClientRect, so the slide animations never feed back into the hit testing.
 */
export function useColumnReorder(containerRef: RefObject<HTMLElement | null>, order: number[], move: (roomId: number, to: number) => void) {
  const [draggingId, setDraggingId] = useState<number>()
  const orderRef = useRef(order)
  orderRef.current = order

  // FLIP: after the order changes, each column slides from its previous position.
  const capturePositions = useFlip(containerRef, '.room-slot', 'roomId', order.join(','))

  const reorderAt = (roomId: number, x: number): void => {
    const container = containerRef.current
    if (!container) return
    const origin = container.getBoundingClientRect().left - container.scrollLeft
    // Target index = how many other columns have their midpoint left of the pointer.
    const to = [...container.querySelectorAll<HTMLElement>('.room-slot')]
      .filter((slot) => Number(slot.dataset.roomId) !== roomId)
      .filter((slot) => origin + slot.offsetLeft + slot.offsetWidth / 2 < x).length
    if (to !== orderRef.current.indexOf(roomId)) { capturePositions(); move(roomId, to) }
  }

  const startDrag = (roomId: number, event: ReactPointerEvent<HTMLElement>): void => {
    const container = containerRef.current
    if (!container || event.button !== 0 || orderRef.current.length < 2) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    setDraggingId(roomId)
    container.classList.add('reordering')
    let x = event.clientX
    let frame = 0

    // Scroll the row while the pointer rests near its edges, so far-away columns can be reached.
    const tick = (): void => {
      const rect = container.getBoundingClientRect()
      const dx = x < rect.left + EDGE ? -Math.ceil((rect.left + EDGE - x) / 4)
        : x > rect.right - EDGE ? Math.ceil((x - rect.right + EDGE) / 4) : 0
      if (dx) {
        container.scrollLeft += dx
        reorderAt(roomId, x)
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)

    const onMove = (e: PointerEvent): void => {
      x = e.clientX
      reorderAt(roomId, x)
    }
    // Listen on window rather than the handle: if pointer capture is lost, the drag still follows and ends cleanly.
    const onEnd = (): void => {
      cancelAnimationFrame(frame)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onEnd)
      window.removeEventListener('pointercancel', onEnd)
      window.removeEventListener('blur', onEnd)
      container.classList.remove('reordering')
      setDraggingId(undefined)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onEnd)
    window.addEventListener('pointercancel', onEnd)
    window.addEventListener('blur', onEnd)
  }

  /** ←/→ on the grip moves the column one place. */
  const moveByKey = (roomId: number, event: KeyboardEvent<HTMLElement>): void => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const index = orderRef.current.indexOf(roomId)
    capturePositions()
    move(roomId, index + (event.key === 'ArrowLeft' ? -1 : 1))
  }

  /** Call right before columns change for another reason (a closing column), so neighbours slide from where they are. */
  return { draggingId, startDrag, moveByKey, capturePositions }
}

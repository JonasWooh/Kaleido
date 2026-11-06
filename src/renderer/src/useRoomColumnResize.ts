import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import { clampColumnWidth as clampWidth, MIN_COLUMN_WIDTH as MIN_WIDTH } from './useColumnWidths'

interface Options {
  roomId: number
  slotRef: RefObject<HTMLDivElement | null>
  columnRef: RefObject<HTMLElement | null>
  userScrollUntil: RefObject<number>
  leaving: boolean
  width: number | undefined
  onResizeStart: () => void
  onWidthChange: (roomId: number, width: number | undefined) => void
}

/** Keeps pointer listeners, frame-batched width updates and their cleanup together. */
export function useRoomColumnResize({ roomId, slotRef, columnRef, userScrollUntil, leaving, width, onResizeStart, onWidthChange }: Options) {
  // While the slot folds, the column keeps its width and is clipped, so its messages are not re-laid out per frame.
  useLayoutEffect(() => {
    const column = columnRef.current
    if (!leaving || !column) return
    column.style.flex = 'none'
    column.style.width = `${column.getBoundingClientRect().width}px`
  }, [leaving])
  const [dragging, setDragging] = useState(false)
  const stopResize = useRef<(() => void) | undefined>(undefined)
  useEffect(() => () => stopResize.current?.(), [])

  const applyWidth = (next: number | undefined): void => {
    onWidthChange(roomId, next)
  }

  const startResize = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const slot = slotRef.current
    if (!slot || event.button !== 0) return
    event.preventDefault()
    userScrollUntil.current = 0
    const handle = event.currentTarget
    const startX = event.clientX
    const startWidth = slot.getBoundingClientRect().width
    const rooms = slot.parentElement
    onResizeStart()
    handle.setPointerCapture(event.pointerId)
    setDragging(true)
    rooms?.classList.add('resizing')
    let latest = startWidth
    let frame = 0
    const paint = (): void => {
      frame = 0
      slot.style.flex = `0 0 ${latest}px`
      slot.style.width = `${latest}px`
    }
    const move = (e: PointerEvent): void => {
      latest = clampWidth(startWidth + e.clientX - startX)
      if (!frame) frame = requestAnimationFrame(paint)
    }
    const end = (): void => {
      cancelAnimationFrame(frame)
      paint()
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', end)
      handle.removeEventListener('pointercancel', end)
      handle.removeEventListener('lostpointercapture', end)
      window.removeEventListener('blur', end)
      rooms?.classList.remove('resizing')
      setDragging(false)
      onWidthChange(roomId, latest)
      stopResize.current = undefined
    }
    stopResize.current = end
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', end)
    handle.addEventListener('pointercancel', end)
    handle.addEventListener('lostpointercapture', end)
    window.addEventListener('blur', end)
  }

  const resizeByKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    const current = width ?? slotRef.current?.getBoundingClientRect().width ?? MIN_WIDTH
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      onResizeStart()
      applyWidth(clampWidth(current + (event.key === 'ArrowRight' ? 40 : -40)))
    } else if (event.key === 'Home') {
      event.preventDefault()
      applyWidth(undefined)
    }
  }

  return { dragging, applyWidth, startResize, resizeByKey }
}

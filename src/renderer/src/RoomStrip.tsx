import { memo, type PointerEvent as ReactPointerEvent, type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { openRoomMenu } from './roomMenu'
import { addLayoutMotion, schedulePlayerLayout } from './playerLayout'
import { type RoomView, useRoomProjection } from './useRooms'
import { usePresence } from './usePresence'

// Include exactly 10% clipping despite IntersectionObserver's ratio rounding.
const READABLE_RATIO = 0.9 + 1e-6
/** Matches the closing transition of `.room-strip-fold[data-leaving]` in styles/activity.css. */
const STRIP_EXIT_MS = 160

/** How far the pointer travels before a press on a chip becomes a drag instead of a click. */
const DRAG_START_PX = 5
/** Within this distance of an end of the strip, a held chip scrolls it. */
const EDGE_PX = 48

const RoomChip = memo(function RoomChip({ room, visible, paused, onSelect, onDrag, onStep }: {
  room: RoomView; visible: boolean; paused: boolean; onSelect: (roomId: number) => void
  onDrag: (roomId: number, event: ReactPointerEvent<HTMLButtonElement>) => void; onStep: (roomId: number, by: 1 | -1) => void
}) {
  const roomId = room.info.roomId
  // Messages that arrived while the column was out of view.
  const seenAt = useRef<number | undefined>(undefined)
  const summary = useRoomProjection(roomId, room, snapshot => {
    if (seenAt.current === undefined || visible) seenAt.current = snapshot.received
    return JSON.stringify([snapshot.info.anchorName || `直播间 ${roomId}`, (snapshot.status.liveStatus ?? snapshot.info.liveStatus) === 1, visible ? 0 : Math.min(100, Math.max(0, snapshot.received - seenAt.current))])
  }, paused)
  const [name, live, unread] = JSON.parse(summary) as [string, boolean, number]
  return <button type="button" className={`room-chip${visible ? ' is-visible' : ''}${live ? ' is-live' : ''}`} title={`转到 ${name}\n拖动调整顺序，右键更多操作`} aria-label={`转到 ${name}${unread ? `，${unread > 99 ? '99+' : unread} 条未读` : ''}`}
    onClick={() => onSelect(roomId)} onPointerDown={event => onDrag(roomId, event)} onContextMenu={event => openRoomMenu(roomId, event)}
    onKeyDown={event => { if (event.shiftKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) { event.preventDefault(); onStep(roomId, event.key === 'ArrowLeft' ? -1 : 1) } }}>
    <span className="room-chip-dot" aria-hidden/><span className="room-chip-name">{name}</span>
    {unread > 0 && <span className="room-chip-unread" key={unread > 99 ? 'many' : unread}>{unread > 99 ? '99+' : unread}</span>}
  </button>
})

/** Appears when any chat viewport is at least 10% clipped, with unread counts and room navigation. */
/** `paused`: hidden behind the monitor wall; unread counts catch up when it shows again. */
/** `onMove`: the same reorder the columns' own drag handle ends in; the chips are that order, so dragging one moves its column. */
export function RoomStrip({ rooms, container, paused = false, onSelect, onMove }: {
  rooms: RoomView[]; container: RefObject<HTMLElement | null>; paused?: boolean; onSelect: (roomId: number) => void; onMove: (roomId: number, to: number) => void
}) {
  const nav = useRef<HTMLElement>(null)
  const cancelDrag = useRef<(() => void) | undefined>(undefined)
  const latest = useRef({ rooms, onSelect, onMove }); latest.current = { rooms, onSelect, onMove }
  // The click that ends a drag is not a request to go to that room.
  const dragged = useRef(false)
  const select = useCallback((roomId: number) => { if (!dragged.current) latest.current.onSelect(roomId) }, [])
  const step = useCallback((roomId: number, by: 1 | -1) => {
    const order = latest.current.rooms.map(room => room.info.roomId), to = order.indexOf(roomId) + by
    if (to >= 0 && to < order.length) latest.current.onMove(roomId, to)
  }, [])
  /**
   * Chips slide with transforms while one is held, one frame at a time; the real order changes once, on release.
   * Nothing is measured or listened to until a chip is pressed.
   */
  const drag = useCallback((roomId: number, event: ReactPointerEvent<HTMLButtonElement>) => {
    const strip = nav.current, chip = event.currentTarget
    if (!strip || event.button !== 0 || latest.current.rooms.length < 2) return
    cancelDrag.current?.()
    const chips = [...strip.querySelectorAll<HTMLElement>('.room-chip')], from = chips.indexOf(chip)
    const pointerId = event.pointerId, startX = event.clientX
    let boxes: { el: HTMLElement; left: number; width: number }[] | undefined
    let x = startX, to = from, frame = 0, gap = 0, startScroll = 0, maxScroll = 0
    let bounds: DOMRect | undefined
    const draw = (dropping = false): void => {
      frame = 0
      if (!boxes || !bounds) return
      // With more chips than fit, holding one near an end of the strip scrolls it that way (as the columns' drag does).
      const push = x < bounds.left + EDGE_PX ? -Math.ceil((bounds.left + EDGE_PX - x) / 4) : x > bounds.right - EDGE_PX ? Math.ceil((x - bounds.right + EDGE_PX) / 4) : 0
      if (!dropping && push && maxScroll > 0) {
        const next = Math.max(0, Math.min(maxScroll, strip.scrollLeft + push))
        if (next !== strip.scrollLeft) { strip.scrollLeft = next; frame = requestAnimationFrame(tick) }
      }
      const me = boxes[from], left = me.left + x - startX + strip.scrollLeft - startScroll, others = boxes.filter(box => box !== me)
      to = others.filter(box => box.left + box.width / 2 < left + me.width / 2).length
      if (dropping) return
      const order = others.slice(); order.splice(to, 0, me)
      let next = boxes[0].left
      for (const box of order) { box.el.style.transform = `translateX(${Math.round((box === me ? left : next) - box.left)}px)`; next += box.width + gap }
    }
    const tick = (): void => draw()
    const finish = (commit: boolean): void => {
      cancelDrag.current = undefined
      window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel); window.removeEventListener('blur', onCancel); window.removeEventListener('keydown', onKey, true)
      if (frame) cancelAnimationFrame(frame)
      if (!boxes) return
      if (commit) draw(true)
      for (const box of boxes) box.el.style.removeProperty('transform')
      chip.classList.remove('is-dragging'); strip.classList.remove('reordering')
      if (chip.hasPointerCapture(pointerId)) chip.releasePointerCapture(pointerId)
      dragged.current = true; setTimeout(() => { dragged.current = false })
      if (commit && to !== from) latest.current.onMove(roomId, to)
    }
    const onMove = (e: PointerEvent): void => {
      if (e.pointerId !== pointerId) return
      x = e.clientX
      if (!boxes) {
        if (Math.abs(x - startX) < DRAG_START_PX) return
        boxes = chips.map(el => ({ el, left: el.offsetLeft, width: el.offsetWidth }))
        gap = Number.parseFloat(getComputedStyle(strip).columnGap) || 0
        bounds = strip.getBoundingClientRect(); startScroll = strip.scrollLeft; maxScroll = Math.max(0, strip.scrollWidth - strip.clientWidth)
        chip.setPointerCapture(pointerId); chip.classList.add('is-dragging'); strip.classList.add('reordering')
      }
      frame ||= requestAnimationFrame(tick)
    }
    const onUp = (e: PointerEvent): void => { if (e.pointerId === pointerId) { x = e.clientX; finish(true) } }
    const onCancel = (): void => finish(false)
    cancelDrag.current = onCancel
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape' && boxes) { e.preventDefault(); e.stopPropagation(); finish(false) } }
    window.addEventListener('pointermove', onMove); window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel); window.addEventListener('blur', onCancel); window.addEventListener('keydown', onKey, true)
  }, [])
  const [clipped, setClipped] = useState<ReadonlySet<number>>(new Set())
  const ids = rooms.map(room => room.info.roomId).join()
  useEffect(() => {
    const root = container.current
    if (!root) return
    const hidden = new Set<number>()
    let stale = false
    const observer = new IntersectionObserver(entries => {
      // The columns are hidden behind the monitor wall: nothing is clipped or readable, so the strip stays as it was.
      if (entries.every(entry => !entry.rootBounds?.width || !entry.rootBounds.height)) { stale = true; return }
      // Back from behind the wall. A column whose answer did not change since the hidden reading (one still out of view)
      // would never be reported again, so every column is looked at afresh.
      if (stale) { stale = false; observer.disconnect(); watched.clear(); watch(); return }
      for (const entry of entries) {
        const roomId = Number((entry.target as HTMLElement).closest<HTMLElement>('.room-slot')?.dataset.roomId)
        if (entry.intersectionRatio < READABLE_RATIO) hidden.add(roomId); else hidden.delete(roomId)
      }
      setClipped(new Set(hidden))
    }, { root, threshold: [0, READABLE_RATIO, 1] })
    // Newly added columns mount with their own lazy chunk, so watch for them.
    const watched = new Set<Element>()
    const watch = (): void => { for (const chat of root.querySelectorAll('.room-slot .event-list')) if (!watched.has(chat)) { watched.add(chat); observer.observe(chat) } }
    watch()
    const mutation = new MutationObserver(watch)
    mutation.observe(root, { childList: true })
    return () => { observer.disconnect(); mutation.disconnect() }
  }, [container, ids])
  const presence = usePresence(rooms.some(room => clipped.has(room.info.roomId)), STRIP_EXIT_MS)
  const fold = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => () => cancelDrag.current?.(), [ids, paused, presence.closing])
  // It moves the columns below it, video included. While its row is growing or closing, the pictures are placed again
  // every frame, in the frame that moved them; a resize observer alone would follow one frame behind.
  useLayoutEffect(() => {
    schedulePlayerLayout()
    const moving = fold.current?.getAnimations() ?? []
    if (!moving.length) return
    const stop = addLayoutMotion(() => {})
    void Promise.allSettled(moving.map(animation => animation.finished)).then(() => { stop(); schedulePlayerLayout() })
    return stop
  }, [presence.mounted, presence.closing])
  if (!presence.mounted) return null
  return <div className="room-strip-fold" ref={fold} data-leaving={presence.closing || undefined} inert={presence.closing}><div className="room-strip-clip">
    <nav className="room-strip" ref={nav} aria-label="已打开的直播间">
      {rooms.map(room => <RoomChip key={room.info.roomId} room={room} visible={!clipped.has(room.info.roomId)} paused={paused} onSelect={select} onDrag={drag} onStep={step}/>)}
    </nav>
  </div></div>
}

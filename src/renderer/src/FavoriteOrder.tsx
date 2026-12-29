import { GripVertical, Pin } from '@icons'
import type { FavoriteRoom } from '@shared/community'
import { moveFavorite, saveOrder, showFavorites } from '@shared/favorites'
import { useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { useDismissable } from './dismissStack'
import { Segmented } from './Segmented'
import { animateShift, stopShift } from './useFlip'

type Row = FavoriteRoom & { liveStatus?: number }
type Mode = 'live' | 'manual'
const choices = [{ value: 'live', label: '直播优先' }, { value: 'manual', label: '手动排序' }] as const
const tops = (node: HTMLElement) => [...node.querySelectorAll<HTMLElement>('.favorite-order-row')].map(el => ({
  el, top: el.getBoundingClientRect().top,
}))

/** Work on a snapshot. A streamer going live while the pointer is down must not change the drop target. */
export function FavoriteOrder({ initial, scroller, onSave, onCancel }: {
  initial: Row[]
  scroller: HTMLElement
  onSave: (items: FavoriteRoom[]) => void
  onCancel: () => void
}) {
  const [order, setOrder] = useState(initial)
  const [mode, setMode] = useState<Mode>(initial.some(r => r.position !== undefined) ? 'manual' : 'live')
  const rows = useMemo(() => mode === 'manual' ? order : showFavorites(order, saveOrder(order, false)), [order, mode])
  const [announcement, setAnnouncement] = useState('')
  const list = useRef<HTMLDivElement>(null), header = useRef<HTMLDivElement>(null)
  const cancel = useRef<() => void>(undefined)
  const before = useRef<Map<HTMLElement, number>>(undefined)
  const focus = useRef<HTMLElement>(undefined)
  const pins = rows.filter(r => r.pinned).length
  const back = () => cancel.current ? cancel.current() : onCancel()
  useDismissable(true, back, onCancel)
  useLayoutEffect(() => {
    scroller.scrollTop = 0
    header.current?.querySelector<HTMLButtonElement>('.segmented [aria-pressed=true]')?.focus({ preventScroll: true })
    return () => cancel.current?.()
  }, [scroller])
  // Never pan a long list for an animation. Keep the focused row below the sticky toolbar.
  useLayoutEffect(() => {
    const active = focus.current, previous = before.current
    focus.current = undefined; before.current = undefined
    if (active?.isConnected) {
      active.focus({ preventScroll: true })
      const rect = active.closest('.favorite-order-row')!.getBoundingClientRect()
      const top = header.current!.getBoundingClientRect().bottom, bottom = scroller.getBoundingClientRect().bottom
      if (rect.top < top || rect.bottom > bottom) {
        scroller.scrollTop += rect.top < top ? rect.top - top - 4 : rect.bottom - bottom + 4
        return
      }
    }
    if (previous) {
      const after = tops(list.current!)
      for (const { el, top } of after) animateShift(el, (previous.get(el) ?? top) - top, 170, 'Y')
    }
  }, [rows, scroller])
  const remember = () => {
    before.current = new Map(tops(list.current!).map(({ el, top }) => [el, top]))
    for (const el of before.current.keys()) stopShift(el)
  }
  const move = (from: number, to: number, button: HTMLElement) => {
    const next = moveFavorite(rows, from, to)
    if (next === rows) return
    focus.current = button
    if (!rows[from].pinned) setMode('manual')
    setOrder(mode === 'live' && rows[from].pinned ? [...next.slice(0, pins), ...order.slice(pins)] : next)
    setAnnouncement(`${rows[from].name} 已移到第 ${next.indexOf(rows[from]) + 1} 位`)
  }
  // Same interaction as the room strip. Measure once on press, shift only neighbours crossing the
  // insertion point. Pointer capture keeps the gesture inside its pin group, even while auto-scrolling.
  function drag(from: number, event: ReactPointerEvent<HTMLButtonElement>) {
    if (cancel.current || event.button !== 0 || !event.isPrimary) return
    event.preventDefault()
    const handle = event.currentTarget, start = event.clientY, pointer = event.pointerId
    handle.focus({ preventScroll: true })
    const first = from < pins ? 0 : pins, last = from < pins ? pins - 1 : rows.length - 1
    if (first === last) return
    const elements = [...list.current!.querySelectorAll<HTMLElement>('.favorite-order-row')]
    for (const el of elements) stopShift(el)
    const boxes = tops(list.current!), item = elements[from]
    const step = boxes[1].top - boxes[0].top
    const scroll = scroller.scrollTop, top = header.current!.getBoundingClientRect().bottom, bottom = scroller.getBoundingClientRect().bottom
    const minScroll = Math.max(0, scroll + boxes[first].top - top)
    const maxScroll = Math.min(scroller.scrollHeight - scroller.clientHeight, scroll + boxes[last].top + item.offsetHeight - bottom)
    let y = start, to = from, frame = 0, active = false
    const draw = (drop = false) => {
      frame = 0
      if (!active) return
      const push = y < top + 32 ? y - top - 32 : y > bottom - 32 ? y - bottom + 32 : 0
      if (!drop && push) {
        const speed = Math.min(18, Math.ceil(Math.abs(push) / 3))
        const next = push < 0 ? Math.min(scroller.scrollTop, Math.max(minScroll, scroller.scrollTop - speed))
          : Math.max(scroller.scrollTop, Math.min(maxScroll, scroller.scrollTop + speed))
        if (next !== scroller.scrollTop) { scroller.scrollTop = next; frame = requestAnimationFrame(tick) }
      }
      const dy = Math.max((first - from) * step, Math.min((last - from) * step, y - start + scroller.scrollTop - scroll))
      item.style.transform = `translateY(${dy}px)`
      const target = from + Math.round(dy / step)
      if (target === to) return
      for (let i = Math.min(target, to); i <= Math.max(target, to); i++) {
        if (i === from) continue
        const distance = i < from && i >= target ? step : i > from && i <= target ? -step : 0
        elements[i].style.transform = distance ? `translateY(${distance}px)` : ''
      }
      to = target
    }
    const tick = () => draw()
    const movePointer = (e: PointerEvent) => {
      if (e.pointerId !== pointer) return
      y = e.clientY
      if (!active && Math.abs(y - start) < 5) return
      if (!active) {
        active = true
        item.classList.add('is-dragging')
        list.current!.classList.add('reordering')
      }
      frame ||= requestAnimationFrame(tick)
    }
    const finish = (commit: boolean) => {
      cancel.current = undefined
      handle.removeEventListener('pointermove', movePointer)
      handle.removeEventListener('pointerup', drop)
      handle.removeEventListener('lostpointercapture', abort)
      window.removeEventListener('blur', abort)
      window.removeEventListener('resize', abort)
      if (frame) cancelAnimationFrame(frame)
      if (handle.hasPointerCapture(pointer)) handle.releasePointerCapture(pointer)
      if (!active) return
      if (commit) draw(true)
      if (list.current) remember()
      item.classList.remove('is-dragging')
      list.current?.classList.remove('reordering')
      for (const el of elements) el.style.transform = ''
      if (commit && to !== from) move(from, to, handle)
      else if (list.current) setOrder(order.slice())
    }
    const drop = (e: PointerEvent) => { if (e.pointerId === pointer) { y = e.clientY; finish(true) } }
    const abort = () => finish(false)
    cancel.current = abort
    handle.setPointerCapture(pointer)
    handle.addEventListener('pointermove', movePointer)
    handle.addEventListener('pointerup', drop)
    handle.addEventListener('lostpointercapture', abort)
    window.addEventListener('blur', abort)
    window.addEventListener('resize', abort)
  }

  return <section aria-label="收藏排序" onKeyDown={e => {
    if (e.key !== 'Escape' || e.nativeEvent.isComposing || e.defaultPrevented) return
    e.preventDefault()
    e.stopPropagation()
    back()
  }}>
    <div ref={header} className="directory-modes favorite-order-head">
      <Segmented label="收藏顺序" options={choices} value={mode} onChange={next => {
        if (next === mode || cancel.current) return
        setMode(next)
      }}/>
      <button type="button" className="text-btn" onClick={onCancel}>取消</button>
      <button type="button" className="primary" onClick={() => onSave(saveOrder(order, mode === 'manual'))}>完成</button>
    </div>
    <p className="favorite-order-hint">置顶的直播间始终在前。拖动或按 ↑ ↓ 调整顺序。</p>
    <div ref={list} role="list" aria-label="调整收藏顺序" className="favorite-order">
      {rows.map((row, i) => <div key={row.roomId} role="listitem" className="favorite-order-row" data-room-id={row.roomId}>
        <button type="button" className="icon-btn favorite-grip" aria-label={`移动 ${row.name}，第 ${i+1} 位`}
          title="拖动排序，或选中后按 ↑ ↓" onPointerDown={event => drag(i,event)}
          onKeyDown={e => {
            if (cancel.current || e.metaKey || e.altKey || e.ctrlKey || e.shiftKey) return
            if (!['ArrowUp','ArrowDown','Home','End'].includes(e.key)) return
            e.preventDefault(); e.stopPropagation()
            move(i, e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : i + (e.key === 'ArrowUp' ? -1 : 1), e.currentTarget)
          }}><GripVertical size={16}/></button>
        <span className="following-copy"><strong><span className="following-name" title={row.name}>{row.name}</span></strong>
          <small>房间 {row.roomId}{row.liveStatus === 1 ? ' · 直播中' : row.liveStatus === 2 ? ' · 轮播中' : ''}</small></span>
        <button type="button" className="icon-btn favorite-pin" title={row.pinned ? '取消置顶' : '置顶'}
          aria-label={`置顶 ${row.name}`} aria-pressed={!!row.pinned} onClick={e => {
            if (cancel.current) return
            if (e.detail) remember()
            focus.current = e.currentTarget
            const next = order.filter(r => r !== row)
            next.splice(row.pinned ? pins - 1 : pins, 0, { ...row, pinned: !row.pinned })
            setOrder(next)
          }}><Pin size={14}/></button>
      </div>)}
    </div>
    <span className="favorite-position" role="status">{announcement}</span>
  </section>
}

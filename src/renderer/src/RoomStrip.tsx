import { memo, type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { schedulePlayerLayout } from './playerLayout'
import { type RoomView, useRoomProjection } from './useRooms'

const RoomChip = memo(function RoomChip({ room, visible, onSelect }: { room: RoomView; visible: boolean; onSelect: (roomId: number) => void }) {
  const roomId = room.info.roomId
  // Messages that arrived while the column was out of view.
  const seenAt = useRef<number | undefined>(undefined)
  const summary = useRoomProjection(roomId, room, snapshot => {
    if (seenAt.current === undefined || visible) seenAt.current = snapshot.received
    return JSON.stringify([snapshot.info.anchorName || `直播间 ${roomId}`, (snapshot.status.liveStatus ?? snapshot.info.liveStatus) === 1, visible ? 0 : Math.min(100, Math.max(0, snapshot.received - seenAt.current))])
  })
  const [name, live, unread] = JSON.parse(summary) as [string, boolean, number]
  return <button type="button" className={`room-chip${visible ? ' is-visible' : ''}${live ? ' is-live' : ''}`} title={`转到 ${name}`} aria-label={`转到 ${name}${unread ? `，${unread > 99 ? '99+' : unread} 条未读` : ''}`} onClick={() => onSelect(roomId)}>
    <span className="room-chip-dot" aria-hidden/><span className="room-chip-name">{name}</span>
    {unread > 0 && <span className="room-chip-unread" key={unread > 99 ? 'many' : unread}>{unread > 99 ? '99+' : unread}</span>}
  </button>
})

/** Appears only when some column is out of view: a way to see which rooms have news and to jump there. */
export function RoomStrip({ rooms, container, onSelect }: { rooms: RoomView[]; container: RefObject<HTMLElement | null>; onSelect: (roomId: number) => void }) {
  const [visible, setVisible] = useState<ReadonlySet<number>>(new Set())
  const ids = rooms.map(room => room.info.roomId).join()
  useEffect(() => {
    const root = container.current
    if (!root) return
    const seen = new Set<number>()
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const roomId = Number((entry.target as HTMLElement).dataset.roomId)
        if (entry.intersectionRatio >= 0.6) seen.add(roomId); else seen.delete(roomId)
      }
      setVisible(new Set(seen))
    }, { root, threshold: [0, 0.6, 1] })
    // Newly added columns mount with their own lazy chunk, so watch for them.
    const watched = new Set<Element>()
    const watch = (): void => { for (const slot of root.querySelectorAll('.room-slot')) if (!watched.has(slot)) { watched.add(slot); observer.observe(slot) } }
    watch()
    const mutation = new MutationObserver(watch)
    mutation.observe(root, { childList: true })
    return () => { observer.disconnect(); mutation.disconnect() }
  }, [container, ids])
  const shown = rooms.length >= 2 && rooms.some(room => !visible.has(room.info.roomId)) && visible.size > 0
  // It moves the columns below it, video included.
  useLayoutEffect(schedulePlayerLayout, [shown])
  if (!shown) return null
  return <nav className="room-strip" aria-label="已打开的直播间">
    {rooms.map(room => <RoomChip key={room.info.roomId} room={room} visible={visible.has(room.info.roomId)} onSelect={onSelect}/>)}
  </nav>
}

import type { DynamicItem, DynamicsState } from '@shared/dynamics'
import type { LiveRoomSnapshot } from '@shared/live'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import DynamicDetail from './DynamicDetail'
import { errorMessage, toast } from './toasts'
import { usePresence } from './usePresence'

/** Matches `detail-out` in dynamics.css. */
const DETAIL_EXIT_MS = 180
const minute = (at: number): number => Math.floor(at / 60_000) * 60_000

export interface DetailHost {
  uid: number
  liveRooms: Record<number, LiveRoomSnapshot>
  onLogin: () => void
  onClose: () => void
  onOpenRoom: (roomId: number) => Promise<void>
}

/** Both the feed and 最近提醒 open a single card without moving the list or losing keyboard focus. */
export function useDynamicDetail(state: DynamicsState | undefined, { uid, liveRooms, onLogin, onClose, onOpenRoom }: DetailHost) {
  const [now, setNow] = useState(() => minute(Date.now()))
  useEffect(() => { const timer = setInterval(() => setNow(minute(Date.now())), 60_000); return () => clearInterval(timer) }, [])
  // Comments slide over the list instead of replacing it, so the list keeps its scroll position underneath.
  const [detail, setDetail] = useState<DynamicItem>()
  const lastDetail = useRef<DynamicItem>(undefined)
  if (detail) lastDetail.current = detail
  const detailPresence = usePresence(detail !== undefined, DETAIL_EXIT_MS)
  const root = useRef<HTMLDivElement>(null)
  const opener = useRef<HTMLElement | null>(null)
  const [panel, setPanel] = useState<HTMLElement | null>(null)
  const openDetail = useCallback((item: DynamicItem) => {
    opener.current = document.activeElement as HTMLElement | null
    setPanel(root.current?.closest<HTMLElement>('.community-panel') ?? null)
    setDetail(item)
  }, [])
  const closeDetail = useCallback(() => {
    const id = lastDetail.current?.id
    setDetail(undefined)
    // Back to that card's comment button (what opened it), or whatever had focus if the card is gone.
    requestAnimationFrame(() => {
      const button = root.current?.querySelector<HTMLElement>(`.dynamic-card[data-dynamic-id="${id}"] .dynamic-action:not(.dynamic-like), .recent-notice[data-dynamic-id="${id}"]`)
        ?? (opener.current?.isConnected ? opener.current : undefined)
      button?.focus({ preventScroll: true })
    })
  }, [])
  // While comments are open, what is underneath is out of reach for Tab and clicks.
  useEffect(() => {
    if (!detail || !panel) return
    const others = [...panel.children].filter((el): el is HTMLElement => el instanceof HTMLElement && !el.classList.contains('dynamic-detail'))
    for (const el of others) el.inert = true
    return () => { for (const el of others) el.inert = false }
  }, [detail, panel])
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const openRoom = useCallback((roomId: number) => {
    // A toast: the press is on a card anywhere down the list, or in the comments page, which covers the list.
    onOpenRoom(roomId).then(() => { if (alive.current) onClose() }).catch(e => { if (alive.current) toast(`打开直播间失败：${errorMessage(e)}`) })
  }, [onOpenRoom, onClose])
  const shownDetail = detail ?? lastDetail.current
  const detailAuthor = shownDetail && state?.authors.find(a => a.uid === shownDetail.uid)
  const layer = detailPresence.mounted && shownDetail && panel && createPortal(<DynamicDetail key={shownDetail.id} item={shownDetail}
      cached={state?.items.find(item => item.id === shownDetail.id)} uid={uid} now={now} leaving={detailPresence.closing}
      liveRoomId={detailAuthor && liveRooms[detailAuthor.roomId]?.liveStatus === 1 ? detailAuthor.roomId : undefined}
      onBack={closeDetail} onClose={onClose} onOpenRoom={openRoom} onLogin={onLogin}/>, panel)
  return { root, now, detail, openDetail, openRoom, layer }
}

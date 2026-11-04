import type { LiveRoomSnapshot } from '@shared/live'
import { useEffect, useRef, useState } from 'react'
import { useFavorites } from './favorites'
import { errorMessage, toast } from './toasts'

export function useLiveMonitor(openRoom: (roomId: number) => Promise<void>, openedRoomIds: number[]) {
  const favorites = useFavorites()
  const [snapshots, setSnapshots] = useState<Record<number, LiveRoomSnapshot>>({})
  const open = useRef(openRoom)
  open.current = openRoom
  const signature = JSON.stringify(favorites)
  const openedSignature = JSON.stringify(openedRoomIds)
  const generation = useRef(0)
  useEffect(() => {
    const merge = (items: LiveRoomSnapshot[]) => setSnapshots(current => {
      const next = { ...current }
      for (const item of items) if (!next[item.roomId] || next[item.roomId].updatedAt <= item.updatedAt) next[item.roomId] = item
      return next
    })
    const offRooms = window.api.live.onRooms(merge)
    const offStarted = window.api.live.onStarted(notice => {
      toast(`${notice.name} 开播了${notice.title ? ` · ${notice.title}` : ''}`, 'info', {
        kind: 'live', duration: 7000, action: { label: '打开直播间', run: () => void open.current(notice.roomId).catch(e => toast(`打开直播间失败：${errorMessage(e)}`)) },
      })
    })
    const offOpen = window.api.live.onOpen(roomId => { void open.current(roomId).catch(e => toast(`打开直播间失败：${errorMessage(e)}`)) })
    return () => { offRooms(); offStarted(); offOpen() }
  }, [])
  useEffect(() => {
    const current = ++generation.current
    window.api.live.watch(favorites).then(items => {
      if (current !== generation.current) return
      setSnapshots(previous => {
        const watched = new Set([...favorites.map(f=>f.roomId),...openedRoomIds])
        const next = Object.fromEntries(Object.entries(previous).filter(([id])=>watched.has(Number(id))))
        for (const item of items) if (!next[item.roomId] || next[item.roomId].updatedAt <= item.updatedAt) next[item.roomId] = item
        return next
      })
    }).catch(e => { if (current === generation.current) toast(`开播提醒初始化失败：${errorMessage(e)}`) })
    return () => { generation.current++ }
  }, [signature, openedSignature])
  return snapshots
}

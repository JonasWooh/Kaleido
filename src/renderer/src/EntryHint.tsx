import type { DisplayPreferences, InteractionNotice } from '@shared/community'
import { Heart, Sparkles } from '@icons'
import { memo, useEffect, useState } from 'react'
import { displayFilter } from './displayPreferences'

type InteractionListener = (notices: InteractionNotice[]) => void
const listeners = new Map<number, Set<InteractionListener>>()
let unsubscribe: (() => void) | undefined
/** One shared IPC subscription routes interactions to the hint of each room, however many columns are open. */
function onInteractions(roomId: number, listener: InteractionListener): () => void {
  let room = listeners.get(roomId)
  if (!room) listeners.set(roomId, room = new Set())
  room.add(listener)
  unsubscribe ??= window.api.rooms.onEvents((batches) => {
    for (const batch of batches) if (batch.interactions?.length) listeners.get(batch.roomId)?.forEach((fn) => fn(batch.interactions!))
  })
  return () => {
    room.delete(listener)
    if (!room.size && listeners.get(roomId) === room) listeners.delete(roomId)
    if (!listeners.size) { unsubscribe?.(); unsubscribe = undefined }
  }
}

/** One visible hint and one coalesced pending hint per room; no per-message animations or unbounded queue. */
export const EntryHint = memo(function EntryHint({ roomId, preferences, inactive }: { roomId: number; preferences: DisplayPreferences; inactive?: boolean }) {
  const [item, setItem] = useState<{ notice: InteractionNotice; count: number }>()
  const [visible, setVisible] = useState(false)
  // Only its own switch and the block rules restart the hint; other preference changes leave the shown one alone.
  const rules = JSON.stringify([preferences.blockedKeywords, preferences.blockedUsers.map(user => user.uid)])
  useEffect(() => {
    setItem(undefined)
    setVisible(false)
    if (inactive || !preferences.entryHints) return
    const filter = displayFilter(preferences)
    let active = false, pending: {notice:InteractionNotice;count:number}|undefined, timer:ReturnType<typeof setTimeout>|undefined
    const show = (value: {notice:InteractionNotice;count:number}) => {
      active = true; setItem(value);setVisible(true)
      timer = setTimeout(()=>{
        const next=pending;pending=undefined
        if(next && Math.abs(Date.now()-next.notice.ts)<15000)show(next)
        else{active=false;setVisible(false)}
      },3200)
    }
    const off = onInteractions(roomId, received=>{
      const notices=received.filter(n=>Math.abs(Date.now()-n.ts)<15000 && filter.interaction(n))
      if(!notices.length)return
      const notice=notices.findLast(n=>n.action==='follow') ?? notices.at(-1)!
      const value={notice,count:Math.min(999,(pending?.count??0)+notices.length)}
      if(active)pending=value
      else show(value)
    })
    return ()=>{off();clearTimeout(timer)}
  },[roomId,preferences.entryHints,rules,inactive])
  const Icon=item?.notice.action==='follow'?Heart:Sparkles
  return <div className="entry-hint" hidden={!visible} aria-live="polite" role="status">
    {item && <><span className={`entry-hint-icon ${item.notice.action}`}><Icon size={16}/></span><span className="entry-hint-copy" key={item.notice.id}><strong>{item.notice.name}</strong><span>{item.notice.action==='follow'?'关注了直播间':'进入了直播间'}{item.count>1?` · 共 ${item.count} 条`:''}</span></span><i className="entry-hint-dot"/></>}
  </div>
})

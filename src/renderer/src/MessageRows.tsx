import type { ChatEvent } from '@shared/types'
import { MessageSquareDashed } from 'lucide-react'
import { memo } from 'react'
import { ChatItem, type RepeatMessage } from './ChatItem'
import type { DisplayPreferences } from '@shared/community'
import { foldRepeated } from './foldRepeated'
import { useMemo } from 'react'

/** Resizing a column and incoming unread counters do not rebuild the message tree. */
export const MessageRows = memo(function MessageRows({ older, live, fresh, selfUid, repeat, repeating, preferences }: {
  older: ChatEvent[]; live: ChatEvent[]; fresh: ReadonlySet<string>; selfUid: number; repeat: (message: RepeatMessage) => void; repeating: boolean; preferences: DisplayPreferences
}) {
  const oldRows=useMemo(()=>foldRepeated(older,preferences),[older,preferences])
  const liveRows=useMemo(()=>foldRepeated(live,preferences),[live,preferences])
  return <>
    {oldRows.map(({event,count,endTs}) => <ChatItem key={event.id} event={event} selfUid={selfUid} onRepeat={repeat} repeating={repeating} mergedCount={count} mergedEndTs={endTs} />)}
    {older.length > 0 && <li className="history-boundary">以上是本地历史消息</li>}
    {!older.length && !live.length && <li className="ev-empty"><MessageSquareDashed size={28} aria-hidden /><span>等待弹幕中<span className="dots" /></span></li>}
    {liveRows.map(({event,count,endTs}) => <ChatItem key={event.id} event={event} fresh={fresh.has(event.id)} selfUid={selfUid} onRepeat={repeat} repeating={repeating} mergedCount={count} mergedEndTs={endTs} />)}
  </>
})

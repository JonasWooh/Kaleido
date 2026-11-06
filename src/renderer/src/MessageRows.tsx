import type { ChatEvent } from '@shared/types'
import { MessageSquareDashed } from '@icons'
import { memo, type ReactElement, useMemo } from 'react'
import { ChatItem, type RepeatMessage } from './ChatItem'
import type { DisplayPreferences } from '@shared/community'
import { highlightMatcher } from './displayPreferences'
import { foldRepeated, type MessageRow } from './foldRepeated'

/** Resizing a column and incoming unread counters do not rebuild the message tree. */
export const MessageRows = memo(function MessageRows({ older, live, fresh, newAfter, selfUid, repeat, repeating, preferences }: {
  older: ChatEvent[]; live: ChatEvent[]; fresh: ReadonlySet<string>
  /** After returning to the latest message: the id after which the messages are new to the reader. */
  newAfter?: string
  selfUid: number; repeat?: (message: RepeatMessage) => void; repeating: boolean; preferences: DisplayPreferences
}) {
  const oldRows=useMemo(()=>foldRepeated(older,preferences,selfUid),[older,preferences,selfUid])
  const liveRows=useMemo(()=>foldRepeated(live,preferences,selfUid),[live,preferences,selfUid])
  const matcher=useMemo(()=>highlightMatcher(preferences),[preferences])
  // Keep unchanged React elements too, not just their memoized components. A two-line arrival used to allocate
  // thousands of JSX nodes and traverse their props again in every room, despite immutable message events.
  const cache=useMemo(()=>new Map<string, { item: MessageRow; arrived: boolean; element: ReactElement }>(),[selfUid,repeat,repeating,matcher])
  const retained=new Set<string>()
  // A combo that grows moves to the bottom and bumps its count instead of replaying the row's entrance.
  const row = (item: MessageRow, live: boolean) => {
    const combo = Boolean(item.gift && item.gift.sends > 1)
    const arrived = live && fresh.has(item.lastId)
    retained.add(item.event.id)
    const prior=cache.get(item.event.id), old=prior?.item
    if(prior && old && old.event===item.event && old.count===item.count && old.endTs===item.endTs && prior.arrived===arrived &&
      old.gift?.num===item.gift?.num && old.gift?.totalCoin===item.gift?.totalCoin && old.gift?.sends===item.gift?.sends) return prior.element
    const element=<ChatItem key={item.event.id} event={item.event} fresh={arrived && !combo} bump={arrived && combo} gift={item.gift}
      selfUid={selfUid} onRepeat={repeat} repeating={repeating} mergedCount={item.count} mergedEndTs={item.endTs}
      highlighted={matcher.event(item.event)} highlightWords={matcher.words} />
    cache.set(item.event.id,{item,arrived,element})
    return element
  }
  const olderElements=oldRows.map(item=>row(item,false))
  const liveElements:ReactElement[]=[]
  for(let index=0;index<liveRows.length;index++) {
    const item=liveRows[index];liveElements.push(row(item,true))
    if(newAfter===item.lastId && index<liveRows.length-1)liveElements.push(<li className="new-divider" key="new-divider"><span>以下是新消息</span></li>)
  }
  for(const id of cache.keys())if(!retained.has(id))cache.delete(id)
  return <>
    {olderElements}
    {older.length > 0 && <li className="history-boundary">以上是本地记录</li>}
    {!older.length && !live.length && <li className="ev-empty"><MessageSquareDashed size={28} aria-hidden /><span>等待弹幕<span className="dots" /></span></li>}
    {liveElements}
  </>
})

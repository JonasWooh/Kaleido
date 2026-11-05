import type { ChatEvent } from '@shared/types'
import { MessageSquareDashed } from '@icons'
import { Fragment, memo, useMemo } from 'react'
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
  // A combo that grows moves to the bottom and bumps its count instead of replaying the row's entrance.
  const row = (item: MessageRow, live: boolean) => {
    const combo = Boolean(item.gift && item.gift.sends > 1)
    const arrived = live && fresh.has(item.lastId)
    return <ChatItem key={item.event.id} event={item.event} fresh={arrived && !combo} bump={arrived && combo} gift={item.gift}
      selfUid={selfUid} onRepeat={repeat} repeating={repeating} mergedCount={item.count} mergedEndTs={item.endTs}
      highlighted={matcher.event(item.event)} highlightWords={matcher.words} />
  }
  return <>
    {oldRows.map((item) => row(item, false))}
    {older.length > 0 && <li className="history-boundary">以上是本地记录</li>}
    {!older.length && !live.length && <li className="ev-empty"><MessageSquareDashed size={28} aria-hidden /><span>等待弹幕<span className="dots" /></span></li>}
    {liveRows.map((item, index) => <Fragment key={item.event.id}>{row(item, true)}{newAfter === item.lastId && index < liveRows.length - 1 && <li className="new-divider" key="new-divider"><span>以下是新消息</span></li>}</Fragment>)}
  </>
})

import type { ChatEvent } from '@shared/types'
import { MessageSquareDashed } from '@icons'
import { memo, type ReactElement, useMemo } from 'react'
import { ChatItem, type RepeatMessage } from './ChatItem'
import type { DisplayPreferences } from '@shared/community'
import { highlightMatcher } from './displayPreferences'
import { foldRepeated, type MessageRow } from './foldRepeated'

const ARRIVAL = '.ev-new, .ev-new .gift-thumb, .gift-count.bump'
/**
 * Arrival classes stay on a row for as long as it is mounted (see `entrance` below), so a finished animation is
 * recorded on the node itself and the styles stop matching it. Without this, a column returning from `display: none`
 * (leaving focus mode) starts every arrival animation in it again. React never writes this attribute, so it survives
 * re-renders; an animation cut short by hiding the column counts as finished too.
 */
export const settleArrival = (event: Event): void => {
  if (event.target instanceof Element && event.target.matches(ARRIVAL)) event.target.setAttribute('data-entered', '')
}

/** Resizing a column and incoming unread counters do not rebuild the message tree. */
export const MessageRows = memo(function MessageRows({ older, live, fresh, newBefore, selfUid, repeat, preferences }: {
  older: ChatEvent[]; live: ChatEvent[]; fresh: ReadonlySet<string>
  /** First visible arrival in the current window after returning to the latest message. */
  newBefore?: string
  selfUid: number; repeat?: (message: RepeatMessage) => void; preferences: DisplayPreferences
}) {
  // Every preference change produces a new object. Rows depend only on the merge and highlight rules, so an unrelated
  // change (font size, the gift hint switch) must not rebuild every row in every room.
  const mergeKey = [preferences.mergeRepeated, preferences.mergeWindowSeconds, preferences.mergeMinCount, preferences.mergeMaxGap].join()
  const highlightKey = JSON.stringify([preferences.highlightKeywords, preferences.highlightUsers.map(user => user.uid)])
  const oldRows=useMemo(()=>foldRepeated(older,preferences,selfUid),[older,mergeKey,selfUid])
  const boundary = newBefore ? live.findIndex(item => item.id === newBefore) : -1
  const liveRows = useMemo(() => foldRepeated(live, preferences, selfUid), [live, mergeKey, selfUid])
  const newIds = boundary < 0 ? undefined : new Set(live.slice(boundary).map(event => event.id))
  const divider = newIds ? liveRows.findIndex(item => newIds.has(item.lastId)) : -1
  const matcher=useMemo(()=>highlightMatcher(preferences),[highlightKey])
  // Keep unchanged React elements too, not just their memoized components. A two-line arrival used to allocate
  // thousands of JSX nodes and traverse their props again in every room, despite immutable message events.
  // "A +1 is being sent" is a state of the list (see `data-repeating`), not of each of its rows.
  const appearance = useMemo(() => ({ selfUid, repeat, matcher }), [selfUid, repeat, matcher])
  const cache = useMemo(() => new Map<string, {
    item: MessageRow; live: boolean; entrance: boolean; bump: boolean; appearance: typeof appearance; element: ReactElement
  }>(), [])
  const retained=new Set<string>()
  const row = (item: MessageRow, live: boolean) => {
    const combo = Boolean(item.gift && item.gift.sends > 1)
    const arrived = live && fresh.has(item.lastId)
    retained.add(item.event.id)
    const cached = cache.get(item.event.id)
    const prior = cached?.item.event === item.event && cached.live === live ? cached : undefined
    // Keep the entrance class for this mounted row, so a later batch cannot cut the animation short. `settleArrival`
    // marks the node when it finishes.
    const entrance = prior?.entrance ?? (arrived && !combo)
    // The keyed count can animate for each new send, independently of the row's entrance.
    const bump = combo && (prior?.item.lastId === item.lastId ? prior.bump : arrived)
    if (prior?.appearance === appearance && prior.bump === bump && prior.item.count === item.count && prior.item.endTs === item.endTs &&
      prior.item.gift?.num === item.gift?.num && prior.item.gift?.totalCoin === item.gift?.totalCoin &&
      prior.item.gift?.sends === item.gift?.sends) return prior.element
    const element=<ChatItem key={item.event.id} event={item.event} fresh={entrance} bump={bump} gift={item.gift}
      selfUid={selfUid} onRepeat={repeat} mergedCount={item.count} mergedEndTs={item.endTs}
      highlighted={matcher.event(item.event)} highlightWords={matcher.words} />
    cache.set(item.event.id, { item, live, entrance, bump, appearance, element })
    return element
  }
  const olderElements=oldRows.map(item=>row(item,false))
  const liveElements = liveRows.map(item => row(item, true))
  if (divider >= 0) liveElements.splice(divider, 0, <li className="new-divider" key="new-divider"><span>以下是新消息</span></li>)
  for(const id of cache.keys())if(!retained.has(id))cache.delete(id)
  return <>
    {olderElements}
    {older.length > 0 && <li className="history-boundary">以上是本地记录</li>}
    {!older.length && !live.length && <li className="ev-empty"><MessageSquareDashed size={28} aria-hidden /><span>等待弹幕<span className="dots" /></span></li>}
    {liveElements}
  </>
})

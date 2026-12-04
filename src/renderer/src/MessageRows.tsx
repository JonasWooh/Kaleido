import type { ChatEvent } from '@shared/types'
import { MessageSquareDashed } from '@icons'
import { memo, type ReactElement, useMemo } from 'react'
import { ChatItem } from './ChatItem'
import type { DisplayPreferences } from '@shared/community'
import { highlightMatcher } from './displayPreferences'
import { useSelfName } from './selfName'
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

/** Rows per chunk; see `ordinals` below. */
export const CHUNK_ROWS = 25

/** A run of rows the browser can skip as a whole. Re-renders only when one of its rows is a different element. */
const EventChunk = memo(function EventChunk({ rows }: { rows: ReactElement[] }) {
  return <li className="event-chunk"><ul className="event-chunk-rows">{rows}</ul></li>
}, (a, b) => a.rows.length === b.rows.length && a.rows.every((row, index) => row === b.rows[index]))

/** Resizing a column and incoming unread counters do not rebuild the message tree. */
export const MessageRows = memo(function MessageRows({ older, live, fresh, newBefore, selfUid, preferences, ordinals }: {
  older: ChatEvent[]; live: ChatEvent[]; fresh: ReadonlySet<string>
  /** First visible arrival in the current window after returning to the latest message. */
  newBefore?: string
  selfUid: number; preferences: DisplayPreferences
  /**
   * Each live message's place in the room's stream (see useRoomTimeline). Given, rows are grouped into chunks of
   * CHUNK_ROWS by that place, so a chunk keeps its rows while the window slides: a batch changes the first and the last
   * chunk only, and content-visibility skips the rest as wholes instead of looking at every row in every frame.
   */
  ordinals?: ReadonlyMap<string, number>
}) {
  // Every preference change produces a new object. Rows depend only on the merge and highlight rules, so an unrelated
  // change (font size, the gift hint switch) must not rebuild every row in every room.
  const mergeKey = [preferences.mergeRepeated, preferences.mergeWindowSeconds, preferences.mergeMinCount, preferences.mergeMaxGap].join()
  const selfName = useSelfName()
  const highlightKey = JSON.stringify([preferences.highlightKeywords, preferences.highlightUsers.map(user => user.uid), preferences.highlightMentions && selfName])
  const oldRows=useMemo(()=>foldRepeated(older,preferences,selfUid),[older,mergeKey,selfUid])
  const boundary = newBefore ? live.findIndex(item => item.id === newBefore) : -1
  const liveRows = useMemo(() => foldRepeated(live, preferences, selfUid), [live, mergeKey, selfUid])
  const newIds = boundary < 0 ? undefined : new Set(live.slice(boundary).map(event => event.id))
  const divider = newIds ? liveRows.findIndex(item => newIds.has(item.lastId)) : -1
  const matcher=useMemo(()=>highlightMatcher(preferences, selfName),[highlightKey])
  // Keep unchanged React elements too, not just their memoized components. A two-line arrival used to allocate
  // thousands of JSX nodes and traverse their props again in every room, despite immutable message events.
  // "A +1 is being sent" is a state of the list (see `data-repeating`), not of each of its rows; the copy and +1 buttons
  // themselves belong to the list too (MessageActions.tsx).
  const appearance = useMemo(() => ({ selfUid, matcher }), [selfUid, matcher])
  const cache = useMemo(() => new Map<string, {
    item: MessageRow; live: boolean; entrance: boolean; bump: boolean; appearance: typeof appearance; element: ReactElement; stagger?: number
  }>(), [])
  const retained=new Set<string>()
  // The recent danmaku shown on joining a room come in one after another: each fresh row waits for the ones above it.
  // They are the list's last rows, so only its end is looked at, and only in a render that has arrivals.
  let cascade: Map<string, number> | undefined
  if (fresh.size) {
    const tail = liveRows.slice(-(fresh.size + 8)).filter(item => fresh.has(item.lastId))
    if (tail.some(item => item.event.kind === 'danmaku' && item.event.recent)) cascade = new Map(tail.map((item, index) => [item.event.id, index]))
  }  const row = (item: MessageRow, live: boolean) => {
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
      prior.item.gift?.sends === item.gift?.sends && prior.item.gift?.image === item.gift?.image &&
      prior.item.gift?.imageIsStill === item.gift?.imageIsStill) return prior.element
    // Decided when the row arrives, like the entrance itself.
    const stagger = prior ? prior.stagger : entrance ? cascade?.get(item.event.id) : undefined
    const element=<ChatItem key={item.event.id} event={item.event} fresh={entrance} stagger={stagger} bump={bump} gift={item.gift}
      selfUid={selfUid} mergedCount={item.count} mergedEndTs={item.endTs}
      highlighted={matcher.event(item.event)} highlightWords={matcher.words} />
    cache.set(item.event.id, { item, live, entrance, bump, appearance, element, stagger })
    return element
  }
  const dividerElement = <li className="new-divider" key="new-divider"><span>以下是新消息</span></li>
  let olderElements: ReactElement[], liveElements: ReactElement[]
  if (ordinals) {
    // Saved history and live rows chunk apart (a chunk of places can straddle the 以上是本地记录 line).
    const inChunks = (items: MessageRow[], live: boolean, prefix: string): ReactElement[] => {
      let chunk = `${prefix}-`
      return chunked(items.flatMap((item, index) => {
        const ordinal = ordinals.get(item.event.id)
        if (ordinal !== undefined) chunk = `${prefix}${Math.floor(ordinal / CHUNK_ROWS)}`
        const element = row(item, live)
        return live && index === divider ? [{ element: dividerElement, chunk }, { element, chunk }] : [{ element, chunk }]
      }))
    }
    olderElements = inChunks(oldRows, false, 'h')
    liveElements = inChunks(liveRows, true, 'c')
  } else {
    olderElements = oldRows.map(item => row(item, false))
    liveElements = liveRows.map(item => row(item, true))
    if (divider >= 0) liveElements.splice(divider, 0, dividerElement)
  }
  for(const id of cache.keys())if(!retained.has(id))cache.delete(id)
  return <>
    {olderElements}
    {older.length > 0 && <li className="history-boundary">以上是本地记录</li>}
    {!older.length && !live.length && <li className="ev-empty"><MessageSquareDashed size={28} aria-hidden /><span>等待弹幕<span className="dots" /></span></li>}
    {liveElements}
  </>
})

/** Consecutive rows with the same chunk key, as one `EventChunk` each. */
function chunked(rows: { element: ReactElement; chunk: string }[]): ReactElement[] {
  const chunks: ReactElement[] = []
  for (let start = 0; start < rows.length;) {
    let end = start + 1
    while (end < rows.length && rows[end].chunk === rows[start].chunk) end++
    chunks.push(<EventChunk key={rows[start].chunk} rows={rows.slice(start, end).map(entry => entry.element)} />)
    start = end
  }
  return chunks
}

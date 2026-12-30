import { ArrowDown, History } from '@icons'
import type { DisplayPreferences } from '@shared/community'
import { memo, type Dispatch, type ReactNode, type SetStateAction, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { RepeatMessage } from './ChatItem'
import type { MessageMenuState } from './MessageMenu'
import { RoomFind } from './RoomFind'
import { displayFilter } from './displayPreferences'
import { MessageRows } from './MessageRows'
import { MessageActions, type RepeatFeedback } from './MessageActions'
import { SuperChatBoard } from './SuperChatBoard'
import { usePresence } from './usePresence'
import { type RoomView, useRoomSnapshot } from './useRooms'
import { firstRowBelow, useRoomTimeline } from './useRoomTimeline'
import { momentLabel } from './historyMarks'

/** Matches the jump-out animation of `.jump-latest.is-leaving`. */
const JUMP_EXIT_MS = 120
const NO_SAVED: ReadonlyMap<string, number> = new Map()
/** The list is this close to its top: the 「加载更早记录」 row is on screen, and the note of what is being read steps below it. */
const HISTORY_MORE_PX = 34

interface Props {
  roomId: number
  /** The room as App knows it, until the store has it. */
  fallback: RoomView
  /** Nobody sees this column (asleep, or scrolled out of the row): messages do not render it. */
  dormant: boolean
  /** Waiting for its turn to wake: it keeps the messages it had (useRoomSnapshot's `hold`). */
  held: boolean
  selfUid: number
  preferences: DisplayPreferences
  onDisplayChange: Dispatch<SetStateAction<DisplayPreferences>>
  repeat: (message: RepeatMessage) => void
  /** A +1 is on its way: the others wait (a state of the list, so no row renders for it). */
  repeating: boolean
  repeatFeedback?: RepeatFeedback
  onMessageMenu: (state: MessageMenuState) => void
  /** What the column shows between the SC board and the list (the rank drawer, the floating hints). */
  children?: ReactNode
}

/**
 * The parts of a column that show its room's messages: the SC board, the message list and the 「回到最新」 button. It
 * alone subscribes to the messages, so a batch (ten a second in a busy room) renders this and not the header, the
 * picture, the composer or the hooks of RoomColumn around it. `children` are the same elements between two batches,
 * which React then skips.
 */
export const RoomMessages = memo(function RoomMessages({ roomId, fallback, dormant, held, selfUid, preferences, onDisplayChange, repeat, repeating, repeatFeedback, onMessageMenu, children }: Props) {
  const room = useRoomSnapshot(roomId, fallback, dormant, held)
  const { listRef, visible, visibleHistory, visibleSuperChats, freshIds, newBefore, ordinals,
    stuck, unseen, historyMore, historyLoading, historyError, deletedSuperChats,
    loadHistory, jumpToLatest } = useRoomTimeline(room, selfUid, preferences, dormant || held)
  const [snapshot, setSnapshot] = useState<RoomView['events']>()
  const currentRoom = useRef(room)
  currentRoom.current = room
  const closeFind = useCallback(() => setSnapshot(undefined), [])
  useEffect(() => {
    if (dormant) closeFind()
    const list = listRef.current
    const find = () => {
      const field = list?.parentElement?.querySelector<HTMLInputElement>('.room-find input')
      if (field) { field.focus(); field.select(); return }
      const filter = displayFilter(preferences)
      setSnapshot(currentRoom.current.events.filter(item => filter.event(item)))
    }
    list?.addEventListener('find-messages', find)
    return () => list?.removeEventListener('find-messages', find)
  }, [dormant, preferences, listRef, closeFind])
  // The button fades out after returning to the latest message, still showing what it said when it was pressed.
  const jump = usePresence(!stuck, JUMP_EXIT_MS)
  const jumpLabel = useRef('')
  if (!stuck) jumpLabel.current = unseen > 0 ? `${unseen > 99 ? '99+' : unseen} 条新消息` : '回到最新'
  const shown = useRef({ visible, visibleHistory })
  shown.current = { visible, visibleHistory }
  const findEvent = useCallback((id: string) => shown.current.visible.find(item => item.id === id) ?? shown.current.visibleHistory.find(item => item.id === id), [])
  const changeHistorySort = useCallback((order: DisplayPreferences['scHistorySort']) => onDisplayChange(current => ({ ...current, scHistorySort: order })), [onDisplayChange])
  // While the row at the top of the list is a saved record, a note pinned there says so and from when it is: saved
  // rows look like live ones, and the line where they end is soon scrolled out of sight. It lies over the list and
  // takes no room, so showing and hiding it moves nothing. Looked at once a frame while scrolling, to the minute.
  const savedTimes = useMemo(() => visibleHistory.length ? new Map(visibleHistory.map(item => [item.id, item.ts])) : NO_SAVED, [visibleHistory])
  const [readingSaved, setReadingSaved] = useState<{ minute: number; low: boolean }>()
  useEffect(() => {
    const list = listRef.current
    if (!list || !savedTimes.size) { setReadingSaved(undefined); return }
    let frame = 0
    const look = (): void => {
      frame = 0
      const id = firstRowBelow(list, list.getBoundingClientRect().top + 1)?.dataset.eventId, ts = id === undefined ? undefined : savedTimes.get(id)
      const next = ts === undefined ? undefined : { minute: Math.floor(ts / 60_000), low: list.scrollTop < HISTORY_MORE_PX && list.firstElementChild?.classList.contains('history-more') === true }
      setReadingSaved(current => current?.minute === next?.minute && current?.low === next?.low ? current : next)
    }
    const onScroll = (): void => { frame ||= requestAnimationFrame(look) }
    look()
    list.addEventListener('scroll', onScroll, { passive: true })
    return () => { list.removeEventListener('scroll', onScroll); cancelAnimationFrame(frame) }
  }, [listRef, savedTimes, historyMore, historyLoading])
  const empty = !visibleHistory.length && !visible.length
  return <>
    <SuperChatBoard superChats={visibleSuperChats} historySort={preferences.scHistorySort} onHistorySort={changeHistorySort} />
    {children}
    <div className={`history-reading${readingSaved?.low ? ' is-low' : ''}`}>
      {readingSaved && !stuck && <span role="note"><History size={12} aria-hidden/>正在看本地记录 · {momentLabel(readingSaved.minute * 60_000, Date.now())}</span>}
    </div>
    {/* Out of the Tab order, but it can hold focus: 「回到最新」 hands the keyboard to the list it scrolled (below). */}
    {/* `data-following` is written by useRoomTimeline (setFollowing), in step with the scrolling and not with the render. */}
    {snapshot && <RoomFind snapshot={snapshot} list={listRef} deleted={deletedSuperChats} close={closeFind}/>}
    <div className="event-list" ref={listRef} tabIndex={-1} data-repeating={repeating || undefined} onContextMenu={event => {
      const row = (event.target as HTMLElement).closest<HTMLElement>('[data-event-id]')
      const found = row && findEvent(row.dataset.eventId ?? '')
      if (!found) return
      event.preventDefault()
      const selected = getSelection()
      // A gift combo row is its first send; the count it shows is the combo's (ChatItem, data-combo-num).
      const comboNum = Number(row.dataset.comboNum) || undefined
      onMessageMenu({ x: event.clientX, y: event.clientY, event: found, selection: selected && !selected.isCollapsed && row.contains(selected.anchorNode) ? selected.toString().trim() : '', comboNum })
    }}>
      {/* Scrolling up loads earlier messages by itself; this is the same at the top, for a short list or the keyboard. */}
      {/* It keeps its height while a page loads, so the message being read never moves. */}
      {(historyMore || historyLoading || historyError) && <div className="history-more" aria-busy={historyLoading} role={historyError ? 'alert' : undefined}>
        {historyError ? <><span className="error">{historyError}</span><button type="button" onClick={() => void loadHistory()}>重试</button></>
          : <button type="button" disabled={historyLoading} onClick={() => void loadHistory()}>{historyLoading ? '正在加载…' : '加载更早记录'}</button>}
      </div>}
      {/* Cover only the empty state. A page request must not hide clickable names in the current page. */}
      {historyLoading && empty && <div className="history-skeleton" aria-hidden><span /><span /><span /></div>}
      <ul className="event-stream" data-empty={empty || undefined}>
        <MessageRows older={visibleHistory} live={visible} fresh={freshIds} newBefore={newBefore} selfUid={selfUid} preferences={preferences} ordinals={ordinals} deleted={deletedSuperChats} />
      </ul>
    </div>
    <MessageActions list={listRef} find={findEvent} selfUid={selfUid} onRepeat={repeat} waiting={repeating} feedback={repeatFeedback} />

    {/* Placed from the list's own end: whatever stands below the list (the composer, open or folded, one line or
        several, with or without a notice) is as tall as it is. */}
    {jump.mounted && <div className="jump-anchor">
      <button
        type="button"
        className={`jump-latest${jump.closing ? ' is-leaving' : ''}`}
        inert={jump.closing}
        onClick={click => {
          // The button goes inert and then away, which would drop the focus to the page: PageUp, ↑ and Home would then
          // scroll nothing. The list takes it instead, so the keyboard goes on with this column.
          const hadFocus = document.activeElement === click.currentTarget
          jumpToLatest()
          if (hadFocus) listRef.current?.focus({ preventScroll: true })
        }}
      >
        <ArrowDown size={14} aria-hidden />
        {jumpLabel.current}
      </button>
    </div>}
  </>
})

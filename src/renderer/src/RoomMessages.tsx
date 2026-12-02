import { ArrowDown } from '@icons'
import type { DisplayPreferences } from '@shared/community'
import { memo, type Dispatch, type ReactNode, type SetStateAction, useCallback, useRef } from 'react'
import type { RepeatMessage } from './ChatItem'
import type { MessageMenuState } from './MessageMenu'
import { MessageRows } from './MessageRows'
import { MessageActions } from './MessageActions'
import { SuperChatBoard } from './SuperChatBoard'
import { usePresence } from './usePresence'
import { type RoomView, useRoomSnapshot } from './useRooms'
import { useRoomTimeline } from './useRoomTimeline'

/** Matches the jump-out animation of `.jump-latest.is-leaving`. */
const JUMP_EXIT_MS = 120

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
export const RoomMessages = memo(function RoomMessages({ roomId, fallback, dormant, held, selfUid, preferences, onDisplayChange, repeat, repeating, onMessageMenu, children }: Props) {
  const room = useRoomSnapshot(roomId, fallback, dormant, held)
  const { listRef, visible, visibleHistory, visibleSuperChats, freshIds, newBefore, ordinals,
    stuck, unseen, historyMore, historyLoading, historyError,
    loadHistory, jumpToLatest } = useRoomTimeline(room, selfUid, preferences)
  // The button fades out after returning to the latest message, still showing what it said when it was pressed.
  const jump = usePresence(!stuck, JUMP_EXIT_MS)
  const jumpLabel = useRef('')
  if (!stuck) jumpLabel.current = unseen > 0 ? `${unseen > 99 ? '99+' : unseen} 条新消息` : '回到最新'
  const shown = useRef({ visible, visibleHistory })
  shown.current = { visible, visibleHistory }
  const findEvent = useCallback((id: string) => shown.current.visible.find(item => item.id === id) ?? shown.current.visibleHistory.find(item => item.id === id), [])
  const changeHistorySort = useCallback((order: DisplayPreferences['scHistorySort']) => onDisplayChange(current => ({ ...current, scHistorySort: order })), [onDisplayChange])
  return <>
    <SuperChatBoard superChats={visibleSuperChats} historySort={preferences.scHistorySort} onHistorySort={changeHistorySort} />
    {children}
    <ul className="event-list" ref={listRef} data-repeating={repeating || undefined} onContextMenu={event => {
      const row = (event.target as HTMLElement).closest<HTMLElement>('[data-event-id]')
      const found = row && findEvent(row.dataset.eventId ?? '')
      if (!found) return
      event.preventDefault()
      const selected = getSelection()
      onMessageMenu({ x: event.clientX, y: event.clientY, event: found, selection: selected && !selected.isCollapsed && row.contains(selected.anchorNode) ? selected.toString().trim() : '' })
    }}>
      {/* Scrolling up loads earlier messages by itself; this is the same at the top, for a short list or the keyboard. */}
      {/* It keeps its height while a page loads, so the message being read never moves. */}
      {(historyMore || historyLoading || historyError) && <li className="history-more" role={historyError ? 'alert' : undefined}>
        {historyError ? <><span className="error">{historyError}</span><button type="button" onClick={() => void loadHistory()}>重试</button></>
          : <button type="button" disabled={historyLoading} onClick={() => void loadHistory()}>{historyLoading ? '正在加载…' : '加载更早记录'}</button>}
      </li>}
      {historyLoading && <li className="history-skeleton" aria-hidden><span /><span /><span /></li>}
      <MessageRows older={visibleHistory} live={visible} fresh={freshIds} newBefore={newBefore} selfUid={selfUid} preferences={preferences} ordinals={ordinals} />
    </ul>
    <MessageActions list={listRef} find={findEvent} selfUid={selfUid} onRepeat={repeat} />

    {jump.mounted && (
      <button
        type="button"
        className={`jump-latest${jump.closing ? ' is-leaving' : ''}`}
        inert={jump.closing}
        onClick={jumpToLatest}
      >
        <ArrowDown size={14} aria-hidden />
        {jumpLabel.current}
      </button>
    )}
  </>
})

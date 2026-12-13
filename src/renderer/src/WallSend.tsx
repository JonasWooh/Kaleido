import { type CSSProperties, type FocusEvent as ReactFocusEvent, type KeyboardEvent as ReactKeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { WallRect } from '@shared/wallLayout'
import { DanmakuInput } from './DanmakuInput'
import type { ComposerInputState } from './RoomComposer'
import { useDismissable } from './dismissStack'

/** A tile narrower than this has no room for a send row: its input opens as a card that reaches past the tile. */
export const WALL_SEND_MIN = 360
const CARD_MIN = 320
const EDGE = 8

interface Props {
  roomId: number
  title: string
  face?: string
  /** The tile's place in the wall. */
  rect: WallRect
  selfUid: number
  historyLimit: number
  /** Narrow tile: a card in the top layer, open only while it is being typed in. */
  floating: boolean
  /** Changes when the field should take the keyboard. */
  focusRequest: number
  /** The field got the keyboard: its tile becomes the selected one. */
  onPick: (roomId: number) => void
  /** The card closes itself (Esc, a press elsewhere, the keyboard leaving it). */
  onClose: (roomId: number) => void
}

const wallOf = (element: Element | null): HTMLElement | null => element?.closest<HTMLElement>('.monitor-wall') ?? null
const composing = (event: ReactKeyboardEvent): boolean => event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229

/**
 * A wall tile's own input. It sends to the tile it is drawn on, so nothing has to say which room that is. Only the
 * text input and emoticons: 独轮车, reservations and anything paid stay in the room's column.
 */
export function WallSend({ roomId, title, face, rect, selfUid, historyLimit, floating, focusRequest, onPick, onClose }: Props) {
  const root = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<ComposerInputState>({ hasDraft: false, sending: false })
  const [place, setPlace] = useState<CSSProperties>()
  const busy = state.hasDraft || state.sending || Boolean(state.feedback)

  const close = (): void => {
    const element = root.current
    // Closing removes the field: the keyboard goes back to the wall instead of nowhere.
    if (element?.contains(document.activeElement) || document.activeElement === document.body) wallOf(element)?.focus({ preventScroll: true })
    onClose(roomId)
  }
  // Esc reaches the card after anything opened over it (the emoticon panel) has closed.
  useDismissable(floating, close)

  useLayoutEffect(() => {
    const card = root.current, grid = card?.closest<HTMLElement>('.wall-grid')
    if (!floating || !card || !grid) return
    // From the tile's place in the wall, not its box on screen: the box may still be gliding there.
    const position = (): void => {
      const wall = grid.getBoundingClientRect()
      const width = Math.max(0, Math.min(Math.max(CARD_MIN, rect.width - EDGE * 2), wall.width - EDGE * 2))
      setPlace({
        left: Math.max(wall.left + EDGE, Math.min(wall.left + rect.x + EDGE, wall.right - width - EDGE)),
        bottom: Math.max(EDGE, innerHeight - (wall.top + rect.y + rect.height) + EDGE),
        width,
      })
    }
    position()
    if (!card.matches(':popover-open')) card.showPopover()
    window.addEventListener('resize', position)
    return () => window.removeEventListener('resize', position)
  }, [floating, rect.x, rect.y, rect.width, rect.height])

  useEffect(() => {
    if (!floating) return
    // The field may never get the keyboard (not logged in, config still loading), so a press elsewhere closes it too.
    const outside = (event: PointerEvent): void => {
      const target = event.target as Element | null, card = root.current
      // The tile's own button closes it with its click; closing here as well would open it again.
      if (!card || card.contains(target) || card.parentElement?.querySelector('.wall-send-toggle')?.contains(target)) return
      onClose(roomId)
    }
    document.addEventListener('pointerdown', outside, true)
    return () => document.removeEventListener('pointerdown', outside, true)
  }, [floating, roomId, onClose])

  function onBlur(event: ReactFocusEvent<HTMLDivElement>): void {
    // The keyboard moved on to something else (Tab). With nothing taking it, this is another window coming forward or
    // a control of the card's own going disabled; a press elsewhere is handled where it lands.
    const next = event.relatedTarget as Element | null
    if (!floating || !next || event.currentTarget.contains(next) || next.closest('.wall-send-toggle')) return
    onClose(roomId)
  }

  function onKeyDown(event: ReactKeyboardEvent<HTMLDivElement>): void {
    if (floating || event.key !== 'Escape' || event.defaultPrevented || composing(event)) return
    // An open emoticon panel closes first (dismissStack); the next Esc gets here.
    if (event.currentTarget.querySelector('.emoticon-picker:not([hidden])')) return
    event.preventDefault()
    wallOf(event.currentTarget)?.focus({ preventScroll: true })
  }

  const input = <DanmakuInput key={selfUid} roomId={roomId} selfUid={selfUid} historyLimit={historyLimit} onStateChange={setState} floatPicker focusRequest={focusRequest}/>
  if (!floating) return <div ref={root} className={`wall-send${busy ? ' is-busy' : ''}`} onFocus={() => onPick(roomId)} onKeyDown={onKeyDown}>{input}</div>
  return <div ref={root} popover="manual" tabIndex={-1} className="wall-send is-floating" style={place} role="group" aria-label={`发弹幕到${title}`}
    onFocus={() => onPick(roomId)} onBlur={onBlur}>
    <div className="wall-send-room">{face && <img src={face} alt="" draggable={false}/>}<span>{title}</span></div>
    {input}
  </div>
}

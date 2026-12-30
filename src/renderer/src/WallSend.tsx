import { type CSSProperties, type FocusEvent as ReactFocusEvent, type KeyboardEvent as ReactKeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { WallRect } from '@shared/wallLayout'
import { DanmakuInput } from './DanmakuInput'
import type { ComposerInputState } from './RoomComposer'
import { useDismissable } from './dismissStack'

/** What the field takes of its player's control bar: its 280 px (wall.css), the 4 px before it and the bar's 2 px gap. */
export const WALL_SEND_FIELD = 286
/** What else in the slot takes besides its own width: the 4 px before it and the bar's 2 px gap. */
export const WALL_SEND_SLOT_EXTRA = 6
/**
 * The bar holds the field once it has this much room: the field, plus 48 px left clear, so that the field never reads
 * as filling the bar and a control that comes after it (the buffer's seconds, once the picture plays) still fits.
 * Having it, the bar keeps it until the bar is full (its spacer gone): the field and the button never take turns.
 */
export const WALL_SEND_ROOM = { enter: WALL_SEND_FIELD + 48, leave: WALL_SEND_FIELD + 4 }
/** The card's width; a wall narrower than that has it edge to edge. */
const CARD_WIDTH = 360
const EDGE = 8
/** The card opens above the control bar (or the button where a tile has none), so that its button stays in view. */
const CARD_LIFT = 40

interface Props {
  roomId: number
  title: string
  face?: string
  /** The tile's place in the wall. */
  rect: WallRect
  selfUid: number
  historyLimit: number
  /**
   * False: a field in the tile's control bar, of a fixed width, there whenever the bar is. True: a card in the top
   * layer opened from the tile's button, for a tile with no bar or too narrow a one; open only while it is typed in.
   */
  floating: boolean
  /** Changes when the input should take the keyboard; 0 when nothing asks. */
  focusRequest: number
  /** The input got the keyboard (`typing`: its text field did, so the request is met): its tile becomes the selected one. */
  onPick: (roomId: number, typing: boolean) => void
  /** The keyboard went on to something else: a request still waiting for the field is dropped. */
  onLeave: (roomId: number) => void
  /** The card closes itself (Esc, a press elsewhere, the keyboard leaving it). */
  onClose: (roomId: number) => void
  /** The input is gone, for whatever reason; `holding`: it had the keyboard, which the wall now places. */
  onGone: (roomId: number, holding: boolean) => void
}

const composing = (event: ReactKeyboardEvent): boolean => event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229

/**
 * A wall tile's own input. It sends to the tile it is drawn on, so nothing has to say which room that is. Only the
 * text input and emoticons: 独轮车, reservations and anything paid stay in the room's column.
 */
export function WallSend({ roomId, title, face, rect, selfUid, historyLimit, floating, focusRequest, onPick, onLeave, onClose, onGone }: Props) {
  const root = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<ComposerInputState>({ hasDraft: false, sending: false })
  const [place, setPlace] = useState<CSSProperties>()
  // A send under way or just reported keeps the bar in view; a draft alone does not hold the controls over the picture.
  const busy = state.sending || Boolean(state.feedback)
  /** The keyboard is in here. Kept through a blur with nowhere to go: removing a focused element is one. */
  const holding = useRef(false)
  const latest = useRef({ onGone, roomId })
  latest.current = { onGone, roomId }

  const close = (): void => {
    // Closing removes the field: the keyboard goes back to the wall (onGone) instead of nowhere.
    onClose(roomId)
  }
  // Esc reaches the card after anything opened over it (the emoticon panel) has closed.
  useDismissable(floating, close)
  // However it goes away (closed, its tile narrowed, its picture ended, taken off the wall), the wall is told whether it
  // had the keyboard. Its element may already be out of the page (the control bar it sits in went first), with the
  // keyboard dropped on the page's body: then the last focus it saw says.
  useLayoutEffect(() => {
    const element = root.current
    return () => {
      const active = document.activeElement
      const had = Boolean(element?.contains(active)) || (holding.current && (!active || active === document.body))
      latest.current.onGone(latest.current.roomId, had)
    }
  }, [])

  useLayoutEffect(() => {
    const card = root.current, grid = card?.closest<HTMLElement>('.wall-grid')
    if (!floating || !card || !grid) return
    // From the tile's place in the wall, not its box on screen: the box may still be gliding there. A short tile near
    // the top would push the card's top (its name, a notice growing upwards) off the wall: it then comes down over its
    // button, which the card's own Esc and a press elsewhere still close.
    const position = (): void => {
      const wall = grid.getBoundingClientRect()
      const width = Math.max(0, Math.min(CARD_WIDTH, wall.width - EDGE * 2))
      const bottom = innerHeight - (wall.top + rect.y + rect.height) + CARD_LIFT
      setPlace({
        left: Math.max(wall.left + EDGE, Math.min(wall.left + rect.x + EDGE, wall.right - width - EDGE)),
        bottom: Math.max(EDGE, Math.min(bottom, innerHeight - wall.top - EDGE - card.offsetHeight)),
        width,
      })
    }
    if (!card.matches(':popover-open')) card.showPopover()
    position()
    const observer = new ResizeObserver(position)
    observer.observe(card)
    window.addEventListener('resize', position)
    return () => { observer.disconnect(); window.removeEventListener('resize', position) }
  }, [floating, rect.x, rect.y, rect.width, rect.height])

  // Open the popover first, then give an editable draft the keyboard in the same commit.
  // Permission gates submission. A rejection returns focus here before disabling the field.
  useLayoutEffect(() => {
    const element = root.current
    if (!focusRequest || !element) return
    const target = element.querySelector<HTMLTextAreaElement>('textarea:not(:disabled)') ?? element
    target.focus({ preventScroll: true })
  }, [focusRequest])

  useEffect(() => {
    if (!floating) return
    // The field may never get the keyboard (logged out or not allowed), so a press elsewhere closes it too.
    const outside = (event: PointerEvent): void => {
      const target = event.target as Element | null, card = root.current
      // The tile's own button closes it with its click; closing here as well would open it again.
      if (!card || card.contains(target) || card.parentElement?.querySelector('.wall-send-toggle')?.contains(target)) return
      onClose(roomId)
    }
    document.addEventListener('pointerdown', outside, true)
    return () => document.removeEventListener('pointerdown', outside, true)
  }, [floating, roomId, onClose])

  function onFocus(event: ReactFocusEvent<HTMLDivElement>): void {
    holding.current = true
    onPick(roomId, event.target instanceof HTMLTextAreaElement)
  }

  function onBlur(event: ReactFocusEvent<HTMLDivElement>): void {
    // With nothing taking the keyboard, this is another window coming forward, a control of its own going disabled
    // or the input being removed; a press elsewhere is handled where it lands.
    const next = event.relatedTarget as Element | null
    if (!next) {
      // Still here a frame later without the keyboard: something of its own went away or disabled under it (send,
      // pressed with the mouse, while it sends; the emoticon panel closed by Esc), and the keyboard fell to the page.
      // It goes back to the text field, as after Enter. Anything else and it no longer holds it, so its later removal
      // reopens nothing. Another window coming forward leaves the keyboard inside; a removal leaves nothing to look at.
      requestAnimationFrame(() => {
        const element = root.current
        if (!element?.isConnected || element.contains(document.activeElement)) return
        const field = element.querySelector<HTMLTextAreaElement>('textarea:not(:disabled)')
        if (document.activeElement === document.body && field) field.focus({ preventScroll: true })
        else holding.current = false
      })
      return
    }
    if (event.currentTarget.contains(next)) return
    holding.current = false
    onLeave(roomId)
    // The keyboard moved on to something else (Tab): the card goes. Its own button closes it with its click.
    if (floating && !next.closest('.wall-send-toggle')) onClose(roomId)
  }

  function onKeyDown(event: ReactKeyboardEvent<HTMLDivElement>): void {
    if (floating || event.key !== 'Escape' || event.defaultPrevented || composing(event)) return
    // An open emoticon panel closes first (dismissStack); the next Esc gets here.
    if (event.currentTarget.querySelector('.emoticon-picker:not([hidden])')) return
    event.preventDefault()
    event.currentTarget.closest<HTMLElement>('.monitor-wall')?.focus({ preventScroll: true })
  }

  const input = <DanmakuInput key={selfUid} roomId={roomId} selfUid={selfUid} historyLimit={historyLimit} onStateChange={setState} floatPicker focusOwner={root} roomName={title}/>
  // Nothing can be typed in it (logged out, not allowed in this room, its config unreadable): holding the keyboard, it
  // keeps the bar up with the reason in the field, but the wall's keys work as they do on the wall (data-blocked).
  if (!floating) return <div ref={root} tabIndex={-1} className={`wall-send is-inline${busy ? ' is-busy' : ''}`} data-blocked={state.blocked || undefined}
    onFocus={onFocus} onBlur={onBlur} onKeyDown={onKeyDown}>{input}</div>
  return <div ref={root} popover="manual" tabIndex={-1} className="wall-send is-floating" style={place} role="group" aria-label={`发弹幕到${title}`}
    data-blocked={state.blocked || undefined} onFocus={onFocus} onBlur={onBlur}>
    <div className="wall-send-room">{face && <img src={face} alt="" draggable={false}/>}<span>{title}</span></div>
    {input}
  </div>
}

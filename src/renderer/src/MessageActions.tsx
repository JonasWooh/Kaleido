import { replyAction } from './liveReply'
import { Check, CircleAlert, Copy, LoaderCircle, Reply } from '@icons'
import type { ChatEvent } from '@shared/types'
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { RepeatMessage } from './ChatItem'
import type { Feedback } from './DanmakuInput'
import { toast } from './toasts'
import { useTransient } from './useTransient'

type Danmaku = Extract<ChatEvent, { kind: 'danmaku' }>

export type RepeatFeedback = Feedback & { eventId: string }

type CopyResult = '已复制' | '复制失败'

function Buttons({ event, selfUid, onRepeat, waiting, feedback }: {
  event: Danmaku
  selfUid: number
  onRepeat?: (message: RepeatMessage) => void
  waiting: boolean
  feedback?: Feedback
}) {
  // The check mark and its text clear themselves; a failure stays until the next attempt.
  const [copyState, setCopyState] = useTransient<CopyResult>(1500)
  // A sticker's text is only its description; repeating it must resend the sticker itself.
  const sticker = Boolean(event.emoteUrl)
  // As in the right-click menu: no +1 on the account's own danmaku.
  const own = selfUid !== 0 && event.uid === selfUid
  const reply = onRepeat && replyAction(event, selfUid)
  // A sticker's buttons sit beside the image in normal flow. Keep their width constant so the
  // feedback cannot push the controls onto another line or move the image while reading.
  const reportCopy = (result: CopyResult): void => {
    if (sticker) toast(result, result === '已复制' ? 'ok' : 'error', { duration: 1500 })
    else setCopyState(result, result === '复制失败' ? true : undefined)
  }
  return <>
    <button type="button" aria-label="复制弹幕" title="复制弹幕内容" className={copyState === '已复制' ? 'is-done' : undefined} onClick={() => {
      void window.api.clipboard.copy(event.text).then(() => reportCopy('已复制'), () => reportCopy('复制失败'))
    }}>
      {copyState === '已复制' ? <Check size={14} /> : !copyState && <Copy size={14} />}
      {!sticker && <span className="copy-result" role="status">{copyState ?? ''}</span>}
    </button>
    {reply && <button type="button" aria-label="回复弹幕" title={`回复 ${event.uname}`} onClick={reply}><Reply size={14}/></button>}
    {/* An accepted send may still be waiting for its echo when the next +1 is already allowed. */}
    {onRepeat && !own && <button type="button" aria-label="加一发送相同弹幕"
      data-repeat-state={feedback?.tone} aria-description={feedback?.text}
      title={feedback?.text ?? (!selfUid ? '登录后可 +1 发送' : sticker && !event.emoteId ? '无法识别该表情，不能 +1' : waiting ? '上一条 +1 未完成' : sticker ? '发送一次相同表情' : '发送一次相同弹幕')}
      disabled={!selfUid || (sticker ? !event.emoteId : !event.text.trim())} aria-disabled={waiting || undefined}
      onClick={() => { if (!waiting) onRepeat({ eventId: event.id, text: event.text, emoteId: sticker ? event.emoteId : undefined }) }}>
      {!feedback ? '+1' : feedback.tone === 'pending' ? <LoaderCircle className="spin" size={14} aria-hidden />
        : feedback.tone === 'ok' ? <Check size={14} aria-hidden /> : <CircleAlert size={14} aria-hidden />}
    </button>}
  </>
}

/**
 * Copy, reply and +1 for a danmaku row, for one row at a time: the one under the pointer, or the one the keyboard
 * is in. They used to be part of every row (two buttons, an icon and a status text, invisible until hovered), which
 * made up over a third of a row's elements and was styled and laid out for each of the hundreds of rows a window holds
 * (2026-12-01, docs/low-frames-2026-12-01.md).
 *
 * Each row keeps an empty `.message-actions`, which floats over the line's end. The buttons live in one element of this component's
 * own, which is moved into the current row's `.message-actions`; so the styles, their place in the row and the tab
 * order inside the row are what they were, and nothing is added to or taken from the rows React renders.
 */
export function MessageActions({ list, find, selfUid, onRepeat, waiting = false, feedback }: {
  list: RefObject<HTMLElement | null>
  /** The message a row shows, by its id. */
  find: (id: string) => ChatEvent | undefined
  selfUid: number
  /** Without it there is no +1 (a read-only preview). */
  onRepeat?: (message: RepeatMessage) => void
  /**
   * A +1 on its way. RoomMessages marks the list with it (data-repeating) in the same render, rather than the rows, so no
   * row renders for it; only these buttons do. (A MutationObserver on the list followed that attribute until 2026-12-19.)
   */
  waiting?: boolean
  feedback?: RepeatFeedback
}) {
  const [items] = useState(() => { const element = document.createElement('span'); element.className = 'message-actions-items'; return element })
  const [target, setTarget] = useState<{ host: HTMLElement; event: Danmaku }>()
  const lookup = useRef(find)
  lookup.current = find
  useEffect(() => {
    const element = list.current
    if (!element) return
    let hovered: HTMLElement | null = null, focused: HTMLElement | null = null
    const rowOf = (node: EventTarget | null): HTMLElement | null => node instanceof Element && element.contains(node) ? node.closest<HTMLElement>('.ev-danmaku[data-event-id]') : null
    const choose = (): void => {
      const active = element.ownerDocument.activeElement
      // A row that has left the list, or that the focus has left without an event saying so, no longer counts.
      if (hovered && !hovered.isConnected) hovered = null
      if (focused && !(focused.isConnected && focused.contains(active))) focused = null
      // The keyboard's row comes first while the keyboard is in use; a button clicked with the mouse keeps the focus
      // too, and must not keep the buttons from following the pointer to the next row.
      const row = focused && active?.matches(':focus-visible') ? focused : hovered ?? focused
      const host = row?.querySelector<HTMLElement>('.message-actions') ?? null
      const event = row && host ? lookup.current(row.dataset.eventId ?? '') : undefined
      const covered = host !== null && event?.kind === 'danmaku' && underNote(host, event)
      setTarget(current => !host || event?.kind !== 'danmaku' || covered ? undefined : current?.host === host && current.event === event ? current : { host, event })
    }
    // The 「正在看本地记录」 note (RoomMessages.tsx) lies over the right end of the top row, where the buttons go. Under it
    // they could not be seen and could still be pressed: a +1 of a saved danmaku into the live room. That row gets none
    // while the note is over their place. Read once per row the pointer or the keyboard comes to, and only with the note up.
    const underNote = (host: HTMLElement, message: Danmaku): boolean => {
      const note = element.parentElement?.querySelector<HTMLElement>(':scope > .history-reading > span')
      if (!note) return false
      const at = host.getBoundingClientRect(), over = note.getBoundingClientRect()
      // Allow for the optional reply action even before the portal has mounted.
      const left = at.width ? at.left : at.right - (message.canReply ? 76 : 50), top = at.height ? at.top : at.top - 12, bottom = at.height ? at.bottom : at.top + 12
      return left < over.right && at.right > over.left && top < over.bottom && bottom > over.top
    }
    const over = (event: Event): void => { const row = rowOf(event.target); if (row !== hovered) { hovered = row; choose() } }
    const leave = (): void => { if (hovered) { hovered = null; choose() } }
    const focusIn = (event: FocusEvent): void => { focused = rowOf(event.target); choose() }
    // While focus moves, the element losing it is still the active one; the focusin that follows settles it.
    const focusOut = (event: FocusEvent): void => { if (!rowOf(event.relatedTarget)) { focused = null; queueMicrotask(choose) } }
    element.addEventListener('pointerover', over)
    element.addEventListener('pointerleave', leave)
    element.addEventListener('focusin', focusIn)
    element.addEventListener('focusout', focusOut)
    return () => {
      element.removeEventListener('pointerover', over)
      element.removeEventListener('pointerleave', leave)
      element.removeEventListener('focusin', focusIn)
      element.removeEventListener('focusout', focusOut)
    }
  }, [list])
  useLayoutEffect(() => {
    if (!target) items.remove()
    else if (items.parentNode !== target.host) target.host.append(items)
  }, [target, items])
  useEffect(() => () => items.remove(), [items])
  return target ? createPortal(<Buttons key={target.event.id} event={target.event} selfUid={selfUid} onRepeat={onRepeat} waiting={waiting}
    feedback={feedback?.eventId === target.event.id ? feedback : undefined} />, items) : null
}

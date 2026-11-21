import type { DisplayPreferences } from '@shared/community'
import type { ChatEvent } from '@shared/types'
import { Copy, Repeat2, ShieldOff, Sparkles, UserRound } from '@icons'
import { type CSSProperties, type Dispatch, type KeyboardEvent, type ReactNode, type SetStateAction, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { RepeatMessage } from './ChatItem'
import { errorMessage, toast } from './toasts'

export interface MessageMenuState { x: number; y: number; event: ChatEvent; selection: string }
interface Item { label: string; icon: ReactNode; run: () => void; danger?: boolean; disabled?: boolean }

const eventText = (event: ChatEvent): string => event.kind === 'danmaku' || event.kind === 'superchat' ? event.text : event.kind === 'gift' ? `${event.giftName} ×${event.num}` : event.kind === 'system' ? event.text : ''
const copy = (text: string, what: string): void => { window.api.clipboard.copy(text).then(() => toast(`已复制${what}`, 'ok', { duration: 1400 })).catch(err => toast(`复制失败：${errorMessage(err)}`)) }

/** Everything that can be done with one message, under the right mouse button. */
export function MessageMenu({ state, selfUid, preferences, onClose, onRepeat, onUserCard, onDisplayChange }: {
  state: MessageMenuState; selfUid: number; preferences: DisplayPreferences; onClose: () => void
  onRepeat: (message: RepeatMessage) => void; onUserCard: (uid: number) => void; onDisplayChange: Dispatch<SetStateAction<DisplayPreferences>>
}) {
  const box = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<CSSProperties>({ left: state.x, top: state.y, visibility: 'hidden' })
  const { event, selection } = state
  const uid = 'uid' in event ? event.uid : 0, name = 'uname' in event ? event.uname : ''
  const self = Boolean(selfUid && uid === selfUid)
  const text = eventText(event)
  const blocked = preferences.blockedUsers.some(user => user.uid === uid)
  const highlighted = preferences.highlightUsers.some(user => user.uid === uid)
  const items: Item[] = [
    ...(selection ? [{ label: '复制选中的文字', icon: <Copy size={14}/>, run: () => copy(selection, '选中的文字') }] : []),
    ...(text ? [{ label: '复制内容', icon: <Copy size={14}/>, run: () => copy(text, '内容') }] : []),
    ...(event.kind === 'danmaku' && !self ? [{ label: '+1 发送一次', icon: <Repeat2 size={14}/>, disabled: !selfUid || (event.emoteUrl ? !event.emoteId : !text.trim()),
      run: () => onRepeat(event.emoteUrl ? { text, emoteId: event.emoteId } : { text }) }] : []),
    ...(name ? [{ label: '复制昵称', icon: <Copy size={14}/>, run: () => copy(name, '昵称') }] : []),
    ...(uid > 0 ? [{ label: '查看资料', icon: <UserRound size={14}/>, run: () => onUserCard(uid) }] : []),
    ...(uid > 0 && !self ? [
      { label: highlighted ? '取消高亮此人' : '高亮此人', icon: <Sparkles size={14}/>, run: () => onDisplayChange(current => ({ ...current,
        highlightUsers: highlighted ? current.highlightUsers.filter(user => user.uid !== uid) : [...current.highlightUsers, { uid, name }] })) },
      { label: blocked ? '解除屏蔽' : '屏蔽此人', danger: !blocked, icon: <ShieldOff size={14}/>, run: () => {
        onDisplayChange(current => ({ ...current, blockedUsers: blocked ? current.blockedUsers.filter(user => user.uid !== uid) : [...current.blockedUsers, { uid, name }] }))
        if (!blocked) toast(`已屏蔽 ${name || uid}`, 'info', { duration: 6000, action: { label: '撤销', run: () => onDisplayChange(current => ({ ...current, blockedUsers: current.blockedUsers.filter(user => user.uid !== uid) })) } })
      } },
    ] : []),
  ]
  // Keep it inside the window, opening toward the side with room.
  useLayoutEffect(() => {
    const r = box.current!.getBoundingClientRect()
    const left = state.x + r.width + 8 > innerWidth ? Math.max(8, state.x - r.width) : state.x
    const top = state.y + r.height + 8 > innerHeight ? Math.max(8, state.y - r.height) : state.y
    setPlace({ left, top, transformOrigin: `${left < state.x ? 'right' : 'left'} ${top < state.y ? 'bottom' : 'top'}` })
    box.current!.showPopover()
    box.current!.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true })
  }, [state])
  // The menu holds the message itself, so a followed chat scrolling under it changes nothing. Only the user's own
  // scrolling closes it; pressing elsewhere and Escape are the popover's light dismiss.
  useEffect(() => {
    const close = (): void => onClose()
    // In a very short window the menu itself scrolls; that wheel belongs to it.
    const wheel = (event: WheelEvent): void => { if (!(event.target instanceof Node && box.current?.contains(event.target))) onClose() }
    window.addEventListener('wheel', wheel, { capture: true, passive: true })
    window.addEventListener('blur', close)
    return () => { window.removeEventListener('wheel', wheel, { capture: true }); window.removeEventListener('blur', close) }
  }, [onClose])
  const move = (keyboard: KeyboardEvent<HTMLDivElement>): void => {
    if (keyboard.key !== 'ArrowDown' && keyboard.key !== 'ArrowUp') return
    keyboard.preventDefault()
    const buttons = [...box.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
    buttons[(at + (keyboard.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length]?.focus()
  }
  return createPortal(<div ref={box} popover="auto" role="menu" aria-label="消息操作" className="pop-menu message-menu" style={place} onKeyDown={move}
    onToggle={toggle => { if (toggle.newState === 'closed') onClose() }}>
    {items.map((item, index) => <button type="button" role="menuitem" key={item.label} disabled={item.disabled} className={item.danger ? 'is-danger' : undefined} style={{ '--n': index } as CSSProperties}
      onClick={() => { box.current?.hidePopover(); item.run() }}>{item.icon}<span>{item.label}</span></button>)}
  </div>, document.body)
}

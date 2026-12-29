import type { DisplayPreferences } from '@shared/community'
import type { ChatEvent } from '@shared/types'
import { replyAction } from './liveReply'
import { Copy, Repeat2, Reply, ShieldOff, Sparkles, UserRound } from '@icons'
import type { Dispatch, SetStateAction } from 'react'
import type { RepeatMessage } from './ChatItem'
import { errorMessage, toast } from './toasts'
import { eventText } from './messageText'
import { ContextMenu, type ContextMenuItem } from './ContextMenu'

export interface MessageMenuState {
  x: number; y: number; event: ChatEvent; selection: string
  /** The count a gift combo row shows (messageText.ts). */
  comboNum?: number
}

const copy = (text: string, what: string): void => { window.api.clipboard.copy(text).then(() => toast(`已复制${what}`, 'ok', { duration: 1400 })).catch(err => toast(`复制失败：${errorMessage(err)}`)) }

/** Everything that can be done with one message, under the right mouse button. */
export function MessageMenu({ state, selfUid, preferences, repeating, onClose, onRepeat, onUserCard, onDisplayChange }: {
  state: MessageMenuState; selfUid: number; preferences: DisplayPreferences
  /** A +1 is on its way: until it is done the room takes no other (RoomColumn), so this one is off rather than dropped. */
  repeating: boolean
  onClose: () => void
  onRepeat: (message: RepeatMessage) => void; onUserCard: (uid: number) => void; onDisplayChange: Dispatch<SetStateAction<DisplayPreferences>>
}) {
  const { event, selection } = state
  const uid = 'uid' in event ? event.uid : 0, name = 'uname' in event ? event.uname : ''
  const self = Boolean(selfUid && uid === selfUid)
  const text = eventText(event, state.comboNum)
  const blocked = preferences.blockedUsers.some(user => user.uid === uid)
  const highlighted = preferences.highlightUsers.some(user => user.uid === uid)
  const reply = replyAction(event, selfUid)
  const items: ContextMenuItem[] = [
    ...(selection ? [{ label: '复制选中的文字', icon: <Copy size={14}/>, run: () => copy(selection, '选中的文字') }] : []),
    ...(text ? [{ label: '复制内容', icon: <Copy size={14}/>, run: () => copy(text, '内容') }] : []),
    ...(reply ? [{ label: '回复弹幕', icon: <Reply size={14}/>, run: reply }] : []),
    ...(event.kind === 'danmaku' && !self ? [{ label: '+1 发送一次', icon: <Repeat2 size={14}/>, disabled: repeating || !selfUid || (event.emoteUrl ? !event.emoteId : !text.trim()),
      run: () => onRepeat({ eventId: event.id, text, emoteId: event.emoteUrl ? event.emoteId : undefined }) }] : []),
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
  return <ContextMenu x={state.x} y={state.y} label="消息操作" items={items} onClose={onClose}/>
}

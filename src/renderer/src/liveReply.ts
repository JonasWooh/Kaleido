import type { ChatEvent } from '@shared/types'
import { focusRoomComposer } from './composerFocus'
import { beginReply } from './drafts'
import { currentSelfUid } from './selfName'
import { toast } from './toasts'
import { liveMessageRoom } from './useRooms'

/** Only for the hovered message, its menu, or one open context. Verify cache membership on activation. */
export function replyAction(event: ChatEvent, accountUid: number, focus = focusReply): (() => void) | undefined {
  if (event.kind !== 'danmaku' || !event.canReply || !accountUid || !event.uid || event.uid === accountUid) return
  const { roomId, uid, id, uname } = event
  const allowed = () => {
    const info = liveMessageRoom(roomId)?.info
    return info?.danmakuReply === true && info.anchorUid > 0 && info.anchorUid !== uid
  }
  if (!allowed() || !liveMessageRoom(roomId)?.events.includes(event)) return
  return () => {
    if (accountUid !== currentSelfUid() || !allowed() || !liveMessageRoom(roomId)?.events.includes(event)) {
      toast('账号或原弹幕已变化，请重新选择')
      return
    }
    if (!beginReply({ roomId, accountUid, uid, id }, uname)) toast('请先发送或取消正在编辑的回复', 'info')
    focus(roomId)
  }
}

export function focusReply(roomId: number): void {
  focusRoomComposer(document.querySelector(`.room-slot[data-room-id="${roomId}"]`), true)
}

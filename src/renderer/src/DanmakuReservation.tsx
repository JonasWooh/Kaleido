import {
  describeTrigger, isActiveReservation, MAX_ACTIVE_DANMAKU_RESERVATIONS, MAX_RESERVED_DANMAKU_LENGTH, normalizeScReservationRequest,
} from '@shared/scReservation'
import type { RoomInfo } from '@shared/types'
import { AlarmClock } from '@icons'
import { useEffect, useId, useRef, useState } from 'react'
import { FloatingPanel } from './FloatingPanel'
import type { ModalHandle } from './Modal'
import { useReservationTrigger } from './ReservationTrigger'
import { useScReservations } from './scReservations'
import { errorMessage, toast } from './toasts'

/** Composer-row button: opens the danmaku reservation panel and shows how many are waiting for this room. */
export function DanmakuReservationButton({ room, uid }: { room: RoomInfo; uid: number }) {
  const [open, setOpen] = useState(0)
  const anchor = useRef<DOMRect>(undefined)
  const waiting = useScReservations().filter((item) => item.roomId === room.roomId && item.action === 'danmaku' && isActiveReservation(item)).length
  return <>
    <button type="button" className={`reserve-danmaku-trigger${waiting ? ' is-active' : ''}`} aria-label="预约弹幕" disabled={!uid}
      title={uid ? '主播发弹幕、开播、改标题或到点时自动发一条弹幕' : '登录后可预约弹幕'} onClick={(event) => { anchor.current = event.currentTarget.getBoundingClientRect(); setOpen((n) => n || Date.now()) }}>
      <AlarmClock size={13}/><span>预约{waiting ? ` ${waiting}` : ''}</span>
    </button>
    {open > 0 && uid > 0 && <DanmakuReservationPanel key={open} room={room} anchor={anchor.current} onClose={() => setOpen(0)}/>}
  </>
}

/** Sets up a reserved danmaku: one message, sent once when the trigger fires (no countdown: it costs nothing). */
function DanmakuReservationPanel({ room, anchor, onClose }: { room: RoomInfo; anchor?: DOMRect; onClose: () => void }) {
  const titleId = useId()
  const modal = useRef<ModalHandle>(null)
  const live = room.liveStatus === 1
  const { trigger, blocked, render } = useReservationTrigger(live, room.title)
  const [text, setText] = useState('')
  const [maxLength, setMaxLength] = useState(MAX_RESERVED_DANMAKU_LENGTH)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const active = useScReservations().filter((item) => isActiveReservation(item) && item.action === 'danmaku')
  const full = active.length >= MAX_ACTIVE_DANMAKU_RESERVATIONS
  useEffect(() => {
    window.api.rooms.sendConfig(room.roomId).then((config) => setMaxLength(Math.min(config.maxLength, MAX_RESERVED_DANMAKU_LENGTH))).catch(() => {})
  }, [room.roomId])

  const length = [...text.trim()].length
  let problem: string | undefined
  if (length > maxLength) problem = `弹幕太长了（${length}/${maxLength}）`
  else try { normalizeScReservationRequest({ action: 'danmaku', roomId: room.roomId, text, trigger }, Date.now()) }
  catch (err) { problem = errorMessage(err) }
  const canSubmit = !busy && !problem && !full && !blocked

  const submit = async (): Promise<void> => {
    if (!canSubmit) return
    setBusy(true)
    setError(undefined)
    try {
      await window.api.scReservations.create({ action: 'danmaku', roomId: room.roomId, text, trigger })
      toast(`已预约 ${room.anchorName || `直播间 ${room.roomId}`} 的弹幕：${describeTrigger(trigger)}`, 'ok', { duration: 5000 })
      modal.current?.close()
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  return <FloatingPanel ref={modal} className="revenue-modal danmaku-reserve" titleId={titleId} storageKey={`danmakuReservation.position:${room.roomId}`} anchor={anchor}
    title="预约弹幕" subtitle={<span className="revenue-target">{room.anchorName || `直播间 ${room.roomId}`} · 房间 {room.roomId}</span>}
    canClose={() => !busy} onClose={onClose}>
    <label className="revenue-field">弹幕内容
      <textarea aria-label="预约弹幕内容" rows={2} value={text} disabled={busy} placeholder="到时会发送这一条" onChange={(e) => setText(e.target.value)}/>
      <small className="hint">{length}/{maxLength}</small>
    </label>
    {render(busy)}
    <ul className="sc-reserve-rules">
      <li>触发后再查询一次确认，然后直接发送这一条（不像 SC 那样倒计时），只发一次，失败不重试。</li>
      <li>和手动发送共用发送间隔：如果你刚发过弹幕，会等间隔过去再发。</li>
      <li>需要保持应用运行。退出、刷新界面或切换账号都会取消预约。</li>
    </ul>
    {problem && text.trim() && <p className="hint sc-reserve-problem">{problem}</p>}
    {full && <p className="revenue-warning">最多同时保留 {MAX_ACTIVE_DANMAKU_RESERVATIONS} 个弹幕预约，请先取消一个。</p>}
    {error && <p className="error" role="alert">{error}</p>}
    <div className="modal-actions">
      <button type="button" disabled={busy} onClick={() => modal.current?.close()}>取消</button>
      <button type="button" className="primary" disabled={!canSubmit} onClick={() => void submit()}>{busy ? '设置中…' : '确认预约'}</button>
    </div>
  </FloatingPanel>
}

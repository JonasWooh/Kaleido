import { ALIGN_STEP_MS, MAX_ALIGNMENT_MS, type PlaybackState } from '@shared/player'
import { ChevronLeft, Minus, Plus } from '@icons'
import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { errorMessage, toast } from './toasts'

type Room = PlaybackState['rooms'][number]
const label = (room: Room) => `${room.roomId} · ${room.title}`
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} 秒`

function DelayControl({ room, enabled, onChange }: { room: Room; enabled: boolean; onChange: (ms: number) => void }) {
  const [draft, setDraft] = useState<number>()
  const pointer = useRef<number>(undefined)
  const name = label(room), saved = room.delayMs ?? 0, value = draft ?? saved
  const cancel = () => { pointer.current = undefined; setDraft(undefined) }
  useLayoutEffect(() => { if (!enabled) cancel() }, [enabled])
  const step = (direction: -1 | 1) => {
    const next = saved + direction * ALIGN_STEP_MS
    const action = direction < 0 ? '减少延后' : '增加延后'
    const valid = next >= 0 && next <= MAX_ALIGNMENT_MS
    return <button type="button" className="icon-btn" disabled={!enabled} aria-disabled={!valid || !enabled} aria-label={`${name} ${action}`}
      title={`${action} ${seconds(ALIGN_STEP_MS)}`} onClick={() => { if (valid) onChange(next) }}>
      {direction < 0 ? <Minus size={14}/> : <Plus size={14}/>}
    </button>
  }
  return <div className="align-room" data-align-room={room.roomId}>
    <div><span title={name}>{name}</span>{!room.canAlign && <small>暂不应用</small>}<output data-active={value > 0 || undefined}>{seconds(value)}</output></div>
    <div>
      {step(-1)}
      <input className="playback-slider" type="range" aria-label={`${name} 延后`} aria-valuetext={seconds(value)} min={0} step={ALIGN_STEP_MS}
        style={{ '--fill': `${value / MAX_ALIGNMENT_MS * 100}%` } as CSSProperties}
        max={MAX_ALIGNMENT_MS} value={value} disabled={!enabled}
        onPointerDown={e => {
          if (e.button !== 0 || !e.isPrimary) return
          pointer.current = e.pointerId
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onChange={e => {
          // Preview the drag locally. A seek for every pixel would also stutter the audio.
          if (pointer.current === undefined) onChange(e.target.valueAsNumber)
          else setDraft(e.target.valueAsNumber)
        }}
        onPointerUp={e => {
          if (pointer.current !== e.pointerId) return
          const next = e.currentTarget.valueAsNumber
          cancel()
          if (next !== saved && enabled) onChange(next)
        }}
        onLostPointerCapture={cancel} onPointerCancel={cancel}/>
      {step(1)}
    </div>
  </div>
}

export function AlignmentForm({ state, instant, onBack }: { state: PlaybackState; instant: boolean; onBack: () => void }) {
  const back = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => { back.current?.focus({ preventScroll: true }) }, [])
  const base = state.rooms.find(r => r.roomId === state.referenceRoom)
  const rooms = state.rooms.filter(r => r.canAlign || r === base || r.delayMs)
  const others = rooms.filter(r => r !== base)
  const send = (roomId: number, value: number | 'reference' | 'reset') => {
    void window.api.player.command({ roomId, action: 'align', reference: state.referenceRoom ?? null, value })
      .catch(error => toast(errorMessage(error)))
  }
  const enough = rooms.filter(r => r.canAlign).length >= 2
  return <div className="alignment-form" data-instant={instant || undefined}
    onKeyDown={e => {
      if (e.key === 'Escape' && !e.nativeEvent.isComposing) { e.preventDefault(); e.stopPropagation(); onBack() }
    }}>
    <header>
      <button ref={back} type="button" className="icon-btn" title="返回播放模式（Esc）" aria-label="返回播放模式" onClick={onBack}><ChevronLeft size={16}/></button>
      <strong>延迟校准</strong>
      <button type="button" className="text-btn" aria-disabled={!base} onClick={() => { if (base) send(base.roomId, 'reset') }}>全部重置</button>
    </header>
    <label className="align-reference">基准画面
      <select aria-label="基准画面" value={base?.roomId ?? ''} title={base ? label(base) : '选择较慢的一路'} disabled={!enough}
        onChange={e => send(Number(e.target.value), 'reference')}>
        {!base && <option disabled value="">选择较慢的一路</option>}
        {rooms.map(room => <option key={room.roomId} value={room.roomId} disabled={!room.canAlign}>{label(room)}</option>)}
      </select>
    </label>
    <p>{!enough ? '需要同时播放两路直播画面' : base && !base.canAlign ? '请重新选择正在播放的基准画面' : '把较快的一路往后调，声音同步延后'}</p>
    {base && others.map(room => <DelayControl key={`${base.roomId}-${room.roomId}`} room={room}
      enabled={!!base.canAlign && !!room.canAlign} onChange={ms => send(room.roomId, ms)}/>)}
  </div>
}

import { useEffect, useRef } from 'react'
import { toast, errorMessage } from './toasts'
import { Headphones } from '@icons'
import { playerCommand, usePlayback } from './usePlayback'

/**
 * Which room is heard. Headphones, not a speaker: the speaker belongs to the volume control next to it, and the two
 * looked the same. `labeled` adds 收听 / 收听中 where there is room in the focus and wall control bars.
 */
export function ListenButton({ roomId, labeled = false }: { roomId: number; labeled?: boolean }) {
  const playback = usePlayback()
  const room = playback.rooms.find(r => r.roomId === roomId)
  const solo = playback.soloRoom === roomId
  const canSolo = playback.mode !== 'single' && playback.rooms.some(r => r.roomId !== roomId && r.playing)
  const hold = useRef<{ id: number; timer: ReturnType<typeof setTimeout>; active: boolean }>(undefined)
  const skipClick = useRef(false)
  const button = useRef<HTMLButtonElement>(null)
  const send = (value: boolean) => void window.api.player.command({ roomId, action: 'solo', value }).catch(err => toast(errorMessage(err)))
  const release = (id?: number) => {
    const current = hold.current
    if (!current || (id !== undefined && current.id !== id)) return
    hold.current = undefined
    clearTimeout(current.timer)
    if (current.active) send(false)
  }
  useEffect(() => {
    // The picture window is a portal. Its focus can change independently of the main window.
    const owner = button.current?.ownerDocument.defaultView
    const stop = () => release()
    owner?.addEventListener('blur', stop)
    owner?.addEventListener('pagehide', stop)
    return () => {
      owner?.removeEventListener('blur', stop)
      owner?.removeEventListener('pagehide', stop)
      stop()
    }
  }, [roomId, room?.playing, canSolo])
  if (!room) return null
  return <button ref={button} type="button" className={`icon-btn listen-toggle${labeled ? ' is-labeled' : ''}`} aria-label={room.listening ? '静音直播间' : '收听直播间'} aria-pressed={room.listening} disabled={!room.playing}
    title={solo ? '松开恢复收听' : (room.listening ? '点击静音' : '点击收听') + (canSolo ? '，长按临时独听' : '')}
    onPointerDown={e => {
      if (e.button !== 0 || !e.isPrimary) return
      skipClick.current = false
      if (!canSolo) return
      const id = e.pointerId
      e.currentTarget.setPointerCapture(id)
      const timer = setTimeout(() => {
        if (hold.current?.timer !== timer) return
        hold.current.active = true; skipClick.current = true; send(true)
      }, 320)
      hold.current = { id, timer, active: false }
    }}
    onPointerUp={e => release(e.pointerId)} onPointerCancel={e => release(e.pointerId)} onLostPointerCapture={e => release(e.pointerId)}
    onClick={e => {
      if (skipClick.current && e.detail > 0) { skipClick.current = false; e.stopPropagation(); return }
      playerCommand(roomId, 'mute')
    }}>
    <Headphones size={16}/>{labeled && <span className="listen-label">{solo ? '独听中' : room.listening ? '收听中' : '收听'}</span>}<span className="listen-dot"/>
  </button>
}

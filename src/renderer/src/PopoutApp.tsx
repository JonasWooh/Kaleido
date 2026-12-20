import { useRef, type PointerEvent } from 'react'
import { X } from '@icons'
import { errorMessage, toast } from './toasts'
import './styles.css'
import { PlayerSurface } from './PlayerSurface'
import { usePlayerTransfer } from './usePlayerTransfer'
import { usePopoutState } from './usePopoutState'
import { PlaybackMenu } from './PlaybackMenu'
import { ListenButton } from './ListenButton'
import { TitleTooltip } from './TitleTooltip'

/** The always-on-top picture window the main page opens and draws: the player filling the window, with a title bar shown on hover. */
export function PopoutApp() {
  const state = usePopoutState()
  const transfer = usePlayerTransfer()
  const drag = useRef<{ id: number; room: number; x: number; y: number; moving: boolean }>(undefined)
  if (!state?.open || state.roomId === undefined) return null
  const room = state.roomId
  // The child document is a portal. Capture on the picture itself so a click still targets
  // the double-click handler, and use screen coordinates as the window moves under it.
  const start = (event: PointerEvent<HTMLDivElement>): void => {
    const target = event.target as Element
    if (!event.isPrimary || event.button !== 0 || target.ownerDocument.fullscreenElement ||
        !target.closest('.player-hit-area, .live-player-overlay, .live-player-tag') || target.closest('button')) return
    target.setPointerCapture(event.pointerId)
    drag.current = { id: event.pointerId, room, x: event.screenX, y: event.screenY, moving: false }
  }
  const move = (event: PointerEvent<HTMLDivElement>): void => {
    const origin = drag.current
    if (!origin || origin.id !== event.pointerId || origin.room !== room || !(event.buttons & 1)) return
    const dx = Math.round(event.screenX - origin.x), dy = Math.round(event.screenY - origin.y)
    if (!origin.moving && Math.hypot(dx, dy) < 5) return
    const first = !origin.moving
    origin.moving = true
    void window.api.popout.drag(room, dx, dy, first).catch(err => {
      if (drag.current === origin) { drag.current = undefined; toast(errorMessage(err)) }
    })
  }
  const end = (event: PointerEvent<HTMLDivElement>): void => {
    if (drag.current?.id === event.pointerId) drag.current = undefined
  }
  return <div className="popout-page" onPointerDown={start} onPointerMove={move}
    onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}>
    <header className="popout-bar">
      <span className="popout-title" title={state.subtitle}>{state.title}</span>
      <ListenButton roomId={state.roomId}/><PlaybackMenu compact/>
      <button type="button" className="popout-close" aria-label="关闭小窗" title="关闭小窗（回到栏内播放）"
        disabled={transfer.busy} onClick={() => void transfer.run('收回小窗', () => window.api.popout.close())}><X size={16}/></button>
    </header>
    {transfer.error && <p className="player-transfer-error" role="alert">{transfer.error}</p>}
    <PlayerSurface key={state.roomId} variant="popout" roomId={state.roomId} liveStatus={state.liveStatus} title={state.title} subtitle={state.subtitle}/>
    <TitleTooltip/>
  </div>
}

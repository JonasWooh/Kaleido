import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { LiveStatus } from '@shared/types'
import type { PlayerVariant, PlayerViewState, PlayerUiState } from '@shared/player'
import { usePopoutState } from './usePopoutState'
import { useOverlayState } from './useOverlayState'
import { errorMessage } from './toasts'
import { usePlayerTransfer } from './usePlayerTransfer'
import { PlayerChrome } from './PlayerChrome'
import { presentation } from './playerPresentation'
import { registerPlayerSurface } from './playerLayout'
import { inDomPlayers } from './playerMode'
import { PlayerSurfaceInDom } from './PlayerSurfaceInDom'
import { watchPlayerFullscreen } from './playerFullscreen'

interface Props {
  roomId: number; variant?: PlayerVariant; liveStatus?: LiveStatus; title?: string; subtitle?: string; onFocus?: () => void
  /** Receives an element in the control bar to draw into, and null whenever the bar is not there (PlayerChrome). */
  barSlot?: (element: HTMLElement | null) => void
}

/**
 * Where a room's picture shows. The five callers (column, focus stage, wall tile, picture window, overlay) only know
 * this component; which implementation draws it is fixed for the page's whole life (playerMode.ts).
 */
export function PlayerSurface(props: Props) {
  return inDomPlayers() ? <PlayerSurfaceInDom {...props}/> : <NativePlayerSurface {...props}/>
}

/** Geometry uses a shared frame scheduler; only actual playback state enters React. */
function NativePlayerSurface({ roomId, variant = 'column', liveStatus, onFocus, barSlot }: Props) {
  const slot = useRef<HTMLDivElement>(null)
  const registration = useRef<ReturnType<typeof registerPlayerSurface>>(undefined)
  const [id] = useState(() => crypto.randomUUID()), [state, setState] = useState<PlayerViewState>()
  const [ui, setUi] = useState<PlayerUiState>(), [error, setError] = useState('')
  const [fullscreen, setFullscreen] = useState(false)
  const revision = useRef(-1)
  const transfer = usePlayerTransfer()
  const popout = usePopoutState(), overlay = useOverlayState()
  const inOverlay = variant !== 'overlay' && Boolean(overlay?.open && overlay.preferences.showVideo && overlay.roomId === roomId)
  const popped = inOverlay || (variant !== 'popout' && variant !== 'overlay' && popout?.open && popout.roomId === roomId)
  const active = state?.surfaceId === id && state.roomId === roomId && !popped
  const current = useRef({ popped, active }); current.current = { popped, active }
  useLayoutEffect(() => {
    watchPlayerFullscreen(document)
    const changed = () => setFullscreen(Boolean(slot.current?.querySelector('.live-player-stage') === document.fullscreenElement && document.fullscreenElement))
    document.addEventListener('fullscreenchange', changed)
    changed()
    return () => document.removeEventListener('fullscreenchange', changed)
  }, [])
  const accept = useCallback((next: PlayerViewState) => {
    if (next.roomId !== roomId || next.revision <= revision.current) return
    revision.current = next.revision
    if (!next.surfaceId) setUi(undefined)
    else setError('')
    setState(next)
  }, [roomId])
  useEffect(() => {
    let alive = true, uiEvents = 0
    const acceptUi = (next?: PlayerUiState) => { if (alive && next?.roomId === roomId) setUi(next) }
    const off = window.api.player.onViewChanged(accept), offUi = window.api.player.onUiChanged(next => {
      if (next?.roomId === roomId) { uiEvents++; acceptUi(next) }
    })
    window.api.player.viewState(roomId).then(next => { if (alive) accept(next) }).catch(() => {})
    window.api.player.uiState(roomId).then(next => { if (uiEvents === 0) acceptUi(next) }).catch(() => {})
    return () => { alive = false; off(); offUi() }
  }, [roomId, accept])
  useLayoutEffect(() => {
    const element = slot.current!
    const stageElement = () => element.querySelector<HTMLElement>('.live-player-stage') ?? element
    const surface = registerPlayerSurface(id, {
      element, stage: stageElement, activate: !current.current.popped, accept, error: err => setError(errorMessage(err)),
      read: () => {
        const stage = stageElement()
        const bounds = stage.getBoundingClientRect(), effect = presentation.current()
        const onScreen = bounds.right > 0 && bounds.bottom > 0 && bounds.left < innerWidth && bounds.top < innerHeight && (!document.fullscreenElement || document.fullscreenElement.contains(stage))
        let rect: DOMRect | undefined
        if (current.current.active && effect !== 'conceal' && onScreen) {
          const viewport = document.fullscreenElement === stage ? undefined : element.closest('.rooms, .monitor-wall')?.getBoundingClientRect()
          const x = Math.max(0, bounds.left, viewport?.left ?? 0), y = Math.max(0, bounds.top, viewport?.top ?? 0)
          rect = DOMRect.fromRect({ x, y, width: Math.max(0, Math.min(innerWidth, bounds.right, viewport?.right ?? innerWidth) - x), height: Math.max(0, Math.min(innerHeight, bounds.bottom, viewport?.bottom ?? innerHeight) - y) })
        }
        return {
          spec: { id, roomId, variant, bounds: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height }, visible: bounds.width > 0 && bounds.height > 0 && onScreen && !current.current.popped, fullscreen: document.fullscreenElement === stage, effect, raised: element.closest('.room-slot')?.classList.contains('is-dragging') ?? false },
          hole: { id, rect, host: element.closest<HTMLElement>('.room-column, .focus-stage, .monitor-wall'), raised: element.closest('.room-slot')?.classList.contains('is-dragging') ?? false },
        }
      },
    })
    registration.current = surface
    return surface.dispose
  }, [id, roomId, variant, accept])
  useLayoutEffect(() => registration.current?.invalidate(), [popped, active, state?.effect])
  return <div ref={slot} className={`player-surface variant-${variant}${active ? ' is-active' : ''}`} data-room-id={roomId}>
    {popped ? <div className="player-placeholder">
      <span>{inOverlay ? '正在置顶弹幕窗播放' : '正在小窗播放'}</span>
      <button type="button" disabled={transfer.busy} onClick={() => void transfer.run('收回画面',
        () => inOverlay ? window.api.overlay.update({ showVideo: false }) : window.api.popout.close())}>收回到这里</button>
      {transfer.error && <span className="error" role="alert">{transfer.error}</span>}
      </div> : !state?.surfaceId ? <div className="player-placeholder" role="status">{error || '画面未播放'} <button onClick={() => registration.current?.activate()}>播放</button></div> : <>
      {state.effect === 'conceal' && <span className="player-concealed" role="status">已暂时隐藏画面，播放保持连接</span>}
      <PlayerChrome roomId={roomId} variant={variant} fullscreen={fullscreen} liveStatus={liveStatus} state={ui?.roomId === roomId ? ui : undefined} onFocus={onFocus} barSlot={barSlot}/>
    </>}
  </div>
}

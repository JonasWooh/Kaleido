import { type CSSProperties, memo, useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { OverlayVideoPosition } from '@shared/overlay'
import type { LiveStatus } from '@shared/types'
import type { PlayerVariant } from '@shared/player'
import { PlayerChrome } from './PlayerChrome'
import { playerRoom, registerPlayerSurface, subscribePlayerRoom, type SurfaceHandle } from './playerRegistry'
import { usePlayerTransfer } from './usePlayerTransfer'
import { watchPlayerFullscreen } from './playerFullscreen'
import { usePlayerHeight } from './playerPreferences'

/**
 * A column's surface showing a notice instead of its picture keeps the picture's height (integrations.css). Its own
 * component, so the height is read when it changes and not each time the room's state does (twice a second).
 */
const PlayerHold = memo(function PlayerHold({ roomId }: { roomId: number }) {
  const [height] = usePlayerHeight(roomId)
  return <span className="player-surface-hold" aria-hidden style={{ '--player-h': `${height}px` } as CSSProperties}><span/></span>
})

/**
 * A place a room's picture can be shown. It registers with the registry, which moves the room's one player into this
 * surface's slot when this surface is the one to show it. In the picture window and the overlay's picture the slot
 * gets a mirror instead. The controls are `PlayerChrome`; the overlay's are drawn by the overlay's own page, above its
 * picture (PlayerSurfaceRemote.tsx).
 */
export function PlayerSurfaceInDom({ roomId, variant = 'column', startSmall = false, liveStatus, onFocus, barSlot, resumeAction, picture }: {
  roomId: number; variant?: PlayerVariant; startSmall?: boolean; liveStatus?: LiveStatus; onFocus?: () => void
  barSlot?: (element: HTMLElement | null) => void
  resumeAction?: React.ReactNode
  /** The overlay's picture: the overlay's background behind the picture, and where the picture sits in the window. */
  picture?: { backdrop: number; position: OverlayVideoPosition }
}) {
  const [id] = useState(() => crypto.randomUUID())
  const root = useRef<HTMLDivElement>(null)
  const handle = useRef<SurfaceHandle>(undefined)
  const slotElement = useRef<HTMLElement | null>(null)
  const [fullscreen, setFullscreen] = useState(false)
  const transfer = usePlayerTransfer()
  const room = useSyncExternalStore(useCallback(listener => subscribePlayerRoom(roomId, listener), [roomId]), () => playerRoom(roomId))
  // The slot's ref runs before this surface's own layout effect on mount, and after it on unmount.
  const slot = useCallback((element: HTMLElement | null) => { slotElement.current = element; handle.current?.setSlot(element) }, [])
  useLayoutEffect(() => {
    const surface = registerPlayerSurface(id, roomId, variant)
    handle.current = surface
    surface.setSlot(slotElement.current)
    return () => { handle.current = undefined; surface.dispose() }
  }, [id, roomId, variant])
  useLayoutEffect(() => { handle.current?.setStartSmall(startSmall) }, [id, roomId, variant, startSmall])
  useLayoutEffect(() => {
    // In the picture window this is that window's document, with its own fullscreen element.
    const doc = root.current!.ownerDocument
    watchPlayerFullscreen(doc)
    const changed = (): void => {
      const on = Boolean(doc.fullscreenElement && root.current?.querySelector('.live-player-stage') === doc.fullscreenElement)
      setFullscreen(on)
      handle.current?.setFullscreen(on)
    }
    doc.addEventListener('fullscreenchange', changed)
    changed()
    return () => doc.removeEventListener('fullscreenchange', changed)
  }, [])
  const view = room?.view, active = room?.ownerId === id
  if (variant === 'overlay') {
    // A stopped or sound-only picture shows nothing, not its last frame, as the other surfaces do.
    const idle = !view?.surfaceId || room?.ui?.phase !== 'playing' || room.ui.audioOnly
    const position = picture?.position ?? { x: 0.5, y: 0.5 }
    return <div ref={root} className={`player-surface variant-overlay is-in-dom overlay-picture${idle ? ' is-idle' : ''}`} data-room-id={roomId}
      style={{ '--player-backdrop': String(picture?.backdrop ?? 0), '--player-position': `${position.x * 100}% ${position.y * 100}%` } as CSSProperties}>
      <div className="player-source-slot" ref={slot}/>
    </div>
  }
  const shownBy = !active && (room?.ownerVariant === 'popout' || room?.ownerVariant === 'overlay') ? room.ownerVariant : undefined
  // Refused at the limit, nothing plays anywhere: the reason and 播放 here too, not 正在…播放.
  const elsewhere = variant !== 'popout' && shownBy !== undefined && !(room?.error && !view?.surfaceId)
  return <div ref={root} className={`player-surface variant-${variant} is-in-dom${active ? ' is-active' : ''}`} data-room-id={roomId}>
    {variant === 'column' && (elsewhere || !view?.surfaceId) && <PlayerHold roomId={roomId}/>}
    {elsewhere ? <div className="player-placeholder">
      <span>{shownBy === 'overlay' ? '正在置顶弹幕窗播放' : '正在小窗播放'}</span>
      <button type="button" disabled={transfer.busy} onClick={() => void transfer.run('收回画面',
        () => shownBy === 'overlay' ? window.api.overlay.update({ showVideo: false }) : window.api.popout.close())}>收回到这里</button>
      {transfer.error && <span className="error" role="alert">{transfer.error}</span>}
    </div> : !view?.surfaceId ? <div className="player-placeholder" role="status">{room?.error || '画面未播放'} <button onClick={() => handle.current?.activate()}>播放</button></div>
      : <PlayerChrome roomId={roomId} variant={variant} fullscreen={fullscreen} showPictureDanmaku={active &&
        (variant === 'focus' || fullscreen && variant !== 'popout')} liveStatus={liveStatus} state={room?.ui?.roomId === roomId ? room.ui : undefined} onFocus={onFocus} slot={slot} barSlot={barSlot} resumeAction={resumeAction}/>}
  </div>
}

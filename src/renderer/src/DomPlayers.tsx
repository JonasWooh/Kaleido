import { useEffect, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { LivePlayer } from './LivePlayer'
import { PopoutApp } from './PopoutApp'
import { PlayerSurfaceInDom } from './PlayerSurfaceInDom'
import { overlayPicture, openOverlayPicture, releaseOverlayPicture, subscribeOverlayPicture } from './overlayPictureWindow'
import { takePopoutRestore } from './playerMode'
import { embeddedEffect, presentation } from './playerPresentation'
import { playerRooms, subscribePlayers } from './playerRegistry'
import { openPopoutWindow, popoutWindow, releasePopoutWindow, subscribePopoutWindow } from './popoutWindow'
import { useOverlayState } from './useOverlayState'
import { usePopoutState } from './usePopoutState'

/**
 * Mounted once beside the app (plan-video-in-dom, option B): one `LivePlayer` per playing room, each rendered into the
 * container the registry keeps for that room. The container is what moves between a column, the focus stage, a wall
 * tile and its parking place; the player inside it is the same React instance and the same `<video>` throughout.
 */
export function DomPlayers() {
  const rooms = useSyncExternalStore(subscribePlayers, playerRooms)
  const concealed = useSyncExternalStore(presentation.subscribe, () => presentation.current() === 'conceal')
  return <>
    {rooms.map(room => room.view?.surfaceId && createPortal(<LivePlayer roomId={room.roomId} variant={room.view.variant}
      effect={embeddedEffect(room.view.variant, room.view.fullscreen ?? false, concealed ? 'conceal' : 'clear')}
      fullscreen={room.view.fullscreen ?? false} liveStatus={room.view.liveStatus} title={room.view.title} subtitle={room.view.subtitle}
      delayMs={room.view.delayMs} fadeUntil={room.view.fadeUntil} listening={room.view.listening ?? false} requested={room.view.requested ?? false} visible={room.view.visible ?? false}/>, room.container, String(room.roomId)))}
    <DomPopout/>
    <DomOverlayPicture/>
  </>
}

/** The picture window: this page's own child window, drawn from here. */
function DomPopout() {
  const state = usePopoutState()
  const child = useSyncExternalStore(subscribePopoutWindow, popoutWindow)
  const open = state?.open === true
  // The page before this one had it open (it was reloaded, or crashed): it comes back.
  useEffect(() => {
    const roomId = takePopoutRestore()
    if (roomId !== undefined) void openPopoutWindow(roomId).catch(error => console.warn('[player] 小窗没有恢复', error))
  }, [])
  // The main process closed the window (its button, the room closing, Alt+F4): nothing is drawn into it any more.
  useEffect(() => { if (state && !open && child?.window.closed) releasePopoutWindow() }, [state, open, child])
  if (!open || !child || child.window.closed) return null
  return createPortal(<PopoutApp/>, child.mount)
}

/**
 * The overlay's picture: a page of this page's own that the main process lays under the overlay's messages. Only the
 * picture is drawn here; the overlay's page draws the controls over it (PlayerSurfaceRemote.tsx).
 */
function DomOverlayPicture() {
  const overlay = useOverlayState()
  const child = useSyncExternalStore(subscribeOverlayPicture, overlayPicture)
  const roomId = overlay?.open && overlay.preferences.showVideo ? overlay.roomId : undefined
  useEffect(() => {
    if (roomId === undefined) releaseOverlayPicture()
    else if (!child || child.window.closed) openOverlayPicture()
  }, [roomId, child])
  if (!overlay || roomId === undefined || !child || child.window.closed) return null
  return createPortal(<PlayerSurfaceInDom key={roomId} roomId={roomId} variant="overlay" liveStatus={overlay.liveStatus}
    picture={{ backdrop: overlay.preferences.background, position: overlay.videoPositionPreview ?? overlay.preferences.videoPosition }}/>, child.mount)
}

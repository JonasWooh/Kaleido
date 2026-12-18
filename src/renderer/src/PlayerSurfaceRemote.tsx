import { useEffect, useRef, useState } from 'react'
import type { PlayerUiState, PlayerViewState } from '@shared/player'
import type { LiveStatus } from '@shared/types'
import { PlayerChrome } from './PlayerChrome'
import { errorMessage } from './toasts'

/**
 * The overlay window's picture controls in option B. The main page plays the room and draws its picture into a view
 * under this page (DomPlayers.tsx); this page only shows the room's state and sends its commands, as it does over a
 * native picture, and asks for nothing to be placed. A picture the main page could not start (the playback limit) says
 * why, and its 播放 asks the main page to try again.
 */
export function PlayerSurfaceRemote({ roomId, liveStatus }: { roomId: number; liveStatus?: LiveStatus }) {
  const [view, setView] = useState<PlayerViewState>()
  const [ui, setUi] = useState<PlayerUiState>()
  const [failure, setFailure] = useState<string>()
  const revision = useRef(-1)
  useEffect(() => {
    let alive = true, uiEvents = 0
    const accept = (next: PlayerViewState): void => {
      if (!alive || next.roomId !== roomId || next.revision <= revision.current) return
      revision.current = next.revision
      if (!next.surfaceId) setUi(undefined)
      setFailure(undefined)
      setView(next)
    }
    const acceptUi = (next?: PlayerUiState): void => { if (alive && next?.roomId === roomId) setUi(next) }
    const off = window.api.player.onViewChanged(accept)
    const offUi = window.api.player.onUiChanged(next => { if (next?.roomId === roomId) { uiEvents++; acceptUi(next) } })
    window.api.player.viewState(roomId).then(accept).catch(() => {})
    window.api.player.uiState(roomId).then(next => { if (uiEvents === 0) acceptUi(next) }).catch(() => {})
    return () => { alive = false; off(); offUi() }
  }, [roomId])
  const error = failure ?? view?.error
  return <div className="player-surface variant-overlay is-remote is-active" data-room-id={roomId}>
    {view?.surfaceId ? <PlayerChrome roomId={roomId} variant="overlay" liveStatus={liveStatus} state={ui?.roomId === roomId ? ui : undefined}/>
      : error ? <div className="player-placeholder" role="status">{error} <button type="button" onClick={() => {
        setFailure(undefined)
        void window.api.player.command({ roomId, action: 'play' }).catch(err => setFailure(errorMessage(err)))
      }}>播放</button></div>
      : <div className="player-placeholder" role="status">画面加载中…</div>}
  </div>
}

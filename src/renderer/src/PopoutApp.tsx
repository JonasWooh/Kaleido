import { X } from '@icons'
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
  if (!state?.open || state.roomId === undefined) return null
  return <div className="popout-page">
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

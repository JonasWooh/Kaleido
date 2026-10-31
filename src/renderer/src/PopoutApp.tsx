import { X } from 'lucide-react'
import { LivePlayer } from './LivePlayer'
import { usePopoutState } from './usePopoutState'

/** The always-on-top picture window (`#popout`): the player filling the window, with a title bar shown on hover. */
export function PopoutApp() {
  const state = usePopoutState()
  if (!state?.open || state.roomId === undefined) return null
  return <div className="popout-page">
    <header className="popout-bar">
      <span className="popout-title" title={state.subtitle}>{state.title}</span>
      <button type="button" className="popout-close" aria-label="关闭小窗" title="关闭小窗（回到栏内播放）"
        onClick={() => void window.api.popout.close()}><X size={15}/></button>
    </header>
    <LivePlayer key={state.roomId} variant="popout" roomId={state.roomId} liveStatus={state.liveStatus} title={state.title} subtitle={state.subtitle}/>
  </div>
}

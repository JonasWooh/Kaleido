import { hasMod, isMac } from '../../shared/keys'
import { useEffect, useState } from 'react'
import type { PlayerViewState } from '@shared/player'
import { LivePlayer } from './LivePlayer'
import { useOverlayState } from './useOverlayState'

export function PlayerHostApp() {
  const [state, setState] = useState<PlayerViewState>()
  const overlay = useOverlayState(state?.variant === 'overlay')
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.defaultPrevented || (event.key === 'Escape' && document.fullscreenElement)) return
      const platform = window.api.platform
      const mod = hasMod(event, platform) && !event.shiftKey && !event.altKey
      const navigation = mod && (event.code === 'KeyL' || (!isMac(platform) && event.code === 'Comma'))
      const roomOrLayout = event.ctrlKey && !event.metaKey && !event.altKey && (event.code === 'Tab' || (event.shiftKey && /^Digit[1-9]$/.test(event.code)))
      const option = event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && /^(Key[RF]|Digit[1-9])$/.test(event.code)
      if (!(navigation || roomOrLayout || option || event.key === 'Escape')) return
      event.preventDefault()
      void window.api.player.forwardKey({ key: event.key, code: event.code, altKey: event.altKey, ctrlKey: event.ctrlKey, shiftKey: event.shiftKey, metaKey: event.metaKey }).catch(() => {})
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  useEffect(() => {
    let alive = true
    const accept = (next: PlayerViewState) => { if (alive) setState(old => !old || (next.roomId === old.roomId && next.revision >= old.revision) ? next : old) }
    const off = window.api.player.onViewChanged(accept)
    window.api.player.viewState().then(accept).catch(console.error)
    return () => { alive = false; off() }
  }, [])
  if (!state?.roomId) return null
  return <LivePlayer key={state.roomId} roomId={state.roomId} variant={state.variant} videoPosition={overlay?.roomId === state.roomId ? overlay.videoPositionPreview ?? overlay.preferences.videoPosition : undefined} background={overlay?.roomId === state.roomId ? overlay.preferences.background : 0} fullscreen={state.fullscreen ?? false} liveStatus={state.liveStatus} title={state.title} subtitle={state.subtitle} effect={state.effect} listening={state.listening ?? false} requested={state.requested ?? false} visible={state.visible ?? false}/>
}

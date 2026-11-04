import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { Volume2, VolumeX } from '@icons'
import { errorMessage, toast } from './toasts'

export function PlayerVolume({ roomId, volume }: { roomId: number; volume: { volume: number; muted: boolean } }) {
  const id = useId(), button = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false), [narrow, setNarrow] = useState(false), [position, setPosition] = useState<CSSProperties>()
  const change = (action: 'volume' | 'mute', value = 0) => {
    const command = action === 'volume' ? { roomId, action, value } as const : { roomId, action } as const
    void window.api.player.command(command).catch(err => toast(errorMessage(err)))
  }
  useEffect(() => {
    const player = button.current?.closest('.live-player')
    if (!player) return
    const resize = new ResizeObserver(entries => setNarrow(entries[0].contentRect.width <= 430))
    resize.observe(player); return () => resize.disconnect()
  }, [])
  useLayoutEffect(() => {
    if (!open) return
    const place = () => {
      if (!button.current) return
      const r = button.current.getBoundingClientRect(), width = narrow ? 54 : 200, height = narrow ? 190 : 52
      setPosition({ left: Math.max(8, Math.min(innerWidth - width - 8, r.x + r.width / 2 - width / 2)), top: Math.max(8, Math.min(innerHeight - height - 8, r.top - height - 8)) })
    }
    place(); window.addEventListener('resize', place); window.addEventListener('scroll', place, true)
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true) }
  }, [open, narrow])
  const Icon = volume.muted || volume.volume === 0 ? VolumeX : Volume2
  return <div className="player-volume-control">
    <button type="button" ref={button} className="icon-btn player-volume-trigger" popoverTarget={id} aria-label="调节音量" aria-expanded={open} title={`音量 ${Math.round(volume.volume * 100)}%${volume.muted ? ' · 静音' : ''}`}><Icon size={15}/></button>
    <div id={id} popover="auto" className={`player-volume-panel${narrow ? ' is-vertical' : ''}`} style={position} aria-label="音量调节" role="group" onBeforeToggle={e => setOpen(e.newState === 'open')}>
      <output>{Math.round(volume.volume * 100)}<small>%</small></output>
      <input type="range" className="live-player-volume" min={0} max={1} step={0.01} value={volume.volume} aria-label="音量" aria-orientation={narrow ? 'vertical' : 'horizontal'} onChange={e => change('volume', Number(e.target.value))}/>
      <button type="button" className="icon-btn player-volume-mute" aria-label={volume.muted ? '收听直播间' : '静音直播间'} aria-pressed={!volume.muted} title={volume.muted ? '收听' : '静音'} onClick={() => change('mute')}><Icon size={16}/></button>
    </div>
  </div>
}

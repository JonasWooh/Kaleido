import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { Volume1, Volume2, VolumeX } from '@icons'
import { errorMessage, toast } from './toasts'
import { useDraftValue } from './useDraftValue'
import { usePlayback } from './usePlayback'

export function PlayerVolume({ roomId, volume }: { roomId: number; volume: { volume: number; muted: boolean } }) {
  const playing = usePlayback().rooms.some(room => room.roomId === roomId && room.playing)
  const id = useId(), button = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false), [narrow, setNarrow] = useState(false), [position, setPosition] = useState<CSSProperties>()
  const change = (action: 'volume' | 'mute', value = 0) => {
    const command = action === 'volume' ? { roomId, action, value } as const : { roomId, action } as const
    void window.api.player.command(command).catch(err => toast(errorMessage(err)))
  }
  // The level is applied in the player's own page and reported back; the slider must not wait for that round trip.
  const [level, editLevel] = useDraftValue(volume.volume)
  const queued = useRef<number | undefined>(undefined), frame = useRef(0)
  const flush = (): void => {
    frame.current = 0
    const next = queued.current
    queued.current = undefined
    if (next !== undefined) change('volume', next)
  }
  const flushRef = useRef(flush); flushRef.current = flush
  useEffect(() => () => { cancelAnimationFrame(frame.current); flushRef.current() }, [])
  const setLevel = (next: number): void => {
    editLevel(next)
    // One command per frame is as fast as the sound can follow a drag.
    queued.current = next
    // The frame clock of the window the slider is in: this page's own may be asleep while its picture window is used.
    if (!frame.current) frame.current = (button.current?.ownerDocument.defaultView ?? window).requestAnimationFrame(() => flushRef.current())
  }
  useEffect(() => {
    // The stage, which is as wide as the player but fills the screen in full screen, where the column's width says nothing.
    const stage = button.current?.closest('.live-player-stage')
    if (!stage) return
    // The window the control is in: with pictures in the page (option B) the picture window is another document.
    const Observer = stage.ownerDocument.defaultView?.ResizeObserver ?? ResizeObserver
    const resize = new Observer(entries => setNarrow(entries[0].contentRect.width <= 430))
    resize.observe(stage); return () => resize.disconnect()
  }, [])
  useLayoutEffect(() => {
    if (!open) return
    const view = button.current?.ownerDocument.defaultView ?? window
    const place = () => {
      if (!button.current) return
      const r = button.current.getBoundingClientRect(), width = narrow ? 54 : 200, height = narrow ? 190 : 52
      setPosition({ left: Math.max(8, Math.min(view.innerWidth - width - 8, r.x + r.width / 2 - width / 2)), top: Math.max(8, Math.min(view.innerHeight - height - 8, r.top - height - 8)) })
    }
    place(); view.addEventListener('resize', place); view.addEventListener('scroll', place, true)
    return () => { view.removeEventListener('resize', place); view.removeEventListener('scroll', place, true) }
  }, [open, narrow])
  // The speaker shows the level (the headphones beside it choose which room is heard).
  const Icon = volume.muted || volume.volume === 0 ? VolumeX : volume.volume < 0.5 ? Volume1 : Volume2
  return <div className="player-volume-control">
    <button type="button" ref={button} className="icon-btn player-volume-trigger" popoverTarget={id} aria-label="调节音量" aria-expanded={open} title={`音量 ${Math.round(volume.volume * 100)}%${volume.muted ? ' · 静音' : ''}`}><Icon size={16}/></button>
    <div id={id} popover="auto" className={`player-volume-panel${narrow ? ' is-vertical' : ''}`} style={position} aria-label="音量调节" role="group" onBeforeToggle={e => setOpen(e.newState === 'open')}>
      <output>{Math.round(level * 100)}<small>%</small></output>
      <input type="range" className="live-player-volume" min={0} max={1} step={0.01} value={level} aria-label="音量" aria-orientation={narrow ? 'vertical' : 'horizontal'} onChange={e => setLevel(Number(e.target.value))}/>
      <button type="button" className="icon-btn player-volume-mute" disabled={!playing} aria-label={volume.muted ? '收听直播间' : '静音直播间'} aria-pressed={!volume.muted} title={volume.muted ? '收听' : '静音'} onClick={() => change('mute')}><Icon size={16}/></button>
    </div>
  </div>
}

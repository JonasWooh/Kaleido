import { AudioLines, Check, ChevronDown, Monitor, PanelsTopLeft, Volume2, VolumeX } from '@icons'
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { PLAYBACK_MODES, validPlaybackLimit, type PlaybackMode } from '@shared/player'
import { playerCommand, usePlayback } from './usePlayback'
import { errorMessage, toast } from './toasts'

export function PlaybackMenu({ compact = false }: { compact?: boolean }) {
  const state = usePlayback(), id = useId()
  const button = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [position, setPosition] = useState<CSSProperties>()
  const [editingLimit, setEditingLimit] = useState(false), [customLimit, setCustomLimit] = useState('6')
  const presets = [3, 4, 6, 8], playing = state.rooms.filter(r => r.playing).length
  const custom = editingLimit || (state.limit !== null && !presets.includes(state.limit))
  useEffect(() => { if (!editingLimit && state.limit !== null) setCustomLimit(String(state.limit)) }, [state.limit, editingLimit])
  useLayoutEffect(() => {
    if (!open) return
    // The window the menu is in: with pictures in the page (option B) the picture window is another document.
    const view = button.current!.ownerDocument.defaultView ?? window
    const place = () => {
      const r = button.current!.getBoundingClientRect(), size = { width: panel.current!.offsetWidth, height: panel.current!.offsetHeight }
      setPosition({ left: Math.max(8, Math.min(view.innerWidth - size.width - 8, r.right - size.width)), top: Math.max(8, Math.min(view.innerHeight - size.height - 8, r.bottom + 8)) })
    }
    const resize = new view.ResizeObserver(place)
    resize.observe(panel.current!); place()
    view.addEventListener('resize', place)
    return () => { resize.disconnect(); view.removeEventListener('resize', place) }
  }, [open])
  const audible = state.rooms.filter(r => r.listening)
  const label = audible.length > 1 ? `${audible.length} 路声音` : audible[0]?.title ?? '静音'
  const choose = async (mode: PlaybackMode) => {
    if (mode === state.mode) return
    setBusy(true)
    try { await window.api.player.setMode(mode) } catch (err) { toast(errorMessage(err)) }
    finally { setBusy(false) }
  }
  const setLimit = async (limit: number | null) => {
    setBusy(true)
    try { await window.api.player.setLimit(limit); setEditingLimit(false) } catch (err) { toast(errorMessage(err)) }
    finally { setBusy(false) }
  }
  return <div className={`playback-menu${compact ? ' is-compact' : ''}`}>
    <button type="button" ref={button} className={compact ? 'icon-btn playback-menu-trigger' : 'playback-menu-trigger'} popoverTarget={id} aria-label="播放模式" aria-expanded={open} title={`${PLAYBACK_MODES.find(m => m.value === state.mode)?.label} · ${label}`}>
      <PanelsTopLeft size={16}/>{!compact && <><span className="playback-summary">{label}</span><ChevronDown size={12}/></>}
      {audible.length > 0 && <span className="sound-bars" aria-hidden><i/><i/><i/></span>}
    </button>
    <div id={id} ref={panel} className="playback-panel" popover="auto" style={position} onBeforeToggle={e => setOpen(e.newState === 'open')}>
      <header><strong>播放模式</strong><small>{playing}{state.limit === null ? '' : ` / ${state.limit}`} 路</small></header>
      <div className="playback-modes" role="radiogroup" aria-label="选择播放模式" onKeyDown={e => {
        if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key) || busy) return
        e.preventDefault()
        const current = PLAYBACK_MODES.findIndex(m => m.value === state.mode)
        const index = e.key === 'Home' ? 0 : e.key === 'End' ? 2 : (current + (e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? 2 : 1)) % 3
        const group = e.currentTarget
        void choose(PLAYBACK_MODES[index].value).then(() => requestAnimationFrame(() => group.querySelectorAll<HTMLButtonElement>('[role=radio]')[index]?.focus()))
      }}>{PLAYBACK_MODES.map(mode => {
        const Icon = mode.value === 'single' ? Monitor : mode.value === 'multi-mix' ? AudioLines : PanelsTopLeft
        return <button type="button" role="radio" aria-checked={state.mode === mode.value} tabIndex={state.mode === mode.value ? 0 : -1} key={mode.value} disabled={busy} onClick={() => void choose(mode.value)}><Icon size={17}/><span>{mode.label}<small>{mode.detail}</small></span>{state.mode === mode.value && <Check size={15}/>}</button>
      })}</div>
      <label className="playback-limit"><span>同时播放</span><select aria-label="同时播放上限" disabled={busy} value={custom ? 'custom' : state.limit === null ? 'unlimited' : String(state.limit)} onChange={e => {
        if (e.target.value === 'custom') { setCustomLimit(String(state.limit ?? 6)); setEditingLimit(true) }
        else void setLimit(e.target.value === 'unlimited' ? null : Number(e.target.value))
      }}>{presets.map(value => <option key={value} value={value}>{value} 路</option>)}<option value="custom">自定义</option><option value="unlimited">不限</option></select></label>
      {custom && <form className="playback-custom-limit" onSubmit={e => { e.preventDefault(); if (validPlaybackLimit(Number(customLimit))) void setLimit(Number(customLimit)) }}>
        <input type="number" min={1} step={1} aria-label="自定义播放上限" value={customLimit} onChange={e => setCustomLimit(e.target.value)}/><small>路</small><button type="submit" disabled={busy || !validPlaybackLimit(Number(customLimit)) || Number(customLimit) === state.limit}>应用</button>
      </form>}
      {state.limit !== null && playing > state.limit && <p className="playback-limit-hint">已有画面继续播放</p>}
      <div className="playback-sources"><div className="playback-sources-caption"><span>收听</span><small>{audible.length ? `${audible.length} 路` : '未开启声音'}</small></div>
        {state.rooms.filter(r => r.playing).map(room => <button type="button" className="playback-source" key={room.roomId} data-listen-room={room.roomId} aria-pressed={room.listening} onClick={() => playerCommand(room.roomId, 'mute')}>
          {room.listening ? <Volume2 size={15}/> : <VolumeX size={15}/>}<span>{room.title}</span>{room.listening && <span className="sound-bars" aria-hidden><i/><i/><i/></span>}
        </button>)}
        {!state.rooms.some(r => r.playing) && <p>打开画面后可选择声音</p>}
      </div>
    </div>
  </div>
}

import { AudioLines, Check, ChevronDown, ChevronRight, Monitor, Moon, PanelsTopLeft, Timer, Volume2, VolumeX } from '@icons'
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react'
import { PLAYBACK_MODES, validPlaybackLimit, type PlaybackMode } from '@shared/player'
import { playerCommand, usePlayback } from './usePlayback'
import { errorMessage, toast } from './toasts'
import { AlignmentForm } from './AlignmentForm'
import { SleepTimerForm, describeSleep } from './SleepTimerForm'
import { ConfirmActions } from './ConfirmActions'
import { useWallView } from './WallViewProvider'
import { subscribeWallMorph, wallHeading } from './wallMorph'

export function PlaybackMenu({ compact = false }: { compact?: boolean }) {
  const { view, viewNow } = useWallView()
  const heading = useSyncExternalStore(subscribeWallMorph, wallHeading)
  const wall = view === 'wall' || heading === 'wall'
  const state = usePlayback(), id = useId()
  const restoreSound = state.canRestoreSound && state.soloRoom === undefined
  const button = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [position, setPosition] = useState<CSSProperties>()
  /** 单画面 asked for while other pictures play: they would stop, so it waits for 切换. */
  const [confirmSingle, setConfirmSingle] = useState(false)
  type Page = 'sleep' | 'align'
  const [page, setPage] = useState<{ name: Page; instant: boolean; id?: number }>()
  const sleepButton = useRef<HTMLButtonElement>(null), alignButton = useRef<HTMLButtonElement>(null)
  const returning = useRef<Page>(undefined)
  const sleepLabel = state.sleep && describeSleep(state.sleep)
  const canAlign = state.referenceRoom !== undefined || state.rooms.filter(r => r.canAlign).length >= 2
  const calibrated = state.rooms.filter(r => r.delayMs).length
  const alignmentNote = !canAlign ? '需同时播放两路直播画面' : calibrated > 0 ? `已调 ${calibrated} 路` : '同步多路画面'
  const back = () => { returning.current = page?.name; setPage(undefined) }
  useLayoutEffect(() => {
    if (!open || !panel.current) return
    if (page?.name === 'sleep' && page.id !== state.sleep?.id) { back(); return }
    if (page) panel.current.scrollTop = 0
    else if (returning.current) {
      const control = returning.current === 'align' ? alignButton.current ?? sleepButton.current : sleepButton.current
      returning.current = undefined
      control?.focus()
    }
  }, [open, page, state.sleep?.id])
  const [editingLimit, setEditingLimit] = useState(false), [customLimit, setCustomLimit] = useState('6')
  const presets = [3, 4, 6, 8], playing = state.rooms.filter(r => r.playing).length
  const custom = editingLimit || (state.limit !== null && !presets.includes(state.limit))
  useEffect(() => { if (!editingLimit && state.limit !== null) setCustomLimit(String(state.limit)) }, [state.limit, editingLimit])
  useLayoutEffect(() => {
    if (!open) return
    // The window the menu is in: with pictures in the page (option B) the picture window is another document.
    const view = button.current!.ownerDocument.defaultView ?? window
    const place = () => {
      const r = button.current!.getBoundingClientRect()
      const above = r.top > view.innerHeight - r.bottom
      // A long source list scrolls on the open side of the trigger. Even a rapid second click must still reach it.
      setPosition({
        left: Math.max(8, Math.min(view.innerWidth - panel.current!.offsetWidth - 8, r.right - panel.current!.offsetWidth)),
        maxHeight: Math.max(0, (above ? r.top : view.innerHeight - r.bottom) - 16),
        ...(above ? { bottom: view.innerHeight - r.top + 8, transformOrigin: 'bottom right' } : { top: r.bottom + 8 }),
      })
    }
    const resize = new view.ResizeObserver(place)
    resize.observe(button.current!); resize.observe(panel.current!); place()
    view.addEventListener('resize', place)
    return () => { resize.disconnect(); view.removeEventListener('resize', place) }
  }, [open])
  const audible = state.rooms.filter(r => r.listening).map(r => r.title)
  if (state.recording?.status === 'sound') audible.push('本地录像')
  const label = audible.length > 1 ? `${audible.length} 路声音` : audible[0] ?? '静音'
  /** 单画面 keeps one picture (the one heard last) and stops the rest, which do not come back with 多画面. */
  const stopping = Math.max(0, playing - 1)
  const unavailable = (mode: PlaybackMode): boolean => wall && mode === 'single'
  const asking = confirmSingle && !wall && stopping > 0 && state.mode !== 'single'
  /**
   * The keyboard stays in the menu: a choice disables the modes for a moment, and the question's row goes once answered,
   * either of which leaves the focus on the page. Set before the render that does so; `chosen` once a mode is set.
   */
  const refocus = useRef<{ chosen?: PlaybackMode }>(undefined)
  useEffect(() => {
    const menu = panel.current, want = refocus.current
    if (!want || busy || asking || !menu) return
    refocus.current = undefined
    // Not taken back from anywhere else it went.
    const doc = menu.ownerDocument
    if (!menu.matches(':popover-open') || (doc.activeElement && doc.activeElement !== doc.body)) return
    const radio = want.chosen && menu.querySelectorAll<HTMLButtonElement>('[role=radio]')[PLAYBACK_MODES.findIndex(m => m.value === want.chosen)]
    ;(radio && !radio.disabled ? radio : menu.querySelector<HTMLButtonElement>('[role=radio][tabindex="0"]:not(:disabled)'))?.focus()
  })
  // Entering the wall also invalidates an earlier question in the picture window, even after returning.
  useEffect(() => {
    if (confirmSingle && !asking) { refocus.current = {}; setConfirmSingle(false) }
  }, [confirmSingle, asking])
  const choose = async (mode: PlaybackMode, confirmed = false) => {
    // Recheck the live view even for an activation queued before the menu rerendered.
    if (mode === state.mode || (mode === 'single' && (viewNow.current === 'wall' || wallHeading() === 'wall'))) return
    if (mode === 'single' && !confirmed && stopping > 0) { setConfirmSingle(true); return }
    setConfirmSingle(false)
    setBusy(true)
    try { await window.api.player.setMode(mode); refocus.current = { chosen: mode } } catch (err) { refocus.current = {}; toast(errorMessage(err)) }
    finally { setBusy(false) }
  }
  const setLimit = async (limit: number | null) => {
    setBusy(true)
    try { await window.api.player.setLimit(limit); setEditingLimit(false) } catch (err) { toast(errorMessage(err)) }
    finally { setBusy(false) }
  }
  return <div className={`playback-menu${compact ? ' is-compact' : ''}`}>
    <button type="button" ref={button} className={compact ? 'icon-btn playback-menu-trigger' : 'playback-menu-trigger'} popoverTarget={id} aria-label="播放模式" aria-haspopup="dialog" aria-controls={id} aria-expanded={open} title={`播放 · ${PLAYBACK_MODES.find(m => m.value === state.mode)?.label} · ${label}${sleepLabel ? ` · ${sleepLabel}` : ''}`}>
      <PanelsTopLeft size={16}/><span className="playback-label">播放<span>模式</span></span>{!compact && <><span className="playback-summary">{label}</span><ChevronDown size={12}/></>}
      {audible.length > 0 && <span className="sound-bars" aria-hidden><i/><i/><i/></span>}
    </button>
    <div id={id} ref={panel} className="playback-panel" popover="auto" role="dialog" aria-label="播放模式" style={position} onBeforeToggle={e => { setOpen(e.newState === 'open'); if (e.newState !== 'open') setConfirmSingle(false); else setPage(undefined) }}>
      {page?.name === 'sleep' ? <SleepTimerForm timer={state.sleep} instant={page.instant} onBack={back}/>
        : page?.name === 'align' ? <AlignmentForm state={state} instant={page.instant} onBack={back}/> : <>
      <header><strong>播放模式</strong><small>{playing}{state.limit === null ? '' : ` / ${state.limit}`} 路</small></header>
      <div className="playback-modes" role="radiogroup" aria-label="选择播放模式" onKeyDown={e => {
        // The arrow keys only move between the modes; Enter or Space chooses one. Choosing on every arrow key went round
        // from the last mode to 单画面 and stopped every other picture at one key press.
        if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
        e.preventDefault()
        const radios = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role=radio]:not(:disabled)')]
        if (!radios.length) return
        const at = Math.max(0, radios.indexOf(e.target as HTMLButtonElement)), back = e.key === 'ArrowUp' || e.key === 'ArrowLeft'
        radios[e.key === 'Home' ? 0 : e.key === 'End' ? radios.length - 1 : (at + (back ? radios.length - 1 : 1)) % radios.length].focus()
      }}>{PLAYBACK_MODES.map(mode => {
        const Icon = mode.value === 'single' ? Monitor : mode.value === 'multi-mix' ? AudioLines : PanelsTopLeft
        const off = unavailable(mode.value), first = unavailable(state.mode) ? mode.value === 'multi-single' : state.mode === mode.value
        return <button type="button" role="radio" aria-checked={state.mode === mode.value} tabIndex={first ? 0 : -1} key={mode.value} disabled={busy || off} onClick={() => void choose(mode.value)}><Icon size={16}/><span>{mode.label}<small>{off ? '监控室需要多画面' : mode.detail}</small></span>{state.mode === mode.value && <Check size={16}/>}</button>
      })}</div>
      {asking && <div className="playback-confirm"><span>将暂停其他 {stopping} 路画面</span>
        <ConfirmActions label="切换到单画面" action="切换" onCancel={() => { refocus.current = {}; setConfirmSingle(false) }} onConfirm={() => void choose('single', true)}/></div>}
      <label className="playback-limit"><span>同时播放</span><select aria-label="同时播放上限" disabled={busy} value={custom ? 'custom' : state.limit === null ? 'unlimited' : String(state.limit)} onChange={e => {
        if (e.target.value === 'custom') { setCustomLimit(String(state.limit ?? 6)); setEditingLimit(true) }
        else void setLimit(e.target.value === 'unlimited' ? null : Number(e.target.value))
      }}>{presets.map(value => <option key={value} value={value}>{value} 路</option>)}<option value="custom">自定义</option><option value="unlimited">不限</option></select></label>
      {custom && <form className="playback-custom-limit" onSubmit={e => { e.preventDefault(); if (validPlaybackLimit(Number(customLimit))) void setLimit(Number(customLimit)) }}>
        <input type="number" min={1} step={1} aria-label="自定义播放上限" value={customLimit} onChange={e => setCustomLimit(e.target.value)}/><small>路</small><button type="submit" disabled={busy || !validPlaybackLimit(Number(customLimit)) || Number(customLimit) === state.limit}>应用</button>
      </form>}
      {state.limit !== null && playing > state.limit && <p className="playback-limit-hint">已有画面继续播放</p>}
      <button type="button" ref={alignButton} className="playback-page playback-align" data-active={calibrated > 0 || undefined}
        aria-disabled={!canAlign} onClick={e => { if (canAlign) { setConfirmSingle(false); setPage({ name: 'align', instant: e.detail === 0 }) } }}>
        <Timer size={14} aria-hidden/>延迟校准<span>{alignmentNote}</span>{canAlign && <ChevronRight size={14} aria-hidden/>}
      </button>
      <button type="button" ref={sleepButton} className="playback-page playback-sleep" data-active={!!state.sleep || undefined}
        onClick={e => { setConfirmSingle(false); setPage({ name: 'sleep', instant: e.detail === 0, id: state.sleep?.id }) }}>
        <Moon size={14} aria-hidden/>睡眠定时<span>{sleepLabel ?? '静音或停止播放'}</span><ChevronRight size={14} aria-hidden/>
      </button>
      {wall && <p className="playback-limit-hint">长按画面临时放大，达到上限后可换一路</p>}
      <div className="playback-sources"><div className="playback-sources-caption"><span>收听 · {audible.length ? `${audible.length} 路` : '未开启声音'}</span>
        {(restoreSound || audible.length > 0) && <button type="button" className="text-btn" onClick={() => void window.api.player.muteAll(restoreSound).catch(err => toast(errorMessage(err)))}>{restoreSound ? '恢复收听' : '全部静音'}</button>}</div>
        {state.rooms.filter(r => r.playing).map(room => <button type="button" className="playback-source" key={room.roomId} data-listen-room={room.roomId} title={`${room.roomId} · ${room.title}`} aria-pressed={room.listening} onClick={() => playerCommand(room.roomId, 'mute')}>
          {room.listening ? <Volume2 size={16}/> : <VolumeX size={16}/>}<span>{room.title}</span>{room.listening && <span className="sound-bars" aria-hidden><i/><i/><i/></span>}
        </button>)}
        {state.recording && <p>本地录像 · {state.recording.status === 'sound' ? '收听中' : '静音'}</p>}
        {!state.recording && !state.rooms.some(r => r.playing) && <p>打开画面后可选择声音</p>}
      </div>
      </>}
    </div>
  </div>
}

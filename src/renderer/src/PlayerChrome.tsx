import { type CSSProperties, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { canEnhancePlayer, SHIFT_RATES, streamLabel, type PlayerUiState, type PlayerVariant, type PlayerCommand } from '@shared/player'
import { backPlace, livePlace, ShiftClock, SHIFT_MIN_MS, qualityAt, shiftPosition } from '@shared/shift-scale'
import { useShiftTimeline } from './recorder'
import { PlayerSeek, ShiftLag } from './PlayerSeek'
import { EnhancementMenu } from './EnhancementMenu'
import { showsProcessed } from './enhancementPolicy'
import type { LiveStatus } from '@shared/types'
import { AudioLines, Ellipsis, FastForward, Maximize, Maximize2, Minimize, PictureInPicture2, Play, Pause, RotateCcw, RotateCw } from '@icons'
import { LotteryBadges } from './LotteryBadges'
import { queuePlayerLayoutWrite } from './playerLayout'
import { openPopoutWindow } from './popoutWindow'
import { usePlayerTransfer } from './usePlayerTransfer'
import { FOLD_BUFFER, FOLD_LATENCY, FOLD_QUALITY, usePlayerBar } from './playerBar'
import { PlayerVolume } from './PlayerVolume'
import { ListenButton } from './ListenButton'
import { PictureDanmaku, PictureDanmakuControls } from './PictureDanmaku'
import { PlayerDiagnostics } from './PlayerDiagnostics'
import { errorMessage, toast } from './toasts'
import { PLAYER_HEIGHT, usePlayerHeight } from './playerPreferences'
const { default: DEFAULT_HEIGHT, min: MIN_HEIGHT, max: MAX_HEIGHT } = PLAYER_HEIGHT
const LATENCY = { low: { label: '低延迟' }, normal: { label: '标准' }, stable: { label: '稳定' } }
type UiCommand<T = PlayerCommand> = T extends PlayerCommand ? Omit<T, 'roomId'> : never
type LatencyMode = PlayerUiState['latency']


/** Controls and overlays over the room's picture, in the same DOM as all panels; the picture is moved into `slot`. */
export function PlayerChrome({ state, variant, fullscreen: inFullscreen = false, liveStatus, roomId, onFocus, slot, barSlot, resumeAction, showPictureDanmaku = false }: {
  state?: PlayerUiState; variant: PlayerVariant; fullscreen?: boolean; liveStatus?: LiveStatus; roomId: number; onFocus?: () => void
  /** Receives an element in the control bar, after the sound controls, for the caller to draw into (a wall tile's input). */
  barSlot?: (element: HTMLElement | null) => void
  resumeAction?: React.ReactNode
  /** Receives the element, under the controls and inside the stage, that the room's picture is moved into. */
  slot?: (element: HTMLDivElement | null) => void
  showPictureDanmaku?: boolean
}) {
  const { phase = 'loading', message, qualities = [], current, audioOnly = false, soundOnly = false, volume = {volume: 0.6, muted: false}, latency = 'normal', buffer, starting = false, round, stream, enhancement, interpolation, comparing = false } = state ?? {}
  const live = liveStatus === 1 || liveStatus === 2
  const send = (command: UiCommand) => { void window.api.player.command({ ...command, roomId }).catch(err => toast(errorMessage(err))) }
  const moreId = useId(), moreButton = useRef<HTMLButtonElement>(null), morePanel = useRef<HTMLDivElement>(null)
  const [morePosition, setMorePosition] = useState<CSSProperties>()
  const [moreOpen, setMoreOpen] = useState(false)
  /** 超分 or 补帧 is on the picture: there is something to hold against the original. The player shows it by the same rule. */
  const processed = phase === 'playing' && !audioOnly && showsProcessed(enhancement, interpolation)
  const held = useRef(false)
  const compare = (value: boolean): void => { if (held.current === value) return; held.current = value; send({ action: 'compare', value }) }
  // The control goes away with the processed picture; held at that moment, nothing would ever say it was let go.
  useEffect(() => { if (!processed && held.current) { held.current = false; send({ action: 'compare', value: false }) } }, [processed])
  const start = () => send({action:'play'})
  const catchUp = () => send({action:'catchup'})
  const transfer = usePlayerTransfer()
  const setLatency = (value: LatencyMode) => send({action:'latency',value})
  const setQn = (value: number) => send({action:'quality',value})
  const stage = useRef<HTMLDivElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const cancelResize = useRef<() => void>(undefined)
  useEffect(() => () => cancelResize.current?.(), [])
  /** Only this room changes height. CSS also caps it at 16:9 of the column width. */
  const [height, saveHeight] = usePlayerHeight(roomId)
  const heightRef = useRef(height)
  heightRef.current = height
  const drag = useRef<{ pointer: number; y: number; height: number; moved: boolean }>(undefined)
  const applyHeight = (next: number, save = false): void => {
    const value = Math.round(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, next)))
    const element = root.current
    if (element) cancelResize.current = queuePlayerLayoutWrite(element, () => element.style.setProperty('--player-h', `${value}px`))
    if (save) {
      heightRef.current = value
      saveHeight(value)
    }
  }
  const cancelDrag = (pointer: number): void => {
    if (drag.current?.pointer !== pointer) return
    drag.current = undefined
    applyHeight(heightRef.current)
  }

  const showVideo = phase === 'playing' && !audioOnly && !soundOnly
  // 回看: offered while something of this broadcast is saved in a way that can be read back, on pictures with room for
  // the bar. A picture that is looking back keeps the bar while it is paused, and after the broadcast has ended.
  const timeline = useShiftTimeline(roomId)
  const shift = state?.shift?.tape === timeline?.tape ? state?.shift : undefined
  const canReturnLive = liveStatus === 1 && !timeline?.over
  const enough = !!timeline?.pieces.length && timeline.pieces[timeline.pieces.length - 1].to - timeline.pieces[0].from >= SHIFT_MIN_MS
  const canShift = enough && !audioOnly && variant !== 'wall' && variant !== 'overlay' && (shift ? phase === 'playing' || phase === 'loading' || phase === 'paused' : phase === 'playing' && canReturnLive && !round)
  const savedQuality = shift && timeline ? qualityAt(new ShiftClock().view(timeline, Date.now()), shift.at) : undefined
  // 后退 10 秒: 回看 as a control that says what it does, beside play; the line above the bar is easily taken for a mere
  // progress line. From the live picture it goes back from where that is on the recording; pressed again before the
  // player has said where the last press took it, from there.
  const backAsked = useRef<{ at: number; when: number; tape: string }>(undefined)
  const back = (): void => {
    if (!timeline) return
    const now = Date.now(), view = new ShiftClock().view(timeline, now), last = backAsked.current
    let from = shift ? shiftPosition(shift, now) : livePlace(view, buffer?.ahead)
    if (last?.tape === timeline.tape && now - last.when < 1500) from = Math.min(from, last.at)
    const at = backPlace(view, from)
    if (at === undefined) return
    backAsked.current = { at, when: now, tape: timeline.tape }
    send({ action: 'shift', value: at, tape: timeline.tape })
  }
  const overlay = phase === 'loading' ? (shift ? '正在加载录像…' : message ? `${message}，正在重新连接…` : round ? '正在加载轮播视频与当前进度…' : '正在连接直播流…')
    : phase === 'offline' ? (message && !message.includes('未开播') ? message : '主播未开播，开播后会自动开始')
    : phase === 'popped' ? '正在小窗播放'
    : phase === 'yielded' ? '播放已暂停'
    : phase === 'paused' ? '已暂停'
    : phase === 'error' ? message ?? '播放失败'
    : audioOnly ? '仅播放声音' : soundOnly ? '当前清晰度仅有声音，请尝试切换清晰度' : undefined

  const compact = phase === 'error' ? '播放失败' : phase === 'offline' ? '未开播'
    : phase === 'loading' ? (message ? '正在重连' : '正在连接') : phase === 'popped' ? '小窗' : undefined
  const replace = phase === 'paused' && resumeAction
  const notice = overlay && <>
    <span title={variant === 'wall' ? overlay : undefined}>{overlay}</span>
    {(phase === 'error' || phase === 'yielded' || phase === 'paused') &&
      <button type="button" onClick={start}>{phase === 'error' ? <><RotateCw size={14}/>重试</> : <><Play size={14}/>播放</>}</button>}
    {phase === 'popped' && <button type="button" disabled={transfer.busy} onClick={() => void transfer.run('收回小窗', () => window.api.popout.close())}>
      <PictureInPicture2 size={14}/>收回到这里</button>}
  </>

  const fullscreen = (): void => {
    // The stage's own document: in the picture window that is not this page's.
    const doc = stage.current?.ownerDocument ?? document
    if (doc.fullscreenElement) void doc.exitFullscreen().catch(err => toast(errorMessage(err)))
    else void stage.current?.requestFullscreen().catch(err => toast(`无法进入画面全屏：${errorMessage(err)}`))
  }

  const { bar, fold } = usePlayerBar(variant === 'focus' || inFullscreen)
  useLayoutEffect(() => {
    const button = moreButton.current, view = button?.ownerDocument.defaultView
    if (!moreOpen || !button || !view) return
    const place = (): void => {
      const r = button.getBoundingClientRect(), width = Math.min(248, view.innerWidth - 16)
      const above = r.top >= 115 || view.innerHeight - r.bottom < r.top
      const left = Math.max(8, Math.min(view.innerWidth - width - 8, r.right - width))
      setMorePosition({ width, left,
        bottom: above ? Math.max(8, view.innerHeight - r.top + 6) : undefined,
        top: above ? undefined : Math.max(8, r.bottom + 6),
        maxHeight: Math.max(58, (above ? r.top : view.innerHeight - r.bottom) - 14),
        transformOrigin: `${Math.max(0, Math.min(width, r.left + r.width / 2 - left))}px ${above ? 'bottom' : 'top'}` })
    }
    place()
    view.addEventListener('resize', place)
    return () => view.removeEventListener('resize', place)
  }, [moreOpen, fold])
  const barChoice = (level: number) => ({
    className: variant === 'wall' ? 'player-secondary' : undefined, 'data-fold': level, inert: fold >= level,
  })
  const hasLatency = !round && !shift
  const latencyChoice = (where: 'bar' | 'menu') =>
    <select {...(where === 'bar' ? barChoice(FOLD_LATENCY) : {})} aria-label="延迟模式" title="延迟越低越接近实时，网络不稳时越易卡顿" value={latency}
      onChange={event => setLatency(event.target.value as LatencyMode)}>
      {(Object.keys(LATENCY) as LatencyMode[]).map(mode => <option key={mode} value={mode}>{LATENCY[mode].label}</option>)}
    </select>
  // While replaying the saved quality is read-only. Fold it before the speed selector.
  const qualityFold = shift ? FOLD_LATENCY : FOLD_QUALITY
  const speedChoice = (where: 'bar' | 'menu') => shift &&
    <select {...(where === 'bar' ? barChoice(FOLD_QUALITY) : {})} aria-label="回看倍速" title="回看倍速，追上直播后恢复原速" value={shift.rate}
      onChange={event => {
        const rate = SHIFT_RATES.find(v => v === Number(event.target.value))
        if (rate) send({ action: 'shift-rate', value: rate, tape: shift.tape })
      }}>
      {SHIFT_RATES.map(rate => <option key={rate} value={rate}>{rate}×</option>)}
    </select>
  const quality = qualities.find(q => q.qn === current)
  const qualityLabel = quality ? `清晰度：${quality.name}` : '清晰度'
  const qualityTitle = stream ? `${qualityLabel}（当前直播流：${streamLabel(stream)}）` : qualityLabel
  const qualityChoice = (where: 'bar' | 'menu') => {
    const props = where === 'bar' ? barChoice(qualityFold) : {}
    if (shift) return <select {...props} aria-label="清晰度" disabled title={savedQuality ? `${savedQuality}（回看中，清晰度同录像）` : '回看中，清晰度同录像'}>
      <option>{savedQuality ?? '录像'}</option>
    </select>
    return <select {...props} aria-label="清晰度" title={qualityTitle} value={quality ? current : ''} disabled={!qualities.length}
      onChange={event => setQn(Number(event.target.value))}>
      {!quality && <option value="">{qualities.length ? '自动' : '清晰度'}</option>}
      {qualities.map(q => <option key={q.qn} value={q.qn}>{q.name}</option>)}
    </select>
  }

  return <div ref={root} className={`live-player variant-${variant} phase-${phase}${audioOnly ? ' audio-only' : ''}`} data-room-id={roomId}
    style={{ '--player-h': `${height}px` } as CSSProperties}>
    {/* The control bar floats over the picture (shown on hover / focus / when not playing) to leave room for danmaku. */}
    <div className="live-player-stage" ref={stage}>
      {slot && <div className="player-source-slot" ref={slot}/>}
      {showPictureDanmaku && showVideo && liveStatus === 1 && !round && !shift && <PictureDanmaku key={roomId} roomId={roomId} stage={stage}
        width={state?.videoSize?.width} height={state?.videoSize?.height}/>}
      <div className="player-hit-area" onDoubleClick={variant === 'overlay' || variant === 'wall' ? undefined : fullscreen}/>
      {replace || (overlay && <div className={`live-player-overlay${shift && phase === 'loading' ? ' is-late' : ''}`} role="status">
        {variant === 'wall' ? <div className="wall-notice">
          {compact && <small aria-hidden="true" title={overlay}>{compact}</small>}
          {notice}
        </div> : notice}
      </div>)}
      {liveStatus === 2 && phase === 'playing' && !starting && !shift && !state?.shiftNotice && <span className="live-player-tag">轮播</span>}
      {state?.shiftNotice && <span className="live-player-tag shift-tag" role="status">{state.shiftNotice}</span>}
      {shift && timeline && !state?.shiftNotice && (phase === 'playing' || phase === 'loading' || phase === 'paused') && <span className="live-player-tag shift-tag"><ShiftLag key={timeline.tape} timeline={timeline} shift={shift}/></span>}
      {comparing && <span className="live-player-tag compare-tag" role="status">原画</span>}
      {(starting || state?.aligning) && !state?.shiftNotice && <span className="live-player-tag live-player-buffering" role="status">{state?.aligning ? '正在延后' : '缓冲中'}</span>}
      <LotteryBadges roomId={roomId} placement="picture"/>
    {transfer.error && <p className="player-transfer-error" role="alert">{transfer.error}</p>}
    <div ref={bar} className={`live-player-bar${canShift ? ' has-seek' : ''}`}>
      {canShift && timeline && <PlayerSeek key={timeline.tape} timeline={timeline} shift={shift} always={phase !== 'playing'} onSeek={(value, tape) => send({ action: 'shift', value, tape })}/>}
      {phase === 'playing' || phase === 'loading'
        ? <button type="button" className={`icon-btn${variant === 'wall' ? ' wall-play-control' : ''}`} aria-label="暂停直播画面" title={shift ? '暂停' : '暂停（停止拉流）'} onClick={() => { send({action:'pause'}) }}><Pause size={16}/></button>
        : !replace && <button type="button" className={`icon-btn${variant === 'wall' ? ' wall-play-control' : ''}`} aria-label="播放直播画面" title="播放" disabled={!live && phase !== 'error' && !shift} onClick={start}><Play size={16}/></button>}
      {canShift && timeline && <button type="button" className="icon-btn shift-back" aria-label="后退 10 秒" title="后退 10 秒" onClick={back}><RotateCcw size={14}/><span aria-hidden>10</span></button>}
      {(variant === 'wall' || variant === 'focus') && <ListenButton roomId={roomId} labeled/>}
      <PlayerVolume roomId={roomId} volume={volume}/>
      {barSlot && <span className="player-bar-slot" ref={barSlot}/>}
      <span className="live-player-spacer"/>
      {buffer && <span className="live-player-buffer" data-fold={FOLD_BUFFER} inert={fold >= FOLD_BUFFER}
        title={`缓冲时长：目标 ${buffer.target.toFixed(1)} 秒${stream?.format === 'hls' ? '（HLS 较 FLV 延迟高 1–2 秒）' : ''}`}>
        {buffer.ahead.toFixed(1)}s</span>}
      {hasLatency && latencyChoice('bar')}
      {speedChoice('bar')}
      {/* 回看: the way back is the one control here that says what it does; the room for it is the latency list's. */}
      {shift
        ? <button type="button" className="shift-live" aria-label={canReturnLive ? '回到最新画面' : '退出回看'} title={canReturnLive ? '回到最新' : '退出回看'} onClick={() => send({ action: 'shift', value: null, tape: shift.tape })}><FastForward size={14}/><span>{canReturnLive ? '回到最新' : '退出回看'}</span></button>
        : <button type="button" className={`icon-btn${variant === 'wall' ? ' player-secondary' : ''}`} aria-label="回到最新画面" title={round ? '同步到轮播当前进度' : '回到最新（减少延迟）'} disabled={phase !== 'playing'} onClick={catchUp}><FastForward size={16}/></button>}
      {canEnhancePlayer(variant, inFullscreen) && <span className="enhancement-control"
        title={enhancement?.detail ?? '画面增强：放大、锐化或动漫超分'}>
        <EnhancementMenu mode={enhancement?.mode ?? 'off'} strength={enhancement?.strength} disabled={phase !== 'playing' || audioOnly}
          onChoose={(mode, strength) => send({ action: 'enhancement', value: mode, strength })}/>
        {enhancement?.status === 'preparing' && <span role="status">准备中</span>}
        {enhancement?.status === 'unavailable' && <span role="status">已回退原画</span>}
        {enhancement?.status === 'active' && enhancement.message && <span role="status">{enhancement.message}</span>}
      </span>}
      {canEnhancePlayer(variant, inFullscreen) && <span className="enhancement-control interpolation-control"
        title={interpolation?.detail ?? '补帧 ×2（实验），显卡占用较高'}>
        <select aria-label="补帧" value={interpolation?.on ? 'on' : 'off'} disabled={phase !== 'playing' || audioOnly}
          onChange={event => send({ action: 'interpolation', value: event.target.value === 'on' })}>
          <option value="off">补帧：关</option><option value="on">补帧 ×2（实验）</option>
        </select>
        {interpolation?.status === 'preparing' && <span role="status">准备中</span>}
        {/* Given up with 超分 handed back and running, the picture is 超分's, not the original: 补帧 only says it is out. */}
        {interpolation?.status === 'unavailable' && <span role="status">{processed ? '不可用' : '已回退原画'}</span>}
        {interpolation?.status === 'active' && interpolation.message && <span role="status">{interpolation.message}</span>}
      </span>}
      {canEnhancePlayer(variant, inFullscreen) && processed && <button type="button" className="compare-original" aria-label="按住对比原画" aria-pressed={comparing}
        title="按住对比原画，松开恢复"
        onPointerDown={event => { if (event.button !== 0) return; event.currentTarget.setPointerCapture(event.pointerId); compare(true) }}
        onPointerUp={() => compare(false)} onPointerCancel={() => compare(false)} onLostPointerCapture={() => compare(false)} onBlur={() => compare(false)}
        onKeyDown={event => { if ((event.key === ' ' || event.key === 'Enter') && !event.repeat) { event.preventDefault(); compare(true) } }}
        onKeyUp={event => { if (event.key === ' ' || event.key === 'Enter') compare(false) }}>对比</button>}
      {/* 回看: the picture has the quality it was saved at, which is not to be chosen here. */}
      {qualityChoice('bar')}
      {variant !== 'wall' && variant !== 'popout' && variant !== 'overlay' && <button type="button" className="icon-btn" aria-label="小窗播放" title="移到置顶小窗继续播放"
        disabled={!live || transfer.busy} onClick={() => void transfer.run('打开小窗', () => openPopoutWindow(roomId))}><PictureInPicture2 size={16}/></button>}
      {variant !== 'overlay' && <button type="button" className="icon-btn" aria-label={inFullscreen ? '退出画面全屏' : '全屏'} title={inFullscreen ? '退出画面全屏（Esc）' : '全屏（可双击画面）'} disabled={!showVideo}
        onClick={fullscreen}>{inFullscreen ? <Minimize size={16}/> : <Maximize size={16}/>}</button>}
      {variant === 'wall' && <button type="button" className="icon-btn wall-focus-control" aria-label="进入聚焦" title="进入聚焦" onClick={onFocus}><Maximize2 size={16}/></button>}
      <button type="button" ref={moreButton} className={`icon-btn player-more-trigger${variant === 'wall' ? ' player-secondary' : ''}`} aria-label="更多播放选项" title="更多" popoverTarget={moreId}
        onClick={e => morePanel.current?.toggleAttribute('data-instant', e.detail === 0)}><Ellipsis size={16}/></button>
      <div id={moreId} ref={morePanel} popover="auto" className="player-more-panel" style={morePosition} inert={!moreOpen}
        onBeforeToggle={e => setMoreOpen(e.newState === 'open')}>
        {moreOpen && (fold >= qualityFold || fold >= FOLD_LATENCY && hasLatency) && <div className="player-more-choices">
          {shift && fold >= FOLD_QUALITY && <label className="player-more-choice">回看倍速{speedChoice('menu')}</label>}
          {fold >= qualityFold && (shift
            ? <div className="player-more-choice recorded-quality">录像画质<span title={savedQuality}>{savedQuality ?? '同录像'}</span></div>
            : <label className="player-more-choice">清晰度{qualityChoice('menu')}</label>)}
          {hasLatency && <label className="player-more-choice">延迟模式{latencyChoice('menu')}</label>}
        </div>}
        <button type="button" aria-label="仅听声音" title="不解码画面，流量不变" aria-pressed={audioOnly} onClick={() => { send({action:'audio'}); morePanel.current?.hidePopover() }}><AudioLines size={16}/>{audioOnly ? '恢复画面' : '仅听声音'}</button>
        {showPictureDanmaku && <PictureDanmakuControls/>}
        <PlayerDiagnostics key={roomId} roomId={roomId} state={state} menuOpen={moreOpen}/>
      </div>
    </div>
    </div>
    {variant === 'column' && <div className="live-player-resize" role="separator" aria-orientation="horizontal" aria-label="调整画面高度" tabIndex={0}
      aria-valuemin={MIN_HEIGHT} aria-valuemax={MAX_HEIGHT} aria-valuenow={height} title="拖动调整画面高度，双击恢复默认"
      onPointerDown={(event) => {
        if (event.button !== 0 || drag.current) return
        event.currentTarget.setPointerCapture(event.pointerId)
        // Start from the drawn height; a narrow column caps the saved height.
        drag.current = { pointer: event.pointerId, y: event.clientY, height: stage.current?.getBoundingClientRect().height ?? height, moved: false }
      }}
      onPointerMove={event => {
        const start = drag.current
        if (start?.pointer !== event.pointerId) return
        start.moved = true
        applyHeight(start.height + event.clientY - start.y)
      }}
      onPointerUp={event => {
        const start = drag.current
        if (start?.pointer !== event.pointerId) return
        drag.current = undefined
        if (start.moved || event.clientY !== start.y) applyHeight(start.height + event.clientY - start.y, true)
      }}
      onPointerCancel={event => cancelDrag(event.pointerId)}
      onLostPointerCapture={event => cancelDrag(event.pointerId)}
      onDoubleClick={() => applyHeight(DEFAULT_HEIGHT, true)}
      onKeyDown={(event) => {
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
          event.preventDefault()
          applyHeight(heightRef.current + (event.key === 'ArrowUp' ? -20 : 20), true)
        }
      }}/>}
  </div>
}

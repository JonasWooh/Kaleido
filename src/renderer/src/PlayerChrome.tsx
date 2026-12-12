import { type CSSProperties, useEffect, useId, useRef, useState } from 'react'
import { canEnhancePlayer, streamLabel, type PlayerUiState, type PlayerVariant, type PlayerCommand } from '@shared/player'
import { EnhancementMenu } from './EnhancementMenu'
import { showsProcessed } from './enhancementPolicy'
import type { LiveStatus } from '@shared/types'
import { AudioLines, Ellipsis, FastForward, Maximize, Maximize2, Minimize, PictureInPicture2, Play, Pause, RotateCw } from '@icons'
import { LotteryBadges } from './LotteryBadges'
import { queuePlayerLayoutWrite } from './playerLayout'
import { inDomPlayers } from './playerMode'
import { openPopoutWindow } from './popoutWindow'
import { usePlayerTransfer } from './usePlayerTransfer'
import { PlayerVolume } from './PlayerVolume'
import { ListenButton } from './ListenButton'
import { PictureDanmaku, PictureDanmakuControls } from './PictureDanmaku'
import { PlayerDiagnostics } from './PlayerDiagnostics'
import { errorMessage, toast } from './toasts'
import { STORAGE_KEYS } from '../../shared/storageKeys'
const HEIGHT_KEY = STORAGE_KEYS.playerHeight, DEFAULT_HEIGHT = 200, MIN_HEIGHT = 96, MAX_HEIGHT = 900
const LATENCY = { low: { label: '低延迟' }, normal: { label: '标准' }, stable: { label: '稳定' } }
type LatencyMode = PlayerUiState['latency']
function readHeight(): number {
  try {
    const value = Number(localStorage.getItem(HEIGHT_KEY))
    return Number.isFinite(value) && value >= MIN_HEIGHT && value <= MAX_HEIGHT ? value : DEFAULT_HEIGHT
  } catch { return DEFAULT_HEIGHT }
}


/** Controls and overlays live in the same DOM as all panels; the native decoder is underneath. */
export function PlayerChrome({ state, variant, fullscreen: inFullscreen = false, liveStatus, roomId, onFocus, slot, showPictureDanmaku = false }: {
  state?: PlayerUiState; variant: PlayerVariant; fullscreen?: boolean; liveStatus?: LiveStatus; roomId: number; onFocus?: () => void
  /** Option B: receives the element, under the controls and inside the stage, that the room's picture is moved into. */
  slot?: (element: HTMLDivElement | null) => void
  showPictureDanmaku?: boolean
}) {
  const { phase = 'loading', message, qualities = [], current, audioOnly = false, soundOnly = false, volume = {volume: 0.6, muted: false}, latency = 'normal', buffer, starting = false, round, stream, enhancement, interpolation, comparing = false } = state ?? {}
  const live = liveStatus === 1 || liveStatus === 2
  const send = (command: Omit<Extract<PlayerCommand, { action: 'volume' | 'quality' }>, 'roomId'> | Omit<Extract<PlayerCommand, { action: 'latency' }>, 'roomId'> | Omit<Extract<PlayerCommand, { action: 'enhancement' }>, 'roomId'> | Omit<Extract<PlayerCommand, { action: 'interpolation' | 'compare' }>, 'roomId'> | { action: 'play' | 'pause' | 'mute' | 'catchup' | 'audio' }) => { void window.api.player.command({ ...command, roomId }).catch(err => toast(errorMessage(err))) }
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
  /** Picture height in px, shared by all columns; CSS also caps it at 16:9 of the column width. */
  const [height, setHeight] = useState(readHeight)
  const heightRef = useRef(height)
  heightRef.current = height
  const drag = useRef<{ pointer: number; y: number; height: number; moved: boolean }>(undefined)
  const applyHeight = (next: number, save = false): void => {
    const value = Math.round(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, next)))
    const element = root.current
    if (element) cancelResize.current = queuePlayerLayoutWrite(element, () => element.style.setProperty('--player-h', `${value}px`))
    if (save) {
      heightRef.current = value
      setHeight(value)
      try { localStorage.setItem(HEIGHT_KEY, String(value)) } catch { /* optional */ }
    }
  }
  const cancelDrag = (pointer: number): void => {
    if (drag.current?.pointer !== pointer) return
    drag.current = undefined
    applyHeight(heightRef.current)
  }

  const showVideo = phase === 'playing' && !audioOnly && !soundOnly
  const overlay = phase === 'loading' ? (message ? `${message}，正在重新连接…` : round ? '正在加载轮播视频与当前进度…' : '正在连接直播流…')
    : phase === 'offline' ? (message && !message.includes('未开播') ? message : '主播未开播，开播后会自动开始')
    : phase === 'popped' ? '正在小窗播放'
    : phase === 'yielded' ? '播放已暂停'
    : phase === 'paused' ? '已暂停'
    : phase === 'error' ? message ?? '播放失败'
    : audioOnly ? '仅播放声音' : soundOnly ? '这个清晰度的直播流只有声音，没有画面。换一个清晰度可能有画面' : undefined

  const fullscreen = (): void => {
    // The stage's own document: in the picture window of option B that is not this page's.
    const doc = stage.current?.ownerDocument ?? document
    if (doc.fullscreenElement) void doc.exitFullscreen().catch(err => toast(errorMessage(err)))
    else void stage.current?.requestFullscreen().catch(err => toast(`无法进入画面全屏：${errorMessage(err)}`))
  }

  return <div ref={root} className={`live-player variant-${variant} phase-${phase}${audioOnly ? ' audio-only' : ''}`} data-room-id={roomId}
    style={{ '--player-h': `${height}px` } as CSSProperties}>
    {/* The control bar floats over the picture (shown on hover / focus / when not playing) to leave room for danmaku. */}
    <div className="live-player-stage" ref={stage}>
      {slot && <div className="player-source-slot" ref={slot}/>}
      {showPictureDanmaku && showVideo && liveStatus === 1 && !round && <PictureDanmaku key={roomId} roomId={roomId} stage={stage}
        width={state?.videoSize?.width} height={state?.videoSize?.height}/>}
      <div className="player-hit-area" onDoubleClick={variant === 'overlay' || variant === 'wall' ? undefined : fullscreen}/>
      {overlay && <div className="live-player-overlay" role="status">
        <span>{overlay}</span>
        {(phase === 'error' || phase === 'yielded' || phase === 'paused') &&
          <button type="button" onClick={start}>{phase === 'error' ? <><RotateCw size={14}/>重试</> : <><Play size={14}/>播放</>}</button>}
        {phase === 'popped' && <button type="button" disabled={transfer.busy} onClick={() => void transfer.run('收回小窗', () => window.api.popout.close())}>
          <PictureInPicture2 size={14}/>收回到这里</button>}
      </div>}
      {liveStatus === 2 && phase === 'playing' && !starting && <span className="live-player-tag">轮播</span>}
      {comparing && <span className="live-player-tag compare-tag" role="status">原画</span>}
      {starting && <span className="live-player-tag live-player-buffering" role="status">缓冲中</span>}
      <LotteryBadges roomId={roomId} placement="picture"/>
    {transfer.error && <p className="player-transfer-error" role="alert">{transfer.error}</p>}
    <div className="live-player-bar">
      {phase === 'playing' || phase === 'loading'
        ? <button type="button" className={`icon-btn${variant === 'wall' ? ' wall-play-control' : ''}`} aria-label="暂停直播画面" title="暂停（停止拉流）" onClick={() => { send({action:'pause'}) }}><Pause size={15}/></button>
        : <button type="button" className={`icon-btn${variant === 'wall' ? ' wall-play-control' : ''}`} aria-label="播放直播画面" title="播放" disabled={!live && phase !== 'error'} onClick={start}><Play size={15}/></button>}
      {variant === 'wall' && <ListenButton roomId={roomId} labeled/>}
      <PlayerVolume roomId={roomId} volume={volume}/>
      <span className="live-player-spacer"/>
      {buffer && <span className="live-player-buffer"
        title={`缓冲领先：画面比已收到的最新数据晚多少秒（不含网络和主播端的延迟）。当前目标 ${buffer.target.toFixed(1)} 秒：刚开始播放和最近卡顿过时会自动放宽${stream?.format === 'hls' ? '。这个直播间只提供 HLS 直播流，画面按分段到达，目标至少 1.5 个分段，整体比 FLV 直播间晚 1–2 秒' : ''}`}>
        {buffer.ahead.toFixed(1)}s</span>}
      {!round && <select className={variant === 'wall' ? 'player-secondary' : undefined} aria-label="延迟模式" title="低延迟更接近实时，但网络不稳时更容易卡顿" value={latency}
        onChange={(event) => { const next = event.target.value as LatencyMode; setLatency(next) }}>
        {(Object.keys(LATENCY) as LatencyMode[]).map((mode) => <option key={mode} value={mode}>{LATENCY[mode].label}</option>)}
      </select>}
      <button type="button" className={`icon-btn${variant === 'wall' ? ' player-secondary' : ''}`} aria-label="回到最新画面" title={round ? '同步到轮播当前进度' : '回到最新（减少延迟）'} disabled={phase !== 'playing'} onClick={catchUp}><FastForward size={15}/></button>
      {canEnhancePlayer(variant, inFullscreen) && <span className="enhancement-control"
        title={enhancement?.detail ?? '画面增强：轻量增强是放大加锐化，三档是锐化的强弱；动漫超分先修复压缩噪点和糊边，画面比原画大得多时再放大，三档是修复用的模型大小，越强显卡负担越重。两种方式的强度各选各的。离开聚焦或退出全屏时关闭，需要时再打开。'}>
        <EnhancementMenu mode={enhancement?.mode ?? 'off'} strength={enhancement?.strength} disabled={phase !== 'playing' || audioOnly}
          onChoose={(mode, strength) => send({ action: 'enhancement', value: mode, strength })}/>
        {enhancement?.status === 'preparing' && <span role="status">准备中</span>}
        {enhancement?.status === 'unavailable' && <span role="status">已回退原画</span>}
        {enhancement?.status === 'active' && enhancement.message && <span role="status">{enhancement.message}</span>}
      </span>}
      {canEnhancePlayer(variant, inFullscreen) && <span className="enhancement-control interpolation-control"
        title={interpolation?.detail ?? '补帧（实验）：在直播流每两帧之间用显卡算出一帧，30 帧的画面按 60 帧显示，运动更顺。代价是画面晚半帧多一点出现，快速运动、字幕和切镜头处可能有拖影。可以和超分一起开：先补帧，再对每张画面做超分，显卡负担是两者相加还多。离开聚焦或退出全屏时关闭。'}>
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
        title="按住显示原画，松开回到处理后的画面。处理一直在后台进行，所以松开就是，不用重新加载。"
        onPointerDown={event => { if (event.button !== 0) return; event.currentTarget.setPointerCapture(event.pointerId); compare(true) }}
        onPointerUp={() => compare(false)} onPointerCancel={() => compare(false)} onLostPointerCapture={() => compare(false)} onBlur={() => compare(false)}
        onKeyDown={event => { if ((event.key === ' ' || event.key === 'Enter') && !event.repeat) { event.preventDefault(); compare(true) } }}
        onKeyUp={event => { if (event.key === ' ' || event.key === 'Enter') compare(false) }}>对比</button>}
      <select className={variant === 'wall' ? 'player-secondary' : undefined} aria-label="清晰度" title={stream ? `清晰度（当前直播流：${streamLabel(stream)}）` : '清晰度'} value={qualities.some((q) => q.qn === current) ? current : ''} disabled={!qualities.length}
        onChange={(event) => { const next = Number(event.target.value); setQn(next) }}>
        {!qualities.some((q) => q.qn === current) && <option value="">{qualities.length ? '自动' : '清晰度'}</option>}
        {qualities.map((q) => <option key={q.qn} value={q.qn}>{q.name}</option>)}
      </select>
      {variant !== 'wall' && variant !== 'popout' && variant !== 'overlay' && <button type="button" className="icon-btn" aria-label="小窗播放" title="移到置顶小窗继续播放"
        disabled={!live || transfer.busy} onClick={() => void transfer.run('打开小窗', () => inDomPlayers() ? openPopoutWindow(roomId) : window.api.popout.open(roomId))}><PictureInPicture2 size={15}/></button>}
      {variant !== 'overlay' && <button type="button" className="icon-btn" aria-label={inFullscreen ? '退出画面全屏' : '全屏'} title={inFullscreen ? '退出画面全屏（Esc）' : '全屏（双击画面也可以）'} disabled={!showVideo}
        onClick={fullscreen}>{inFullscreen ? <Minimize size={15}/> : <Maximize size={15}/>}</button>}
      {variant === 'wall' && <button type="button" className="icon-btn wall-focus-control" aria-label="进入聚焦" title="进入聚焦" onClick={onFocus}><Maximize2 size={15}/></button>}
      <button type="button" ref={moreButton} className={`icon-btn player-more-trigger${variant === 'wall' ? ' player-secondary' : ''}`} aria-label="更多播放选项" title="更多" popoverTarget={moreId}><Ellipsis size={15}/></button>
      <div id={moreId} ref={morePanel} popover="auto" className="player-more-panel" style={morePosition} onBeforeToggle={e => {
        setMoreOpen(e.newState === 'open')
        const button = moreButton.current, display = button?.ownerDocument.defaultView
        if (e.newState !== 'open' || !button || !display) return
        const r = button.getBoundingClientRect(), width = Math.min(248, display.innerWidth - 16)
        const above = r.top >= 115 || display.innerHeight - r.bottom < r.top
        setMorePosition({ width, left: Math.max(8, Math.min(display.innerWidth - width - 8, r.right - width)),
          bottom: above ? Math.max(8, display.innerHeight - r.top + 6) : undefined,
          top: above ? undefined : Math.max(8, r.bottom + 6),
          maxHeight: Math.max(58, (above ? r.top : display.innerHeight - r.bottom) - 14) })
      }}>
        <button type="button" aria-label="仅听声音" title="不解码画面，流量不变" aria-pressed={audioOnly} onClick={() => { send({action:'audio'}); morePanel.current?.hidePopover() }}><AudioLines size={15}/>{audioOnly ? '恢复画面' : '仅听声音'}</button>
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

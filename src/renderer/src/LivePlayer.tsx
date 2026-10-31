import { DEFAULT_QN, type StreamQuality, streamUrl } from '@shared/player'
import type { LiveStatus } from '@shared/types'
import type Mpegts from 'mpegts.js'
import { FastForward, Headphones, Maximize, PictureInPicture2, Play, Pause, RotateCw, Volume2, VolumeX } from 'lucide-react'
import { type CSSProperties, useEffect, useRef, useState } from 'react'
import {
  createLatencyState, decide, effectiveTarget, holdAtStart, type LatencyState, type LatencyTargets, recordStall, START_BUFFER,
} from './latencyController'
import { errorMessage } from './toasts'
import { usePopoutState } from './usePopoutState'

type Phase = 'loading' | 'playing' | 'paused' | 'offline' | 'error' | 'yielded' | 'popped'

const VOLUME_KEY = 'player.volume.v1'
const QN_KEY = 'player.qn.v1'
const HEIGHT_KEY = 'player.height.v1'
/** Short enough by default to leave most of the column to danmaku. */
const DEFAULT_HEIGHT = 200
const MIN_HEIGHT = 96
const MAX_HEIGHT = 900
/** Automatic reconnects after a stream error, before the player waits for a click. A success starts the count again. */
const RETRY_DELAYS = [1000, 3000, 10_000]

function readHeight(): number {
  try {
    const value = Number(localStorage.getItem(HEIGHT_KEY))
    return Number.isFinite(value) && value >= MIN_HEIGHT && value <= MAX_HEIGHT ? value : DEFAULT_HEIGHT
  } catch { return DEFAULT_HEIGHT }
}

function readVolume(): { volume: number; muted: boolean } {
  try {
    const v = JSON.parse(localStorage.getItem(VOLUME_KEY) ?? 'null') as { volume?: number; muted?: boolean } | null
    return { volume: typeof v?.volume === 'number' && v.volume >= 0 && v.volume <= 1 ? v.volume : 0.6, muted: v?.muted === true }
  } catch { return { volume: 0.6, muted: false } }
}
function readQn(): number {
  try { const qn = Number(localStorage.getItem(QN_KEY)); return Number.isSafeInteger(qn) && qn > 0 ? qn : DEFAULT_QN } catch { return DEFAULT_QN }
}

// Only one column plays at a time by default: starting one stops the others (streams cost several Mbit/s each).
let playing: number | undefined
const yielders = new Map<number, () => void>()
function claim(roomId: number): void {
  if (playing !== undefined && playing !== roomId) yielders.get(playing)?.()
  playing = roomId
}
function release(roomId: number): void { if (playing === roomId) playing = undefined }

/** mpegts.js may still be inside its own call stack (e.g. emitting ERROR); tear down afterwards, tolerating each step. */
function teardown(player: Mpegts.Player): void {
  setTimeout(() => {
    for (const step of [() => player.pause(), () => player.unload(), () => player.detachMediaElement(), () => player.destroy()]) {
      try { step() } catch { /* already torn down */ }
    }
  })
}

let library: Promise<typeof Mpegts> | undefined
const loadLibrary = (): Promise<typeof Mpegts> => (library ??= import('mpegts.js').then((m) => m.default))

/**
 * mpegts.js lets the MediaSource duration grow with the buffered data, so Chromium treats the stream as a finite video
 * (a seek bar in picture-in-picture, a meaningless position). An infinite duration marks it as live, as hls.js does;
 * seeking inside the buffer (catching up) still works. Only used while mpegts.js creates its MediaSource.
 */
export class LiveMediaSource extends MediaSource {
  constructor() {
    super()
    // Registered before mpegts.js adds its own listener, so no SourceBuffer exists yet.
    this.addEventListener('sourceopen', () => { try { this.duration = Infinity } catch { /* keep the default */ } }, { once: true })
  }
}
function attachLive(player: Mpegts.Player, el: HTMLVideoElement): void {
  const original = window.MediaSource
  window.MediaSource = LiveMediaSource
  try { player.attachMediaElement(el) } finally { window.MediaSource = original }
}

/**
 * How far behind the live edge the picture may run once warmed up. Smaller is closer to real time but stalls more on a
 * shaky network; the controller widens it at start-up and after stalls (see latencyController.ts).
 */
export type LatencyMode = 'low' | 'normal' | 'stable'
export const LATENCY: Record<LatencyMode, LatencyTargets & { label: string }> = {
  low: { label: '低延迟', target: 0.4, sync: 0.8, chase: 2 },
  normal: { label: '标准', target: 1, sync: 1.8, chase: 4 },
  stable: { label: '稳定', target: 2.5, sync: 4, chase: 8 },
}
const LATENCY_KEY = 'player.latency.v1'
/** Troubleshooting switch: `localStorage['player.worker.v1'] = 'off'` plays on the main thread (read at each connect). */
const WORKER_KEY = 'player.worker.v1'
function workerEnabled(): boolean {
  try { return localStorage.getItem(WORKER_KEY) !== 'off' } catch { return true }
}
function readLatency(): LatencyMode {
  try { const v = localStorage.getItem(LATENCY_KEY); return v === 'low' || v === 'normal' || v === 'stable' ? v : 'normal' } catch { return 'normal' }
}

/** Seconds of picture buffered ahead of what is shown: the part of the delay this app controls. */
function bufferAhead(el: HTMLVideoElement): number | undefined {
  return el.buffered.length ? Math.max(0, el.buffered.end(el.buffered.length - 1) - el.currentTime) : undefined
}

/**
 * The room's live picture, fetched through the main process (`laplace-stream://`). Nothing is fetched until the user
 * opens it; offline rooms wait and start when the room goes live while it is still open.
 */
export function LivePlayer({ roomId, liveStatus, title, subtitle, variant = 'column' }: {
  roomId: number
  liveStatus: LiveStatus | undefined
  /** Shown by the system media controls. */
  title?: string
  subtitle?: string
  /**
   * `column`: inside a room column, with a height handle. `focus`: fills focus mode's stage. `popout`: fills the
   * always-on-top picture window (no 小窗 button there).
   */
  variant?: 'column' | 'focus' | 'popout'
}) {
  const video = useRef<HTMLVideoElement>(null)
  const popout = usePopoutState()
  // While this room plays in the picture window, the column (or focus stage) stops its own stream and resumes when
  // that window closes.
  const popped = variant !== 'popout' && !!popout?.open && popout.roomId === roomId
  const [latency, setLatency] = useState(readLatency)
  const [buffer, setBuffer] = useState<{ ahead: number; target: number }>()
  const [phase, setPhase] = useState<Phase>('loading')
  const [message, setMessage] = useState<string>()
  const [qualities, setQualities] = useState<StreamQuality[]>([])
  /** Requested quality; the server may answer with a lower one (`current`), e.g. 原画 without login. */
  const [qn, setQn] = useState(readQn)
  const [current, setCurrent] = useState<number>()
  const [audioOnly, setAudioOnly] = useState(false)
  const [volume, setVolume] = useState(readVolume)
  /** True while the user wants it to play; a click on pause or another column playing clears it. */
  const [wanted, setWanted] = useState(true)
  const [attempt, setAttempt] = useState(0)
  const retries = useRef(0)
  const live = liveStatus === 1 || liveStatus === 2
  const stage = useRef<HTMLDivElement>(null)
  /** Picture height in px, shared by all columns; CSS also caps it at 16:9 of the column width. */
  const [height, setHeight] = useState(readHeight)
  const heightRef = useRef(height)
  heightRef.current = height
  const drag = useRef<{ y: number; height: number }>(undefined)
  const resize = (next: number, save: boolean): void => {
    const value = Math.round(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, next)))
    heightRef.current = value
    setHeight(value)
    if (save) try { localStorage.setItem(HEIGHT_KEY, String(value)) } catch { /* optional */ }
  }

  useEffect(() => {
    yielders.set(roomId, () => { setWanted(false); setPhase('yielded') })
    return () => { yielders.delete(roomId); release(roomId) }
  }, [roomId])

  useEffect(() => {
    try { localStorage.setItem(VOLUME_KEY, JSON.stringify(volume)) } catch { /* optional */ }
    if (video.current) { video.current.volume = volume.volume; video.current.muted = volume.muted }
  }, [volume])

  useEffect(() => {
    if (popped) { setPhase('popped'); release(roomId); return }
    if (!wanted) { release(roomId); return }
    if (!live) { setPhase('offline'); release(roomId); return }
    let disposed = false
    let player: Mpegts.Player | undefined
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    claim(roomId)
    setPhase('loading'); setMessage(undefined)
    const fail = (text: string): void => {
      if (disposed) return
      const wait = RETRY_DELAYS[retries.current]
      setMessage(text)
      if (wait === undefined) { setPhase('error'); return }
      retries.current++
      setPhase('loading')
      retryTimer = setTimeout(() => { if (!disposed) setAttempt((n) => n + 1) }, wait)
    }
    void (async () => {
      try {
        const [mpegts, info] = await Promise.all([loadLibrary(), window.api.player.info(roomId, qn)])
        if (disposed) return
        setQualities(info.qualities)
        setCurrent(info.qn)
        if (!mpegts.getFeatureList().mseLivePlayback) { setPhase('error'); setMessage('当前系统不支持直播播放（缺少 MSE）'); return }
        const el = video.current!
        const useWorker = workerEnabled()
        player = mpegts.createPlayer(
          { type: 'flv', isLive: true, url: streamUrl(roomId, qn, `${Date.now()}`), hasAudio: true, hasVideo: !audioOnly },
          // Demuxing and (where Chromium allows MSE in workers) the whole pipeline run off the main thread, so a
          // busy page (heavy danmaku, layout) does not starve the video. mpegts.js falls back by itself when unsupported.
          { enableWorker: useWorker, enableWorkerForMSE: useWorker, enableStashBuffer: false, lazyLoad: false, autoCleanupSourceBuffer: true,
            // Catching up is done by the adaptive controller below (warm-up cushion, stall-aware target), not mpegts.js.
            liveSync: false, liveBufferLatencyChasing: false })
        player.on(mpegts.Events.ERROR, (type: string, detail: string) => {
          if (player) teardown(player)
          player = undefined
          fail(type === mpegts.ErrorTypes.NETWORK_ERROR ? '直播流中断' : `播放出错（${detail}）`)
        })
        el.volume = volume.volume; el.muted = volume.muted
        attachLive(player, el)
        player.load()
        await player.play()
        if (!disposed) { retries.current = 0; setPhase('playing') }
      } catch (err) {
        if (player) teardown(player)
        player = undefined
        // The main process explains offline rooms and unsupported streams; those are not retried.
        const text = errorMessage(err)
        if (/未开播|不支持/.test(text)) { if (!disposed) { setPhase(text.includes('未开播') ? 'offline' : 'error'); setMessage(text) } }
        else fail(text)
      }
    })()
    return () => {
      disposed = true
      clearTimeout(retryTimer)
      if (player) teardown(player)
      release(roomId)
    }
  }, [roomId, wanted, live, qn, audioOnly, latency, attempt, popped])

  const start = (): void => { retries.current = 0; setWanted(true); setAttempt((n) => n + 1) }
  const controller = useRef<LatencyState>(undefined)
  /** A seek of our own can briefly report `waiting`; that is not a network stall. */
  const jumpedAt = useRef(0)
  /** Paused by the start-up hold, not by the user. */
  const holding = useRef(false)
  const [starting, setStarting] = useState(false)
  const catchUp = (): void => {
    const el = video.current
    if (!el?.buffered.length) return
    const keep = controller.current ? effectiveTarget(controller.current, LATENCY[latency], Date.now()) : LATENCY[latency].target
    jumpedAt.current = Date.now()
    el.currentTime = Math.max(el.currentTime, el.buffered.end(el.buffered.length - 1) - keep)
  }
  const catchUpRef = useRef(catchUp)
  catchUpRef.current = catchUp

  // Adaptive latency: every 250 ms adjust the playback rate or jump (see latencyController.ts); stalls raise the
  // target for a while. The buffered lead and the target in effect are shown in the bar.
  useEffect(() => {
    const el = video.current
    if (phase !== 'playing' || !el) { setBuffer(undefined); return }
    const state = createLatencyState(Date.now())
    controller.current = state
    const onWaiting = (): void => { if (Date.now() - jumpedAt.current > 1000) recordStall(state, Date.now()) }
    el.addEventListener('waiting', onWaiting)
    let ticks = 0
    const timer = setInterval(() => {
      const ahead = bufferAhead(el) ?? 0
      const now = Date.now()
      // Start-up hold (see latencyController.ts): pause until a small cushion exists, then play.
      if (holdAtStart(state, ahead, now)) {
        if (!el.paused) { holding.current = true; setStarting(true); el.pause() }
        if (++ticks % 2 === 0) setBuffer({ ahead, target: START_BUFFER })
        return
      }
      if (holding.current) { holding.current = false; setStarting(false); void el.play().catch(() => {}) }
      if (el.paused || !el.buffered.length) return
      const decision = decide(state, LATENCY[latency], ahead, now)
      if (decision.jumpTo !== undefined) {
        jumpedAt.current = now
        el.currentTime = el.buffered.end(el.buffered.length - 1) - decision.jumpTo
      }
      if (el.playbackRate !== decision.rate) el.playbackRate = decision.rate
      if (++ticks % 2 === 0) setBuffer({ ahead, target: decision.target })
    }, 250)
    return () => {
      clearInterval(timer)
      el.removeEventListener('waiting', onWaiting)
      el.playbackRate = 1
      holding.current = false
      setStarting(false)
      controller.current = undefined
    }
  }, [phase, latency])

  // The system media controls (media keys) get 回到最新 as "next track"; there is nothing to seek.
  // Resuming after a pause (the stream kept arriving) jumps back to the live edge instead of playing stale video.
  useEffect(() => {
    const el = video.current
    if (phase !== 'playing' || !el || !('mediaSession' in navigator)) return
    const session = navigator.mediaSession
    try { session.metadata = new MediaMetadata({ title: title || `直播间 ${roomId}`, artist: subtitle ?? '' }) } catch { /* optional */ }
    const handlers: [MediaSessionAction, MediaSessionActionHandler | null][] = [
      ['nexttrack', () => catchUpRef.current()], ['seekbackward', null], ['seekforward', null], ['seekto', null], ['previoustrack', null]]
    for (const [action, handler] of handlers) { try { session.setActionHandler(action, handler) } catch { /* unsupported action */ } }
    let pausedAt = 0
    const onPause = (): void => { if (!holding.current) pausedAt = Date.now() }
    const onPlay = (): void => { if (pausedAt && Date.now() - pausedAt > 1000) catchUpRef.current(); pausedAt = 0 }
    el.addEventListener('pause', onPause)
    el.addEventListener('play', onPlay)
    return () => {
      el.removeEventListener('pause', onPause)
      el.removeEventListener('play', onPlay)
      try { session.setActionHandler('nexttrack', null) } catch { /* unsupported */ }
    }
  }, [phase, roomId, title, subtitle])
  // Our own always-on-top window replaces Chromium's picture-in-picture, whose seek bar and track buttons cannot be removed.
  // Wanted from now on: when the window closes ("收回"), the picture continues here.
  const openPopout = (): void => {
    retries.current = 0
    setWanted(true)
    window.api.popout.open(roomId).catch((err) => setMessage(errorMessage(err)))
  }
  const showVideo = phase === 'playing' && !audioOnly
  const overlay = phase === 'loading' ? (message ? `${message}，正在重新连接…` : '正在连接直播流…')
    : phase === 'offline' ? (message && !message.includes('未开播') ? message : '主播未开播，开播后会自动开始')
    : phase === 'popped' ? '正在小窗播放'
    : phase === 'yielded' ? '另一栏开始播放，这里已暂停'
    : phase === 'paused' ? '已暂停'
    : phase === 'error' ? message ?? '播放失败'
    : audioOnly ? '仅播放声音' : undefined

  const fullscreen = (): void => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    else void stage.current?.requestFullscreen().catch(() => {})
  }

  return <div className={`live-player variant-${variant} phase-${phase}${audioOnly ? ' audio-only' : ''}`} data-room-id={roomId}
    style={{ '--player-h': `${height}px` } as CSSProperties}>
    {/* The control bar floats over the picture (shown on hover / focus / when not playing) to leave room for danmaku. */}
    <div className="live-player-stage" ref={stage}>
      <video ref={video} playsInline style={{ visibility: showVideo ? 'visible' : 'hidden' }} onDoubleClick={fullscreen}/>
      {overlay && <div className="live-player-overlay" role="status">
        <span>{overlay}</span>
        {(phase === 'error' || phase === 'yielded' || phase === 'paused') &&
          <button type="button" onClick={start}>{phase === 'error' ? <><RotateCw size={14}/>重试</> : <><Play size={14}/>播放</>}</button>}
        {phase === 'popped' && <button type="button" onClick={() => void window.api.popout.close().catch(() => {})}>
          <PictureInPicture2 size={14}/>收回到这里</button>}
      </div>}
      {liveStatus === 2 && phase === 'playing' && !starting && <span className="live-player-tag">轮播</span>}
      {starting && <span className="live-player-tag live-player-buffering" role="status">缓冲中</span>}
    <div className="live-player-bar">
      {phase === 'playing' || phase === 'loading'
        ? <button type="button" className="icon-btn" aria-label="暂停直播画面" title="暂停（停止拉流）" onClick={() => { setWanted(false); setPhase('paused') }}><Pause size={15}/></button>
        : <button type="button" className="icon-btn" aria-label="播放直播画面" title="播放" disabled={!live && phase !== 'error'} onClick={start}><Play size={15}/></button>}
      <button type="button" className="icon-btn" aria-label={volume.muted ? '取消静音' : '静音'} title={volume.muted ? '取消静音' : '静音'}
        onClick={() => setVolume((v) => ({ ...v, muted: !v.muted }))}>{volume.muted || volume.volume === 0 ? <VolumeX size={15}/> : <Volume2 size={15}/>}</button>
      <input type="range" className="live-player-volume" min={0} max={1} step={0.05} value={volume.muted ? 0 : volume.volume} aria-label="音量"
        onChange={(event) => setVolume({ volume: Number(event.target.value), muted: false })}/>
      <span className="live-player-spacer"/>
      {buffer && <span className="live-player-buffer"
        title={`缓冲领先：画面比已收到的最新数据晚多少秒（不含网络和主播端的延迟）。当前目标 ${buffer.target.toFixed(1)} 秒：刚开始播放和最近卡顿过时会自动放宽`}>
        {buffer.ahead.toFixed(1)}s</span>}
      <select aria-label="延迟模式" title="低延迟更接近实时，但网络不稳时更容易卡顿" value={latency}
        onChange={(event) => { const next = event.target.value as LatencyMode; setLatency(next); try { localStorage.setItem(LATENCY_KEY, next) } catch { /* optional */ } }}>
        {(Object.keys(LATENCY) as LatencyMode[]).map((mode) => <option key={mode} value={mode}>{LATENCY[mode].label}</option>)}
      </select>
      <button type="button" className="icon-btn" aria-label="回到最新画面" title="回到最新（减少延迟）" disabled={phase !== 'playing'} onClick={catchUp}><FastForward size={15}/></button>
      <button type="button" className="icon-btn" aria-label="仅听声音" title={audioOnly ? '恢复画面' : '仅听声音（不解码画面，流量不变）'} aria-pressed={audioOnly}
        onClick={() => setAudioOnly((v) => !v)}><Headphones size={15}/></button>
      <select aria-label="清晰度" value={qualities.some((q) => q.qn === current) ? current : ''} disabled={!qualities.length}
        onChange={(event) => { const next = Number(event.target.value); setQn(next); try { localStorage.setItem(QN_KEY, String(next)) } catch { /* optional */ } }}>
        {!qualities.some((q) => q.qn === current) && <option value="">{qualities.length ? '自动' : '清晰度'}</option>}
        {qualities.map((q) => <option key={q.qn} value={q.qn}>{q.name}</option>)}
      </select>
      {variant !== 'popout' && <button type="button" className="icon-btn" aria-label="小窗播放" title="小窗播放（置顶的独立小窗，这一栏暂停）"
        disabled={!live || popped} onClick={openPopout}><PictureInPicture2 size={15}/></button>}
      <button type="button" className="icon-btn" aria-label="全屏" title="全屏（双击画面也可以）" disabled={!showVideo}
        onClick={fullscreen}><Maximize size={15}/></button>
    </div>
    </div>
    {variant === 'column' && <div className="live-player-resize" role="separator" aria-orientation="horizontal" aria-label="调整画面高度" tabIndex={0}
      aria-valuemin={MIN_HEIGHT} aria-valuemax={MAX_HEIGHT} aria-valuenow={height} title="拖动调整画面高度，双击恢复默认"
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId)
        // Start from the drawn height: the stage may be smaller than the saved one in a narrow column.
        drag.current = { y: event.clientY, height: stage.current?.getBoundingClientRect().height ?? height }
      }}
      onPointerMove={(event) => { if (drag.current) resize(drag.current.height + event.clientY - drag.current.y, false) }}
      onPointerUp={() => { if (drag.current) { drag.current = undefined; resize(heightRef.current, true) } }}
      onPointerCancel={() => { drag.current = undefined }}
      onDoubleClick={() => resize(DEFAULT_HEIGHT, true)}
      onKeyDown={(event) => {
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
          event.preventDefault()
          resize(heightRef.current + (event.key === 'ArrowUp' ? -20 : 20), true)
        }
      }}/>}
  </div>
}

import { EXPIRED_STREAM_STATUS, NO_PICTURE_STATUS, canEnhancePlayer, type StreamQuality, type PlayerCommand, type PlayerVariant, type EnhancementMode, type EnhancementStrength, type PlayerUiState, type ShiftRate, streamUrl, shiftUrl, shiftListUrl, type VideoDecoders, type StreamCodecPreference } from '@shared/player'
import { sleepLevel } from '@shared/sleep'
import type { LiveStatus } from '@shared/types'
import type Mpegts from 'mpegts.js'
import type Hls from 'hls.js'
import type { HlsConfig } from 'hls.js'
import { useEffect, useRef, useState } from 'react'
import {
  AlignmentClock, bufferedSeekTime, calibratedDecision, createLatencyState, LATENCY_TICK_MS, effectiveTarget, holdAtStart, jumpLead, type LatencyState, type LatencyTargets, playbackBuffer,
  recordStall, segmentedTargets, START_BUFFER,
} from './latencyController'
import { errorMessage, toast } from './toasts'
import { canStartSmall, shiftTimeline, useShiftTape } from './recorder'
import { claimMediaKeys, followSystemPause, onMac } from './mediaKeys'
import { finishReopenedRecording, watchShift, type ShiftPosition } from './shiftPlayback'
import { atLiveEdge, livePlace, ShiftClock, SHIFT_MIN_MS } from '@shared/shift-scale'
import { STORAGE_KEYS } from '../../shared/storageKeys'
import { openingQuality } from './playerQuality'
import { awaitPlaybackStart } from './playbackStart'
import { playRound, ROUND_START_TIMEOUT_MS } from './roundPlayback'
import { probeAttempt, probeInstance, probeTick } from './playerProbe'
import { type FailureReason, onlineRetryDelay, planFailure, STABLE_PLAY_MS, starved, StreamRetries } from './streamRetry'
import { enhancementBarText, showsProcessed } from './enhancementPolicy'
import { type LatencyMode, playerLatency, useSharedPreference } from './playerPreferences'
import { acceptPlayerUi, resumeFromKey, startsInSmallTile } from './playerRegistry'

type Phase = 'loading' | 'playing' | 'paused' | 'offline' | 'error' | 'yielded' | 'popped'
type ShiftTarget = { tape: string; at: number }

const VOLUME_KEY = STORAGE_KEYS.playerVolume
const QN_KEY = STORAGE_KEYS.playerQuality
/**
 * mpegts.js keeps two to three minutes behind the playhead by default. Nothing here seeks backwards (catching up only
 * moves forwards), so that is memory held for nothing in every picture; hls.js is given 10 s above.
 */
const FLV_BACK_BUFFER = { autoCleanupMaxBackwardDuration: 30, autoCleanupMinBackwardDuration: 10 }
/** 回看: how much earlier than reckoned a place kept by a pause is taken to be (see `heldPlace`). */
const HOLD_EARLY_MS = 2000


function readVolume(roomId: number): number {
  try {
    const own = localStorage.getItem(`${VOLUME_KEY}.${roomId}`)
    const v = own === null ? JSON.parse(localStorage.getItem(VOLUME_KEY) ?? 'null')?.volume : Number(own)
    return typeof v === 'number' && v >= 0 && v <= 1 ? v : 0.6
  } catch { return 0.6 }
}

const destroyed = new WeakSet<Mpegts.Player>()
/** Defer out of the library's event stack; destroy already owns unload and detach. */
function teardown(player: Mpegts.Player): void {
  if (destroyed.has(player)) return
  destroyed.add(player)
  try { player.pause() } catch { /* attachment may not have completed */ }
  queueMicrotask(() => { try { player.destroy() } catch (error) { console.warn('[player] teardown failed', error) } })
}

let library: Promise<typeof Mpegts> | undefined
const loadLibrary = (): Promise<typeof Mpegts> => (library ??= import('mpegts.js').then((m) => m.default))

/**
 * hls.js plays the rooms that only offer HLS. The light build (no subtitles, alternate audio or DRM) reads fMP4 with
 * H.264, H.265 or AV1 and MPEG-TS with H.264. Its UMD file is the one that carries its own worker (a blob, like
 * mpegts.js's); the ES module build would demux on the page's thread. Loaded the first time an HLS room plays.
 */
let hlsLibrary: Promise<typeof Hls> | undefined
const loadHls = (): Promise<typeof Hls> => (hlsLibrary ??= import('hls.js/dist/hls.light.min.js').then((m) => m.default))
/**
 * hls.js's own catch-up stays off: the adaptive controller below keeps the delay, with targets widened to the segment
 * length (`segmentedTargets`). It starts where the proxy's playlist says (the newest segment that starts on a keyframe,
 * see hls-playlist.ts), or else two segments behind the live edge, and keeps only a few seconds behind the playhead.
 */
const HLS_FORWARD_SECONDS = 10
const HLS_CONFIG: Partial<HlsConfig> = { lowLatencyMode: false, liveDurationInfinity: true, liveSyncDurationCount: 2, maxLiveSyncPlaybackRate: 1,
  backBufferLength: 10, maxBufferLength: HLS_FORWARD_SECONDS }
const stoppedHls = new WeakSet<Hls>()
/** Stops loading at once; the rest is deferred out of hls.js's event stack, as for mpegts.js. */
function teardownHls(player: Hls): void {
  if (stoppedHls.has(player)) return
  stoppedHls.add(player)
  try { player.stopLoad() } catch { /* never started */ }
  queueMicrotask(() => { try { player.destroy() } catch (error) { console.warn('[player] teardown failed', error) } })
}

/**
 * Codecs beyond H.264 this computer decodes, asked once (they do not change while the app runs). The main process
 * picks an H.265 or AV1 stream only when it is told they work here: Chromium decodes H.265 only with a hardware decoder.
 */
let decoderSupport: VideoDecoders | undefined
export function videoDecoders(): VideoDecoders {
  if (decoderSupport) return decoderSupport
  try {
    decoderSupport = { hevc: MediaSource.isTypeSupported('video/mp4; codecs="hvc1.1.6.L120.90"'), av1: MediaSource.isTypeSupported('video/mp4; codecs="av01.0.08M.08"') }
  } catch { decoderSupport = { hevc: false, av1: false } }
  return decoderSupport
}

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
class RecordedMediaSource extends LiveMediaSource {
  constructor() {
    super()
    finishReopenedRecording(this)
  }
}
function attachLive(player: Mpegts.Player, el: HTMLVideoElement, source = LiveMediaSource): void {
  const original = window.MediaSource
  window.MediaSource = source
  try { player.attachMediaElement(el) } finally { window.MediaSource = original }
}

/**
 * How far behind the live edge the picture may run once warmed up. Smaller is closer to real time but stalls more on a
 * shaky network; the controller widens it at start-up and after stalls (see latencyController.ts).
 */
export type { LatencyMode }
export const LATENCY: Record<LatencyMode, LatencyTargets & { label: string }> = {
  low: { label: '低延迟', target: 0.4, sync: 0.8, chase: 2 },
  normal: { label: '标准', target: 1, sync: 1.8, chase: 4 },
  stable: { label: '稳定', target: 2.5, sync: 4, chase: 8 },
}
/** Troubleshooting switch: `localStorage['player.worker.v1'] = 'off'` plays on the main thread (read at each connect). */
const WORKER_KEY = 'player.worker.v1'
function workerEnabled(): boolean {
  try { return localStorage.getItem(WORKER_KEY) !== 'off' } catch { return true }
}

/**
 * The room's live picture, fetched through the main process (`kaleido-stream://`). Nothing is fetched until the user
 * opens it; offline rooms wait and start when the room goes live while it is still open. It lives in the main page,
 * inside the container the registry moves between surfaces (DomPlayers.tsx), and draws nothing but the picture: the
 * surface around it draws the stage and the controls.
 */
export function LivePlayer({ roomId, liveStatus, title, subtitle, variant = 'column', fullscreen = false, effect = 'clear', listening, requested, visible, fadeUntil, delayMs = 0 }: {
  delayMs?: number
  fadeUntil?: number
  listening: boolean
  requested: boolean
  visible: boolean
  fullscreen?: boolean
  /** `conceal`: under a modal, 超分 and 补帧 stop and give the graphics card back; the picture itself stays. */
  effect?: 'clear' | 'conceal'
  roomId: number
  liveStatus: LiveStatus | undefined
  /** Shown by the system media controls. */
  title?: string
  subtitle?: string
  /**
   * `column`: inside a room column, with a height handle. `focus`: fills focus mode's stage. `popout`: fills the
   * always-on-top picture window (no 小窗 button there).
   */
  variant?: PlayerVariant
}) {
  const video = useRef<HTMLVideoElement>(null)
  const [instance] = useState(probeInstance)
  const audio = useRef<HTMLAudioElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [videoSize, setVideoSize] = useState<PlayerUiState['videoSize']>()
  useEffect(() => {
    const el = video.current!
    const read = () => setVideoSize(old => {
      const next = el.videoWidth > 0 && el.videoHeight > 0 ? { width: el.videoWidth, height: el.videoHeight } : undefined
      return old?.width === next?.width && old?.height === next?.height ? old : next
    })
    for (const event of ['loadedmetadata', 'resize', 'emptied']) el.addEventListener(event, read)
    read()
    return () => { for (const event of ['loadedmetadata', 'resize', 'emptied']) el.removeEventListener(event, read) }
  }, [roomId])
  const [enhancementMode, setEnhancementMode] = useState<EnhancementMode>('off')
  const [enhancement, setEnhancement] = useState<NonNullable<PlayerUiState['enhancement']>>({ mode: 'off', status: 'off' })
  const [interpolating, setInterpolating] = useState(false)
  const [interpolation, setInterpolation] = useState<NonNullable<PlayerUiState['interpolation']>>({ on: false, status: 'off' })
  // Shared by every picture: chosen on one, every other one follows at once.
  const latency = useSharedPreference(playerLatency)
  const latencyRef = useRef(latency); latencyRef.current = latency
  const [buffer, setBuffer] = useState<{ ahead: number; target: number }>()
  const [phase, setPhase] = useState<Phase>(requested ? 'loading' : 'paused')
  const [message, setMessage] = useState<string>()
  const [qualities, setQualities] = useState<StreamQuality[]>([])
  /** Requested quality; the server may answer with a lower one (`current`), e.g. 原画 without login. */
  const [qn, setQn] = useState(() => openingQuality(roomId, variant === 'wall' && liveStatus === 1 && requested && !listening &&
    !fullscreen && startsInSmallTile(roomId) && canStartSmall(roomId)))
  const [current, setCurrent] = useState<number>()
  const [audioOnly, setAudioOnly] = useState(false)
  const [round, setRound] = useState(false)
  const [stream, setStream] = useState<PlayerUiState['stream']>()
  /** The stream at this quality is sound alone and the room offers nothing else with a picture (see `StreamInfo.soundOnly`). */
  const [soundOnly, setSoundOnly] = useState(false)
  /**
   * The attempt before this one was refused because its stream holds no picture (`NO_PICTURE_STATUS`), and this one
   * was started at once to get what stands in for it. A second refusal in a row is an ordinary failure.
   */
  const afterNoPicture = useRef(false)
  const liveHls = useRef<Hls>(undefined)
  const delayRef = useRef(0)
  delayRef.current = audioOnly || soundOnly ? 0 : delayMs / 1000
  // The whole offset lives in front of the playhead. Without the extra
  // room hls.js can stop fetching, and resetting leaves the picture behind.
  useEffect(() => {
    if (liveHls.current) liveHls.current.config.maxBufferLength = HLS_FORWARD_SECONDS + delayRef.current
  }, [delayMs, audioOnly, soundOnly])
  const hls = stream?.format === 'hls'
  /** Target segment length of the HLS stream playing, from its playlist. */
  const segment = useRef(0)
  /** HLS keeps a cushion of at least 1.5 segments; FLV uses the mode as it is. */
  const targetsFor = (mode: LatencyMode): LatencyTargets => hls ? segmentedTargets(LATENCY[mode], segment.current || 1) : LATENCY[mode]
  const targetsRef = useRef(targetsFor); targetsRef.current = targetsFor
  /** Round-play and HLS play sound-only through the audio element; FLV drops its video track in mpegts.js instead. */
  const soundElement = (): HTMLMediaElement | null => (round || hls) && audioOnly ? audio.current : video.current
  const [level, setLevel] = useState(() => readVolume(roomId))
  const volume = { volume: level, muted: !listening }
  const output = { ...volume, fadeUntil }
  const volumeRef = useRef(output); volumeRef.current = output
  const applyVolume = (media: HTMLMediaElement): void => {
    const current = volumeRef.current
    media.volume = sleepLevel(current.volume, current.fadeUntil, Date.now())
    media.muted = current.muted
  }
  /** The main-process policy also applies before this renderer has registered command listeners. */
  const [wanted, setWanted] = useState(requested)
  const [attempt, setAttempt] = useState(0)
  const [codec, setCodec] = useState<StreamCodecPreference>('auto')
  // Every position, including one kept while paused, belongs to a single broadcast.
  const tape = useShiftTape(roomId)
  const [shift, setShift] = useState<ShiftTarget>()
  const [shiftRate, setShiftRate] = useState<ShiftRate>(1)
  const shiftRef = useRef(shift); shiftRef.current = shift
  const shiftNow = useRef<number>(undefined)
  const [shiftSeen, setShiftSeen] = useState<ShiftPosition>()
  // Shown by the controls over the picture (PlayerChrome), in every window that shows the room.
  const [shiftNotice, setShiftNotice] = useState<string>()
  useEffect(() => {
    if (!shiftNotice) return
    const clear = setTimeout(() => setShiftNotice(undefined), 5000)
    return () => clearTimeout(clear)
  }, [shiftNotice])
  const lookBack = (target: ShiftTarget | undefined): void => {
    shiftRef.current = target
    shiftNow.current = undefined
    if (target) setShiftNotice(undefined)
    if (!target || target.tape !== shift?.tape) setShiftRate(1)
    setShiftSeen(undefined)
    setShift(target)
  }
  // Going offline while looking back must not tear the decoder down. A different tape invalidates even a pause.
  const expired = shift !== undefined && shift.tape !== tape
  const sourceStatus = shift ? undefined : liveStatus

  // The speed belongs to this room's replay, across pauses, seeks and file changes.
  // Never make it a dependency of the decoder: a change must not reopen the stream.
  useEffect(() => {
    const el = video.current
    if (!shift || !el || phase !== 'playing' || shiftRate === 1) return
    el.playbackRate = shiftRate
    return () => { el.playbackRate = 1 }
  }, [shift, phase, shiftRate])
  useEffect(() => {
    if (!shift || shiftRef.current !== shift || shiftRate === 1 || !shiftSeen?.moving ||
      liveStatus !== 1 || phase !== 'playing' || !wanted || !requested) return
    const timeline = shiftTimeline(roomId)
    if (timeline?.tape === shift.tape && atLiveEdge(timeline, shiftSeen.at, Date.now())) lookBack(undefined)
  }, [roomId, wanted, requested, liveStatus, phase, shift, shiftSeen, shiftRate])
  const nextAlternate = useRef<string>(undefined)
  const retries = useRef(new StreamRetries())
  /** Set by the connection in use: ends it as a failed stream, from the watch on the buffer further down. */
  const stalled = useRef<() => void>(undefined)
  const endedRound = useRef<{ id: number; duration: number; checks: number } | undefined>(undefined)
  const enhancementAllowed = canEnhancePlayer(variant, fullscreen)
  // Leaving focus or fullscreen switches it off, and it stays off until chosen again: a mode that came back by itself
  // would load a heavy model in the middle of the move into focus. Nothing is kept: the menu names the way and its
  // strength together, so there is no strength of one way to carry over to the other.
  const [enhancementStrength, setEnhancementStrength] = useState<EnhancementStrength>('medium')
  // 补帧 with 超分 behind it is one chain. When that chain cannot run (a display too slow for the frames in between,
  // say), 超分 is not lost with it: this holds the reason, 补帧 says it, and 超分 goes on by itself. Choosing 补帧
  // again, or any choice in the 超分 menu (off included, which leaves 补帧 to try alone), tries again.
  const [chainFailure, setChainFailure] = useState<string>()
  useEffect(() => { if (!enhancementAllowed) { setEnhancementMode('off'); setInterpolating(false); setChainFailure(undefined) } }, [enhancementAllowed])
  useEffect(() => {
    let disposed = false, stop: (() => void) | undefined
    // With 补帧 on, 超分 runs inside it, on the pictures it puts out: the effect below reports for both.
    if (interpolating && chainFailure === undefined && enhancementMode !== 'off' && enhancementAllowed && visible && effect === 'clear' && !audioOnly && phase === 'playing') return
    if (enhancementMode === 'off' || !enhancementAllowed || !visible || effect !== 'clear' || audioOnly || phase !== 'playing') {
      setEnhancement({ mode: enhancementMode, strength: enhancementStrength, status: 'off' }); return
    }
    const base = { mode: enhancementMode, strength: enhancementStrength }
    setEnhancement({ ...base, status: 'preparing' })
    void import('./videoEnhancement').then(({ enhanceVideo }) => {
      if (disposed || !video.current || !canvas.current) return
      stop = enhanceVideo(video.current, canvas.current, enhancementMode, enhancementStrength, {
        active: state => { if (!disposed) setEnhancement({ ...base, status: 'active', detail: state.detail,
          // A few words on the bar: what is being done. The cost and the sizes are the hover text.
          message: enhancementBarText(state.label, state.steppedDown) }) },
        failed: reason => { if (!disposed) setEnhancement({ ...base, status: 'unavailable', detail: `画面增强不可用，已回退原画（${reason}），可重选再试` }) },
        preparing: () => { if (!disposed) setEnhancement({ ...base, status: 'preparing' }) } })
    }).catch(() => { if (!disposed) setEnhancement({ ...base, status: 'unavailable', detail: '增强加载失败，已显示原画' }) })
    return () => { disposed = true; stop?.() }
  }, [enhancementMode, enhancementStrength, enhancementAllowed, visible, effect, audioOnly, phase, interpolating, chainFailure])
  // 补帧, like 超分, is off after leaving focus or fullscreen. With both chosen there is one chain on one canvas: first the
  // picture in between, then 超分 on every picture that goes on screen.
  useEffect(() => {
    let disposed = false, stop: (() => void) | undefined
    if (!interpolating || !enhancementAllowed || !visible || effect !== 'clear' || audioOnly || phase !== 'playing') { setInterpolation({ on: interpolating, status: 'off' }); return }
    if (chainFailure !== undefined) { setInterpolation({ on: true, status: 'unavailable', detail: chainFailure }); return }
    const both = enhancementMode === 'off' ? undefined : { mode: enhancementMode, strength: enhancementStrength }
    // Each control says its own part of the one chain: 补帧 the rates and the delay, 超分 what it does to each picture.
    const set = (status: 'preparing' | 'active' | 'unavailable', detail?: string, message?: string, enhancementMessage?: string, enhancementDetail?: string): void => {
      if (disposed) return
      setInterpolation({ on: true, status, detail, message })
      if (both) setEnhancement({ ...both, status, detail: status === 'active' ? enhancementDetail : detail, message: enhancementMessage })
    }
    set('preparing')
    void import('./frameInterpolation').then(({ interpolateVideo }) => {
      if (disposed || !video.current || !canvas.current) return
      stop = interpolateVideo(video.current, canvas.current, {
        active: state => set('active', state.detail, state.outputFps ? `${Math.round(state.outputFps)} 帧` : '已开启', state.enhancement && enhancementBarText(state.enhancement.label, state.enhancement.steppedDown), state.enhancement?.detail),
        failed: reason => {
          if (disposed) return
          // 超分 is handed back to run by itself; whether it then runs is for its own control to say (no graphics card at
          // all fails it too), so this says what was done, not that it is running.
          if (both) setChainFailure(`补帧不可用，超分改为单独运行（${reason}），可重选再试`)
          else set('unavailable', `补帧不可用，已回退原画（${reason}），可重选再试`)
        },
        preparing: () => set('preparing') }, both)
    }).catch(() => set('unavailable', '补帧加载失败，已显示原画'))
    return () => { disposed = true; stop?.() }
  }, [interpolating, enhancementMode, enhancementStrength, enhancementAllowed, visible, effect, audioOnly, phase, chainFailure])
  /**
   * The processed picture is there to show: by the same rule as the bar's 对比 (after a failed chain, 超分 by itself).
   * What is chosen counts at once; the reports catch up only after the effects above, a render later.
   */
  const processed = showsProcessed({ ...enhancement, mode: enhancementMode }, { ...interpolation, on: interpolating }) && enhancementAllowed && visible && effect === 'clear' && phase === 'playing' && !audioOnly
  // Held down on the bar: the original picture shows while the processing goes on behind it, so letting go is at once
  // and the two can be told apart. Switching off and on again loads the model anew, which is no comparison.
  const [comparing, setComparing] = useState(false)
  useEffect(() => {
    retries.current.reset(); setWanted(requested)
    if (!requested) setPhase('paused')
  }, [requested])
  useEffect(() => {
    for (const el of [video.current, audio.current]) if (el) applyVolume(el)
    if (!listening || !level || fadeUntil === undefined) return
    // No renders or IPC for the ramp. Do not touch muted here: the registry can have muted this room already.
    const fade = window.setInterval(() => {
      const now = Date.now()
      for (const el of [video.current, audio.current]) if (el) el.volume = sleepLevel(level, fadeUntil, now)
      if (now >= fadeUntil) window.clearInterval(fade)
    }, 200)
    return () => window.clearInterval(fade)
  }, [roomId, level, listening, fadeUntil])

  useEffect(() => {
    if (expired) { lookBack(undefined); setShiftNotice('原片段已不可用，已退出回看'); return }
    if (!wanted) return
    // 回看 goes on after the broadcast has ended: what was saved of it is still there to be seen to its end.
    if (!shift && sourceStatus !== 1 && sourceStatus !== 2) { retries.current.reset(); setPhase('offline'); return }
    let disposed = false
    let failed = false
    const startup = new AbortController()
    let player: Mpegts.Player | undefined
    let hlsPlayer: Hls | undefined
    let nativeCleanup: (() => void) | undefined
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    const owner = crypto.randomUUID()
    const avoidHost = nextAlternate.current
    nextAlternate.current = undefined
    const refusedBefore = afterNoPicture.current
    afterNoPicture.current = false
    let ownsLease = false
    let cancelFirstFrame: (() => void) | undefined
    let stableTimer: ReturnType<typeof setTimeout> | undefined
    let offOnline: (() => void) | undefined
    const retry = (): void => { if (!disposed) setAttempt((n) => n + 1) }
    const playing = (media: HTMLMediaElement): void => {
      if (disposed || failed) return
      // A source that starts and drops at once must not be retried every second for ever: the count only starts again
      // once the picture has stayed up.
      stableTimer = setTimeout(() => retries.current.reset(), STABLE_PLAY_MS)
      setPhase('playing')
      const picture = video.current
      if (audioOnly || media !== picture || !picture?.requestVideoFrameCallback) return
      const frame = picture.requestVideoFrameCallback(() => {
        if (!disposed && !failed) void window.api.player.signal(roomId, owner, 'first-frame').catch(() => {})
      })
      cancelFirstFrame = () => picture.cancelVideoFrameCallback(frame)
    }
    const stopPlayers = (): void => {
      if (player) teardown(player)
      if (liveHls.current === hlsPlayer) liveHls.current = undefined
      if (hlsPlayer) teardownHls(hlsPlayer)
      player = undefined; hlsPlayer = undefined
    }
    const offLease = window.api.player.onChanged(next => {
      // Broadcasts and invoke replies use different queues. Ignore older owners until our own grant arrives.
      if (next.includes(owner)) { ownsLease = true; return }
      if (ownsLease && !disposed) {
        disposed = true; startup.abort(); clearTimeout(retryTimer); clearTimeout(stableTimer); offOnline?.(); cancelFirstFrame?.(); stopPlayers()
        // Once only: the effect's own cleanup comes after this.
        nativeCleanup?.(); nativeCleanup = undefined
        setWanted(false); setPhase('yielded')
      }
    })
    setPhase('loading'); setMessage(undefined)
    // 回看: where the picture was seen before this connection says nothing of where it is on this one.
    if (shift !== undefined) setShiftSeen(undefined)
    const fail = (text: string, reason: FailureReason = 'media'): void => {
      if (disposed || failed) return
      failed = true
      if (reason === 'media') void window.api.player.signal(roomId, owner, 'media-error').catch(() => {})
      const plan = planFailure(retries.current, text, reason, codec)
      if (plan.kind === 'codec') { setMessage(plan.message); setCodec('auto'); return }
      clearTimeout(stableTimer)
      // Keep the connection label stable when a fresh URL is requested immediately.
      if (plan.wait === 0) { retry(); return }
      setMessage(plan.message)
      setPhase(plan.phase)
      if (plan.wait !== undefined) retryTimer = setTimeout(retry, plan.wait)
      if (plan.online === 'none') return
      // The quick tries are spent, so this was more than a hiccup. When the network returns, do not wait out the timer;
      // with every try spent, start a new round of them.
      const online = (): void => {
        clearTimeout(retryTimer)
        if (plan.online === 'restart') retries.current.reset()
        retryTimer = setTimeout(retry, onlineRetryDelay())
      }
      window.addEventListener('online', online, { once: true })
      offOnline = () => window.removeEventListener('online', online)
    }
    stalled.current = () => { stopPlayers(); fail('直播流中断') }
    probeAttempt(roomId, owner, instance)
    void (async () => {
      try {
        await window.api.player.claim(owner, roomId)
        if (disposed) { await window.api.player.release(owner); return }
        if (shift !== undefined) {
          const active = () => !disposed && !failed && shiftRef.current === shift
          const broken = (): void => {
            if (!active()) return
            failed = true
            stopPlayers()
            lookBack(undefined)
            setShiftNotice('录像读取失败，已退出回看')
          }
          const held = shiftNow.current ?? shift.at
          const timeline = shiftTimeline(roomId)
          const first = timeline?.temporary && timeline.tape === shift.tape ? timeline.pieces[0]?.from : undefined
          const asked = first !== undefined ? Math.max(first, held) : held
          if (asked > held) setShiftNotice('原位置已过期，从缓存开头继续')
          let startMs: number, segmented: boolean
          try {
            const start = await window.api.player.shift(roomId, owner, asked, shift.tape)
            startMs = start.startMs
            segmented = start.hls === true
          } catch { broken(); return }
          if (!active()) return
          const el = video.current!
          let sent = false
          const playRecording = async (play: () => void | Promise<void>): Promise<void> => {
            try { await awaitPlaybackStart(play, startup.signal) } catch { broken(); return }
            if (!active()) return
            playing(el)
            nativeCleanup = watchShift(el, startMs, asked, {
              sent: () => sent,
              tick: () => probeTick(roomId),
              position: position => { if (active()) { shiftNow.current = position.at; setShiftSeen(position) } },
              drained: () => {
                if (!active()) return
                // The file list may have grown. The recorder knows exactly which files this decoder was sent.
                void window.api.player.shiftNext(roomId, owner, shift.tape, startMs).then(next => {
                  if (!active()) return
                  if (next !== undefined && next <= startMs) { broken(); return }
                  retries.current.reset()
                  lookBack(next === undefined ? undefined : { tape: shift.tape, at: next })
                }).catch(broken)
              },
              stalled: () => {
                if (!active()) return
                if (retries.current.retryOnce()) retry()
                else broken()
              },
            })
          }
          if (segmented) {
            // Saved from an HLS stream: its own segments, listed again from that place, for the player that plays HLS.
            // It starts on the segment the list begins with (one that starts on a keyframe); the watch further down
            // then moves the picture to the place asked for, as it does for FLV.
            const Hls = await loadHls()
            if (disposed) return
            if (!Hls.isSupported()) { broken(); return }
            const instance = new Hls({ ...HLS_CONFIG, enableWorker: workerEnabled(), startPosition: 0 })
            hlsPlayer = instance
            instance.on(Hls.Events.ERROR, (_event, data) => {
              if (!data.fatal) { console.debug('[player] hls', data.details, data.error?.message ?? ''); return }
              console.warn('[player] hls stopped', data.details, data.error?.message ?? '')
              if (hlsPlayer !== instance) return
              teardownHls(instance)
              hlsPlayer = undefined
              broken()
            })
            // The list has ended and all of it is in the player: as `LOADING_COMPLETE` below.
            instance.on(Hls.Events.BUFFER_EOS, () => { sent = true })
            const attached = new Promise<void>(resolve => instance.once(Hls.Events.MEDIA_ATTACHED, () => resolve()))
            applyVolume(el)
            instance.loadSource(shiftListUrl(roomId, startMs, Date.now(), owner, shift.tape))
            instance.attachMedia(el)
            await playRecording(() => attached.then(() => el.play()))
            return
          }
          const mpegts = await loadLibrary()
          if (disposed) return
          player = mpegts.createPlayer({ type: 'flv', isLive: true, url: shiftUrl(roomId, startMs, Date.now(), owner, shift.tape), hasAudio: true, hasVideo: !audioOnly },
            { enableWorker: workerEnabled(), enableWorkerForMSE: false, enableStashBuffer: false, lazyLoad: false, autoCleanupSourceBuffer: true, ...FLV_BACK_BUFFER, liveSync: false, liveBufferLatencyChasing: false })
          player.on(mpegts.Events.ERROR, broken)
          // All of it has been sent (it is not being added to any more), but the last of it is still ahead of the
          // picture: the watch further down puts the live picture back once that has been played.
          player.on(mpegts.Events.LOADING_COMPLETE, () => { sent = true })
          applyVolume(el)
          attachLive(player, el, RecordedMediaSource)
          player.load()
          await playRecording(() => player!.play())
          return
        }
        const info = await window.api.player.info(roomId, qn, videoDecoders(), { owner, codec, avoidHost, audioOnly })
        if (disposed) return
        if (info === 'empty-live') {
          setCurrent(undefined); setStream(undefined); setRound(false); setSoundOnly(false)
          fail('暂未收到直播流', info)
          return
        }
        // Offline, a stream this computer cannot decode, or a room closed to viewers: said, not retried. A codec
        // picked by hand goes back to 自动 first (`fail`), as after any failed start.
        if ('stop' in info) {
          if (codec !== 'auto') { fail(info.message); return }
          setPhase(info.stop === 'offline' ? 'offline' : 'error'); setMessage(info.message)
          return
        }
        setQualities(info.qualities)
        setCurrent(info.qn)
        setRound(info.format === 'mp4')
        setStream(info.format === 'mp4' ? { format: 'mp4' } : { format: info.format, codec: info.codec })
        setSoundOnly(info.soundOnly === true)
        const el = video.current!
        applyVolume(el)
        if (info.format === 'mp4' && info.round) {
          const prior = endedRound.current
          if (prior && prior.id === info.round.id && info.round.position >= prior.duration - 1) {
            setMessage('轮播正在切换视频')
            const wait = [1000, 3000, 10000, 30000][Math.min(prior.checks++, 3)]
            retryTimer = setTimeout(() => { if (!disposed) setAttempt(n => n + 1) }, wait)
            return
          }
          endedRound.current = undefined
          const media = audioOnly ? audio.current! : el
          applyVolume(media)
          const ended = () => {
            if (disposed) return
            if (info.round?.id !== undefined) endedRound.current = { id: info.round.id, duration: media.duration, checks: 1 }
            setPhase('loading'); setMessage('轮播正在切换视频')
            retryTimer = setTimeout(() => { if (!disposed) setAttempt(n => n + 1) }, 1000)
          }
          const error = () => fail('轮播视频中断')
          media.addEventListener('ended', ended); media.addEventListener('error', error)
          nativeCleanup = () => { media.removeEventListener('ended', ended); media.removeEventListener('error', error); media.pause(); media.removeAttribute('src'); media.removeAttribute('crossorigin'); media.load() }
          await awaitPlaybackStart(() => playRound(media, streamUrl(roomId, qn, Date.now(), owner), info.round!, startup.signal, media === el), startup.signal, ROUND_START_TIMEOUT_MS)
          playing(media)
          return
        }
        endedRound.current = undefined
        if (info.format === 'hls') {
          const Hls = await loadHls()
          if (disposed) return
          if (!Hls.isSupported()) { setPhase('error'); setMessage('当前系统不支持直播播放（缺少 MSE）'); return }
          const media = audioOnly ? audio.current! : el
          applyVolume(media)
          const instance = new Hls({ ...HLS_CONFIG, enableWorker: workerEnabled(), maxBufferLength: HLS_FORWARD_SECONDS + delayRef.current })
          liveHls.current = instance
          hlsPlayer = instance
          instance.on(Hls.Events.LEVEL_LOADED, (_event, data) => { segment.current = data.details.targetduration })
          instance.on(Hls.Events.ERROR, (_event, data) => {
            // hls.js recovers from most errors itself (a stalled buffer, a segment loaded again); only fatal ones end the stream.
            if (!data.fatal) { console.debug('[player] hls', data.details, data.error?.message ?? ''); return }
            console.warn('[player] hls stopped', data.details, data.error?.message ?? '')
            if (hlsPlayer !== instance) return
            liveHls.current = undefined
            teardownHls(instance)
            hlsPlayer = undefined
            fail(data.type === Hls.ErrorTypes.NETWORK_ERROR ? '直播流中断' : `播放出错（${data.details}）`)
          })
          const attached = new Promise<void>(resolve => instance.once(Hls.Events.MEDIA_ATTACHED, () => resolve()))
          instance.loadSource(streamUrl(roomId, qn, `${Date.now()}`, owner))
          instance.attachMedia(media)
          await awaitPlaybackStart(() => attached.then(() => media.play()), startup.signal)
          playing(media)
          return
        }
        const mpegts = await loadLibrary()
        if (disposed) return
        if (!mpegts.getFeatureList().mseLivePlayback) { setPhase('error'); setMessage('当前系统不支持直播播放（缺少 MSE）'); return }
        const useWorker = workerEnabled()
        player = mpegts.createPlayer(
          { type: 'flv', isLive: true, url: streamUrl(roomId, qn, `${Date.now()}`, owner), hasAudio: true, hasVideo: !audioOnly && !info.soundOnly },
          // Demuxing runs in a worker; keeping MSE here orders its shutdown with video detach. MSE in the worker too was
          // tried for pictures in the page (2026-11-27): no clear gain, and the worker then logs errors on every shutdown.
          { enableWorker: useWorker, enableWorkerForMSE: false, enableStashBuffer: false, lazyLoad: false, autoCleanupSourceBuffer: true, ...FLV_BACK_BUFFER,
            // Catching up is done by the adaptive controller below (warm-up cushion, stall-aware target), not mpegts.js.
            liveSync: false, liveBufferLatencyChasing: false })
        player.on(mpegts.Events.ERROR, (type: string, detail: string, more?: { code?: number }) => {
          if (player) teardown(player)
          player = undefined
          if (type === mpegts.ErrorTypes.NETWORK_ERROR && more?.code === EXPIRED_STREAM_STATUS) {
            fail('播放地址已过期', 'expired')
            return
          }
          // The stream holds sound alone (the main process looked): asking again at once gets the same quality over HLS,
          // or the word to play the sound. Not a failed connection, so nothing is counted and nothing is said.
          const noPicture = type === mpegts.ErrorTypes.NETWORK_ERROR && more?.code === NO_PICTURE_STATUS
          if (noPicture && !refusedBefore && !disposed && !failed) {
            failed = true
            afterNoPicture.current = true
            retry()
            return
          }
          fail(noPicture ? '当前直播流仅有声音，没有画面' : type === mpegts.ErrorTypes.NETWORK_ERROR ? '直播流中断' : `播放出错（${detail}）`)
        })
        applyVolume(el)
        attachLive(player, el)
        player.load()
        await awaitPlaybackStart(() => player!.play(), startup.signal)
        playing(el)
      } catch (err) {
        startup.abort()
        nativeCleanup?.(); nativeCleanup = undefined
        stopPlayers()
        // Offline rooms and unplayable streams come back from `info` as a `StreamStop`; every error here is retried.
        fail(errorMessage(err))
      }
    })()
    return () => {
      disposed = true
      startup.abort()
      clearTimeout(retryTimer)
      clearTimeout(stableTimer)
      offOnline?.()
      stalled.current = undefined
      cancelFirstFrame?.()
      stopPlayers()
      nativeCleanup?.()
      offLease()
      void window.api.player.release(owner).catch(() => {})
    }
  }, [roomId, wanted, sourceStatus, expired, qn, audioOnly, attempt, codec, shift])

  /**
   * 回看: where the live picture is on the room's recording, when that is being added to: a pause asked for by hand
   * keeps this place, and playing again goes on from it. The two connections are not the same distance behind the
   * broadcast, so the place is taken a little early rather than late: a second or two seen twice, none missed.
   */
  const heldPlace = (): ShiftTarget | undefined => {
    const timeline = shiftTimeline(roomId)
    if (!timeline?.growing || timeline.over || phase !== 'playing' || round || audioOnly) return undefined
    const view = new ShiftClock().view(timeline, Date.now()), place = livePlace(view, buffer?.ahead) - HOLD_EARLY_MS
    return view.length - view.start >= SHIFT_MIN_MS && place > view.start ? { at: place, tape: timeline.tape } : undefined
  }

  const start = (): void => { retries.current.reset(); setWanted(true); setAttempt((n) => n + 1) }
  const controller = useRef<LatencyState>(undefined)
  const calibrating = useRef<AlignmentClock>(undefined)
  /** A seek of our own can briefly report `waiting`; that is not a network stall. */
  const jumpedAt = useRef(0)
  /** Paused by the start-up hold, not by the user. */
  const holding = useRef(false)
  const [aligning, setAligning] = useState(false)
  const [starting, setStarting] = useState(false)
  const catchUp = (): void => {
    if (shift !== undefined) { lookBack(undefined); return }
    if (round) { start(); return }
    const el = soundElement()
    if (!el?.buffered.length) return
    const targets = targetsFor(latency)
    const keep = delayRef.current + jumpLead(targets, controller.current ? effectiveTarget(controller.current, targets, Date.now()) : targets.target)
    const seek = bufferedSeekTime(el.buffered, el.currentTime, keep, true)
    if (seek !== undefined) {
      jumpedAt.current = Date.now()
      calibrating.current?.cancel()
      el.currentTime = seek
    }
  }
  const catchUpRef = useRef(catchUp)
  catchUpRef.current = catchUp

  // Adaptive latency: every 250 ms adjust the playback rate or jump (see latencyController.ts); stalls raise the
  // target for a while. The buffered lead and the target in effect are shown in the bar.
  useEffect(() => {
    const el = hls && audioOnly ? audio.current : video.current
    if (phase !== 'playing' || !el || round || shift !== undefined) { setBuffer(undefined); return }
    const state = createLatencyState(Date.now())
    controller.current = state
    const onWaiting = (): void => { if (Date.now() - jumpedAt.current > 1000) recordStall(state, Date.now()) }
    el.addEventListener('waiting', onWaiting)
    const alignment = new AlignmentClock()
    calibrating.current = alignment
    let release: ReturnType<typeof setTimeout> | undefined
    const resume = (): void => {
      if (release !== undefined) clearTimeout(release)
      release = undefined
      holding.current = false
      setAligning(false)
      setStarting(false)
      void el.play().catch(() => {
        if (controller.current === state && el.paused && !holding.current && phaseNow.current === 'playing') stalled.current?.()
      })
    }
    let ticks = 0, bufferedEnd = -1, newDataAt = Date.now()
    // The bar shows one decimal. Reporting only a changed figure spares an IPC round and a control bar render twice a second.
    const report = (ahead: number, target: number): void => setBuffer(old => {
      const next = { ahead: Math.round(ahead * 10) / 10, target: Math.round(target * 10) / 10 }
      return old && old.ahead === next.ahead && old.target === next.target ? old : next
    })
    const timer = setInterval(() => {
      probeTick(roomId)
      const ranges = el.buffered
      const { continuous, lead } = playbackBuffer(ranges, el.currentTime)
      const now = Date.now()
      // A sender that goes quiet without closing raises no error anywhere; the frozen picture is reconnected from here.
      const end = ranges.length ? ranges.end(ranges.length - 1) : 0
      if (end !== bufferedEnd) { bufferedEnd = end; newDataAt = now }
      else if (starved(now - newDataAt, lead, holding.current || !el.paused)) { stalled.current?.(); return }
      // Start-up hold (see latencyController.ts): pause until a small cushion exists, then play.
      if (holdAtStart(state, continuous, now)) {
        if (!el.paused) { holding.current = true; setStarting(true); el.pause() }
        if (++ticks % 2 === 0) report(lead, START_BUFFER)
        return
      }
      const targets = targetsRef.current(latencyRef.current)
      if (release !== undefined && alignment.offset === delayRef.current) {
        if (++ticks % 2 === 0) report(lead, effectiveTarget(state, targets, now) + alignment.offset)
        return
      }
      if (holding.current) resume()
      if (el.paused || !ranges.length || el.seeking) return
      const move = alignment.move(delayRef.current, ranges, el.currentTime, performance.now(), targets.target)
      if (move) {
        if (++ticks % 2 === 0) report(lead, effectiveTarget(state, targets, now) + alignment.offset)
        if ('waitMs' in move) {
          holding.current = true
          setAligning(true)
          el.pause()
          release = setTimeout(resume, move.waitMs)
        } else if ('seek' in move) {
          jumpedAt.current = now
          el.currentTime = move.seek
        } else if (el.playbackRate !== move.rate) el.playbackRate = move.rate
        return
      }
      let decision = calibratedDecision(state, targets, continuous, now, lead, alignment.offset)
      if (decision.jumpTo !== undefined) {
        const seek = bufferedSeekTime(ranges, el.currentTime, decision.jumpTo)
        if (seek === undefined) decision = calibratedDecision(state, targets, continuous, now, 0, alignment.offset)
        else {
          jumpedAt.current = now
          el.currentTime = seek
        }
      }
      if (el.playbackRate !== decision.rate) el.playbackRate = decision.rate
      if (++ticks % 2 === 0) report(lead, decision.target)
    }, LATENCY_TICK_MS)
    return () => {
      clearInterval(timer)
      clearTimeout(release)
      setAligning(false)
      el.removeEventListener('waiting', onWaiting)
      el.playbackRate = 1
      holding.current = false
      setStarting(false)
      controller.current = undefined
      calibrating.current = undefined
    }
  }, [phase, round, hls, audioOnly, shift !== undefined])

  // The system media controls (media keys) get 回到最新 as "next track"; there is nothing to seek. 暂停 and 播放 go the way
  // of the bar's buttons, through the main process: the stream stops, and the sound comes back with the picture.
  // Resuming after a pause (the stream kept arriving) jumps back to the live edge instead of playing stale video.
  const mediaKeys = useRef<ReturnType<typeof claimMediaKeys>>(undefined)
  const phaseNow = useRef(phase); phaseNow.current = phase
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  /** How many times the room has started playing, by any way: the 播放 key brings back only a pause nothing came after. */
  const plays = useRef(0)
  useEffect(() => { if (phase === 'playing') plays.current++ }, [phase])
  const audible = listening && level > 0
  // macOS can pause the element directly on output changes, even without a MediaSession action.
  // Resume that same decoder only while this is still a requested live stream.
  useEffect(() => {
    const el = soundElement()
    if (!onMac() || !el || round || !wanted || !requested || phase !== 'playing') return
    let timer: ReturnType<typeof setTimeout> | undefined, stopped = false
    let since = 0, attempts = 0
    const resume = (retry: boolean) => {
      if (stopped || !mounted.current || !el.paused || !el.isConnected || el.ended || el.error || holding.current ||
          phaseNow.current !== 'playing' || shiftRef.current !== undefined || followSystemPause()) return
      void el.play().catch(() => {
        if (!stopped && retry) timer = setTimeout(() => resume(false), 500)
      })
    }
    const recover = () => {
      if (holding.current || shiftRef.current !== undefined || followSystemPause()) return
      // Several changes can arrive together. Allow a second interruption without retrying forever.
      const now = Date.now()
      if (now - since > 3000) { since = now; attempts = 0 }
      if (attempts >= 3) return
      clearTimeout(timer)
      timer = setTimeout(() => { attempts++; resume(true) }, 100)
    }
    el.addEventListener('pause', recover)
    return () => { stopped = true; clearTimeout(timer); el.removeEventListener('pause', recover) }
  }, [phase, wanted, requested, round, hls, audioOnly, roomId])
  useEffect(() => {
    const el = soundElement()
    if (phase !== 'playing' || !audible || !el || !('mediaSession' in navigator)) return
    const keys = claimMediaKeys(navigator.mediaSession, {
      next: () => catchUpRef.current(),
      pause: () => {
        // The pause action carries no source. Keep the handler installed to suppress the browser default.
        if (!round && shiftRef.current === undefined && !followSystemPause()) return
        const since = plays.current
        void window.api.player.command({ roomId, action: 'pause' }).catch(err => toast(errorMessage(err)))
        // Played again (even paused once more since) or closed some other way in between: the key brings nothing back.
        const held = (): boolean => mounted.current && phaseNow.current === 'paused' && plays.current === since
        return () => { void resumeFromKey(roomId, held).catch(err => toast(errorMessage(err))) }
      },
    })
    mediaKeys.current = keys
    let pausedAt = 0
    const onPause = (): void => { if (!holding.current) pausedAt = Date.now() }
    // Not while looking back: there the picture goes on from where it was paused.
    const onPlay = (): void => { if (pausedAt && Date.now() - pausedAt > 1000 && shiftRef.current === undefined) catchUpRef.current(); pausedAt = 0 }
    el.addEventListener('pause', onPause)
    el.addEventListener('play', onPlay)
    return () => {
      el.removeEventListener('pause', onPause)
      el.removeEventListener('play', onPlay)
      keys.release()
      mediaKeys.current = undefined
    }
  }, [phase, audible, roomId, round, hls, audioOnly])
  useEffect(() => {
    // Changing a room's title should not move its controls in front of the room selected after it.
    const keys = mediaKeys.current
    if (!keys) return
    try { keys.update(new MediaMetadata({ title: title || `直播间 ${roomId}`, artist: subtitle ?? '' })) } catch { keys.update(null) }
  }, [phase, audible, roomId, title, subtitle, round, hls, audioOnly])
  const commands = useRef<(command: PlayerCommand) => void>(() => {})
  commands.current = command => {
    if (command.roomId !== roomId) return
    switch (command.action) {
      case 'play': start(); break
      case 'wake-replay': {
        const el = video.current
        if (!wanted || !requested || phase !== 'playing' || shift?.tape !== command.tape ||
            shiftRef.current !== shift || !el?.paused || el.ended || el.error || !el.isConnected) break
        // Keep the existing decoder, speed and buffered samples. Only if it
        // refuses playback reopen the same tape at the last shown frame.
        const at = shiftSeen ? shiftSeen.startMs + el.currentTime * 1000 : shiftNow.current ?? shift.at
        void el.play().catch(() => {
          if (mounted.current && phaseNow.current === 'playing' && shiftRef.current === shift && el.paused && !el.ended) {
            lookBack({ tape: shift.tape, at })
          }
        })
        break
      }
      case 'pause': {
        nextAlternate.current = undefined
        const place = shift ? { tape: shift.tape, at: shiftSeen && video.current
          ? shiftSeen.startMs + video.current.currentTime * 1000 : shiftNow.current ?? shift.at } : heldPlace()
        if (place) lookBack(place)
        setWanted(false); setPhase('paused'); break
      }
      // Saved only when the user changes it: a player left open must not write its old level over an imported one.
      case 'volume':
        setLevel(command.value)
        try { localStorage.setItem(`${VOLUME_KEY}.${roomId}`, String(command.value)) } catch { /* optional */ }
        break
      case 'audio': setAudioOnly(v => !v); break
      case 'catchup': catchUp(); break
      case 'refresh': if (wanted) { retries.current.reset(); setAttempt(n => n + 1) }; break
      case 'latency': playerLatency.write(command.value); break
      case 'quality':
        if (command.value !== qn) setCodec('auto')
        setQn(command.value); localStorage.setItem(`${QN_KEY}.${roomId}`, String(command.value)); break
      case 'switch-line':
        if (command.host && wanted && !audioOnly && !round) {
          nextAlternate.current = command.host
          retries.current.reset()
          setAttempt(n => n + 1)
        }
        break
      case 'codec':
        if (wanted && !audioOnly && !round) {
          retries.current.reset()
          setCodec(command.value)
        }
        break
      case 'enhancement':
        if (command.value === 'off' || (enhancementAllowed && visible)) {
          setEnhancementMode(command.value); if (command.value !== 'off') setEnhancementStrength(command.strength ?? 'medium'); setChainFailure(undefined)
        }
        break
      case 'interpolation':
        if (!command.value || (enhancementAllowed && visible)) { setInterpolating(command.value); setChainFailure(undefined) }
        break
      case 'compare': setComparing(command.value); break
      case 'shift-rate': {
        if (!shift || command.tape !== shift.tape || command.value === shiftRate) break
        // Anchor the new slope at the shown frame, not the previous once-a-second report.
        const el = video.current
        if (phase === 'playing' && el && shiftSeen) {
          shiftNow.current = shiftSeen.startMs + el.currentTime * 1000
          setShiftSeen({ ...shiftSeen, at: shiftNow.current, when: Date.now(), moving: shiftSeen.moving && !el.paused && !el.seeking })
        }
        setShiftRate(command.value)
        break
      }
      case 'shift':
        if (command.value === null) { if (shift && command.tape === shift.tape) lookBack(undefined) }
        // The same place asked for again is still a place to go to: the picture has moved on from it since.
        else if (!round && command.tape && command.tape === tape) { retries.current.reset(); lookBack({ tape: command.tape, at: command.value }) }
        break
    }
  }
  useEffect(() => window.api.player.onCommand(command => commands.current(command)), [])
  // 回看, as the bar is told: where the picture was last seen while it plays; otherwise the place it is paused at or on
  // its way to.
  const shiftReport = (asked: ShiftTarget): NonNullable<PlayerUiState['shift']> => phase === 'playing' && shiftSeen ? { ...shiftSeen, tape: asked.tape, rate: shiftRate }
    : { tape: asked.tape, rate: shiftRate, at: shiftNow.current ?? asked.at, when: Date.now(), moving: false, ...(wanted && phase !== 'paused' ? { jump: true } : {}) }
  useEffect(() => {
    const state: PlayerUiState = { roomId, phase, message, qualities, current, requestedQuality: qn, audioOnly, soundOnly: soundOnly && !audioOnly, volume, latency, buffer, starting, aligning, round, stream, enhancement, interpolation, comparing: processed && comparing, videoSize,
      ...(shift !== undefined ? { shift: shiftReport(shift) } : {}), shiftNotice }
    // The controls are in this page too: they are told here, at once, and the main process passes the state on only to
    // the other windows.
    acceptPlayerUi(state)
    void window.api.player.reportUi(state).catch(() => {})
  }, [roomId, phase, message, qualities, current, qn, audioOnly, soundOnly, level, listening, latency, buffer, starting, aligning, round, stream, enhancement, interpolation, processed, comparing, videoSize, shift, shiftSeen, shiftRate, shiftNotice])
  // Nothing to compare with once the processed picture is gone: the next one starts on itself, not on the original.
  useEffect(() => { if (!processed) setComparing(false) }, [processed])
  const enhanced = processed && !comparing
  // Names of its own: the surface around it draws the `live-player` stage and its controls.
  return <div className={`live-source variant-${variant} phase-${phase}${audioOnly ? ' audio-only' : ''}`} data-room-id={roomId}>
    <div className="live-source-stage"><video ref={video} playsInline style={{visibility: phase === 'playing' && !audioOnly && !enhanced ? 'visible' : 'hidden'}}/>
      <canvas ref={canvas} className="enhanced-video" aria-hidden style={{ visibility: enhanced ? 'visible' : 'hidden' }}/><audio ref={audio} hidden/></div>
  </div>
}

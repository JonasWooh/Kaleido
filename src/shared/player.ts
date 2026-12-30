import type { LiveStatus } from './types'

/** Custom scheme served by the main process; the renderer never sees the signed CDN address. */
export const STREAM_SCHEME = 'kaleido-stream'
export const streamUrl = (roomId: number, qn: number, nonce: number | string, owner = ''): string => `${STREAM_SCHEME}://live/${roomId}?qn=${qn}&n=${nonce}&owner=${encodeURIComponent(owner)}`

/**
 * 回看 (prototype): the room's recording from `at` (milliseconds on the recording's clock) on, read from its files by
 * the main process. `at` is the keyframe `player.shift` answered with, so the picture starts exactly there.
 */
export const shiftUrl = (roomId: number, at: number, nonce: number | string, owner: string, tape: string): string => `${STREAM_SCHEME}://shift/${roomId}?t=${at}&n=${nonce}&owner=${encodeURIComponent(owner)}&tape=${encodeURIComponent(tape)}`
/**
 * The same of a recording saved from an HLS stream (`player.shift` says which it is): a playlist of its files' segments
 * that begins at `at`. `since`: when the player began, by the clock; the list moves on from there with time.
 */
export const shiftListUrl = (roomId: number, at: number, since: number, owner: string, tape: string): string => `${STREAM_SCHEME}://shift/${roomId}/list.m3u8?t=${at}&since=${Math.round(since)}&owner=${encodeURIComponent(owner)}&tape=${encodeURIComponent(tape)}`
/** How close to the end of what is recorded a place asked for counts as the live picture, in milliseconds. */
export const SHIFT_LIVE_MS = 5000
export const SHIFT_RATES = [1, 1.25, 1.5] as const
export type ShiftRate = typeof SHIFT_RATES[number]

/** Bilibili's 原画 (best available). The server answers with the best quality the account may use. */
export const DEFAULT_QN = 10000

export interface StreamQuality { qn: number; name: string }
export type PlayerVariant = 'column' | 'focus' | 'wall' | 'popout' | 'overlay'
export type EnhancementMode = 'off' | 'clarity' | 'anime'
/** 轻量增强: how hard it sharpens. 动漫超分: which restore network runs (the stronger, the heavier). */
export type EnhancementStrength = 'low' | 'medium' | 'high'
export const ENHANCEMENT_MODES: readonly EnhancementMode[] = ['off', 'clarity', 'anime']
export const ENHANCEMENT_STRENGTHS: readonly EnhancementStrength[] = ['low', 'medium', 'high']
/** Keep enhancement off ordinary multi-column pictures; one column's fullscreen picture may opt in. */
export const canEnhancePlayer = (variant: PlayerVariant, fullscreen = false): boolean => variant === 'focus' || (variant === 'column' && fullscreen)
export type PlaybackMode = 'single' | 'multi-single' | 'multi-mix'
/** What a new install plays with. A saved choice always wins. */
export const DEFAULT_PLAYBACK_MODE: PlaybackMode = 'multi-mix'
export const PLAYBACK_MODES: { value: PlaybackMode; label: string; detail: string }[] = [
  { value: 'single', label: '单画面', detail: '省资源' },
  { value: 'multi-single', label: '多画面 · 单声音', detail: '同一时间只听一个' },
  { value: 'multi-mix', label: '多画面 · 多声音', detail: '默认 · 各房间独立收听' },
]
export const validPlaybackMode = (value: unknown): value is PlaybackMode => PLAYBACK_MODES.some(mode => mode.value === value)
export const DEFAULT_PLAYING_LIMIT = 3
export const validPlaybackLimit = (value: unknown): value is number | null => value === null || (Number.isSafeInteger(value) && Number(value) > 0)
/** Manual, session-only delay in addition to the shared live latency mode. */
export const ALIGN_STEP_MS = 100
export const MAX_ALIGNMENT_MS = 10_000
export interface PlaybackState {
  /** Local video is outside room admission. Only the current element may regain sound. */
  recording?: { id: string; status: 'sound' | 'quiet' | 'held' | 'stop' }
  referenceRoom?: number
  sleep?: import('./sleep').SleepTimer
  /** Rooms open when the timer stopped all pictures. Their places do not automatically refill on the wall. */
  sleepPaused?: number[]
  canRestoreSound?: boolean
  soloRoom?: number
  mode: PlaybackMode
  limit: number | null
  rooms: { roomId: number; title: string; playing: boolean; listening: boolean; replaying?: boolean; canAlign?: boolean; delayMs?: number }[]
  revision: number
}
/**
 * The surface that shows a room, as the main page tells the main process (playerRegistry.ts). `bounds` is a token
 * size: wider and taller than one pixel means laid out.
 */
export interface PlayerSurfaceSpec {
  id: string
  roomId: number
  variant: PlayerVariant
  bounds: { x: number; y: number; width: number; height: number }
  visible: boolean
  fullscreen?: boolean
  activate?: boolean
  effect?: 'clear' | 'conceal'
}
export interface PlayerSurfaceResult { id: string; state?: PlayerViewState; error?: string }
export interface PlayerViewState {
  delayMs?: number
  fadeUntil?: number
  surfaceId?: string
  effect?: 'clear' | 'conceal'
  roomId?: number
  title?: string
  subtitle?: string
  liveStatus?: LiveStatus
  variant: PlayerVariant
  revision: number
  listening?: boolean
  requested?: boolean
  visible?: boolean
  fullscreen?: boolean
  /**
   * Why the room's picture did not start (the playback limit), while it has a place to be shown but no session: for a
   * window that shows the room without placing it itself (the overlay's controls in option B).
   */
  error?: string
}

export interface PlayerUiState {
  roomId: number
  videoSize?: { width: number; height: number }
  phase: 'loading' | 'playing' | 'paused' | 'offline' | 'error' | 'yielded' | 'popped'
  message?: string
  qualities: StreamQuality[]
  current?: number
  requestedQuality?: number
  audioOnly: boolean
  volume: { volume: number; muted: boolean }
  latency: 'low' | 'normal' | 'stable'
  buffer?: { ahead: number; target: number }
  starting: boolean
  aligning?: boolean
  round?: boolean
  /** The stream being played, for tooltips (HLS rooms run a little further behind). */
  stream?: Pick<StreamInfo, 'format' | 'codec'>
  /** The stream at this quality holds no picture and nothing else stands in for it: the sound plays, and the player says so. */
  soundOnly?: boolean
  /** `message`: a few words next to the control. `detail`: the hover text (what is done, the sizes, the cost of a frame). */
  enhancement?: { mode: EnhancementMode; strength?: EnhancementStrength; status: 'off' | 'preparing' | 'active' | 'unavailable'; message?: string; detail?: string }
  /** 补帧 (experimental): a picture between each two frames of the stream. With `enhancement` on too, the two are one chain. */
  interpolation?: { on: boolean; status: 'off' | 'preparing' | 'active' | 'unavailable'; message?: string; detail?: string }
  /** The original picture is on screen for as long as the compare control is held, with 超分 or 补帧 going on behind it. */
  comparing?: boolean
  /**
   * 回看: the picture is the room's recording, not its live stream. `at` is where it was on the recording's clock (ms)
   * at `when` (the clock on the wall); while `moving` it has gone on from there at `rate`, so whoever draws
   * it need not be told more than once a second. `jump`: it is on its way to `at` and shows nothing from there yet.
   */
  shift?: { tape: string; rate: ShiftRate; startMs?: number; at: number; when: number; moving: boolean; jump?: boolean }
  /** Brief explanation when a recording ends unexpectedly, also shown outside the decoder's own window. */
  shiftNotice?: string
}
export type PlayerCommand = { roomId: number } & (
  /** `resume`: the system's 播放 key after its 暂停 key; the room's sound comes back with it, as it does in 回看. */
  { action: 'play'; resume?: boolean } |
  /** From the main process only, after applying any sleep timer that fell due. */
  { action: 'wake-replay'; tape: string } |
  /** A waiting wall tile asks for the playing room's slot. Handled before either room sees a command. */
  { action: 'replace'; nextRoom: number } |
  { action: 'solo'; value: boolean } |
  { action: 'pause' | 'mute' | 'catchup' | 'audio' | 'refresh' } |
  { action: 'volume' | 'quality'; value: number } |
  { action: 'align'; reference: number | null; value: 'reference' | 'reset' | number } |
  { action: 'latency'; value: PlayerUiState['latency'] }
  | { action: 'enhancement'; value: EnhancementMode; strength?: EnhancementStrength }
  | { action: 'interpolation'; value: boolean }
  | { action: 'compare'; value: boolean }
  /** 回看: play the recording from `value` ms on its clock; `null` goes back to the live stream. */
  | { action: 'shift'; value: number | null; tape: string }
  | { action: 'shift-rate'; value: ShiftRate; tape: string }
  | { action: 'switch-line'; source: string; host?: string }
  | { action: 'codec'; source: string; value: StreamCodecPreference }
)

/** The always-on-top picture window (our own, replacing Chromium's picture-in-picture). One at a time. */
export interface PopoutState {
  open: boolean
  roomId?: number
  title?: string
  subtitle?: string
  liveStatus?: LiveStatus
}
/**
 * What the main page hears back when it declares itself the pictures' host: whether the window is out of sight, and
 * the room whose picture window the page before it had open (the new page opens it again).
 */
export interface PlayerHostState { hidden: boolean; popout?: number }
/** `window.open` target of the picture window the main page opens for itself. */
export const POPOUT_WINDOW_NAME = 'kaleido-popout'
export const POPOUT_MIN_SIZE = { width: 256, height: 144 }
export const POPOUT_DEFAULT_SIZE = { width: 480, height: 270 }

/**
 * Why a room has nothing to play that retrying will not fix: no broadcast, a stream this computer cannot decode, or a
 * room with a password or closed by the site.
 */
export type StreamStopReason = 'offline' | 'unsupported' | 'restricted'
/** The player shows `message` and does not retry; a status change of the room, 刷新 or 重试 starts it again. */
export interface StreamStop { stop: StreamStopReason; message: string }
/**
 * A live room without a stream list is retryable (`empty-live`); a `StreamStop` is not. Both are kept distinct across
 * IPC, independent of error wording: any other failure comes back as an error and is retried.
 */
export type StreamInfoResult = StreamInfo | 'empty-live' | StreamStop

/** What the player UI needs; CDN URLs stay in the main process. */
export interface StreamInfo {
  roomId: number
  liveStatus: LiveStatus
  qn: number
  qualities: StreamQuality[]
  /**
   * How the picture arrives. Absent: HTTP-FLV, one long response (lowest delay). `hls`: playlists of short segments, for
   * rooms that offer nothing else. `mp4`: round-play, a finite archive video rather than a live edge.
   */
  format?: 'mp4' | 'hls'
  /** Video codec of a live stream (round-play leaves it out). */
  codec?: StreamCodec
  /** Segment container of an HLS stream. */
  container?: 'fmp4' | 'ts'
  /** Seconds on the server's current round-play item. */
  round?: { id?: number; position: number; syncedAt: number; duration: number }
  /**
   * The stream was found to hold sound alone (see `flvHasPicture` in stream-readiness.ts) and the room offers nothing
   * with a picture at this quality. The player then asks for the sound only, instead of waiting for a video track.
   */
  soundOnly?: boolean
}
/**
 * What the proxy answers a player that wants a picture when the stream turns out to have none. The player asks again
 * at once, and is then given the same quality over HLS, or told `soundOnly`. Not a failure of the connection.
 */
export const NO_PICTURE_STATUS = 415
/** Every live FLV candidate refused its already expired URL. One ordinary retry can run immediately. */
export const EXPIRED_STREAM_STATUS = 410
export type StreamCodec = 'avc' | 'hevc' | 'av1'
export type StreamCodecPreference = 'auto' | StreamCodec
export interface StreamAttemptOptions {
  owner: string
  codec?: StreamCodecPreference
  avoidHost?: string
  /** The player decodes no picture (仅听声音): a stream of sound alone is all it needs. */
  audioOnly?: boolean
}
export interface StreamDiagnosticEvent {
  at: number
  /**
   * `from-recording`: started from the room's recording connection (回到最新, live-tap.ts); `own-connection`: gone over
   * to a connection of its own after that; `stay-on-recording`: its own is too far behind, or was given up, and the
   * picture stays on the recording's connection for now.
   */
  kind: 'selecting' | 'empty-live' | 'unavailable' | 'connected' | 'failed' | 'first-frame' | 'media-error' | 'no-picture' | 'from-recording' | 'own-connection' | 'stay-on-recording'
}
export interface StreamDiagnostics {
  revision: number
  source: string
  host?: string
  segmentHost?: string
  lineChanged?: boolean
  canSwitchLine: boolean
  codec: StreamCodecPreference
  codecs: StreamCodec[]
  firstFrame: boolean
  events: StreamDiagnosticEvent[]
}
export const streamCodecName = (codec: StreamCodecPreference): string =>
  ({ auto: '自动', avc: 'H.264', hevc: 'H.265', av1: 'AV1' })[codec]
/**
 * Codecs beyond H.264 this computer decodes through MediaSource, as the page reports them with each `info` call. H.265
 * needs a hardware decoder (Chromium has no software one), so it differs between computers.
 */
export interface VideoDecoders { hevc: boolean; av1: boolean }
export const NO_EXTRA_DECODERS: VideoDecoders = { hevc: false, av1: false }
export const validDecoders = (value: unknown): VideoDecoders => {
  const v = value as Partial<VideoDecoders> | null | undefined
  return { hevc: v?.hevc === true, av1: v?.av1 === true }
}
/** "FLV · H.264", "HLS · H.265"…, for the player's tooltips. */
export function streamLabel(stream: Pick<StreamInfo, 'format' | 'codec'>): string {
  const format = stream.format === 'hls' ? 'HLS' : stream.format === 'mp4' ? 'MP4' : 'FLV'
  return stream.format === 'mp4' ? `轮播 ${format}` : `${format} · ${stream.codec === 'hevc' ? 'H.265' : stream.codec === 'av1' ? 'AV1' : 'H.264'}`
}

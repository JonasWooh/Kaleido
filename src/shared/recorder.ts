/** 录像: saving a room's live stream to files. Shared between the main process and the pages. */

/** Qualities offered for recording; the best the room has at or below the choice is taken. */
export const RECORD_QUALITIES = [{ qn: 10000, name: '原画' }, { qn: 400, name: '蓝光' }, { qn: 250, name: '超清' }, { qn: 150, name: '高清' }] as const
export const DEFAULT_RECORD_QN = 10000
/** A new file every this many minutes of picture; 0 keeps one file per connection. */
export const RECORD_SPLIT_MINUTES = [0, 30, 60, 120] as const
/** Rooms recorded by themselves when they go live. */
export const MAX_AUTO_RECORD_ROOMS = 50
/** Streams saved at once. Eight took a tenth of one CPU core when measured (docs/recording.md). */
export const MAX_RECORDINGS = 8

export interface RecorderSettings {
  lastCloseError?: string
  /** Where the files go; unset means the default folder (the system's videos folder, `Kaleido`). */
  folder?: string
  qn: number
  splitMinutes: number
  autoRooms: number[]
  /**
   * Rooms whose next broadcast is to be recorded once: started by hand while there was nothing to record. Kept with the
   * settings so that the wait outlasts a restart; absent when there are none.
   */
  waiting?: WaitingRecording[]
}
/** One room waiting for its next broadcast, with what that one recording was asked to use. */
export interface WaitingRecording { roomId: number; qn?: number; splitMinutes?: number }
export const DEFAULT_RECORDER_SETTINGS: RecorderSettings = { qn: DEFAULT_RECORD_QN, splitMinutes: 0, autoRooms: [] }

export const validRecordQn = (value: unknown): value is number => RECORD_QUALITIES.some(quality => quality.qn === value)
export const validSplitMinutes = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 720
/** What one recording started by hand uses in place of the settings. Left out, the settings apply, also when they change. */
export interface RecordOptions { qn?: number; splitMinutes?: number }
export function validRecordOptions(value: unknown): value is RecordOptions | undefined {
  if (value === undefined) return true
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const { qn, splitMinutes, ...rest } = value as Record<string, unknown>
  return !Object.keys(rest).length && (qn === undefined || validRecordQn(qn)) && (splitMinutes === undefined || validSplitMinutes(splitMinutes))
}
export const validRecordRoom = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0
export function validAutoRooms(value: unknown): value is number[] {
  return Array.isArray(value) && value.length <= MAX_AUTO_RECORD_ROOMS && value.every(validRecordRoom) && new Set(value).size === value.length
}
export function validWaitingRooms(value: unknown): value is WaitingRecording[] {
  if (!Array.isArray(value)) return false
  const rooms = value.map(item => { const { roomId, ...options } = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>; return validRecordRoom(roomId) && validRecordOptions(options) ? roomId : 0 })
  return rooms.every(roomId => roomId > 0) && new Set(rooms).size === rooms.length
}

/**
 * `waiting`: started by hand while the room had no broadcast; its next one is recorded, and nothing is connected until
 * then. `connecting`: asked for, nothing saved yet. `recording`: bytes are arriving. `reconnecting`: the stream broke
 * while the room is still live, the next try is on its way. `error`: it stopped and will not go on by itself.
 */
export type RecordingPhase = 'waiting' | 'connecting' | 'recording' | 'reconnecting' | 'error'
/** Takes one of the places for streams saved at once: a room that waits for its broadcast, or stopped with an error, does not. */
export const takesPlace = (state: Pick<RecordingState, 'phase'>): boolean => state.phase !== 'error' && state.phase !== 'waiting'
export interface RecordingState {
  roomId: number
  /** The streamer's name, or empty when it could not be read. */
  name: string
  phase: RecordingPhase
  /** Started by the automatic list rather than by hand. */
  auto: boolean
  startedAt: number
  /** Bytes taken into files during this broadcast, and milliseconds of picture. */
  bytes: number
  ms: number
  /** Chosen for this recording when it was started by hand; absent where the settings are followed. */
  qn?: number
  splitMinutes?: number
  /**
   * The quality of the stream being saved, and the room's own name for it: what the room gave, which is the one asked
   * for only where the room has it. Absent until a stream was found.
   */
  actualQn?: number
  actualName?: string
  /**
   * The quality that connection was asked for. Not `qn ?? settings`: a recording that follows the settings takes a new
   * default only at its next connection, so until then what it got is to be weighed against what it asked for then.
   */
  askedQn?: number
  /** The file being written, or the last one; only files that hold picture or sound, which are the ones kept. */
  file?: string
  files: number
  message?: string
  /** The stream being saved holds sound alone, and the room has no other at this quality: the file will have no picture. */
  soundOnly?: boolean
}
/**
 * 回看: one file of a broadcast's recording as a picture can look back into it. `from` and `to` are milliseconds on the
 * recording's clock, which counts what was saved and runs through every file of the broadcast; `end` is when the
 * picture at `to` arrived (the time of day), so the one at `t` is from `end - (to - t)`. `gap`: between this file and
 * the one before lies time nothing was saved in (recording was stopped, or the stream was away ten seconds or more).
 */
export interface ShiftPiece { from: number; to: number; end: number; gap?: 'unsaved'; quality?: string; preview?: boolean }
/**
 * 回看: what of a room's broadcast can be looked back into. Kept after the recording is stopped, for as long as the
 * broadcast is the same one. `growing`: a recording is adding to it now. `over`: the broadcast ended.
 */
export const REPLAY_SECONDS = [30, 60, 120, 180, 300] as const
export type ReplaySeconds = typeof REPLAY_SECONDS[number]
export const validReplaySeconds = (seconds: unknown): seconds is ReplaySeconds => REPLAY_SECONDS.some(n => seconds === n)
export interface ReplayState {
  roomId: number
  name: string
  tape: string
  seconds: ReplaySeconds
  /** Complete, independently playable picture that would be saved now. */
  clipMs: number
  saving?: boolean
  ms: number
  bytes: number
  message?: string
}

export interface SavedClip { id: string; ms: number; bytes: number }

export interface ShiftTimeline { temporary?: boolean; roomId: number; tape: string; pieces: ShiftPiece[]; growing: boolean; over?: boolean }
/** A stretch the stream was away for at least this long is shown as a gap; a shorter one (a reconnect) is closed up unseen. */
export const SHIFT_GAP_MS = 10_000
/** A recording that ended with picture saved: kept until the room is recorded again, so the page can say where it went. */
export interface FinishedRecording {
  roomId: number
  name: string
  auto: boolean
  endedAt: number
  bytes: number
  ms: number
  /** Files kept: one that never got picture or sound is removed and not counted. */
  files: number
  /** The last file kept. */
  file?: string
}
/** What is worth knowing before a recording is started. Each is absent where it could not be told. */
export interface RecordPreview {
  /** 1 live, 2 replaying old videos, 0 offline. */
  liveStatus?: number
  /** Bytes free where the files would go. */
  freeBytes?: number
}
/**
 * A room on the automatic list that is not being recorded, as its row says it. `name`: the streamer, once a status
 * read gave it. `state`: `offline`, seen with no broadcast (said only of what was seen while the looks worked);
 * `stopped`, live, and this broadcast's recording was stopped by hand or by an error, so the next one is recorded;
 * `next`, put on the list during this broadcast, which is left to the panel's button. Absent: not known.
 */
export interface WatchedRoom { roomId: number; name?: string; state?: 'offline' | 'stopped' | 'next' }
/**
 * The looks that find rooms which are not open going live failed the last time. `resumeAt`: the status read is refused
 * until then (the site refused it; other features share it). Absent: it failed otherwise (no network), and is tried
 * every ten seconds.
 */
export interface LiveCheckFailure { resumeAt?: number }
/** Below this much free where the files go nothing is recorded: a full system disk does worse than end a recording. */
export const MIN_RECORD_FREE_BYTES = 1 << 30
/** One estimate for all active writers on a volume. The free space includes
 * the reserve, whereas the time until automatic stop excludes it. */
export interface RecordingSpace {
  rooms: number[]
  unavailable?: boolean
  freeBytes?: number
  rate?: number
  remainingMs?: number
  /** Increasing only when a new warning is due. */
  warning?: number
}

export const SPACE_WARNING_MS = 30 * 60_000
export const SPACE_URGENT_MS = 5 * 60_000

export function timeLeft(ms: number): string {
  const mins = Math.floor(ms / 60_000)
  if (mins < 1) return '不足 1 分钟'
  if (mins < 60) return `约 ${mins} 分钟`
  const hours = Math.floor(mins / 60)
  if (hours >= 24) return `约 ${Math.floor(hours / 24)} 天` + (hours % 24 ? ` ${hours % 24} 小时` : '')
  return `约 ${hours} 小时` + (mins % 60 ? ` ${mins % 60} 分钟` : '')
}

export interface RecorderSnapshot {
  space?: RecordingSpace[]
  libraryRevision?: number
  replay?: ReplayState
  waitingSaveError?: string
  settings: RecorderSettings
  /** The folder in use, and the one used when none is chosen. */
  folder: string
  defaultFolder: string
  recordings: RecordingState[]
  /** Rooms on the automatic list, or waiting for their next broadcast, that are live but wait for a place: as many as allowed are being recorded. */
  crowded?: number[]
  /** The last recording of each room that ended with picture saved, oldest first. */
  finished?: FinishedRecording[]
  /** 回看: the broadcasts that can be looked back into, whether or not they are still being recorded. */
  shifts?: ShiftTimeline[]
  /** Rooms of the automatic list not being recorded, with what is known of them (see `WatchedRoom`). */
  watched?: WatchedRoom[]
  /** Present while the looks at rooms that are not open fail: their broadcasts are not found meanwhile. */
  liveCheck?: LiveCheckFailure
}
/** The name of a quality as the recorder offers it; a number it does not offer is shown as it is. */
export const recordQualityName = (qn: number): string => RECORD_QUALITIES.find(quality => quality.qn === qn)?.name ?? String(qn)
/**
 * The quality a recording is saved at, said so that a difference from what was asked for is not missed: `蓝光`, or
 * `蓝光（所选原画不可用）`. Before a stream was found it is what would be asked for now; after, it is weighed
 * against what its connection asked for (`askedQn`), not against a default changed since.
 */
export function savedQuality(state: Pick<RecordingState, 'qn' | 'actualQn' | 'actualName' | 'askedQn'>, settingsQn: number): string {
  if (!state.actualQn) return recordQualityName(state.qn ?? settingsQn)
  const asked = state.askedQn ?? state.qn ?? settingsQn
  const got = state.actualName || recordQualityName(state.actualQn)
  return state.actualQn === asked ? got : `${got}（所选${recordQualityName(asked)}不可用）`
}

const RESERVED = /[<>:"/\\|?*\u0000-\u001f]/g
/** A streamer's name as part of a folder name on any system: no reserved characters, no trailing dots or spaces, bounded. */
export function safeName(name: string): string {
  const cleaned = [...name.replace(RESERVED, ' ').replace(/\s+/g, ' ').trim()].slice(0, 40).join('').replace(/[. ]+$/, '')
  return cleaned
}
/** `<主播>_<房间号>`; the room number keeps reserved device names (CON, NUL…) and empty names from ever being the whole name. */
export const roomFolderName = (name: string, roomId: number): string => { const safe = safeName(name); return safe ? `${safe}_${roomId}` : `房间_${roomId}` }
/** `20261204-153045`, local time: sorts by time in a file listing. */
export function fileStamp(at: Date): string {
  const two = (value: number): string => String(value).padStart(2, '0')
  return `${at.getFullYear()}${two(at.getMonth() + 1)}${two(at.getDate())}-${two(at.getHours())}${two(at.getMinutes())}${two(at.getSeconds())}`
}
/** `1:02:03` or `2:03`. */
export function clock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000)), hours = Math.floor(total / 3600), minutes = Math.floor(total % 3600 / 60), seconds = total % 60
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}` : `${minutes}:${String(seconds).padStart(2, '0')}`
}
/** `不分段`, `每 30 分钟`, `每 2 小时`. */
export const splitLabel = (minutes: number): string => minutes ? (minutes % 60 ? `每 ${minutes} 分钟` : `每 ${minutes / 60} 小时`) : '不分段'
export const megabytes = (bytes: number): string => bytes >= 1073741824 ? `${(bytes / 1073741824).toFixed(2)} GB` : `${(bytes / 1048576).toFixed(bytes >= 104857600 ? 0 : 1)} MB`

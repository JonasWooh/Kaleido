import { MAX_RECORDINGS, RECORD_QUALITIES, SPACE_URGENT_MS, SPACE_WARNING_MS, megabytes, takesPlace, timeLeft, type RecordingSpace, type FinishedRecording, type RecorderSnapshot, type RecordingState, type WatchedRoom } from '../../shared/recorder'

/** What one room's 录像 button shows of the recorder's state. */
export interface RecorderRoomView {
  /** The first state has come. */
  ready: boolean
  state?: RecordingState
  space?: RecordingSpace
  listed: boolean
  last?: FinishedRecording
  /** As many recordings as allowed are being made. */
  full: boolean
  crowded: boolean
  qn: number
  splitMinutes: number
  folder?: string
  held?: WatchedRoom['state']
}

export function recorderRoomView(snapshot: RecorderSnapshot | undefined, roomId: number): RecorderRoomView {
  if (!snapshot) return { ready: false, listed: false, full: false, crowded: false, qn: RECORD_QUALITIES[0].qn, splitMinutes: 0 }
  const state = snapshot.recordings.find(item => item.roomId === roomId), last = snapshot.finished?.find(item => item.roomId === roomId)
  const space = snapshot.space?.find(entry => entry.rooms.includes(roomId))
  const held = snapshot.watched?.find(item => item.roomId === roomId)?.state
  return { ready: true, ...(state ? { state } : {}), ...(space ? { space } : {}), listed: snapshot.settings.autoRooms.includes(roomId), ...(last ? { last } : {}),
    full: snapshot.recordings.filter(takesPlace).length >= MAX_RECORDINGS, crowded: !!snapshot.crowded?.includes(roomId),
    qn: snapshot.settings.qn, splitMinutes: snapshot.settings.splitMinutes, folder: snapshot.folder, ...(held ? { held } : {}) }
}

/**
 * Each room's view, the same object for as long as what it holds is the same. Every push of the main process is a new
 * snapshot (one a second while anything records); a button that reads its room through this is drawn again only when
 * its own room changed, not once a second in every column (2026-12-17).
 */
export class RecorderRoomViews {
  private readonly cache = new Map<number, { from: RecorderSnapshot | undefined; key: string; value: RecorderRoomView }>()
  get(snapshot: RecorderSnapshot | undefined, roomId: number): RecorderRoomView {
    const held = this.cache.get(roomId)
    // Asked several times for one snapshot (each render, each store check): worked out once.
    if (held && held.from === snapshot) return held.value
    const value = recorderRoomView(snapshot, roomId), key = JSON.stringify(value)
    if (held && held.key === key) { held.from = snapshot; return held.value }
    this.cache.set(roomId, { from: snapshot, key, value })
    return value
  }
}

/** Only the open panel and the settings page need formatted duration or speed. */
export function spaceLine(space?: RecordingSpace) {
  const ms = space?.remainingMs
  const time = ms !== undefined ? timeLeft(ms) : !space ? '正在估算…'
    : space.freeBytes === undefined ? '无法读取磁盘空间' : space.unavailable ? '暂时无法合计写入速度' : '正在测量写入速度…'
  const tone = ms === undefined || ms > SPACE_WARNING_MS ? '' : ms <= SPACE_URGENT_MS ? ' is-urgent' : ' is-low'
  const rate = space?.rate
  const speed = !rate ? '' : rate < 1048576 ? `${Math.ceil(rate / 1024)} KB/s` : `${megabytes(rate)}/s`
  const detail = [space?.freeBytes !== undefined && `剩余 ${megabytes(space.freeBytes)}`, speed].filter(Boolean).join(' · ')
  return { time, tone, detail }
}

/** The library is separate from recorder snapshots. Only an open panel
 * reads these pages; a recorder progress tick never sends the file list. */
export type RecordingKind = 'manual' | 'auto' | 'clip' | 'legacy'
export type RecordingFormat = 'mp4' | 'flv' | 'ts'
export interface RecordingItem {
  id: string
  roomId: number
  name: string
  title: string
  startedAt: number
  kind: RecordingKind
  phase: 'recording' | 'saved' | 'interrupted'
  error?: string
  files: number
  gaps: number
  bytes: number
  ms: number
}

export interface RecordingFile {
  id: string
  number: number
  filename: string
  folder: string
  format: RecordingFormat
  startedAt: number
  bytes: number
  ms: number
  gap: boolean
  indexed?: boolean
  state: 'writing' | 'ready' | 'missing' | 'changed'
}

export interface RecordingQuery {
  text: string
  /** Local calendar day in the viewer's time zone. Half-open interval, including days with a clock change. */
  day?: { from: number; to: number }
  before?: { at: number; id: string }
}
export interface RecordingPage {
  items: RecordingItem[]
  more: boolean
  issue?: string
}
export interface RecordingDetails {
  item: RecordingItem
  files: RecordingFile[]
  more: boolean
}
export interface RecordingScan { added: number; failed: number }
export const RECORDINGS_PAGE = 40
export const RECORDING_PARTS_PAGE = 50
export const recordingUrl = (fileId: string, playlist = false): string => `kaleido-stream://recording/${fileId}${playlist ? '/list.m3u8' : ''}`

export function validRecordingId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)
}

const epoch = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0
export function validRecordingQuery(value: unknown): value is RecordingQuery {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const { text, day, before } = value as RecordingQuery
  return typeof text === 'string' && text.length <= 200 &&
    (day === undefined || (epoch(day?.from) && epoch(day?.to) && day.to > day.from)) &&
    (before === undefined || (epoch(before?.at) && validRecordingId(before?.id)))
}

/** Native date inputs spell a local date with hyphens. Parse it in local
 * time and advance one calendar day, not a fixed 24 hours. */
export function dayRange(value: string): RecordingQuery['day'] {
  const date = new Date(`${value}T00:00:00`)
  const from = date.getTime()
  if (!Number.isFinite(from) || from < 0) return
  date.setDate(date.getDate() + 1)
  return { from, to: date.getTime() }
}

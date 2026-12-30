import { lstat, open, type FileHandle } from 'node:fs/promises'
import { basename, dirname, isAbsolute, normalize } from 'node:path'
import { validRecordRoom } from '../../shared/recorder'
import { type RecordingFormat, type RecordingFile, recordingUrl, validRecordingId } from '../../shared/recordingLibrary'
import { transportPlaylist, type TransportIndex } from './transport-index'

export interface IndexedFile {
  id: string
  roomId: number
  path: string
  bytes: number
  writing: boolean
  index?: TransportIndex
}

/** The exact two levels this recorder creates, including separately saved
 * clips. A title, an end or a split cannot be inferred from a filename. */
export function recordingPath(path: string) {
  if (!isAbsolute(path) || normalize(path) !== path) return
  const folder = dirname(path), room = /^(.+)_([1-9]\d*)$/.exec(basename(folder))
  const match = /^(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)(-片段)?(?:-[1-9]\d*)?\.(flv|mp4|ts)$/.exec(basename(path))
  if (!room || !match || !validRecordRoom(Number(room[2]))) return
  // A viewer may record in one time zone and play the file in another.
  // Reject invalid calendar dates without rejecting an hour skipped here.
  const stamp = `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}`
  const utc = new Date(stamp + 'Z')
  if (!Number.isFinite(utc.getTime()) || utc.toISOString().slice(0, 19) !== stamp) return
  const at = new Date(stamp)
  return { name: room[1], roomId: Number(room[2]), startedAt: at.getTime(), format: match[8] as RecordingFormat, clip: !!match[7] }
}

async function checkedFile(file: IndexedFile) {
  const parsed = recordingPath(file.path)
  if (file.writing || !parsed || parsed.roomId !== file.roomId) return
  const [info, parent] = await Promise.all([lstat(file.path), lstat(dirname(file.path))])
  if (!parent.isDirectory() || !info.isFile() || !info.size || (file.bytes && info.size !== file.bytes)) return
  return { info, format: parsed.format }
}

export async function fileState(file: IndexedFile): Promise<Pick<RecordingFile, 'state' | 'bytes'>> {
  if (file.writing) return { state: 'writing', bytes: file.bytes }
  try {
    const available = await checkedFile(file)
    return available ? { state: 'ready', bytes: available.info.size } : { state: 'changed', bytes: file.bytes }
  } catch { return { state: 'missing', bytes: file.bytes } }
}

export function byteRange(range: string | null, size: number): { start: number; end: number } | undefined {
  if (!Number.isSafeInteger(size) || size <= 0) return
  if (!range) return { start: 0, end: size - 1 }
  const match = /^bytes=(\d*)-(\d*)$/i.exec(range)
  if (!match || !(match[1] || match[2])) return
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]))
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end) return
  return { start, end }
}

async function matchesFormat(handle: FileHandle, format: RecordingFormat): Promise<boolean> {
  const head = Buffer.alloc(189)
  const { bytesRead } = await handle.read(head, 0, head.length, 0)
  if (format === 'ts') return bytesRead === head.length && head[0] === 0x47 && head[188] === 0x47
  if (format === 'flv') return bytesRead >= 9 && head.toString('latin1', 0, 3) === 'FLV' && head[3] === 1
  return bytesRead >= 12 && head.toString('latin1', 4, 8) === 'ftyp'
}

export async function inspectRecording(path: string, roomId: number): Promise<number> {
  const checked = await checkedFile({ id: '', roomId, path, bytes: 0, writing: false })
  if (!checked) return 0
  const handle = await open(path, 'r')
  try { return await matchesFormat(handle, checked.format) ? checked.info.size : 0 }
  finally { await handle.close() }
}

/** Read on demand, with bounded memory even for a whole evening in one file.
 * Closing the panel, switching parts, seeking and an interrupted load all
 * release the descriptor. */
function body(handle: FileHandle, start: number, end: number, signal: AbortSignal): ReadableStream<Uint8Array> {
  let position = start, closed = false
  let reader: ReadableStreamDefaultController<Uint8Array>
  const close = async () => {
    if (closed) return
    closed = true
    signal.removeEventListener('abort', abort)
    await handle.close()
  }
  const abort = () => {
    reader.error(signal.reason)
    void close().catch(() => {})
  }
  return new ReadableStream<Uint8Array>({
    start(controller) {
      reader = controller
      if (signal.aborted) abort()
      else signal.addEventListener('abort', abort, { once: true })
    },
    async pull(controller) {
      if (closed) { controller.close(); return }
      try {
        const buffer = new Uint8Array(Math.min(256 * 1024, end - position + 1))
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, position)
        if (closed) return
        if (!bytesRead) throw Error('录像文件已变化')
        position += bytesRead
        controller.enqueue(buffer.subarray(0, bytesRead))
        if (position > end) { controller.close(); await close() }
      } catch (error) { controller.error(error); await close() }
    },
    cancel: close,
  })
}

const types = { flv: 'video/x-flv', ts: 'video/mp2t', mp4: 'video/mp4' }
/** Serve only opaque IDs issued for indexed media, never a path supplied by
 * a page. Even a .ts file is played as media, never launched in the OS. */
export async function recordedMedia(request: Request, lookup: (id: string, playlist: boolean) => Promise<IndexedFile | undefined>): Promise<Response> {
  const id = new URL(request.url).pathname.split('/')[1]
  const playlist = request.url === recordingUrl(id, true)
  const headers: Record<string, string> = { 'access-control-allow-origin': '*', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }
  const reject = (status = 404) => new Response(null, { status, headers })
  if (!validRecordingId(id) || (!playlist && request.url !== recordingUrl(id)) || !['GET', 'HEAD'].includes(request.method)) return reject()
  let handle: FileHandle | undefined
  try {
    const file = await lookup(id, playlist)
    if (!file || file.id !== id || request.signal.aborted) return reject()
    const checked = await checkedFile(file)
    if (!checked) return reject()
    handle = await open(file.path, 'r')
    const actual = await handle.stat(), { info, format } = checked
    if (!actual.isFile() || actual.dev !== info.dev || actual.ino !== info.ino || actual.size !== info.size || !await matchesFormat(handle, format)) return reject()
    if (playlist) {
      const text = format === 'ts' && file.index && transportPlaylist(file.index, actual.size, recordingUrl(id))
      if (!text) return reject()
      headers['content-type'] = 'application/vnd.apple.mpegurl'
      return new Response(request.method === 'HEAD' ? null : text, { headers })
    }
    const range = request.headers.get('range'), span = byteRange(range, actual.size)
    headers['accept-ranges'] = 'bytes'
    if (!span) { headers['content-range'] = `bytes */${actual.size}`; return reject(416) }
    const { start, end } = span
    headers['content-type'] = types[format]
    headers['content-length'] = String(end - start + 1)
    if (range) headers['content-range'] = `bytes ${start}-${end}/${actual.size}`
    const init = { status: range ? 206 : 200, headers }
    if (request.method === 'HEAD') return new Response(null, init)
    const response = new Response(body(handle, start, end, request.signal), init)
    handle = undefined
    return response
  } catch { return reject() }
  finally { await handle?.close().catch(() => {}) }
}

import { readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { MIN_RECORD_FREE_BYTES, recordQualityName, type ReplaySeconds, type ReplayState, type ShiftTimeline } from '../../shared/recorder'
import type { ReplayFeed } from '../stream-proxy'
import { captureFlv, captureHls, type CaptureDeps } from './capture'
import { clipRange, writeClip, type ClipFile } from './clip'
import { DiskError } from './part'
import { ShiftTape, shiftLength, type ShiftSource } from './shift'

/** Keep headroom for a large GOP and outstanding deletes. The hard limit includes
 * data still queued for disk and old parts until their removal has succeeded. */
const TARGET_BYTES = 448 << 20
export const REPLAY_BYTES = 512 << 20
const SPLIT_MS = 5000
const NO_ROOM = '临时回看需要至少 1 GB 可用空间'
const STOPPED = '画面已切换，临时回看已停止'

interface Options {
  folder: string
  userAgent: string
  freeBytes: (folder: string) => Promise<number | undefined>
  feed: (roomId: number, changed: () => void) => ReplayFeed | undefined
  changed: () => void
}

/** Only files issued by this cache, even if the folder also holds other data. */
export async function clearOldReplay(folder: string): Promise<void> {
  const files = await readdir(folder, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  for (const file of files) {
    if (file.isFile() && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}-\d+\.(flv|mp4|ts)$/.test(file.name))
      await rm(join(folder, file.name), { force: true })
  }
}

export class ReplayBuffer {
  readonly tape: ShiftTape
  private readonly abort = new AbortController()
  private readonly pending = new Set<Promise<void>>()
  private readonly files = new Set<string>()
  private readonly done: Promise<void>
  private sequence = 0
  private used = 0
  private message?: string
  private lastPush = 0
  private lastCheck = 0
  private checking = false
  private allowance: number
  private saving?: Promise<ClipFile>

  constructor(private readonly options: Options, private readonly feed: ReplayFeed, readonly name: string, public seconds: ReplaySeconds, available: number) {
    this.allowance = available - MIN_RECORD_FREE_BYTES
    this.tape = new ShiftTape(feed.source.liveTime)
    this.tape.growing = true
    this.done = this.capture()
  }

  get roomId(): number { return this.feed.source.roomId }

  get state(): ReplayState {
    const first = this.tape.parts.find(part => part.playable)
    const span = first ? (shiftLength(this.tape.parts) ?? 0) - (first.base + first.keyMs[0]) : 0
    return { roomId: this.roomId, name: this.name, tape: this.tape.id, seconds: this.seconds,
      clipMs: clipRange(this.tape.parts, this.seconds)?.ms ?? 0, ...(this.saving ? { saving: true } : {}),
      bytes: this.used, ms: Math.min(this.seconds * 1000, span), ...(this.message ? { message: this.message } : {}) }
  }

  async saveClip(folder: string): Promise<ClipFile> {
    if (this.saving) throw new Error('片段正在保存')
    const range = clipRange(this.tape.parts, this.seconds)
    if (!range) throw new Error('暂无可保存的画面')
    this.saving = writeClip(this.tape.parts, range, folder, this.name, this.roomId, this.options.freeBytes)
    this.options.changed()
    try { return await this.saving }
    finally {
      this.saving = undefined
      this.trim()
      this.options.changed()
    }
  }

  timeline(): ShiftTimeline | undefined {
    const pieces = this.tape.pieces()
    if (!pieces.length) return
    const from = pieces[pieces.length - 1].to - this.seconds * 1000
    while (pieces.length && pieces[0].to <= from) pieces.shift()
    if (!pieces.length) return
    pieces[0].from = Math.max(pieces[0].from, from)
    delete pieces[0].gap
    return { roomId: this.roomId, tape: this.tape.id, pieces, growing: this.tape.growing, temporary: true, ...(this.tape.offline ? { over: true } : {}) }
  }

  /** Keep the file containing the first seek target, including its preceding keyframe. */
  trim(): void {
    // Pin the selected files through the final close, even if the room closes or
    // the retention changes during the copy. The hard byte cap still applies.
    if (this.saving) return
    const parts = this.tape.parts
    const from = (shiftLength(parts) ?? 0) - this.seconds * 1000
    let keep = parts.reduce((n, part) => n + part.written, 0)
    while (parts.length > 1) {
      const first = parts[0]
      if (!first.closed || (first.base + first.ms > from && keep <= TARGET_BYTES)) return
      parts.shift()
      keep -= first.written
      this.track(this.remove(first.path).then(() => { this.used -= first.written }))
    }
  }

  private async remove(path: string): Promise<void> {
    await rm(path, { force: true })
    this.files.delete(path)
  }

  private track(job: Promise<void>): void {
    const handled = job.catch(() => this.stop('临时文件读写失败，回看已停止')).finally(() => this.pending.delete(handled))
    this.pending.add(handled)
  }

  private progress(): void {
    const now = Date.now()
    if (now - this.lastPush < 1000) return
    this.trim()
    this.lastPush = now
    this.options.changed()
    if (this.checking || now - this.lastCheck < 10_000) return
    this.checking = true
    this.lastCheck = now
    const before = this.allowance
    void this.options.freeBytes(this.options.folder).then(bytes => {
      if (bytes === undefined || bytes < MIN_RECORD_FREE_BYTES) this.stop(NO_ROOM)
      else this.allowance = bytes - MIN_RECORD_FREE_BYTES - (before - this.allowance)
    }, () => this.stop('无法检查临时文件的可用空间')).finally(() => { this.checking = false })
  }

  private async capture(): Promise<void> {
    const { source, flv, media } = this.feed
    const quality = source.qualities.find(q => q.qn === source.qn)?.name ?? recordQualityName(source.qn)
    const deps: CaptureDeps = {
      userAgent: this.options.userAgent,
      fetch: flv ? async (_, init) => new Response(flv.save(init.signal!)) : (url, init) => fetch(url, init),
      splitMs: SPLIT_MS,
      shift: this.tape.rollingJoin(quality),
      nextPath: extension => {
        const path = join(this.options.folder, `${this.tape.id}-${++this.sequence}.${extension}`)
        this.files.add(path)
        return path
      },
      closing: job => this.track(job),
      progress: () => this.progress(),
      temporary: {
        reserve: bytes => {
          if (bytes + this.used > REPLAY_BYTES) throw new DiskError('临时回看已达到 512 MB 上限')
          if (bytes > this.allowance) throw new DiskError(NO_ROOM)
          this.allowance -= bytes
          this.used += bytes
        },
        media,
      },
    }
    const signal = this.abort.signal
    try {
      const result = source.format === 'hls'
        ? await captureHls(source.urls, source.container ?? 'fmp4', deps, signal)
        : await captureFlv(source.urls.slice(0, 1), deps, signal)
      if (!signal.aborted) this.message = result.end === 'disk' ? result.error : '直播流中断，临时回看已停止'
    } catch { this.message ??= '临时回看已停止，请重新开启' }
    finally {
      this.feed.release()
      this.tape.growing = false
      await Promise.all(this.pending)
      this.trim()
      this.options.changed()
    }
  }

  stop(message?: string): void {
    this.message = message
    if (this.abort.signal.aborted) return
    this.feed.release()
    this.abort.abort()
  }

  async clear(): Promise<void> {
    this.stop()
    await this.done
    await this.saving?.catch(() => {})
    await Promise.all(this.pending)
    await Promise.all([...this.files].map(path => this.remove(path)))
    this.tape.parts.length = 0
  }
}

/** One explicit selection for this launch. Never register as a recording, wake
 * the computer, auto-restart on a new broadcast or return a disk path to a page. */
export class ReplayCache {
  private current?: ReplayBuffer
  private cleaning: Promise<void>
  private pending?: { roomId: number }
  constructor(private readonly options: Options) {
    this.cleaning = clearOldReplay(options.folder)
    this.cleaning.catch(error => console.warn('[replay] could not clean old temporary files', error))
  }

  get state(): ReplayState | undefined { return this.current?.state }

  async saveClip(id: number, tape: string, folder: string): Promise<ClipFile> {
    if (this.current?.roomId !== id || this.current.tape.id !== tape) throw new Error('临时回看已改变，请再试一次')
    return this.current.saveClip(folder)
  }

  source(id: number, tape?: string): ShiftSource | undefined {
    const current = this.current
    if (current?.roomId === id && (!tape || current.tape.id === tape)) return current.tape.source()
  }

  timelines(saved: ShiftTimeline[]): ShiftTimeline[] {
    const replay = this.current?.timeline()
    return replay ? [...saved.filter(t => t.roomId !== replay.roomId), replay] : saved
  }

  async select(roomId: number, name: string, seconds: ReplaySeconds | 0, expected?: string): Promise<void> {
    const previous = this.current
    if (previous?.tape.id !== expected) throw new Error('临时回看已改变，请再试一次')
    this.pending = undefined
    if (!seconds) {
      if (previous?.roomId === roomId) await this.close(roomId)
      return
    }
    if (previous?.roomId === roomId && previous.tape.growing) {
      previous.seconds = seconds
      previous.trim()
      this.options.changed()
      return
    }
    const request = this.pending = { roomId }
    try {
      await this.cleaning
      const available = await this.options.freeBytes(this.options.folder)
      if (request !== this.pending) return
      if (available === undefined || available < MIN_RECORD_FREE_BYTES) throw new Error(NO_ROOM)
      if (previous) await this.clear(previous)
      if (request !== this.pending) return
      const feed = this.options.feed(roomId, () => {
        if (this.current?.roomId === roomId) this.current.stop(STOPPED)
      })
      if (!feed) throw new Error('请先播放本房间的画面')
      this.current = new ReplayBuffer(this.options, feed, name, seconds, available)
      this.options.changed()
    } finally { if (this.pending === request) this.pending = undefined }
  }

  /** Let a viewer finish a broadcast that ended, never bind the old position to a new one. */
  observe(id: number, liveStatus: number | undefined): void {
    const buffer = this.current
    if (buffer?.roomId !== id || liveStatus === undefined) return
    if (liveStatus === 1) {
      if (buffer.tape.offline) void this.close(id)
    } else if (!buffer.tape.offline) {
      buffer.tape.offline = true
      buffer.stop('直播已结束，关房后清除缓存')
      this.options.changed()
    }
  }

  broadcast(id: number, liveTime: number | undefined): void {
    const tape = this.current?.roomId === id ? this.current.tape : undefined
    if (tape && liveTime !== undefined && tape.liveTime !== undefined && liveTime > tape.liveTime) void this.close(id)
  }

  private clear(buffer: ReplayBuffer): Promise<void> {
    this.current = undefined
    this.cleaning = buffer.clear()
    this.cleaning.catch(error => console.warn('[replay] could not clear temporary files', error))
    this.options.changed()
    return this.cleaning
  }

  close(roomId?: number): Promise<void> {
    if (roomId === undefined || this.pending?.roomId === roomId) this.pending = undefined
    if (roomId !== undefined && this.current?.roomId !== roomId) return Promise.resolve()
    return this.current ? this.clear(this.current) : this.cleaning
  }
}

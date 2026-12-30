import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, open, readFile, statfs, unlink } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'
import { atomicWrite } from '../atomic-file'
import { IPC } from '../../shared/ipc'
import { DEFAULT_RECORDER_SETTINGS, MAX_AUTO_RECORD_ROOMS, takesPlace, validAutoRooms, validRecordOptions, validRecordQn, validRecordRoom, validReplaySeconds, validSplitMinutes, validWaitingRooms, type RecordPreview, type RecorderSettings, type RecorderSnapshot, type WaitingRecording } from '../../shared/recorder'
import { validRecordingId, validRecordingQuery } from '../../shared/recordingLibrary'
import type { RecordingLibrary } from '../recording-library'
import { fileState, recordedMedia } from './media'
import type { StreamProxy } from '../stream-proxy'
import { ReplayCache } from './replay'
import { Recorder, type RecorderDeps } from './recorder'

const validFolder = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 1000 && isAbsolute(value)

/** 录像 settings, in a file of their own: a folder on this computer does not belong in a settings export. */
export class RecorderStore {
  private current: RecorderSettings = { ...DEFAULT_RECORDER_SETTINGS, autoRooms: [] }
  private writes: Promise<void> = Promise.resolve()
  constructor(private readonly file: string) {}
  async load(): Promise<void> {
    try {
      const stored = JSON.parse(await readFile(this.file, 'utf8')) as Partial<RecorderSettings>
      if (typeof stored.lastCloseError === 'string' && stored.lastCloseError) this.current.lastCloseError = stored.lastCloseError.slice(0, 16000)
      if (validFolder(stored.folder)) this.current.folder = stored.folder
      if (validRecordQn(stored.qn)) this.current.qn = stored.qn
      if (validSplitMinutes(stored.splitMinutes)) this.current.splitMinutes = stored.splitMinutes
      if (validAutoRooms(stored.autoRooms)) this.current.autoRooms = [...stored.autoRooms]
      if (validWaitingRooms(stored.waiting) && stored.waiting.length) this.current.waiting = stored.waiting.map(item => ({ ...item }))
    } catch { /* missing or unreadable: the defaults */ }
  }
  get(): RecorderSettings { return { ...this.current, autoRooms: [...this.current.autoRooms], ...(this.current.waiting ? { waiting: this.current.waiting.map(item => ({ ...item })) } : {}) } }
  /** Changes are made on the latest state inside the write queue, so two quick ones never lose each other. */
  change(edit: (current: RecorderSettings) => RecorderSettings): Promise<RecorderSettings> {
    const write = this.writes.catch(() => {}).then(async () => {
      const next = edit(this.get())
      await atomicWrite(this.file, JSON.stringify(next, null, 2))
      this.current = next
    })
    this.writes = write
    return write.then(() => this.get())
  }
}

export interface FolderIo {
  mkdir: (path: string, options: { recursive: true }) => Promise<unknown>
  open: (path: string, flags: 'wx') => Promise<{ write: (bytes: Uint8Array) => Promise<unknown>; close: () => Promise<void> }>
  unlink: (path: string) => Promise<void>
}
/**
 * Throws unless a file can be made in `folder` (made first if missing): one is written there and removed. On Windows
 * `access` reads the read-only flag alone, not who may write (ACLs), so a protected folder passed it and the first
 * recording failed hours later with nobody watching (2026-12-17).
 */
export async function writableFolder(folder: string, io: FolderIo = { mkdir, open, unlink }): Promise<void> {
  await io.mkdir(folder, { recursive: true })
  const probe = join(folder, `.kaleido-write-test-${randomUUID()}`)
  const file = await io.open(probe, 'wx')
  try { await file.write(Uint8Array.of(0)) } finally {
    await file.close().catch(() => {})
    await io.unlink(probe).catch(() => {})
  }
}

/** Free bytes where `folder` is or will be: asked of the nearest folder that exists. */
async function freeBytes(folder: string): Promise<number | undefined> {
  let at = folder
  while (!existsSync(at)) { const parent = dirname(at); if (parent === at) return undefined; at = parent }
  const stats = await statfs(at)
  return Number(stats.bavail) * Number(stats.bsize)
}

interface Options {
  library?: RecordingLibrary
  handle: (channel: string, fn: (...args: any[]) => unknown) => void
  file: string
  /** The system's videos folder; recordings go to `Kaleido` inside it unless another folder is chosen. */
  videos: string
  send: (channel: string, payload: RecorderSnapshot) => void
  chooseFolder: () => Promise<string | undefined>
  reveal: (path: string, file: boolean) => Promise<void>
  playInfo: RecorderDeps['playInfo']
  rooms: RecorderDeps['rooms']
  roomsPausedUntil?: RecorderDeps['roomsPausedUntil']
  userAgent: string
  ready: Promise<unknown>
  /** 回到最新: a picture of the room is open (see `RecorderDeps.pictured`). */
  pictured?: RecorderDeps['pictured']
  /**
   * The real number of a room given by any of its numbers (a short one included). Nothing when that cannot be told now
   * (offline, refused, the site's own error); throws when the site answered that there is no such room.
   */
  canonical?: (roomId: number) => Promise<number | undefined>
  /** An open room's streamer and live state as its connection last said (see `RecorderDeps.openRoom`). */
  openRoom?: RecorderDeps['openRoom']
  streams?: Pick<StreamProxy, 'replayFeed' | 'canReplay'>
}

/** A room on the automatic list the status read did not answer for is looked up again no sooner than this. */
const RELIST_RETRY_MS = 10 * 60_000

export function createRecorderService({ handle, file, videos, send, chooseFolder, reveal, playInfo, rooms, roomsPausedUntil, userAgent, ready, pictured, canonical, openRoom, streams, library }: Options) {
  const store = new RecorderStore(file)
  const loaded = store.load()
  const defaultFolder = join(videos, 'Kaleido')
  const folder = (): string => store.get().folder ?? defaultFolder
  const replay = new ReplayCache({
    folder: join(dirname(file), 'temporary-replay'), userAgent, freeBytes,
    feed: (id, stop) => openRoom?.(id) && !recorder.recording(id) ? streams?.replayFeed(id, stop) : undefined,
    changed: () => send(IPC.recorderChanged, snapshot()),
  })
  const shifts = () => replay.timelines(recorder.shifts())
  const snapshot = (): RecorderSnapshot => {
    const liveCheck = recorder.liveCheck(), temporary = replay.state
    return { ...(library && { libraryRevision: library.revision }), ...(waitingSaveError ? { waitingSaveError } : {}), settings: store.get(), folder: folder(), defaultFolder, recordings: recorder.list(), crowded: recorder.waitingForPlace(), finished: recorder.finished(), shifts: shifts(), ...(temporary ? { replay: temporary } : {}),
      watched: recorder.watched(), ...(liveCheck ? { liveCheck } : {}) }
  }
  // The rooms waiting for their next broadcast are written behind the recorder, which knows them first; a request that
  // changed them answers once they are in the file.
  let kept: Promise<void> = Promise.resolve()
  let waitingSaveError: string | undefined, pending: WaitingRecording[] | undefined
  const saveWaiting = (waiting: WaitingRecording[]): void => {
    pending = waiting
    kept = store.change(({ waiting: _waiting, ...current }) => waiting.length ? { ...current, waiting } : current).then(() => {
      if (pending === waiting) { pending = undefined; waitingSaveError = undefined }
    }, error => {
      if (pending === waiting) waitingSaveError = `等待录像的更改尚未保存：${String(error)}`
    }).then(() => send(IPC.recorderChanged, snapshot()))
  }
  const flushWaiting = async (): Promise<void> => {
    if (waitingSaveError && pending) saveWaiting(pending)
    await kept
    if (waitingSaveError) throw new Error(waitingSaveError)
  }
  // The status read answers under a room's real number only, so a short number on the list (typed, or kept from before
  // numbers were looked up on adding) would wait for ever. Each one it leaves out is looked up, once per RELIST_RETRY_MS.
  const relistAt = new Map<number, number>()
  const relist = async (listed: number): Promise<void> => {
    const real = await canonical?.(listed).catch(() => undefined)
    if (!real || real === listed) return
    await store.change(current => current.autoRooms.includes(listed)
      ? { ...current, autoRooms: [...new Set(current.autoRooms.map(id => id === listed ? real : id))] } : current)
    send(IPC.recorderChanged, changed())
  }
  const unanswered = (roomIds: readonly number[]): void => {
    if (!canonical) return
    const now = Date.now()
    for (const roomId of roomIds) {
      if ((relistAt.get(roomId) ?? 0) > now) continue
      relistAt.set(roomId, now + RELIST_RETRY_MS)
      void relist(roomId).catch(error => console.warn(`[recorder] room ${roomId} could not be looked up`, error))
    }
  }
  const recorder: Recorder = new Recorder({ playInfo, rooms, userAgent, fetch: (url, init) => fetch(url, init), settings: () => store.get(), folder, freeBytes, exists: existsSync,
    changed: () => {
      // An automatic or manual recording assumes the room's own timeline.
      const old = replay.state
      if (old && recorder.recording(old.roomId)) void replay.close(old.roomId)
      send(IPC.recorderChanged, snapshot())
    },
    waitingChanged: saveWaiting, pictured, unanswered, roomsPausedUntil, openRoom, library })
  /**
   * The room's live state: its own connection's when it is open (no request, and right while the shared status read is
   * refused), else one status read. `null`: the site does not know the room; nothing: it could not be told.
   */
  const liveStateOf = async (roomId: number): Promise<number | null | undefined> => {
    const known = openRoom?.(roomId)?.liveStatus
    if (known !== undefined) return known
    return rooms([roomId]).then(found => found.get(roomId)?.liveStatus ?? null, () => undefined)
  }
  const changed = (): RecorderSnapshot => { recorder.settingsChanged(); return snapshot() }
  // The waits kept from the last run are there before the first request is answered.
  void loaded.then(() => recorder.restore(store.get().waiting ?? []))
  // Rooms on the automatic list, and those waiting, are looked at from the start, once the login is there for the reads.
  void Promise.all([loaded, ready]).then(() => { recorder.settingsChanged(); return recorder.tick() }).catch(() => {})

  handle(IPC.recorderGet, async () => { await loaded; return snapshot() })
  handle(IPC.recordings, (query: unknown) => {
    if (!library || !validRecordingQuery(query)) throw Error('无效的录像查询')
    return library.list(query)
  })
  handle(IPC.recordingFiles, (id: unknown, after: unknown) => {
    if (!library || !validRecordingId(id) || typeof after !== 'number' || !Number.isSafeInteger(after) || after < 0) throw Error('无效的录像')
    return library.details(id, after)
  })
  handle(IPC.findRecordings, async () => {
    await loaded
    if (!library) throw Error('无法读取本地录像列表')
    return library.find(folder())
  })
  handle(IPC.recordingReveal, async (id: unknown) => {
    const item = library && validRecordingId(id) && await library.file(id)
    if (!item || (await fileState(item)).state !== 'ready') throw Error('录像文件已移动或更改')
    await reveal(item.path, true)
  })
  handle(IPC.recorderReplay, async (roomId: unknown, seconds: unknown, expected: unknown) => {
    if (!validRecordRoom(roomId) || (seconds !== 0 && !validReplaySeconds(seconds)) ||
        (expected !== undefined && typeof expected !== 'string')) throw new Error('无效的临时回看设置')
    await loaded
    const room = openRoom?.(roomId)
    if (!room) throw new Error('直播间未打开')
    if (seconds && recorder.recording(roomId)) throw new Error('录像中可直接回看')
    const current = replay.state
    if (seconds && (current?.roomId !== roomId || current.message) && !streams?.canReplay(roomId)) throw new Error('请先播放本房间的画面')
    await replay.select(roomId, room.anchorName, seconds, expected)
    return snapshot()
  })
  // A toast points to exactly the file it announced, including if another clip
  // was made a second later. A renderer never supplies a path.
  const clips = new Map<string, { roomId: number; path: string }>()
  handle(IPC.recorderSaveClip, async (roomId: unknown, tape: unknown) => {
    if (!validRecordRoom(roomId) || typeof tape !== 'string') throw new Error('无效的临时回看')
    await loaded
    const room = openRoom?.(roomId), name = replay.state?.name ?? room?.anchorName ?? '', at = Date.now()
    const { path, ms, bytes, index } = await replay.saveClip(roomId, tape, folder())
    const id = randomUUID()
    library?.record({ type: 'open', show: { id, roomId, name, title: room?.title ?? '', startedAt: at, kind: 'clip' },
      at, number: 1, path, gap: false, saved: { ms, bytes, index } })
    if (library) send(IPC.recorderChanged, snapshot())
    clips.set(id, { roomId, path })
    if (clips.size > 32) clips.delete(clips.keys().next().value!)
    return { id, ms, bytes }
  })
  handle(IPC.recorderStart, async (roomId: unknown, options: unknown) => {
    if (!validRecordRoom(roomId)) throw new Error('无效的直播间')
    if (!validRecordOptions(options)) throw new Error('无效的录像设置')
    await loaded
    // Every place taken: a room with no broadcast now can still wait for its next one, which takes no place. Live, or
    // not known to be offline, it is refused as before.
    if (recorder.full() && !recorder.recording(roomId)) {
      const live = await liveStateOf(roomId)
      if (live === null) throw new Error('没有找到直播间')
      if ((live === 0 || live === 2) && recorder.full()) { recorder.book(roomId, options); return snapshot() }
    }
    recorder.start(roomId, options)
    return snapshot()
  })
  handle(IPC.recorderStop, async (roomId: unknown) => {
    if (!validRecordRoom(roomId)) throw new Error('无效的直播间')
    await loaded
    await recorder.stop(roomId)
    await flushWaiting()
    return snapshot()
  })
  // `fromNext`: asked in the room's own panel, where a broadcast that is on is started by the panel's button. The list
  // then takes the room from its next broadcast, instead of starting this one a few seconds after the switch was set.
  handle(IPC.recorderAuto, async (asked: unknown, on: unknown, fromNext: unknown) => {
    if (!validRecordRoom(asked) || typeof on !== 'boolean' || (fromNext !== undefined && typeof fromNext !== 'boolean')) throw new Error('无效的直播间')
    await loaded
    // Typed in the settings, it may be a short number; the room's own panel already has the real one. Not told now: kept
    // as typed, and `unanswered` corrects it once the list is read.
    const roomId: number = on && !fromNext && canonical ? (await canonical(asked)) ?? asked : asked
    // Live or not, as the room's own connection says (2026-12-17): the switch waits for no request, and a refused status
    // read no longer lets the list take a broadcast that was meant for the panel's button.
    if (on && fromNext && !store.get().autoRooms.includes(roomId) && await liveStateOf(roomId) === 1) recorder.leaveBroadcast(roomId)
    await store.change(current => {
      const without = current.autoRooms.filter(id => id !== roomId)
      if (on && without.length >= MAX_AUTO_RECORD_ROOMS) throw new Error(`自动录像最多 ${MAX_AUTO_RECORD_ROOMS} 个直播间`)
      return { ...current, autoRooms: on ? [...without, roomId] : without }
    })
    return changed()
  })
  handle(IPC.recorderConfigure, async (patch: unknown) => {
    const value = patch as { qn?: unknown; splitMinutes?: unknown } | null
    if (!value || typeof value !== 'object' || (value.qn !== undefined && !validRecordQn(value.qn)) || (value.splitMinutes !== undefined && !validSplitMinutes(value.splitMinutes))) throw new Error('无效的录像设置')
    await loaded
    await store.change(current => ({ ...current, ...(value.qn !== undefined ? { qn: value.qn as number } : {}), ...(value.splitMinutes !== undefined ? { splitMinutes: value.splitMinutes as number } : {}) }))
    return changed()
  })
  handle(IPC.recorderChooseFolder, async () => {
    await loaded
    const picked = await chooseFolder()
    if (!picked) return null
    if (!validFolder(picked)) throw new Error('无效的文件夹')
    // Said now rather than when a broadcast starts with nobody watching.
    try { await writableFolder(picked) } catch { throw new Error('该文件夹无法写入，请换一个位置') }
    await store.change(current => ({ ...current, folder: picked }))
    return changed()
  })
  handle(IPC.recorderResetFolder, async () => {
    await loaded
    await store.change(({ folder: _folder, ...current }) => current)
    return changed()
  })
  // Asked when the panel opens: whether there is a broadcast to record and room to save it, before the button is pressed.
  handle(IPC.recorderPreview, async (roomId: unknown): Promise<RecordPreview> => {
    if (!validRecordRoom(roomId)) throw new Error('无效的直播间')
    await loaded
    const [live, free] = await Promise.all([liveStateOf(roomId), freeBytes(folder()).catch(() => undefined)])
    return { ...(live !== undefined && live !== null ? { liveStatus: live } : {}), ...(free !== undefined ? { freeBytes: free } : {}) }
  })
  handle(IPC.recorderReveal, async (roomId: unknown, clipId: unknown) => {
    if (clipId !== undefined) {
      const clip = typeof clipId === 'string' && clips.get(clipId)
      if (!clip || clip.roomId !== roomId || !existsSync(clip.path)) throw new Error('找不到这段录像')
      await reveal(clip.path, true)
      return
    }
    // The file being written, or the last one of a recording that is over.
    const current = validRecordRoom(roomId) ? recorder.list().find(item => item.roomId === roomId)?.file ?? recorder.finished().find(item => item.roomId === roomId)?.file : undefined
    if (current && existsSync(current)) { await reveal(current, true); return }
    const target = folder()
    await mkdir(target, { recursive: true }).catch(() => {})
    await reveal(target, false)
  })

  return {
    media: (request: Request) => recordedMedia(request, async (id, playlist) => library?.file(id, playlist)),
    observe: (roomId: number, liveStatus: number | undefined): void => {
      replay.observe(roomId, liveStatus)
      recorder.observe(roomId, liveStatus)
    },
    /** 回看: the files saved of the room's broadcast (see shift.ts), and word of the broadcast a picture is being played from. */
    closeRoom: (roomId: number) => replay.close(roomId),
    shift: (roomId: number, tape?: string) => replay.source(roomId, tape) ?? recorder.shift(roomId, tape),
    shifts,
    broadcast: (roomId: number, liveTime: number | undefined): void => {
      replay.broadcast(roomId, liveTime)
      recorder.broadcast(roomId, liveTime)
    },
    /** 回到最新: the room's recording connection, for the picture to start from (live-tap.ts). */
    liveTap: (roomId: number) => recorder.liveTap(roomId),
    /** Recordings that a quit would end. A room waiting for its broadcast is not one: the wait is kept and goes on at the next start. */
    active: (): number => recorder.list().filter(takesPlace).length,
    /** Resolves once every file is closed and the rooms still waiting for their broadcast are in the settings file. */
    stopAll: async (): Promise<void> => {
      const closing = recorder.stopAll()
      const clearing = replay.close().then(() => true, () => false)
      const errors: string[] = []
      const failure = await closing.then(() => '', (error: unknown) => error instanceof Error ? error.message : String(error))
      if (failure) errors.push(failure)
      if (!await clearing) errors.push('临时回看文件未能清理')
      await loaded
      try { await flushWaiting() } catch (error) { errors.push(String(error)) }
      if (failure || store.get().lastCloseError) {
        try { await store.change(({ lastCloseError: _, ...current }) => failure ? { ...current, lastCloseError: failure } : current) }
        catch (error) { errors.push(String(error)) }
      }
      try { await library?.close() } catch { errors.push('本地录像列表未能关闭') }
      if (errors.length) throw new Error(errors.join('\n'))
    },
    /** Resolves once the stored settings are read. */
    loaded,
  }
}
export type RecorderService = ReturnType<typeof createRecorderService>

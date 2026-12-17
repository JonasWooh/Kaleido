import { existsSync } from 'node:fs'
import { access, constants, mkdir, readFile, statfs } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'
import { atomicWrite } from '../atomic-file'
import { IPC } from '../../shared/ipc'
import { DEFAULT_RECORDER_SETTINGS, MAX_AUTO_RECORD_ROOMS, takesPlace, validAutoRooms, validRecordOptions, validRecordQn, validRecordRoom, validSplitMinutes, validWaitingRooms, type RecordPreview, type RecorderSettings, type RecorderSnapshot, type WaitingRecording } from '../../shared/recorder'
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

/** Free bytes where `folder` is or will be: asked of the nearest folder that exists. */
async function freeBytes(folder: string): Promise<number | undefined> {
  let at = folder
  while (!existsSync(at)) { const parent = dirname(at); if (parent === at) return undefined; at = parent }
  const stats = await statfs(at)
  return Number(stats.bavail) * Number(stats.bsize)
}

interface Options {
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
   * (offline, refused); throws when there is no such room.
   */
  canonical?: (roomId: number) => Promise<number | undefined>
}

/** A room on the automatic list the status read did not answer for is looked up again no sooner than this. */
const RELIST_RETRY_MS = 10 * 60_000

export function createRecorderService({ handle, file, videos, send, chooseFolder, reveal, playInfo, rooms, roomsPausedUntil, userAgent, ready, pictured, canonical }: Options) {
  const store = new RecorderStore(file)
  const loaded = store.load()
  const defaultFolder = join(videos, 'Kaleido')
  const folder = (): string => store.get().folder ?? defaultFolder
  const snapshot = (): RecorderSnapshot => {
    const liveCheck = recorder.liveCheck()
    return { ...(waitingSaveError ? { waitingSaveError } : {}), settings: store.get(), folder: folder(), defaultFolder, recordings: recorder.list(), crowded: recorder.waitingForPlace(), finished: recorder.finished(), shifts: recorder.shifts(),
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
    changed: () => send(IPC.recorderChanged, snapshot()),
    waitingChanged: saveWaiting, pictured, unanswered, roomsPausedUntil })
  const changed = (): RecorderSnapshot => { recorder.settingsChanged(); return snapshot() }
  // The waits kept from the last run are there before the first request is answered.
  void loaded.then(() => recorder.restore(store.get().waiting ?? []))
  // Rooms on the automatic list, and those waiting, are looked at from the start, once the login is there for the reads.
  void Promise.all([loaded, ready]).then(() => { recorder.settingsChanged(); return recorder.tick() }).catch(() => {})

  handle(IPC.recorderGet, async () => { await loaded; return snapshot() })
  handle(IPC.recorderStart, async (roomId: unknown, options: unknown) => {
    if (!validRecordRoom(roomId)) throw new Error('无效的直播间')
    if (!validRecordOptions(options)) throw new Error('无效的录像设置')
    await loaded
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
    if (on && fromNext && !store.get().autoRooms.includes(roomId) && await rooms([roomId]).then(found => found.get(roomId)?.liveStatus === 1, () => false)) recorder.leaveBroadcast(roomId)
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
    try { await mkdir(picked, { recursive: true }); await access(picked, constants.W_OK) } catch { throw new Error('这个文件夹无法写入，请换一个位置') }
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
    const [liveStatus, free] = await Promise.all([
      rooms([roomId]).then(found => found.get(roomId)?.liveStatus, () => undefined),
      freeBytes(folder()).catch(() => undefined)])
    return { ...(liveStatus !== undefined ? { liveStatus } : {}), ...(free !== undefined ? { freeBytes: free } : {}) }
  })
  handle(IPC.recorderReveal,async (roomId: unknown) => {
    // The file being written, or the last one of a recording that is over.
    const current = validRecordRoom(roomId) ? recorder.list().find(item => item.roomId === roomId)?.file ?? recorder.finished().find(item => item.roomId === roomId)?.file : undefined
    if (current && existsSync(current)) { await reveal(current, true); return }
    const target = folder()
    await mkdir(target, { recursive: true }).catch(() => {})
    await reveal(target, false)
  })

  return {
    observe: (roomId: number, liveStatus: number | undefined): void => recorder.observe(roomId, liveStatus),
    /** 回看: the files saved of the room's broadcast (see shift.ts), and word of the broadcast a picture is being played from. */
    shift: (roomId: number, tape?: string) => recorder.shift(roomId, tape),
    shifts: () => recorder.shifts(),
    broadcast: (roomId: number, liveTime: number | undefined): void => recorder.broadcast(roomId, liveTime),
    /** 回到最新: the room's recording connection, for the picture to start from (live-tap.ts). */
    liveTap: (roomId: number) => recorder.liveTap(roomId),
    /** Recordings that a quit would end. A room waiting for its broadcast is not one: the wait is kept and goes on at the next start. */
    active: (): number => recorder.list().filter(takesPlace).length,
    /** Resolves once every file is closed and the rooms still waiting for their broadcast are in the settings file. */
    stopAll: async (): Promise<void> => {
      const closing = recorder.stopAll()
      const errors: string[] = []
      const failure = await closing.then(() => '', (error: unknown) => error instanceof Error ? error.message : String(error))
      if (failure) errors.push(failure)
      await loaded
      try { await flushWaiting() } catch (error) { errors.push(String(error)) }
      if (failure || store.get().lastCloseError) {
        try { await store.change(({ lastCloseError: _, ...current }) => failure ? { ...current, lastCloseError: failure } : current) }
        catch (error) { errors.push(String(error)) }
      }
      if (errors.length) throw new Error(errors.join('\n'))
    },
    /** Resolves once the stored settings are read. */
    loaded,
  }
}
export type RecorderService = ReturnType<typeof createRecorderService>

import { randomUUID } from 'node:crypto'
import type { RecordingLibrary } from '../recording-library'
import { transportIndex } from './transport-index'
import { dirname, join } from 'node:path'
import { type Capacity, type DiskSpace, type diskSpace, SpaceEstimates, WriteRate } from './space'
import { NoStreamAddressError, StreamOfflineError, StreamUnplayableError, UnsupportedStreamError, type StreamSource } from '../bili/stream'
import type { RoomBase } from '../bili/room'
import { MAX_RECORDINGS, MIN_RECORD_FREE_BYTES, fileStamp, roomFolderName, type FinishedRecording, type LiveCheckFailure, type RecordOptions, type RecorderSettings, type RecordingState, type ShiftTimeline, type WaitingRecording, type WatchedRoom } from '../../shared/recorder'
import { captureFlv, captureHls, type CaptureDeps, type CaptureResult } from './capture'
import { LiveTap } from '../live-tap'
import { PICTURELESS_MS } from '../stream-readiness'
import { ShiftTape, type ShiftSource } from './shift'

/** Recording stops when less than this is free where the files go: a full system disk does worse than end a recording. */
export const MIN_FREE_BYTES = MIN_RECORD_FREE_BYTES
/** Waits before trying a broken stream again, by how many tries in a row brought nothing. */
const BACKOFF_MS = [1000, 2000, 4000, 8000, 15_000]
/** A connection that saved this much picture counts as having worked: the next break starts the waits over. */
const GOOD_MS = 30_000
/**
 * After a room's own "went live" push the play address may not be there yet, and the room's status read may still say
 * offline: for this long that is waited out instead of taken as the end.
 */
const LIVE_HINT_MS = 60_000
/** After a broadcast ended, the automatic list leaves the room alone this long: the status read lags behind the stream. */
const COOLDOWN_MS = 30_000
const TICK_MS = 10_000
/** A folder seen to have room this recently may take a new file without being looked at again (each tick looks). */
const FRESH_MS = 2 * TICK_MS
/** The automatic list is looked at every this many ticks (10 s): one request for 20 rooms, so a broadcast of a room that is not open is missed for 10 s at most. */
const AUTO_EVERY = 1
const BATCH = 20
/** How many ended recordings are remembered for the pages. */
const KEEP_FINISHED = 20
/** The pages hear about growing files at most this often. */
const NOTIFY_MS = 1000
/** 回看: what was saved of a broadcast that ended is kept this long for a picture still looking back into it. */
const SHIFT_KEEP_MS = 2 * 60 * 60_000
/** A streamer's name read this recently names a recording's folder without another status read. */
const NAME_FRESH_MS = 60_000
/**
 * A live room whose stream reads keep answering with nothing this can save (`UnsupportedStreamError`,
 * `NoStreamAddressError`, or closed to viewers: a password, locked by the site) is given up after this many answers in
 * a row spread over at least `UNSUPPORTED_MS`: an odd answer at the start of a broadcast is not the end, a
 * broadcast-long retry every 15 seconds, each with a status read of the endpoint other features share, helps no one.
 */
const UNSUPPORTED_TRIES = 3
const UNSUPPORTED_MS = 60_000
/** A stream read that found the room live with nothing this can save; see `UNSUPPORTED_TRIES`. */
const unsavable = (error: unknown): boolean => error instanceof UnsupportedStreamError || error instanceof NoStreamAddressError ||
  (error instanceof StreamUnplayableError && error.reason === 'restricted')

export interface RecorderDeps {
  /** The room's stream at this quality, with every codec allowed: nothing is decoded here. */
  playInfo: (roomId: number, qn: number) => Promise<StreamSource>
  /** Name and live state of up to 20 rooms in one read. */
  rooms: (roomIds: readonly number[]) => Promise<Map<number, RoomBase>>
  fetch: (url: string, init: RequestInit) => Promise<Response>
  userAgent: string
  settings: () => RecorderSettings
  /** The folder in use. */
  folder: () => string
  /** The chosen root before recording, the actual output directory while writing. */
  diskSpace?: typeof diskSpace
  exists: (path: string) => boolean
  /** Something the pages show has changed. */
  changed: () => void
  /** First successful media write, including a short file that flushes only on close. */
  mediaWritten?: (roomId: number) => void
  /** The rooms waiting for their next broadcast are other than they were: to be kept, so the wait outlasts a restart. */
  waitingChanged?: (waiting: WaitingRecording[]) => void
  /** 回到最新: a picture of the room is open, so a start may come from its recording connection (live-tap.ts). */
  pictured?: (roomId: number) => boolean
  /** Rooms of the automatic list a status read that succeeded said nothing of: a short number, or a room gone. */
  unanswered?: (roomIds: readonly number[]) => void
  /** Until when `rooms` refuses without asking (the site refused it, and other features share it); nothing when it asks. */
  roomsPausedUntil?: () => number | undefined
  /**
   * An open room's streamer and live state as its own connection last said, without a request; nothing for a room that
   * is not open. Names a recording's folder when no status read answers, and tells whether anything still hears of a
   * room (see `kept`).
   */
  openRoom?: (roomId: number) => { anchorName: string; liveStatus?: number; title?: string } | undefined
  library?: Pick<RecordingLibrary, 'record'>
  now?: () => number
  wait?: (ms: number, signal: AbortSignal) => Promise<void>
  stallMs?: number
}

interface Session {
  id: string
  title?: string
  state: RecordingState
  mediaWritten?: boolean
  abort: AbortController
  done: Promise<void>
  /** Until when "offline" is not believed (see `LIVE_HINT_MS`). */
  liveHintUntil: number
  /** Set from outside to end the session with this message. */
  failure?: string
  doneBytes: number
  doneMs: number
  closings: { path: string; done: Promise<void> }[]
  failedFiles?: string[]
  /** What this recording was asked to use in place of the settings. */
  options: RecordOptions
  /** The save location its files go to: the one whose free space matters to it, whatever the settings say by now. */
  folder?: string
  rate?: WriteRate
  /** Started by hand and there was no broadcast to record: it ends, and the room waits for its next one (see `Waiting`). */
  waits?: boolean
  /** When the wait it came out of began, if it did: kept when it goes back to waiting. */
  since?: number
  /** The FLV stream (quality and codec) last found to hold sound alone, and when: see `capture`. */
  pictureless?: { stream: string; at: number }
  /** 回看: what this recording adds its FLV files to (see `Recorder.tapes`); none before its first stream was found. */
  tape?: ShiftTape
}

/** A room started by hand with nothing to record: its next broadcast is recorded once, with what that start asked for. */
interface Waiting { options: RecordOptions; since: number; name: string }

const text = (error: unknown): string => error instanceof Error ? error.message : String(error)
/** The answer, or nothing once the session is stopped: a stop does not wait for a read that is on its way. */
const unlessStopped = <T>(work: Promise<T>, signal: AbortSignal): Promise<T | undefined> => new Promise((resolve, reject) => {
  const stop = (): void => resolve(undefined)
  work.then(value => { signal.removeEventListener('abort', stop); resolve(value) }, error => { signal.removeEventListener('abort', stop); reject(error) })
  if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true })
})
const sleep = (ms: number, signal: AbortSignal): Promise<void> => new Promise(resolve => {
  if (signal.aborted) { resolve(); return }
  const done = (): void => { clearTimeout(timer); signal.removeEventListener('abort', done); resolve() }
  const timer = setTimeout(done, ms)
  signal.addEventListener('abort', done, { once: true })
})

/**
 * 录像: one session per room for the length of one broadcast. A session finds the stream, saves it, and when the
 * stream breaks asks whether the room is still live: if so it connects again (a new file), if not it is over. Started
 * by hand, or by the automatic list when a listed room is found live.
 *
 * What is decided where, because the timing matters:
 * - `begin` adds the session before anything is awaited, so two starts of one room (a click and the automatic check in
 *   the same moment) cannot both get through.
 * - Every wait in a session ends when it is stopped, and after each one the session looks at the stop first: nothing is
 *   opened or written for a session that was stopped meanwhile.
 * - A room stopped by hand, or stopped by an error, is not started again by the automatic list during the same
 *   broadcast: only after it has been seen offline, or when it is started by hand or the settings change.
 * - A room started by hand while it has no broadcast is not refused: its session ends and the room waits. The looks
 *   that serve the automatic list find its next broadcast, which is then recorded once with what the start asked for.
 *   A stop ends the wait; so does the recording it leads to.
 */
export class Recorder {
  private readonly sessions = new Map<number, Session>()
  /** How a room's last recording failed; shown until it is started again or dismissed. */
  private readonly errors = new Map<number, RecordingState>()
  /**
   * Listed rooms the list leaves alone until they are seen offline, and why: `stopped`, its recording of this broadcast
   * was stopped by hand or by an error; `next`, it joined the list during this broadcast (see `leaveBroadcast`).
   */
  private readonly suppressed = new Map<number, 'stopped' | 'next'>()
  /**
   * What status reads and pushes last said of rooms on the list or waiting, and when: names the rows of rooms not
   * recorded, and the folder of a recording without another read. Rooms neither listed nor waiting are dropped.
   */
  private readonly seen = new Map<number, { name: string; namedAt: number; title?: string; live?: number; look: number }>()
  /** Looks at the automatic list begun so far: what was seen is dated by it, the clock can stand still between two. */
  private looks = 0
  /** The last look at the automatic list failed (refused, or no network): since which look, and until when it is refused. */
  private lookFailed?: { since: number; resumeAt?: number }
  private readonly cooldown = new Map<number, number>()
  private readonly issued = new Set<string>()
  /** Listed rooms seen live while every place was taken: said in the settings, started when a place frees. */
  private readonly crowded = new Set<number>()
  /** The last recording of a room that ended with picture saved, until the room is recorded again. */
  private readonly ended = new Map<number, FinishedRecording>()
  /**
   * 回看: by room, what was saved of its broadcast (see shift.ts). Kept when the recording stops, so the picture can
   * still look back into it and a recording started again later in the same broadcast goes on the same clock; replaced
   * when the room's next broadcast is recorded or played.
   */
  private readonly tapes = new Map<number, ShiftTape>()
  /** 回到最新: by room, the FLV connection being recorded, kept in memory a few seconds deep (live-tap.ts). */
  private readonly taps = new Map<number, LiveTap>()
  /** A replaced broadcast is addressable only by its original room and tape ID. */
  private readonly previous = new Map<string, { roomId: number; tape: ShiftTape }>()
  /** Rooms started by hand with nothing to record: each waits for its next broadcast. */
  private readonly waiting = new Map<number, Waiting>()
  /** Save locations last seen with enough room, and when; and those being looked at (see `roomFor`). */
  private readonly roomy = new Map<string, number>()
  private readonly looking = new Set<string>()
  private readonly estimates = new SpaceEstimates()
  private readonly now: () => number
  private readonly wait: (ms: number, signal: AbortSignal) => Promise<void>
  private timer?: ReturnType<typeof setInterval>
  private ticking = false
  /** `stopAll` is ending every session: the application is quitting. */
  private closing = false
  private shutdown?: Promise<void>
  /** Only the current batch needs invalidation. A push or a manual decision supersedes its result. */
  private checking = new Set<number>()
  private ticks = 0
  private notifyTimer?: ReturnType<typeof setTimeout>
  private lastNotify = 0

  constructor(private readonly deps: RecorderDeps) {
    this.now = deps.now ?? Date.now
    this.wait = deps.wait ?? sleep
  }

  /** The timer runs only while there is something for it to do: a recording, or a room on the automatic list. */
  private schedule(): void {
    if (this.closing) return
    const looked = this.waiting.size > 0 || this.deps.settings().autoRooms.length > 0
    // Nothing left to look at: a failure of the last looks is not said of the rooms added later, before their first look.
    if (!looked) this.lookFailed = undefined
    const needed = this.sessions.size > 0 || looked
    if (needed && !this.timer) { this.timer = setInterval(() => void this.tick(), TICK_MS); this.timer.unref?.() }
    else if (!needed && this.timer) { clearInterval(this.timer); this.timer = undefined }
  }

  list(): RecordingState[] {
    const waits = [...this.waiting].filter(([roomId]) => !this.sessions.has(roomId)).map(([roomId, { options, since, name }]): RecordingState => ({ roomId, name, phase: 'waiting', auto: false, startedAt: since, bytes: 0, ms: 0, files: 0,
      ...(options.qn !== undefined ? { qn: options.qn } : {}), ...(options.splitMinutes !== undefined ? { splitMinutes: options.splitMinutes } : {}) }))
    return [...[...this.sessions.values()].map(session => ({ ...session.state })), ...waits,
      ...[...this.errors.values()].filter(error => !this.sessions.has(error.roomId) && !this.waiting.has(error.roomId)).map(error => ({ ...error }))]
  }
  /** The waits as they are kept between runs. */
  private saveWaiting(): void {
    this.deps.waitingChanged?.([...this.waiting].map(([roomId, { options }]) => ({ roomId, ...(options.qn !== undefined ? { qn: options.qn } : {}), ...(options.splitMinutes !== undefined ? { splitMinutes: options.splitMinutes } : {}) })))
  }
  /** The waits kept from the last run. One for a room that was started or set to wait since then is not put back. */
  restore(waiting: readonly WaitingRecording[]): void {
    let added = false
    for (const { roomId, ...options } of waiting) {
      if (this.sessions.has(roomId) || this.waiting.has(roomId)) continue
      this.waiting.set(roomId, { options, since: this.now(), name: '' }); added = true
    }
    if (!added) return
    this.schedule()
    this.notify(true)
  }
  /**
   * Listed rooms not being recorded, as far as the rows of the list are concerned: the streamer's name once a read gave
   * it, and why nothing is recorded where that is known. `offline` is said only of what was seen since the looks last
   * began to fail (see `liveCheck`): older, it may no longer hold.
   */
  watched(): WatchedRoom[] {
    const out: WatchedRoom[] = [], failingSince = this.lookFailed?.since ?? -Infinity, now = this.now()
    for (const roomId of this.deps.settings().autoRooms) {
      if (this.sessions.has(roomId)) continue
      const seen = this.seen.get(roomId), held = this.suppressed.get(roomId)
      // Seen live with nothing held and no recording: a broadcast that just ended (`COOLDOWN_MS`), the read lagging.
      const offline = !!seen && seen.live !== undefined && seen.look >= failingSince && (seen.live !== 1 || (this.cooldown.get(roomId) ?? 0) > now)
      const state = held ?? (offline ? 'offline' : undefined)
      if (seen?.name || state) out.push({ roomId, ...(seen?.name ? { name: seen.name } : {}), ...(state ? { state } : {}) })
    }
    return out
  }
  /** The looks at rooms that are not open failed the last time, while there are rooms to look at; nothing otherwise. */
  liveCheck(): LiveCheckFailure | undefined {
    if (!this.lookFailed || (!this.waiting.size && !this.deps.settings().autoRooms.length)) return undefined
    return this.lookFailed.resumeAt !== undefined ? { resumeAt: this.lookFailed.resumeAt } : {}
  }
  /** Notes what a read or a push said of a room; true when a row would read differently. */
  private saw(roomId: number, name: string | undefined, live: number | undefined, title?: string): boolean {
    const before = this.seen.get(roomId), now = this.now(), look = this.looks
    if (!before) { this.seen.set(roomId, { name: name ?? '', title: live === 1 ? title : undefined, namedAt: name ? now : 0, ...(live !== undefined ? { live } : {}), look }); return !!name || live !== undefined }
    const changed = (!!name && name !== before.name) || (live !== undefined && ((live === 1) !== (before.live === 1) || before.live === undefined || before.look < (this.lookFailed?.since ?? -Infinity)))
    if (name) { before.name = name; before.namedAt = now }
    if (live === 1 && title !== undefined) before.title = title
    else if (live !== undefined && live !== 1) before.title = undefined
    if (live !== undefined) { before.live = live; before.look = look }
    return changed
  }
  space() { return this.estimates.current }
  recording(roomId: number): boolean { return this.sessions.has(roomId) }
  /** Rooms, listed or waiting for their broadcast, that are live but not recorded because as many as allowed are being recorded. */
  waitingForPlace(): number[] { return [...this.crowded] }
  finished(): FinishedRecording[] { return [...this.ended.values()].map(item => ({ ...item })) }
  private retire(roomId: number, tape: ShiftTape): void {
    tape.growing = false
    tape.overAt ??= this.now()
    this.tapes.delete(roomId)
    if (tape.parts.length) this.previous.set(tape.id, { roomId, tape })
  }

  private expired(tape: ShiftTape): boolean {
    return tape.overAt !== undefined && this.now() - tape.overAt > SHIFT_KEEP_MS
  }
  /**
   * A room's current tape is no longer kept. Ended, it is kept `SHIFT_KEEP_MS` from the end. Stopped by hand while the
   * broadcast went on, only a push or a look can say it ended, and a room that is neither open, listed nor waiting gets
   * neither: such a tape is kept `SHIFT_KEEP_MS` from the stop instead (2026-12-17; before, for the rest of the run).
   * One whose room is still heard of waits for the end as before, so a picture open on it is not cut short.
   */
  private stale(roomId: number, tape: ShiftTape): boolean {
    if (this.expired(tape)) return true
    if (tape.growing || tape.overAt !== undefined || tape.stoppedAt === undefined || this.now() - tape.stoppedAt <= SHIFT_KEEP_MS) return false
    return !!this.deps.openRoom && !this.deps.openRoom(roomId) && !this.waiting.has(roomId) && !this.deps.settings().autoRooms.includes(roomId)
  }

  /** An old request can still finish its own broadcast. Never fall back to the room's newer recording. */
  shift(roomId: number, id?: string): ShiftSource | undefined {
    const tape = this.tapes.get(roomId)
    if (id === undefined || tape?.id === id) return tape && !this.stale(roomId, tape) ? tape.source() : undefined
    const old = this.previous.get(id)
    if (!old || old.roomId !== roomId) return undefined
    if (this.expired(old.tape)) { this.previous.delete(id); return undefined }
    return old.tape.source()
  }
  /** 回看, as the pages are told of it: every broadcast with something to look back into. */
  shifts(): ShiftTimeline[] {
    const out: ShiftTimeline[] = []
    for (const [id, { tape }] of this.previous) if (this.expired(tape)) this.previous.delete(id)
    for (const [roomId, tape] of this.tapes) {
      if (this.stale(roomId, tape)) { this.tapes.delete(roomId); continue }
      const pieces = tape.pieces()
      if (pieces.length) out.push({ roomId, tape: tape.id, pieces, growing: tape.growing, ...(tape.overAt !== undefined ? { over: true } : {}) })
    }
    return out
  }
  /**
   * 回看: a picture of the room was just asked for, in the broadcast that began at `liveTime`. What was saved of an
   * earlier broadcast is not this one's past: a recording stopped by hand is not there to see its broadcast end.
   */
  broadcast(roomId: number, liveTime: number | undefined): void {
    const tape = this.tapes.get(roomId)
    if (!tape || tape.growing || tape.holds(liveTime) || (liveTime !== undefined && tape.liveTime !== undefined && liveTime < tape.liveTime)) return
    this.retire(roomId, tape)
    this.notify(true)
  }

  /**
   * By hand: also clears what kept the automatic list away from this room. `options` hold for this recording alone.
   * With no broadcast to record the room is left waiting for its next one, which replaces a wait it was already in.
   */
  start(roomId: number, options: RecordOptions = {}): void {
    if (this.closing) throw new Error('正在退出')
    this.checking.delete(roomId)
    if (this.sessions.has(roomId)) return
    if (this.sessions.size >= MAX_RECORDINGS) throw new Error(`最多同时录 ${MAX_RECORDINGS} 个直播间`)
    this.suppressed.delete(roomId); this.cooldown.delete(roomId)
    this.begin(roomId, false, false, options)
  }
  /** As many recordings as allowed are being made: `start` refuses. */
  full(): boolean { return this.sessions.size >= MAX_RECORDINGS }
  /**
   * By hand, for a room known to have no broadcast now while every place is taken (2026-12-17; before, refused like a
   * start): it waits for its next broadcast, as a start that found nothing leaves it. A wait takes no place, and a room
   * that waits goes live with every place taken is started once one frees (see `consider`).
   */
  book(roomId: number, options: RecordOptions = {}): void {
    if (this.closing) throw new Error('正在退出')
    this.checking.delete(roomId)
    if (this.sessions.has(roomId)) return
    this.suppressed.delete(roomId); this.cooldown.delete(roomId)
    this.errors.delete(roomId); this.crowded.delete(roomId); this.ended.delete(roomId)
    const name = this.waiting.get(roomId)?.name || this.seen.get(roomId)?.name || this.deps.openRoom?.(roomId)?.anchorName || ''
    this.waiting.set(roomId, { options, since: this.now(), name })
    this.saveWaiting()
    this.schedule()
    this.notify(true)
  }

  /** Stops a recording, or dismisses the note about a failed one. Resolves when its file is closed. */
  async stop(roomId: number): Promise<void> {
    this.checking.delete(roomId)
    const session = this.sessions.get(roomId)
    if (!session) {
      // Nothing runs: the wait for its next broadcast is ended, or the note about a failure put away. Ending a wait
      // keeps the automatic list from nothing: a listed room's next broadcast is still the list's.
      const waited = this.waiting.delete(roomId), noted = this.errors.delete(roomId)
      if (waited) { this.crowded.delete(roomId); this.saveWaiting(); this.schedule() }
      if (waited || noted) this.notify(true)
      return
    }
    // Stopped during a broadcast: the automatic list does not start it again until the room has been offline.
    if (this.deps.settings().autoRooms.includes(roomId)) this.suppressed.set(roomId, 'stopped')
    session.abort.abort()
    await session.done
  }

  stopAll(): Promise<void> {
    if (this.shutdown) return this.shutdown
    this.closing = true
    this.checking.clear()
    clearInterval(this.timer); this.timer = undefined
    clearTimeout(this.notifyTimer)
    const all = [...this.sessions.values()]
    this.shutdown = Promise.allSettled(all.map(session => session.done)).then(results => {
      const failures = results.flatMap((result, i) => {
        const { failure, state } = all[i]
        const message = result.status === 'rejected' ? text(result.reason) : failure
        const files = all[i].failedFiles?.join('、') ?? state.file ?? ''
        return message === undefined ? [] : [`房间 ${state.roomId} ${files} ${message}`]
      })
      if (failures.length) throw new Error(failures.join('\n'))
    })
    for (const session of all) session.abort.abort()
    return this.shutdown
  }

  /** The settings changed: a room that failed (a folder that could not be written, say) may be tried again. */
  settingsChanged(): void {
    if (this.closing) return
    this.checking.clear()
    for (const roomId of this.errors.keys()) this.suppressed.delete(roomId)
    this.errors.clear()
    const listed = new Set(this.deps.settings().autoRooms)
    for (const roomId of this.suppressed.keys()) if (!listed.has(roomId)) this.suppressed.delete(roomId)
    for (const roomId of this.seen.keys()) if (!listed.has(roomId) && !this.waiting.has(roomId) && !this.sessions.has(roomId)) this.seen.delete(roomId)
    for (const roomId of this.crowded) if (!listed.has(roomId) && !this.waiting.has(roomId)) this.crowded.delete(roomId)
    // Perhaps another save location: its room is looked at now, so the recordings' next files can go there.
    if (this.sessions.size) this.roomFor(this.deps.folder())
    this.schedule()
    this.notify(true)
  }

  /** A room's connection reported its live state: quicker than the next look at the automatic list. */
  observe(roomId: number, liveStatus: number | undefined): void {
    if (this.closing || liveStatus === undefined) return
    this.checking.delete(roomId)
    // Pushes come for every open room: only those the list or a wait looks out for are remembered.
    const shown = (this.seen.has(roomId) || this.waiting.has(roomId) || this.deps.settings().autoRooms.includes(roomId)) && this.saw(roomId, undefined, liveStatus)
    // One snapshot for what the push changed, however many things it changed.
    const changed = liveStatus !== 1 ? this.offline(roomId) : (this.consider(roomId, true), false)
    if (shown || changed) this.notify(true)
  }

  /** The room is seen offline. True when the pages are to be told; the caller tells them. */
  private offline(roomId: number): boolean {
    const freed = this.suppressed.delete(roomId)
    // 回看: what was saved of the broadcast before its recording was stopped has seen it end. (One still recorded
    // finds that out for itself.)
    const tape = this.tapes.get(roomId), ended = !!tape && !tape.growing && tape.overAt === undefined
    if (tape) tape.offline = true
    if (ended) tape!.overAt = this.now()
    return this.crowded.delete(roomId) || ended || freed
  }

  /**
   * Switched on in the room's own panel while it is live: the list takes the room from its next broadcast. The one that
   * is on is the panel's own button's to start, and must not begin by itself while a quality is being chosen there.
   */
  leaveBroadcast(roomId: number): void { this.checking.delete(roomId); if (!this.sessions.has(roomId)) this.suppressed.set(roomId, 'next') }

  /**
   * A room is live. One that waited for this is started with what it was asked to use: by hand, so not the list's, and
   * believed for a while whatever the first reads say (the look that found it live is ahead of its stream as often as a
   * push is). A listed one is started for the list. With every place taken either is remembered as waiting for one.
   */
  private consider(roomId: number, hinted: boolean): void {
    const waited = this.sessions.has(roomId) ? undefined : this.waiting.get(roomId)
    if (waited && this.sessions.size < MAX_RECORDINGS) { this.begin(roomId, false, true, waited.options, waited.since); return }
    if (!waited && this.wanted(roomId)) { this.begin(roomId, true, hinted); return }
    const waits = this.sessions.size >= MAX_RECORDINGS && !this.sessions.has(roomId) && (!!waited || (this.deps.settings().autoRooms.includes(roomId) && !this.suppressed.has(roomId)))
    if (waits && !this.crowded.has(roomId)) { this.crowded.add(roomId); this.notify(true) }
  }

  private wanted(roomId: number): boolean {
    return this.deps.settings().autoRooms.includes(roomId) && !this.sessions.has(roomId) && !this.suppressed.has(roomId) &&
      this.sessions.size < MAX_RECORDINGS && (this.cooldown.get(roomId) ?? 0) <= this.now()
  }

  private begin(roomId: number, auto: boolean, hinted: boolean, options: RecordOptions = {}, since?: number): void {
    if (this.closing) return
    this.checking.delete(roomId)
    this.errors.delete(roomId); this.crowded.delete(roomId); this.ended.delete(roomId)
    if (this.waiting.delete(roomId)) this.saveWaiting()
    const session: Session = { id: randomUUID(), state: { roomId, name: '', phase: 'connecting', auto, startedAt: this.now(), bytes: 0, ms: 0, files: 0,
      ...(options.qn !== undefined ? { qn: options.qn } : {}), ...(options.splitMinutes !== undefined ? { splitMinutes: options.splitMinutes } : {}) },
      abort: new AbortController(), done: Promise.resolve(), liveHintUntil: hinted ? this.now() + LIVE_HINT_MS : 0, doneBytes: 0, doneMs: 0, closings: [], options, ...(since !== undefined ? { since } : {}) }
    this.sessions.set(roomId, session)
    session.done = this.run(session).catch(error => { session.failure ??= text(error) }).then(() => this.finish(session))
    this.schedule()
    this.notify(true)
  }

  private finish(session: Session): void {
    const { roomId } = session.state
    if (session.state.files) this.deps.library?.record({ type: 'finish', showId: session.id, error: session.failure })
    if (this.sessions.get(roomId) === session) this.sessions.delete(roomId)
    this.estimates.invalidate(roomId, true)
    if (!this.sessions.size) this.issued.clear()
    // 回看: nothing adds to it now. Stopped by hand or by an error the broadcast goes on, and so may the recording;
    // ended by itself, the room was seen offline.
    if (session.tape) { session.tape.growing = false; session.tape.stoppedAt = this.now(); if (session.tape.offline || (session.failure === undefined && !session.abort.signal.aborted)) session.tape.overAt = this.now() }
    if (session.failure !== undefined) {
      this.errors.set(roomId, { ...session.state, phase: 'error', message: session.failure })
      // Not tried again by itself until the room has been offline: the same failure every 20 seconds helps no one.
      if (this.deps.settings().autoRooms.includes(roomId)) this.suppressed.set(roomId, 'stopped')
    } else if (session.abort.signal.aborted ? this.closing && session.since !== undefined && session.state.ms === 0 : session.waits) {
      // Nothing to record yet: the room waits, with what this start asked for. No pause before its next look: the
      // broadcast that begins a moment from now is the one this was asked to record. The same for a wait whose
      // recording was only connecting when the application quit: the next run goes on waiting.
      this.waiting.set(roomId, { options: session.options, since: session.since ?? session.state.startedAt, name: session.state.name })
      this.saveWaiting()
    } else {
      if (!session.abort.signal.aborted) this.cooldown.set(roomId, this.now() + COOLDOWN_MS)
      // Over with picture saved: remembered, so the pages can say so and show the file. A cancelled start is nothing to say.
      const { name, auto, bytes, ms, files, file } = session.state
      if (ms > 0) {
        this.ended.delete(roomId)
        this.ended.set(roomId, { roomId, name, auto, endedAt: this.now(), bytes, ms, files, ...(file ? { file } : {}) })
        for (const oldest of this.ended.keys()) { if (this.ended.size <= KEEP_FINISHED) break; this.ended.delete(oldest) }
      }
    }
    this.schedule()
    this.notify(true)
  }

  private async run(session: Session): Promise<void> {
    const { state } = session, { roomId } = state, signal = session.abort.signal
    // The look that found the room live read its name a moment ago: one more read of the shared status endpoint (which
    // the site refuses for everyone when it is asked too often) would only say the same.
    // `exists`: whether the site knows the room, as far as a read here said; undefined when none answered.
    // An open room's connection has the name too (2026-12-17): no read, and no folder named by the number alone while
    // the shared status read is refused.
    const cached = this.seen.get(roomId), open = this.deps.openRoom?.(roomId)
    let exists: boolean | undefined
    session.title = open?.title
    if (cached?.name && this.now() - cached.namedAt < NAME_FRESH_MS) { state.name = cached.name; session.title ||= cached.title; exists = true }
    else if (open?.anchorName) { state.name = open.anchorName; exists = true }
    else {
      try {
        const base = (await unlessStopped(this.deps.rooms([roomId]), signal))?.get(roomId)
        state.name = base?.anchorName ?? ''
        session.title = base?.title
        exists = !!base
        if (base && cached) this.saw(roomId, base.anchorName, base.liveStatus, base.title)
      } catch { state.name = cached?.name ?? '' /* else the folder is named by the room number alone */ }
    }
    // `unsupported`: stream reads in a row that found the room live with nothing this can save, the first at
    // `unsupportedSince` (`UNSUPPORTED_TRIES`, `UNSUPPORTED_MS`).
    let attempt = 0, saved = false, unsupported = 0, unsupportedSince = 0
    for (;;) {
      if (signal.aborted || session.failure !== undefined) return
      let source: StreamSource | undefined, problem = '', offline = false
      const asked = session.options.qn ?? this.deps.settings().qn
      // `offline`: the stream read itself said the room has no broadcast, which is the room's own answer (see below).
      try { source = await unlessStopped(this.deps.playInfo(roomId, asked), signal); unsupported = 0 } catch (error) {
        problem = text(error); offline = error instanceof StreamOfflineError
        if (!unsavable(error)) unsupported = 0
        else if (unsupported++ === 0) unsupportedSince = this.now()
      }
      if (signal.aborted || session.failure !== undefined) return
      // The read found the room live (an ended broadcast lists no streams at all), so the status read has nothing to add.
      if (unsupported >= UNSUPPORTED_TRIES && this.now() - unsupportedSince >= UNSUPPORTED_MS) {
        session.failure = saved ? `${problem}，录像已停止` : problem
        return
      }
      if (source?.liveStatus === 1 && source.format !== 'mp4' && source.urls.length) {
        // The folder whose room was looked at is the one the files go to (see `nextPath`), not whatever the settings say
        // a moment later. Moved since the last connection to a disk without room: it goes on where it was, if that has room.
        const wanted = this.deps.folder()
        if (!await this.lowSpace(wanted)) session.folder = wanted
        else if (!session.folder || session.folder === wanted || await this.lowSpace(session.folder)) { session.failure = `磁盘剩余空间不足 1 GB，${saved ? '录像已停止' : '没有开始录像'}`; return }
        if (signal.aborted) return
        // What the room gave, which is the quality asked for only where the room has it; kept with what was asked, so a
        // default changed since is not taken for what this connection wanted.
        if (source.qn > 0) { state.actualQn = source.qn; state.actualName = source.qualities.find(quality => quality.qn === source.qn)?.name; state.askedQn = asked }
        const result = await this.capture(session, source).catch((error): CaptureResult => ({ end: 'disk', error: text(error), ms: 0 }))
        delete session.rate
        this.estimates.invalidate(roomId)
        // Files closed in the background (splits) and the last one: a failure to write any of them ends the session.
        const files = session.closings.splice(0)
        const closed = await Promise.allSettled(files.map(file => file.done))
        const errors = closed.flatMap((outcome, i) => outcome.status === 'rejected' ? [{ path: files[i].path, message: text(outcome.reason) }] : [])
        if (result.end === 'disk' || errors.length) {
          if (errors.length) session.failedFiles = errors.map(error => error.path)
          const messages = new Set(errors.map(error => error.message))
          if (result.end === 'disk') messages.add(result.error || '文件写入失败')
          session.failure = `${[...messages].join('，')}，录像已停止`
          return
        }
        if (result.end === 'stopped' || signal.aborted) return
        // Picture was saved: the stream was there, so from here on "offline" is the end of the broadcast and is
        // believed at once, however lately the start was hinted at.
        if (result.ms > 0) { saved = true; session.liveHintUntil = 0 }
        if (result.ms >= GOOD_MS) attempt = 0
        problem = result.error ?? (result.end === 'stalled' ? '直播流中断' : '')
      } else {
        // No stream to save. Whether the broadcast is over is asked of the room itself, not guessed from the failure. The
        // stream read's own "no broadcast" is that answer (2026-12-17): the shared status read is asked only when the
        // stream read failed otherwise, so a refusal of that read (up to 10 minutes, shared with other features) or a
        // network failure no longer keeps an ended recording reconnecting, nor an early start from turning into a wait.
        // A start by hand with nothing saved still needs to know the room exists: the site says "no broadcast" of a
        // room number it does not know too. The read at the start answered that; asked again only if it did not, and
        // a refused or failed read leaves it known (the room waits, as before).
        let live: boolean | undefined = source || offline ? false : undefined, known = !!source || offline
        if (live === undefined && !unsupported) { try { const base = (await unlessStopped(this.deps.rooms([roomId]), signal))?.get(roomId); live = base?.liveStatus === 1; known = exists = !!base } catch { /* unknown: tried again */ } }
        else if (offline && !saved && !state.auto) {
          if (exists === undefined) { try { exists = !!(await unlessStopped(this.deps.rooms([roomId]), signal))?.has(roomId) } catch { /* not known not to exist */ } }
          known = exists !== false
        }
        if (signal.aborted) return
        if (live === false && this.now() >= session.liveHintUntil) {
          // Over, or not begun. An automatic start that found nothing just ends. One by hand is not refused for being
          // early: the room waits for its next broadcast (see `finish`). Only what no wait can mend is said as a
          // failure: a room the site does not know, and a broadcast that has no stream this can save.
          if (!saved && !state.auto) {
            if (source?.liveStatus === 1) session.failure = '当前没有可录制的直播流'
            else if (!known) session.failure = '未找到该直播间'
            else session.waits = true
          }
          return
        }
      }
      attempt++
      state.phase = saved ? 'reconnecting' : 'connecting'
      state.message = problem || undefined
      this.notify(true)
      await this.wait(BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length) - 1], signal)
    }
  }

  private capture(session: Session, source: StreamSource): Promise<CaptureResult> {
    const { state } = session, signal = session.abort.signal, settings = this.deps.settings
    let current = 0, currentMs = 0, connected = false
    // 回看: this connection's files go behind what was already saved of the same broadcast, by this recording or by
    // one stopped earlier. Another broadcast starts a tape of its own.
    let tape = this.tapes.get(state.roomId)
    if (!tape?.holds(source.liveTime) || this.stale(state.roomId, tape)) {
      if (tape) this.retire(state.roomId, tape)
      tape = new ShiftTape(source.liveTime)
      this.tapes.set(state.roomId, tape)
    }
    tape.liveTime ??= source.liveTime
    tape.overAt = undefined; tape.stoppedAt = undefined; tape.offline = false; tape.growing = true
    session.tape = tape
    const add = tape.join(state.actualName)
    const mediaWritten = (): void => {
      if (session.mediaWritten || this.sessions.get(state.roomId) !== session) return
      session.mediaWritten = true
      this.deps.mediaWritten?.(state.roomId)
    }
    const deps: CaptureDeps = {
      shift: part => {
        add(part)
        session.rate ??= new WriteRate(dirname(part.path))
        session.rate.track(part)
      },
      fetch: this.deps.fetch, userAgent: this.deps.userAgent, now: this.now, wait: this.wait, stallMs: this.deps.stallMs,
      // Asked at every keyframe, so a change of splitting holds for the file being written too: lowered, that file is
      // cut at the next keyframe once it is as long; raised, it goes on to the new length. Not only from the next break.
      get splitMs() { return (session.options.splitMinutes ?? settings().splitMinutes) * 60_000 },
      nextPath: extension => {
        // A new save location is taken by the next file once its free space was seen to be enough (`roomFor`); until
        // then the files go where the last one went, which is a folder that was looked at too.
        const wanted = this.deps.folder()
        if (wanted !== session.folder && (session.folder === undefined || this.roomFor(wanted))) session.folder = wanted
        const root = session.folder ?? wanted, folder = join(root, roomFolderName(state.name, state.roomId))
        // Retire the old estimate before the first notification names a
        // file on another disk. Only a file with actual media gets a meter.
        if (session.rate && session.rate.directory !== folder) {
          delete session.rate
          this.estimates.invalidate(state.roomId)
        }
        const stamp = fileStamp(new Date(this.now()))
        for (let n = 0; ; n++) {
          const path = join(folder, `${stamp}${n ? `-${n + 1}` : ''}.${extension}`)
          // Files open when their first bytes are written, so names given out a moment ago count as taken too.
          if (!this.issued.has(path) && !this.deps.exists(path)) { this.issued.add(path); return path }
        }
      },
      // Looked at when the connection ends; until then a failed close must not count as unhandled.
      closing: (done, path, kept) => {
        done.catch(() => {})
        session.closings.push({ done, path })
        if (kept && !session.mediaWritten) void done.then(mediaWritten, () => {})
        if (!kept || !this.deps.library) return
        const number = state.files
        // Only bytes confirmed by the file, not the recorder's write queue.
        const registered = (ok: boolean) => this.deps.library!.record({
          type: 'closed', showId: session.id, number,
          saved: { bytes: kept.file.written, ms: ok ? kept.ms : 0, index: ok && kept.shift ? transportIndex([kept.shift]) : undefined },
        })
        void done.then(() => registered(true), () => registered(false))
      },
      // A file is told of once picture or sound is in it (see `CaptureDeps.progress`): that is when it counts, when
      // its name is shown, and when the recording is said to have begun. One that never gets there is removed unseen.
      progress: update => {
        if (update.closed) { session.doneBytes += update.bytes; session.doneMs += update.ms; current = 0; currentMs = 0 }
        else {
          if (update.opened) {
            state.files++
            state.file = update.path
            this.deps.library?.record({ type: 'open', at: this.now(), number: state.files, path: update.path,
              gap: state.files > 1 && (!connected || update.continuous === false),
              show: { id: session.id, roomId: state.roomId, name: state.name, title: session.title ?? '',
                startedAt: state.startedAt, kind: state.auto ? 'auto' : 'manual' } })
            connected = true
          }
          // The open notification counts queued bytes. Subsequent progress follows an awaited flush.
          if (!update.opened) {
            session.rate?.noteWrite(this.now())
            mediaWritten()
          }
          current = update.bytes; currentMs = update.ms
        }
        state.bytes = session.doneBytes + current; state.ms = session.doneMs + currentMs
        const first = state.phase !== 'recording' && !update.closed
        if (first) { state.phase = 'recording'; state.message = undefined }
        this.notify(first || update.opened === true)
      },
    }
    if (source.format === 'hls') { delete state.soundOnly; return captureHls(source.urls, source.container ?? 'fmp4', deps, signal) }
    // An FLV stream can hold sound alone where the same quality over HLS has the picture (room 24904525's 原画,
    // 2026-12-08). A recording is for the picture: the HLS stream is saved in its place, and for a while the next
    // connections go straight to it. With no HLS at that quality the sound is saved, and the pages say that it is sound.
    const standIn = source.segmented?.find(item => item.codec === source.codec) ?? source.segmented?.[0]
    const stream = `${source.qn}:${source.codec ?? ''}`
    const known = session.pictureless?.stream === stream && this.now() - session.pictureless.at < PICTURELESS_MS
    const segmented = (): Promise<CaptureResult> => { delete state.soundOnly; return captureHls(standIn!.urls, standIn!.container ?? 'fmp4', deps, signal) }
    if (known && standIn) return segmented()
    if (known) state.soundOnly = true; else delete state.soundOnly
    // 回到最新: this connection's newest seconds, for a player of the room to start from (live-tap.ts).
    const tap = new LiveTap(state.roomId, source.qn, source.codec, this.now, () => this.deps.pictured?.(state.roomId) ?? true)
    this.taps.set(state.roomId, tap)
    deps.tap = tap
    const untap = (): void => {
      tap.end()
      if (this.taps.get(state.roomId) === tap) this.taps.delete(state.roomId)
      delete deps.tap
    }
    return captureFlv(source.urls, deps, signal, known ? undefined : () => {
      session.pictureless = { stream, at: this.now() }
      if (standIn) return false
      state.soundOnly = true
      return true
    }).then(result => { untap(); return result.end === 'no-picture' && standIn ? segmented() : result }, (error: unknown) => { untap(); throw error })
  }

  /** 回到最新: the room's recording connection as it comes in, while one is open. */
  liveTap(roomId: number): LiveTap | undefined { return this.taps.get(roomId) }

  private async checkSpace(folder: string, writing?: string, capacity?: Capacity): Promise<DiskSpace | undefined> {
    try { return await this.deps.diskSpace?.(folder, writing, capacity) }
    catch { return }
  }

  // Only a read of the root itself qualifies it for a move. A room's
  // subdirectory can be a link or mount with a different amount of space.
  private async lowSpace(folder: string): Promise<boolean> {
    const disk = await this.checkSpace(folder)
    const low = disk?.freeBytes !== undefined && disk.freeBytes < MIN_FREE_BYTES
    if (low) this.roomy.delete(folder)
    else this.roomy.set(folder, this.now())
    return low
  }

  /**
   * Whether a file may be opened in `folder` now. `nextPath` cannot wait, so it asks this: yes once the folder was seen
   * a moment ago to have room. Otherwise the folder is looked at now (also done when the settings change, and by every
   * tick while something records), and the file goes where the last one went.
   */
  private roomFor(folder: string): boolean {
    if (!this.deps.diskSpace || this.now() - (this.roomy.get(folder) ?? -Infinity) < FRESH_MS) return true
    if (!this.looking.has(folder)) { this.looking.add(folder); void this.lowSpace(folder).finally(() => this.looking.delete(folder)) }
    return false
  }

  /** Check each output directory once. A slow device cannot delay stopping
   * the other disks. A late result cannot stop a file that moved meanwhile. */
  private async checkWriters(): Promise<void> {
    const sessions = [...this.sessions.values()]
    const capacity: Capacity = new Map()
    const checks = new Map<string, Promise<DiskSpace | undefined>>()
    const readings = await Promise.all(sessions.map(async session => {
      const { folder, rate } = session
      if (!folder) return
      const key = rate?.directory ?? folder
      let check = checks.get(key)
      if (!check) { check = this.checkSpace(folder, rate?.directory, capacity); checks.set(key, check) }
      const disk = await check
      if (this.closing || session.abort.signal.aborted || folder !== session.folder || rate !== session.rate) return
      if (disk?.freeBytes !== undefined && disk.freeBytes < MIN_FREE_BYTES) {
        session.failure ??= '磁盘剩余空间不足 1 GB，录像已停止'
        session.abort.abort()
        return
      }
      if (rate) return { session, rate, disk }
    }))
    if (this.closing) return
    const now = this.now(), previous = this.estimates.current.length
    this.estimates.update(readings.flatMap(row => {
      if (!row || row.session.rate !== row.rate || row.session.abort.signal.aborted) return []
      return [{ roomId: row.session.state.roomId, disk: row.disk, rate: row.rate.sample(now, row.disk?.device) }]
    }), now)
    if (previous || this.estimates.current.length) this.notify(false)
    // A new save location is checked before a split can move any recording there.
    const wanted = this.deps.folder()
    if ([...this.sessions.values()].some(s => s.folder && s.folder !== wanted)) await this.lowSpace(wanted)
  }

  /** Every ten seconds while anything is recording, listed or waiting for its broadcast: the disk, and the rooms that may have gone live. */
  async tick(): Promise<void> {
    if (this.closing || this.ticking) return
    this.ticking = true
    try {
      if (this.sessions.size) await this.checkWriters()
      if (this.closing) return
      if (this.ticks++ % AUTO_EVERY === 0) await this.checkAuto()
    } finally { this.ticking = false }
  }

  private async checkAuto(): Promise<void> {
    const watching = new Set([...this.deps.settings().autoRooms, ...this.waiting.keys()])
    for (const roomId of this.seen.keys()) if (!watching.has(roomId) && !this.sessions.has(roomId)) this.seen.delete(roomId)
    const waiting = [...watching].filter(roomId => !this.sessions.has(roomId))
    const look = ++this.looks
    let failed = false, shown = false
    for (let at = 0; !this.closing && at < waiting.length; at += BATCH) {
      const batch = waiting.slice(at, at + BATCH)
      let found: Map<number, RoomBase>
      this.checking = new Set(batch)
      try { found = await this.deps.rooms(batch) } catch { this.checking.clear(); failed = true; continue }
      if (this.closing) return
      const listed = this.deps.settings().autoRooms
      const unanswered = batch.filter(roomId => !found.has(roomId) && listed.includes(roomId))
      if (unanswered.length) this.deps.unanswered?.(unanswered)
      for (const roomId of batch) {
        const base = found.get(roomId), current = this.checking.delete(roomId)
        // The name is remembered whatever happened meanwhile: the rows of the list are named by it. The live state only
        // if nothing newer came first: a push since the read was sent says more than the read.
        if (base && (listed.includes(roomId) || this.waiting.has(roomId)) && this.saw(roomId, base.anchorName, current ? base.liveStatus : undefined, base.title)) shown = true
        if (!current) continue
        // A wait kept from the last run has no name yet: the look that serves it brings one.
        const waited = this.waiting.get(roomId), name = base?.anchorName
        if (waited && !waited.name && name) { waited.name = name; shown = true }
        const live = base?.liveStatus
        if (live === undefined) continue
        if (live !== 1) { if (this.offline(roomId)) shown = true; continue }
        // Asked again now: the list, a click or a stop may have changed things while the read was on its way.
        this.consider(roomId, false)
      }
      // One snapshot for what a batch changed, sent before the next batch's read.
      if (shown) { this.notify(true); shown = false }
    }
    if (this.closing) return
    // Said once when the looks begin to fail, again when the refusal's end moves, and once when they work again. An
    // empty list says nothing either way. Each failure is not said: they repeat every ten seconds.
    const before = this.lookFailed
    if (failed) {
      const resumeAt = this.deps.roomsPausedUntil?.()
      if (!before || before.resumeAt !== resumeAt) { this.lookFailed = { since: before?.since ?? look, ...(resumeAt !== undefined ? { resumeAt } : {}) }; shown = true }
    } else if (before) { this.lookFailed = undefined; shown = true }
    if (shown) this.notify(true)
  }

  /** At once for a change of state; growing numbers at most once a second. */
  private notify(now: boolean): void {
    if (this.closing) return
    const send = (): void => { clearTimeout(this.notifyTimer); this.notifyTimer = undefined; this.lastNotify = this.now(); this.deps.changed() }
    if (now) { send(); return }
    if (this.notifyTimer) return
    const since = this.now() - this.lastNotify
    if (since >= NOTIFY_MS) send()
    else { this.notifyTimer = setTimeout(send, NOTIFY_MS - since); this.notifyTimer.unref?.() }
  }
}

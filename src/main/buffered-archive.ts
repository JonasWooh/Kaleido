import type { ArchivedRoom, HistoryPage, HistoryQuery, RoomEventBatch } from '@shared/types'

export interface AsyncArchive {
  append(batches: RoomEventBatch[]): Promise<void>
  boundary(roomId: number): Promise<number>
  page(roomId: number, query: HistoryQuery): Promise<HistoryPage>
  clear(roomId: number): Promise<void>
  rooms(): Promise<ArchivedRoom[]>
  remember(roomId: number, name: string): Promise<void>
  close(): Promise<void>
  /** Writes before returning, waiting at most `ms` (see ArchiveClient). Optional: a store without it is saved as usual. */
  appendNow?(batches: RoomEventBatch[], ms: number): 'saved' | 'failed' | 'timeout'
}

type PendingBatch = RoomEventBatch & { generation: number }
/**
 * Which rooms are saved, as the settings say at the moment it is called (index.ts: each room's choice, otherwise the
 * all-rooms switch). Asked when a batch is taken in; for a room whose choice is being switched, once the switch is done.
 */
export type RecordChoice = () => (roomId: number) => boolean
type HeldBatch = PendingBatch & { choice?: RecordChoice }
const PRESSURE_LIMIT = 20000
const WRITE_CHUNK = 500
/** Hard cap while writes keep failing; the oldest unsaved messages are dropped first. */
export const MAX_PENDING = 200_000
/** `dropped`: all dropped since saving last worked. `cause`: the write that failed last. */
export class ArchiveOverflowError extends Error {
  constructor(readonly dropped: number, cause?: unknown) {
    super(`本地记录持续保存失败，已丢弃最早的 ${dropped} 条待存消息`, cause === undefined ? undefined : { cause })
    this.name = 'ArchiveOverflowError'
  }
}
/** UI delivery and saving have separate clocks. Failed writes remain queued for the next attempt. */
export class BufferedArchive {
  private pending: PendingBatch[] = []
  private head = 0
  private count = 0
  private active?: Promise<void>
  /** Chunks of the flush under way not yet handed to the store, oldest first (emptied as it goes). */
  private unsent: PendingBatch[][] = []
  /** The chunk of that flush with the store now: until it is written, its rooms' end on disk is not known. */
  private sending?: PendingBatch[]
  private clearing?: Promise<void>
  private retryAfter = 0
  private pausedRooms = new Map<number | undefined, number>()
  private cancelTimer?: () => void
  /** A successful clear discards only batches accepted before that request, including failed writes. */
  private generation = 0
  /** Messages dropped since saving last worked, and why the last write failed: both go when a save succeeds. */
  private dropped = 0
  private lastFailure?: unknown
  constructor(private readonly store: AsyncArchive, private readonly onError: (error: unknown) => void = console.error,
    private readonly every: (callback: () => void, ms: number) => () => void = (callback, ms) => {
      const timer = setInterval(callback, ms); timer.unref?.(); return () => clearInterval(timer)
    },
    /** Called once when a complete save follows a failure, so a notice still waiting about it can be dropped. */
    private readonly onRecovered: () => void = () => {}) {}
  configure(seconds: number): void {
    this.cancelTimer?.()
    this.cancelTimer = this.every(() => { void this.flush().catch(this.onError) }, seconds * 1000)
  }
  /**
   * `choice`: which rooms are saved (without it, every room). Batches of a room whose choice is being switched wait
   * until the switch is done and are then kept or dropped by the new choice (`withRecordingPaused`).
   */
  enqueue(batches: RoomEventBatch[], choice?: RecordChoice): void {
    let keep: ((roomId: number) => boolean) | undefined
    const retained: PendingBatch[] = []
    for (const b of batches) {
      // Rooms that are not saved (the default) are passed over before any copying.
      const switching = this.pausedRooms.has(undefined) || this.pausedRooms.has(b.roomId)
      if (!switching && choice && !(keep ??= choice())(b.roomId)) continue
      const events = b.events.filter((e) => e.kind !== 'superchat-delete')
      if (!events.length) continue
      const batch = { generation: this.generation, roomId: b.roomId, events }
      if (switching) this.hold({ ...batch, choice })
      else retained.push(batch)
    }
    this.take(retained)
  }
  private take(retained: PendingBatch[]): void {
    if (!retained.length) return
    for (const batch of retained) this.pending.push(batch)
    this.count += retained.reduce((sum, b) => sum + b.events.length, 0)
    this.limit()
    if (this.count >= PRESSURE_LIMIT && !this.active && !this.clearing && Date.now() >= this.retryAfter) void this.flush().catch(this.onError)
  }
  /** Batches that arrived while their room's choice was being switched, oldest first. */
  private held: HeldBatch[] = []
  private heldCount = 0
  private hold(batch: HeldBatch): void {
    this.held.push(batch)
    this.heldCount += batch.events.length
    // A switch that never finishes (a disk that does not answer) must not hold messages without end either.
    let dropped = 0
    while (this.heldCount > MAX_PENDING) { const first = this.held.shift()!; this.heldCount -= first.events.length; dropped += first.events.length }
    if (dropped) { this.dropped += dropped; this.onError(new ArchiveOverflowError(this.dropped, this.lastFailure)) }
  }
  /** Hands on held batches whose rooms are no longer being switched (all of them: `all`), by the choice as it is now. */
  private release(all = false): void {
    if (!this.held.length || (!all && this.pausedRooms.has(undefined))) return
    const ready: HeldBatch[] = [], still: HeldBatch[] = []
    for (const batch of this.held) (!all && this.pausedRooms.has(batch.roomId) ? still : ready).push(batch)
    if (!ready.length) return
    this.held = still
    this.heldCount = still.reduce((sum, b) => sum + b.events.length, 0)
    const choices = new Map<RecordChoice, (roomId: number) => boolean>()
    this.take(ready.filter(({ choice, roomId }) => {
      if (!choice) return true
      let keep = choices.get(choice)
      if (!keep) choices.set(choice, keep = choice())
      return keep(roomId)
    }).map(({ generation, roomId, events }) => ({ generation, roomId, events })))
  }
  /**
   * Flush records accepted before the switch. Keep accepting other rooms during a single-room switch; the room being
   * switched (every room, for the all-rooms switch) keeps receiving too, and what it receives meanwhile is decided by
   * the choice once the switch is done, so nothing is saved under the old choice or lost. When saving fails the switch
   * still happens: what is queued was taken in under the old choice and is saved later, as it is.
   */
  async withRecordingPaused<T>(roomId: number | undefined, update: () => Promise<T>): Promise<T> {
    this.pausedRooms.set(roomId, (this.pausedRooms.get(roomId) ?? 0) + 1)
    try {
      await this.trySave()
      return await update()
    } finally {
      const remaining = this.pausedRooms.get(roomId)! - 1
      if (remaining) this.pausedRooms.set(roomId, remaining)
      else this.pausedRooms.delete(roomId)
      this.release()
    }
  }
  private limit(): void {
    let excess = this.count - MAX_PENDING
    if (excess <= 0) return
    const dropped = excess
    while (excess > 0) {
      const first = this.pending[this.head]
      if (first.events.length <= excess) { delete this.pending[this.head++]; excess -= first.events.length }
      else { this.pending[this.head] = { ...first, events: first.events.slice(excess) }; excess = 0 }
    }
    if (this.head * 2 >= this.pending.length) {
      this.pending = this.pending.slice(this.head)
      this.head = 0
    }
    this.count = MAX_PENDING
    this.dropped += dropped
    this.onError(new ArchiveOverflowError(this.dropped, this.lastFailure))
  }
  private saved(): void {
    if (this.lastFailure === undefined && !this.dropped) return
    this.dropped = 0; this.lastFailure = undefined
    this.onRecovered()
  }
  flush(): Promise<void> {
    if (this.active) return this.active
    if (this.clearing) return this.clearing.catch(() => {}).then(() => this.flush())
    if (!this.count) return Promise.resolve()
    const batches = this.pending.slice(this.head)
    this.pending = []; this.head = 0; this.count = 0
    const chunks: PendingBatch[][] = []
    let chunk: PendingBatch[] = [], remaining = WRITE_CHUNK
    for (const batch of batches) for (let offset = 0; offset < batch.events.length;) {
      const size = Math.min(remaining, batch.events.length - offset)
      chunk.push({ generation: batch.generation, roomId: batch.roomId, events: batch.events.slice(offset, offset + size) })
      offset += size; remaining -= size
      if (!remaining) { chunks.push(chunk); chunk = []; remaining = WRITE_CHUNK }
    }
    if (chunk.length) chunks.push(chunk)
    this.unsent = chunks
    this.active = (async () => {
      // Taken off before it is handed over: saveNow may take what is still here, never a chunk already with the store.
      for (let next = chunks.shift(); next; next = chunks.shift()) {
        this.sending = next
        try { await this.store.append(next) }
        catch (error) {
          const retry = [next, ...chunks.splice(0)].flat()
          this.pending = retry.concat(this.pending.slice(this.head))
          this.head = 0
          this.count += retry.reduce((sum, b) => sum + b.events.length, 0)
          this.lastFailure = error
          this.limit()
          this.retryAfter = Date.now() + 5000
          throw error
        }
      }
      this.saved()
    })().finally(() => { this.active = undefined; this.sending = undefined })
    return this.active
  }
  async sync(): Promise<void> { if (this.active) await this.active; await this.flush() }
  /**
   * `sync` for a read or a switch that must not wait on a disk that refuses writes: a failed write is reported, not
   * thrown, and within the 5 s after one nothing is tried again. What follows sees what is on disk; the rest stays queued.
   * Resolves false when something could not be written.
   */
  async trySave(): Promise<boolean> {
    // A save under way that fails is reported by whoever started it.
    if (this.active) await this.active.catch(() => {})
    if (Date.now() < this.retryAfter) return !this.count
    try { await this.flush(); return true }
    catch (error) { this.onError(error); return false }
  }
  /** Whether messages of the room are waiting to be saved, here or in the save under way. */
  private holds(roomId: number): boolean {
    for (let i = this.head; i < this.pending.length; i++) if (this.pending[i].roomId === roomId) return true
    if (this.sending?.some(batch => batch.roomId === roomId)) return true
    return this.unsent.some(chunk => chunk.some(batch => batch.roomId === roomId))
  }
  /**
   * The Windows session is ending and the process may be ended once this turn is over: everything waiting goes to the
   * store in one write, and this returns only when it is on disk or `ms` have passed. That includes the chunks of a save
   * under way not yet sent (Windows asks `query-session-end` first, which starts one); the chunk it is writing is ahead
   * in the store's queue. While a room is being cleared nothing is handed over, so nothing it removes comes back.
   * A refused write stays queued for the ordinary save that may still follow.
   */
  saveNow(ms: number): 'saved' | 'failed' | 'timeout' | 'none' {
    if (!this.clearing) this.release(true)
    if ((!this.count && !this.unsent.length) || this.clearing || !this.store.appendNow) return 'none'
    const batches = this.unsent.splice(0).flat().concat(this.pending.slice(this.head))
    this.pending = []; this.head = 0; this.count = 0
    let result: 'saved' | 'failed' | 'timeout'
    try { result = this.store.appendNow(batches, ms) }
    catch (error) { this.lastFailure = error; this.onError(error); result = 'failed' }
    if (result === 'failed') {
      this.pending = batches.concat(this.pending)
      this.count += batches.reduce((sum, b) => sum + b.events.length, 0)
    } else if (result === 'saved') this.saved()
    return result
  }
  /**
   * Where the room's saved records end. Unknown (rejected) while some of its messages could not be saved. Other rooms'
   * waiting messages are not saved first: a chunk already handed to the store is ahead of this question in its queue.
   */
  async boundary(roomId: number): Promise<number> {
    if (this.holds(roomId) && !await this.trySave() && this.holds(roomId)) throw new Error('本地记录尚未保存完')
    return this.store.boundary(roomId)
  }
  /**
   * `boundary`, if it is known within `ms`: the store may be busy for a while (compacting, a large first merge).
   * Otherwise undefined, and the room opens without it (its column then finds its place from its own messages).
   */
  boundaryWithin(roomId: number, ms: number): Promise<number | undefined> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => resolve(undefined), ms)
      this.boundary(roomId).then(value => { clearTimeout(timer); resolve(value) }, error => { clearTimeout(timer); reject(error) })
    })
  }
  async page(roomId: number, query: HistoryQuery): Promise<HistoryPage> { await this.trySave(); return this.store.page(roomId, query) }
  async rooms(): Promise<ArchivedRoom[]> { await this.trySave(); return this.store.rooms() }
  remember(roomId: number, name: string): Promise<void> { return this.store.remember(roomId, name) }
  clear(roomId: number): Promise<void> {
    const boundary = ++this.generation
    const before = this.clearing ?? this.active
    const clear = (before ?? Promise.resolve()).catch(() => {}).then(async () => {
      await this.store.clear(roomId)
      this.pending = this.pending.slice(this.head).filter(b => b.roomId !== roomId || b.generation >= boundary)
      this.head = 0
      this.count = this.pending.reduce((sum, b) => sum + b.events.length, 0)
      this.held = this.held.filter(b => b.roomId !== roomId || b.generation >= boundary)
      this.heldCount = this.held.reduce((sum, b) => sum + b.events.length, 0)
    })
      .finally(() => { if (this.clearing === clear) this.clearing = undefined })
    this.clearing = clear
    return clear
  }
  /** A switch still under way when the app closes: what its rooms received is decided by the choice as it is now. */
  async close(): Promise<void> { this.cancelTimer?.(); this.release(true); try { await this.sync() } finally { await this.store.close() } }
}

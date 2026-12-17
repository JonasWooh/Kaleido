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
  enqueue(batches: RoomEventBatch[]): void {
    if (this.pausedRooms.has(undefined)) return
    const retained = batches.filter(({ roomId }) => !this.pausedRooms.has(roomId))
      .map((b) => ({ generation: this.generation, roomId: b.roomId, events: b.events.filter((e) => e.kind !== 'superchat-delete') })).filter((b) => b.events.length)
    for (const batch of retained) this.pending.push(batch)
    this.count += retained.reduce((sum, b) => sum + b.events.length, 0)
    this.limit()
    if (this.count >= PRESSURE_LIMIT && !this.active && !this.clearing && Date.now() >= this.retryAfter) void this.flush().catch(this.onError)
  }
  /**
   * Flush records accepted before the switch. Keep accepting other rooms during a single-room switch. When saving
   * fails the switch still happens: what is queued was taken in under the old choice and is saved later, as it is.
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
    })().finally(() => { this.active = undefined })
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
  /** Where the room's saved records end. Unknown (rejected) while some of its messages could not be saved. */
  async boundary(roomId: number): Promise<number> {
    if (!await this.trySave() && this.holds(roomId)) throw new Error('本地记录尚未保存完')
    return this.store.boundary(roomId)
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
    })
      .finally(() => { if (this.clearing === clear) this.clearing = undefined })
    this.clearing = clear
    return clear
  }
  async close(): Promise<void> { this.cancelTimer?.(); try { await this.sync() } finally { await this.store.close() } }
}

import { mkdir, open, rm, type FileHandle } from 'node:fs/promises'
import { dirname } from 'node:path'

/** Written out once this much is waiting, or once a second (see `due`). */
export const FLUSH_BYTES = 256 * 1024
export const FLUSH_MS = 1000

/** The disk refused: no room left, no permission, the folder is gone. Trying again will not help by itself. */
export class DiskError extends Error {}
const diskError = (error: unknown): DiskError => {
  const code = (error as NodeJS.ErrnoException)?.code
  return new DiskError(code === 'ENOSPC' ? '磁盘已满' : code === 'EPERM' || code === 'EACCES' ? '没有写入保存位置的权限' : code === 'ENOENT' ? '保存位置不存在' : `写入失败（${code ?? (error instanceof Error ? error.message : String(error))}）`)
}

/**
 * One file of a recording. Bytes are collected as they come and written in large pieces, and only up to the last
 * `mark()` (a complete tag or segment): whatever happens to the app or the computer, the file on disk ends on a whole
 * one and plays. Nothing is read back and nothing needs finishing, apart from the optional length a clean end writes
 * into the header.
 *
 * `flush()` is awaited by the reader of the stream, so a slow disk slows the download instead of filling memory.
 */
export class PartFile {
  private pieces: Uint8Array[] = []
  private waiting = 0
  private safePieces = 0
  private safeBytes = 0
  private handle?: FileHandle
  private chain: Promise<void> = Promise.resolve()
  private failure?: unknown
  private lastFlush: number
  /** Bytes on disk. */
  written = 0
  /** End of the newest whole tag or segment, including the batch waiting for disk.
   * A clip takes this boundary at the click and flushes exactly that prefix. */
  complete = 0
  completeMs?: number
  /** Bytes taken in, on disk or not. */
  taken = 0

  constructor(readonly path: string, private readonly now: () => number = Date.now, handle?: FileHandle) {
    this.lastFlush = now()
    this.handle = handle
  }

  write(bytes: Uint8Array): void { this.pieces.push(bytes); this.waiting += bytes.length; this.taken += bytes.length }
  /** Everything written so far is whole: it may go to disk. */
  mark(ms?: number): void {
    this.safePieces = this.pieces.length; this.safeBytes = this.waiting
    this.complete = this.taken; this.completeMs = ms
  }
  /** Enough is waiting, or it has waited long enough. */
  get due(): boolean { return this.safeBytes >= FLUSH_BYTES || (this.safeBytes > 0 && this.now() - this.lastFlush >= FLUSH_MS) }

  flush(): Promise<void> {
    if (this.safeBytes > 0) {
      // One buffer, one write: on Windows a vectored write is one system call per piece, and a tag is two pieces.
      const out = Buffer.allocUnsafe(this.safeBytes)
      let at = 0
      for (let i = 0; i < this.safePieces; i++) { out.set(this.pieces[i], at); at += this.pieces[i].length }
      this.pieces.splice(0, this.safePieces)
      this.waiting -= this.safeBytes; this.safePieces = 0; this.safeBytes = 0
      this.lastFlush = this.now()
      this.queue(async () => {
        if (!this.handle) { await mkdir(dirname(this.path), { recursive: true }); this.handle = await open(this.path, 'wx') }
        const start = this.written
        try { await this.writeAll(this.handle, out, start) }
        catch (error) {
          // A partial tag is not a usable end. Keep the previously completed prefix if the disk permits it.
          await this.handle.truncate(start).catch(() => {})
          throw error
        }
        this.written += out.length
      })
    }
    return this.settled()
  }

  private async writeAll(handle: FileHandle, bytes: Uint8Array, at: number): Promise<void> {
    for (let offset = 0; offset < bytes.length;) {
      const remaining = bytes.length - offset
      const { bytesWritten } = await handle.write(bytes, offset, remaining, at + offset)
      if (!Number.isSafeInteger(bytesWritten) || bytesWritten <= 0 || bytesWritten > remaining) throw new Error('文件写入未完成')
      offset += bytesWritten
    }
  }

  /** Puts bytes over places already on disk (the length and the keyframes in an FLV description); the file goes on growing at its end. */
  patch(patches: readonly { at: number; bytes: Uint8Array }[]): void {
    if (patches.length) this.queue(() => this.overwrite(patches))
  }
  private async overwrite(patches: readonly { at: number; bytes: Uint8Array }[]): Promise<void> {
    for (const patch of patches) if (this.handle && this.written >= patch.at + patch.bytes.length) await this.writeAll(this.handle, patch.bytes, patch.at)
  }

  /**
   * Writes what is whole, puts `patches` at places already written, and closes.
   * A file that never got `keepFrom` bytes holds nothing to watch and is removed.
   */
  close(patches: readonly { at: number; bytes: Uint8Array }[] = [], keepFrom = 1): Promise<void> {
    void this.flush().catch(() => {})
    this.pieces = []; this.waiting = 0; this.safePieces = 0; this.safeBytes = 0
    this.queue(async () => {
      const handle = this.handle
      if (!handle) return
      try { await this.overwrite(patches) }
      finally { this.handle = undefined; await handle.close() }
      if (this.written < keepFrom) await rm(this.path, { force: true })
    }, true)
    return this.settled()
  }

  /** A step after a failed one is skipped, except closing: the handle must not stay open. */
  private queue(step: () => Promise<void>, always = false): void {
    this.chain = this.chain.then(async () => {
      if (this.failure !== undefined && !always) return
      try { await step() } catch (error) { this.failure ??= diskError(error) }
    })
  }
  private settled(): Promise<void> { return this.chain.then(() => { if (this.failure !== undefined) throw this.failure }) }
}

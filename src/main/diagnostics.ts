import { appendFile, mkdir, rename, stat } from 'node:fs/promises'
import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { inspect } from 'node:util'

/** Two files of this size at most (`main.log` and the one before it), so the folder never passes about 2 MB. */
export const LOG_FILE_BYTES = 1024 * 1024
const FLUSH_MS = 2000
const MAX_LINE = 2000
/** A fault that repeats (a push that fails to parse, a socket that keeps dropping) must not fill memory between writes. */
const MAX_PENDING = 500

/**
 * What the main process warned about, kept on disk so a problem on someone else's computer can be looked at afterwards.
 * Lines wait in memory and are written together every two seconds, never in the caller's turn: a warning in the danmaku
 * path costs one string and an array push. Nothing is read back by the app; the files sit in `logs` under the data folder.
 */
export class LogFile {
  private pending: string[] = []
  private dropped = 0
  private size: number | undefined
  private timer: ReturnType<typeof setTimeout> | undefined
  private writing: Promise<void> = Promise.resolve()
  readonly file: string

  constructor(private readonly dir: string, private readonly limit = LOG_FILE_BYTES, private readonly now: () => Date = () => new Date()) {
    this.file = join(dir, 'main.log')
  }

  write(level: string, parts: readonly unknown[]): void {
    if (this.pending.length >= MAX_PENDING) { this.dropped++; return }
    let text = parts.map(part => typeof part === 'string' ? part : part instanceof Error ? part.stack || part.message : inspect(part, { depth: 3, breakLength: Infinity })).join(' ')
    if (text.length > MAX_LINE) text = `${text.slice(0, MAX_LINE)}…`
    this.pending.push(`${this.now().toISOString()} ${level} ${text.replace(/\r?\n/g, '\n  ')}\n`)
    this.timer ??= setTimeout(() => { this.timer = undefined; void this.flush() }, FLUSH_MS)
    this.timer.unref?.()
  }

  private take(): string {
    const lines = this.pending
    this.pending = []
    if (this.dropped) { lines.push(`${this.now().toISOString()} warn ${this.dropped} more lines were not kept\n`); this.dropped = 0 }
    return lines.join('')
  }

  /** Writes what is waiting. One write at a time, in order; a failure (disk full, folder gone) loses those lines only. */
  flush(): Promise<void> {
    clearTimeout(this.timer); this.timer = undefined
    this.writing = this.writing.then(async () => {
      const text = this.take()
      if (!text) return
      try {
        await mkdir(this.dir, { recursive: true })
        this.size ??= await stat(this.file).then(info => info.size, () => 0)
        if (this.size + Buffer.byteLength(text) > this.limit) {
          await rename(this.file, join(this.dir, 'main.1.log')).catch(() => {})
          this.size = 0
        }
        await appendFile(this.file, text)
        this.size += Buffer.byteLength(text)
      } catch { /* A log that cannot be written must never become a fault of its own. */ }
    })
    return this.writing
  }

  /** At exit or on a fatal error, when there may be no later turn of the event loop to write in. */
  flushSync(): void {
    clearTimeout(this.timer); this.timer = undefined
    const text = this.take()
    if (!text) return
    try { mkdirSync(this.dir, { recursive: true }); appendFileSync(this.file, text) } catch { /* see flush */ }
  }
}

/**
 * Copies warnings and errors to the log and keeps a fault in one callback from ending the app. Without a handler
 * Electron answers an uncaught exception in the main process with its own raw error box; here the app keeps running and
 * the fault is on record. `console.log` and `console.debug` are left alone (start-up timing, per-request detail).
 */
export function installDiagnostics(dir: string, header: string): LogFile {
  const log = new LogFile(dir)
  log.write('info', [header])
  for (const level of ['warn', 'error'] as const) {
    const original = console[level].bind(console)
    console[level] = (...parts: unknown[]) => { original(...parts); log.write(level, parts) }
  }
  process.on('uncaughtException', error => { console.error('[fatal] uncaught exception', error); log.flushSync() })
  process.on('unhandledRejection', reason => { console.error('[fatal] unhandled rejection', reason) })
  process.on('exit', () => log.flushSync())
  return log
}

import { appendFile, mkdir, rename, stat } from 'node:fs/promises'
import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { inspect } from 'node:util'
import { homedir } from 'node:os'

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

/** Lines a page may add to the log in one stretch of PAGE_WINDOW_MS; a page that keeps failing must not push out the rest. */
export const PAGE_LINES = 20
export const PAGE_WINDOW_MS = 10 * 60_000

/** The parts of a WebContents the log listens to (structural, so tests need no Electron). */
export interface WatchedPage {
  readonly id: number
  getURL(): string
  on(event: string, listener: (...args: any[]) => void): unknown
}
type Write = (level: 'warn' | 'error', parts: unknown[]) => void

/** Names a page in the log without its address: a packaged page's path holds the user's name. */
function pageName(page: WatchedPage): string {
  let url = ''
  try { url = page.getURL() } catch { /* destroyed */ }
  const view = /#([\w-]+)/.exec(url)?.[1]
  return `page ${page.id}${view ? ` #${view}` : ''}`
}
const fileName = (source: unknown): string => typeof source === 'string' ? source.split(/[\\/]/).pop()?.split('?')[0] ?? '' : ''
const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** The home folder in every spelling a message may carry it (`C:\Users\x`, `C:/Users/x`, `C:/Users/x%20y`). */
function homePattern(home: string): RegExp | undefined {
  if (home.length < 4) return undefined
  const slashed = home.replace(/\\/g, '/')
  return new RegExp([...new Set([home, slashed, encodeURI(slashed)])].map(escaped).join('|'), 'gi')
}
/**
 * A path or file address inside a message (a stack, "Cannot find module …") is cut to its file name for the same reason:
 * the home folder goes first (it may hold spaces), then a drive path or `/Users/…` or `/home/…` path keeps its last part.
 */
export function withoutPaths(text: string, home: RegExp | undefined): string {
  return (home ? text.replace(home, '~') : text).replace(
    /(?:file:\/\/\/?)?(?:\b[A-Za-z]:|~|\/(?:Users|home))(?:[\\/][^\s\\/'"()<>]+)*[\\/]([^\s\\/'"()<>]+)/g, '$1')
}

/**
 * What the pages leave in the log: their errors (an uncaught exception, a React fault, a `console.error`), a page that
 * stops responding or comes back, a preload that fails and a page process that ends (crash, out of memory, killed).
 * Before this the log held only the main process's side, and a report of 界面意外退出 said nothing about why.
 * Failed resource loads (an avatar that is gone) are not faults of the app and are left out. All pages together add at
 * most PAGE_LINES lines in PAGE_WINDOW_MS, a line that repeats the previous one is counted, not written.
 */
export function pageDiagnostics(write: Write, now: () => number = Date.now, home = homedir()): (page: WatchedPage) => void {
  const homeAt = homePattern(home)
  let since = -Infinity, lines = 0, dropped = 0, last = ''
  const note = (level: 'warn' | 'error', text: string): void => {
    const at = now()
    if (at - since >= PAGE_WINDOW_MS) {
      if (dropped) write('warn', [`[page] ${dropped} more lines were not kept`])
      // `last` too: a fault that keeps coming back is written once per stretch, not only the count of it.
      since = at; lines = 0; dropped = 0; last = ''
    }
    if (text === last || lines >= PAGE_LINES) { dropped++; return }
    last = text; lines++
    write(level, [text])
  }
  return page => {
    page.on('console-message', (details: { level?: unknown; message?: unknown; lineNumber?: unknown; sourceId?: unknown } | undefined) => {
      if (details?.level !== 'error') return
      const raw = String(details.message ?? '')
      if (/^Failed to load resource\b/.test(raw)) return
      const message = withoutPaths(raw, homeAt)
      const source = fileName(details.sourceId)
      note('error', `[${pageName(page)}] ${message.length > 600 ? `${message.slice(0, 600)}…` : message}${source ? ` (${source}:${String(details.lineNumber ?? '')})` : ''}`)
    })
    page.on('unresponsive', () => note('warn', `[${pageName(page)}] not responding`))
    page.on('responsive', () => note('warn', `[${pageName(page)}] responding again`))
    // The message only: the stack holds the preload's full path, which holds the user's name.
    page.on('preload-error', (_event: unknown, path: unknown, error: unknown) =>
      write('error', [`[${pageName(page)}] preload failed (${fileName(path)}): ${withoutPaths(error instanceof Error ? error.message : String(error), homeAt)}`]))
    page.on('render-process-gone', (_event: unknown, details: { reason?: unknown; exitCode?: unknown } | undefined) => {
      if (details?.reason === 'clean-exit') return
      write('error', [`[${pageName(page)}] page process gone: ${String(details?.reason)} (exit ${String(details?.exitCode)})`])
    })
  }
}

/** A helper process of the app that ended (GPU, network, audio, a utility); `undefined` for an ordinary exit. */
export function childGone(details: { type?: unknown; reason?: unknown; exitCode?: unknown; name?: unknown; serviceName?: unknown }): string | undefined {
  if (details.reason === 'clean-exit') return undefined
  const name = typeof details.name === 'string' && details.name ? details.name : typeof details.serviceName === 'string' ? details.serviceName : ''
  return `[process] ${String(details.type)}${name ? ` (${name})` : ''} gone: ${String(details.reason)} (exit ${String(details.exitCode)})`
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

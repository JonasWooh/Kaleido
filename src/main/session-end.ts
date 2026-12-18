import type { BufferedArchive } from './buffered-archive'

/**
 * How long the main thread waits, blocked, for the records when the Windows session ends. Windows offers to end an app
 * that has not answered after about five seconds; a normal save takes a few milliseconds.
 */
export const SESSION_END_SAVE_MS = 3000

type Listener = () => void
interface SessionEndDeps {
  /** The main window: Windows tells each top-level window that the session is ending. */
  window: { on(event: 'query-session-end' | 'session-end', listener: Listener): unknown }
  power: { on(event: 'suspend' | 'shutdown', listener: Listener): unknown }
  /** Quitting has begun and is saving everything itself. */
  closing: () => boolean
  /** Hands each room's messages still waiting for their 100 ms batch to the archive. */
  flushRooms: () => void
  archive: Pick<BufferedArchive, 'sync' | 'saveNow'>
  /** Files whose write waits for a coalescing delay (the dynamics cache). */
  flushFiles: () => Promise<unknown>
  /** Starts the ordinary quit without asking (recordings, login, payment settings); not waited for. */
  quit: () => void
}

/**
 * Windows ends the app at shutdown, restart and sign-out without `before-quit`, so nothing waiting would be saved.
 * Shutdown is never held up:
 * - `query-session-end` (the shutdown may still be cancelled) and sleep: what is waiting is saved now, nothing is stopped.
 * - `session-end` (it can no longer be cancelled; the process may be ended as soon as this turn is over): the records
 *   are written while the main thread waits, then the ordinary quit starts and gets whatever time is left.
 */
export function installSessionEnd(deps: SessionEndDeps): void {
  // Each step is guarded on its own: one that throws must not skip the others, nor the quit.
  const attempt = (step: string, run: () => unknown): void => {
    try {
      const result = run() as Partial<Promise<unknown>> | undefined
      if (typeof result?.catch === 'function') result.catch(error => console.warn(`[session-end] ${step} not saved`, error))
    } catch (error) { console.warn(`[session-end] ${step} not saved`, error) }
  }
  const saveEarly = (): void => {
    if (deps.closing()) return
    attempt('room messages', deps.flushRooms)
    attempt('records', () => deps.archive.sync())
    attempt('files', deps.flushFiles)
  }
  deps.window.on('query-session-end', saveEarly)
  deps.power.on('suspend', saveEarly)
  // macOS tells of a shutdown, restart or sign-out here, before it asks each app to quit (which does reach `before-quit`
  // there, with its question when something is running). Saved now, in case the answer is to end the app.
  deps.power.on('shutdown', saveEarly)
  deps.window.on('session-end', () => {
    if (!deps.closing()) attempt('room messages', deps.flushRooms)
    attempt('records', () => {
      const result = deps.archive.saveNow(SESSION_END_SAVE_MS)
      if (result === 'failed' || result === 'timeout') console.warn(`[session-end] records ${result}`)
    })
    attempt('files', deps.flushFiles)
    deps.quit()
  })
}

import { parentPort, workerData } from 'node:worker_threads'
import { ExportGate } from './archive-export'
import { ArchiveStore } from './archive'
import { backgroundSteps } from './background-steps'

const store = new ArchiveStore(workerData.file, workerData.absorb)
const BACKFILL_DELAY_MS = 5000
const BACKFILL_PAUSE_MS = 50
let exportsDone: Promise<void> = Promise.resolve()
let statsDone: Promise<void> = Promise.resolve()

/**
 * Older records are counted (the saved rooms' totals) and indexed (search) in small steps, so saving and paging never
 * wait long behind either. The totals first: they are quick, and the list of saved rooms is slow until they are done.
 * A step that fails is tried again later (background-steps.ts); saving and paging do not depend on it.
 */
const backfill = backgroundSteps(() => store.backfillTotals() || store.backfill(), BACKFILL_PAUSE_MS,
  error => console.error('[archive] search index failed', error))
backfill.schedule(BACKFILL_DELAY_MS)

const PRUNE_DELAY_MS = 30_000
const PRUNE_INTERVAL_MS = 60 * 60_000
const DAY_MS = 86_400_000
let keepDays = 0
/** Rooms with a limit of their own (0: kept for good). */
let keepRooms = new Map<number, number>()
const limited = (): boolean => keepDays > 0 || [...keepRooms.values()].some(days => days > 0)
let pruneTimer: ReturnType<typeof setTimeout> | undefined
/**
 * With a keep-for limit set, records older than it are removed in small steps: soon after start, then once an hour.
 * A check that finds nothing old reads one row, so the hourly timer costs nothing to speak of.
 */
function schedulePrune(delay: number): void {
  clearTimeout(pruneTimer)
  if (!limited()) return
  pruneTimer = setTimeout(() => {
    let more = false
    const now = Date.now(), cutoff = (days: number): number | undefined => days > 0 ? now - days * DAY_MS : undefined
    // Without exceptions the old records are simply the start of the table; with them each room is looked at by itself.
    try { more = keepRooms.size ? store.pruneRooms(room => cutoff(keepRooms.get(room) ?? keepDays), keepDays > 0 ? undefined : [...keepRooms.keys()]) : store.prune(now - keepDays * DAY_MS) }
    catch (error) { console.error('[archive] removing old records failed', error) }
    schedulePrune(more ? BACKFILL_PAUSE_MS : PRUNE_INTERVAL_MS)
    if (!more) scheduleTidy(BACKFILL_PAUSE_MS)
  }, delay)
  pruneTimer.unref?.()
}

/**
 * What removing records leaves in the search index is cleared in small steps too: after old records were removed,
 * after a room was cleared, and soon after start for a pass the last run did not finish. Retried later after a failure.
 */
const tidy = backgroundSteps(() => store.tidyIndex(), BACKFILL_PAUSE_MS, error => console.error('[archive] tidying the search index failed', error))
const scheduleTidy = (delay: number): void => tidy.schedule(delay)
scheduleTidy(PRUNE_DELAY_MS)

/** A caller waiting blocked (session end, ArchiveClient.appendNow) is told here: 1 saved, 2 failed. */
function settle(signal: SharedArrayBuffer | undefined, ok: boolean): void {
  if (!signal) return
  const state = new Int32Array(signal)
  Atomics.store(state, 0, ok ? 1 : 2)
  Atomics.notify(state, 0)
}

parentPort!.on('message', async ({ id, method, args, signal }) => {
  try {
    let data: unknown
    switch (method) {
      case 'append': data = store.append(args[0]); break
      case 'boundary': data = store.boundary(args[0]); break
      case 'page': data = store.page(args[0], args[1]); break
      case 'clear': data = store.clear(args[0]); scheduleTidy(BACKFILL_DELAY_MS); break
      case 'rooms': data = store.rooms(); break
      case 'remember': data = store.remember(args[0], args[1]); break
      case 'search': data = store.search(args[0]); break
      case 'expiredCount': data = store.expiredCount(Date.now() - args[0] * DAY_MS, args[1]); break
      case 'mergeWarning': data = store.mergeWarning(); break
      case 'context': data = store.context(args[0], args[1], args[2]); break
      case 'sessions': {
        const task = statsDone.then(() => store.sessions(args[0]))
        statsDone = task.then(() => {}, () => {})
        data = await task
        break
      }
      case 'exportFile': {
        const task = exportsDone.then(() => store.exportFile(args[0], args[1], args[2] && {
          gate: new ExportGate(args[2]), progress: progress => parentPort!.postMessage({ id, progress })
        }))
        exportsDone = task.then(() => {}, () => {})
        data = await task
        break
      }
      case 'retention': {
        const days = (value: unknown): number => Number.isSafeInteger(value) && (value as number) > 0 ? value as number : 0
        keepDays = days(args[0])
        keepRooms = new Map(Object.entries(args[2] ?? {}).map(([room, value]) => [Number(room), days(value)]))
        store.restartPrune()
        schedulePrune(args[1] ? 1000 : PRUNE_DELAY_MS)
        break
      }
      // Exports and summaries read through connections of their own; the rewrite needs the file to itself.
      case 'compact': await Promise.all([exportsDone, statsDone]); data = store.compact(); break
      // An export or a summary under way stops at its next step instead of holding up the quit (its file is removed).
      case 'close': backfill.stop(); clearTimeout(pruneTimer); tidy.stop(); store.stopReads(); await Promise.all([exportsDone, statsDone]); data = store.close(); break
      default: throw new Error('无效的历史操作')
    }
    settle(signal, true)
    parentPort!.postMessage({ id, ok: true, data })
  } catch (error) {
    settle(signal, false)
    // The codes go along so the window can say why saving failed (archive-errors.ts).
    const { code, errcode } = (error ?? {}) as { code?: unknown; errcode?: unknown }
    parentPort!.postMessage({ id, ok: false, error: error instanceof Error ? error.message : String(error),
      ...(typeof code === 'string' ? { code } : {}), ...(typeof errcode === 'number' ? { errcode } : {}) })
  }
})

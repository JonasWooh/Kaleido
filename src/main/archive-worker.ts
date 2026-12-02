import { parentPort, workerData } from 'node:worker_threads'
import { ArchiveStore } from './archive'

const store = new ArchiveStore(workerData.file, workerData.absorb)
const BACKFILL_DELAY_MS = 5000
const BACKFILL_PAUSE_MS = 50
let backfillTimer: ReturnType<typeof setTimeout> | undefined
let exportsDone: Promise<void> = Promise.resolve()
let statsDone: Promise<void> = Promise.resolve()

/**
 * Older records are counted (the saved rooms' totals) and indexed (search) in small steps, so saving and paging never
 * wait long behind either. The totals first: they are quick, and the list of saved rooms is slow until they are done.
 */
function scheduleBackfill(delay: number): void {
  backfillTimer = setTimeout(() => {
    try { if (store.backfillTotals() || store.backfill()) scheduleBackfill(BACKFILL_PAUSE_MS) }
    catch (error) { console.error('[archive] search index failed', error) } // Saving and paging do not depend on it.
  }, delay)
  backfillTimer.unref?.()
}
scheduleBackfill(BACKFILL_DELAY_MS)

parentPort!.on('message', async ({ id, method, args }) => {
  try {
    let data: unknown
    switch (method) {
      case 'append': data = store.append(args[0]); break
      case 'boundary': data = store.boundary(args[0]); break
      case 'page': data = store.page(args[0], args[1]); break
      case 'clear': data = store.clear(args[0]); break
      case 'rooms': data = store.rooms(); break
      case 'remember': data = store.remember(args[0], args[1]); break
      case 'search': data = store.search(args[0]); break
      case 'context': data = store.context(args[0], args[1]); break
      case 'sessions': {
        const task = statsDone.then(() => store.sessions(args[0]))
        statsDone = task.then(() => {}, () => {})
        data = await task
        break
      }
      case 'exportFile': {
        const task = exportsDone.then(() => store.exportFile(args[0], args[1]))
        exportsDone = task.then(() => {}, () => {})
        data = await task
        break
      }
      case 'close': clearTimeout(backfillTimer); await Promise.all([exportsDone, statsDone]); data = store.close(); break
      default: throw new Error('无效的历史操作')
    }
    parentPort!.postMessage({ id, ok: true, data })
  } catch (error) { parentPort!.postMessage({ id, ok: false, error: error instanceof Error ? error.message : String(error) }) }
})

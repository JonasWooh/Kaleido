import type { UpdateInfo } from '@shared/types'
import { PARTIAL_UPDATE_INTERVAL_MS, UPDATE_CHECK_INTERVAL_MS } from '../../shared/settings'

const SEEN = 'update.seen.v1'
let seen: string | undefined
const listeners = new Set<(update: UpdateInfo) => void>()

/** A version already shown in About needs no separate reminder. */
export function markUpdateSeen(version: string): void {
  seen = version
  try { localStorage.setItem(SEEN, version) } catch { /* The session still remembers it. */ }
}

export function onAutomaticUpdate(listener: (update: UpdateInfo) => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Schedule from the last attempt on disk, including after a restart partway through the 24-hour interval. */
export function startUpdateChecks(check: () => Promise<UpdateInfo>, announce: (version: string) => boolean): () => void {
  let stopped = false
  async function run(): Promise<void> {
    let delay = UPDATE_CHECK_INTERVAL_MS
    try {
      const result = await check()
      if (stopped) return
      if (result.partial) delay = PARTIAL_UPDATE_INTERVAL_MS
      const elapsed = Date.now() - (result.attemptedAt ?? result.checkedAt)
      if (elapsed >= 0 && elapsed < delay) delay -= elapsed
      // A failed attempt retains the last successful answer. It is not news.
      if (result.attemptedAt !== undefined) return
      for (const receive of listeners) receive(result)
      const { latest, url, staged, failed } = result
      if (!latest || !url || latest === staged || latest === failed || latest === seen) return
      try { if (localStorage.getItem(SEEN) === latest) return } catch { /* Session only. */ }
      if (announce(latest)) markUpdateSeen(latest)
    } catch { /* No background error messages or immediate retries. */ }
    finally { if (!stopped) timer = setTimeout(run, delay) }
  }
  let timer = setTimeout(run, 30_000)
  return () => { stopped = true; clearTimeout(timer) }
}

import type { UpdateInfo } from '@shared/types'
import { PARTIAL_UPDATE_INTERVAL_MS, updateCheckInterval } from '../../shared/settings'

/** A six-second notice used to retire this version for good. Keep that key for desktop notifications only. */
const SEEN = 'update.seen.v1'
const LATER = 'update.later.v1'
const DAY_MS = 24 * 60 * 60_000

/** A snooze belongs to one offer. Finishing a download or rolling back needs a different action. */
export function reminderDelay(key: string, now = Date.now()): number {
  try {
    const saved = JSON.parse(localStorage.getItem(LATER) ?? 'null')
    if (saved?.key === key && Number.isFinite(saved.until) && saved.until > now && saved.until <= now + DAY_MS) return saved.until - now
  } catch { /* Storage is optional. */ }
  return 0
}

export function remindTomorrow(key: string): number {
  try { localStorage.setItem(LATER, JSON.stringify({ key, until: Date.now() + DAY_MS })) } catch { /* This session only. */ }
  return DAY_MS
}

let seen: string | undefined
/** One opportunity per version for a silent desktop alert. The in-app reminder is independent of it. */
export function firstAnnouncement(version: string): boolean {
  if (seen === version) return false
  seen = version
  try {
    if (localStorage.getItem(SEEN) === version) return false
    localStorage.setItem(SEEN, version)
  } catch { /* This session only. */ }
  return true
}

/** The last attempt on disk determines the next check, even after a restart. An offline reply may
 * still carry a valid earlier offer, so pass it through to the window as well. */
export function startUpdateChecks(check: () => Promise<UpdateInfo>, receive: (answer: UpdateInfo) => void): () => void {
  let stopped = false
  async function run(): Promise<void> {
    let delay = PARTIAL_UPDATE_INTERVAL_MS
    try {
      const result = await check()
      if (stopped) return
      delay = updateCheckInterval(result)
      const elapsed = Date.now() - (result.attemptedAt ?? result.checkedAt)
      if (elapsed >= 0 && elapsed < delay) delay -= elapsed
      receive(result)
    } catch { /* Retry quietly, without clearing the last successful answer. */ }
    finally { if (!stopped) timer = setTimeout(run, delay) }
  }
  let timer = setTimeout(run, 5000)
  return () => { stopped = true; clearTimeout(timer) }
}

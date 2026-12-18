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

/** A notice the window could not show (hidden, over the wall, under a dialog) is offered again this often, without a check. */
export const ANNOUNCE_RETRY_MS = 60_000

/** Schedule from the last attempt on disk, including after a restart partway through the 24-hour interval. */
export function startUpdateChecks(check: () => Promise<UpdateInfo>, announce: (version: string) => boolean): () => void {
  let stopped = false
  /** Found, but not shown yet. */
  let waiting: string | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  const offer = (): void => {
    clearTimeout(retry)
    retry = undefined
    const version = waiting
    if (stopped || !version) return
    // Seen meanwhile (in About), or on disk by another window: nothing to say.
    let stored: string | null = null
    try { stored = localStorage.getItem(SEEN) } catch { /* Session only. */ }
    if (version === seen || version === stored) { waiting = undefined; return }
    if (announce(version)) { waiting = undefined; markUpdateSeen(version) }
    else retry = setTimeout(offer, ANNOUNCE_RETRY_MS)
  }
  // Coming back to the window offers it at once rather than at the next minute.
  const visible = (): void => { if (waiting && !document.hidden) offer() }
  const page = typeof document === 'undefined' ? undefined : document
  page?.addEventListener('visibilitychange', visible)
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
      // The newest answer decides what is still worth saying.
      waiting = undefined
      const { latest, url, staged, failed } = result
      if (!latest || !url || latest === staged || latest === failed || latest === seen) return
      try { if (localStorage.getItem(SEEN) === latest) return } catch { /* Session only. */ }
      waiting = latest
      offer()
    } catch { /* No background error messages or immediate retries. */ }
    finally { if (!stopped) timer = setTimeout(run, delay) }
  }
  let timer = setTimeout(run, 30_000)
  return () => { stopped = true; clearTimeout(timer); clearTimeout(retry); page?.removeEventListener('visibilitychange', visible) }
}

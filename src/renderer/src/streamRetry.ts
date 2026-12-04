/**
 * When a live picture reconnects after its stream fails. A short outage is covered by three quick tries; a long one (the
 * computer slept, the network dropped) by a slow try every half minute for about ten minutes, with the 重试 button shown
 * meanwhile. Each try asks Bilibili for a stream address, so the slow ones are few, spread apart, and end on their own.
 */
export const QUICK_RETRY_MS = [1000, 3000, 10_000]
export const SLOW_RETRY_MS = 30_000
export const SLOW_RETRIES = 20
/** A picture that has played this long has recovered: the next failure starts with the quick tries again. */
export const STABLE_PLAY_MS = 10_000
/** No new data for this long while the playhead has used up what there was: the connection is dead, though nobody said so. */
export const STARVED_MS = 8000

export interface RetryStep {
  /** Milliseconds until the next automatic try; undefined when there are no more. */
  wait?: number
  /** The quick tries are over: show the error and its 重试 button, even while slow tries continue. */
  gaveUp: boolean
}

/**
 * `failures` counts the failures before this one since the picture last played steadily. `random` (0–1) spreads the slow
 * tries of several pictures over ten seconds, so a wall of them does not ask for eight addresses in the same instant.
 */
export function retryStep(failures: number, random = Math.random()): RetryStep {
  if (failures < QUICK_RETRY_MS.length) return { wait: QUICK_RETRY_MS[failures], gaveUp: false }
  if (failures < QUICK_RETRY_MS.length + SLOW_RETRIES) return { wait: SLOW_RETRY_MS + Math.round(random * 10_000), gaveUp: true }
  return { gaveUp: true }
}

/** After the network comes back, pictures waiting for a slow try go at once, a little apart from each other. */
export const onlineRetryDelay = (random = Math.random()): number => 500 + Math.round(random * 2000)

/**
 * A stream whose sender went quiet without closing raises no error in mpegts.js or hls.js: the picture freezes while the
 * player still says it is playing. `running` is false while the user has it paused (the buffer fills and stops by design).
 */
export function starved(sinceNewData: number, lead: number, running: boolean): boolean {
  return running && lead < 1 && sinceNewData >= STARVED_MS
}

/**
 * When a live picture reconnects after its stream fails. A short outage is covered by three quick tries; a long one (the
 * computer slept, the network dropped) by a slow try every half minute for about ten minutes, with the 重试 button shown
 * meanwhile. Each try asks Bilibili for a stream address, so the slow ones are few, spread apart, and end on their own;
 * after that only the network coming back, or 重试, starts them again (`planFailure`).
 */
export const QUICK_RETRY_MS = [1000, 3000, 10_000]
export const SLOW_RETRY_MS = 30_000
export const SLOW_RETRIES = 20
/** About two minutes while a live room is waiting for its stream list. */
const EMPTY_RETRIES = 18
/** A picture that has played this long has recovered: the next failure starts with the quick tries again. */
export const STABLE_PLAY_MS = 10_000
/** No new data for this long while the playhead has used up what there was: the connection is dead, though nobody said so. */
export const STARVED_MS = 8000

export type FailureReason = 'media' | 'empty-live' | 'expired'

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

/** One budget per player. Switching between an empty list and other failures never restarts the quick tries. */
export class StreamRetries {
  private failures = 0
  private emptyTries = 0

  reset(): void { this.failures = 0; this.emptyTries = 0 }

  /** A stalled recording gets just one retry. */
  retryOnce(): boolean { return this.failures++ === 0 }

  next(reason: FailureReason, random = Math.random()): RetryStep {
    // Refresh once without the usual initial wait. Spend that same try so
    // repeated expiry or another failure cannot start an unbounded loop.
    if (reason === 'expired' && this.failures === 0) {
      this.failures++
      return { wait: 0, gaveUp: false }
    }
    const step = retryStep(this.failures, random)
    if (step.wait === undefined) return step
    // Keep 1 s and 3 s. Shorten the third wait and show the retry button as usual after it.
    // Further empty replies spend a separate, finite allowance before the normal slow tries.
    if (reason === 'empty-live' && this.failures >= 2 && this.emptyTries < EMPTY_RETRIES) {
      this.emptyTries++
      if (!step.gaveUp) this.failures++
      return { wait: 5000 + Math.round(random * 3000), gaveUp: step.gaveUp }
    }
    this.failures++
    return step
  }
}

/** After the network comes back, pictures waiting for a slow try go at once, a little apart from each other. */
export const onlineRetryDelay = (random = Math.random()): number => 500 + Math.round(random * 2000)

/**
 * What a failed connection of a live picture leads to (LivePlayer's `fail`), apart from React so that every way is tested.
 * `codec`: a codec chosen by hand failed to start, and 自动 is tried at once instead; nothing is counted.
 * `retry`: `wait` until the next automatic try, if there is one. `online` is what the network coming back does: nothing
 * while the quick tries go on, the slow try at once while they go on, and a fresh round of tries once all are spent (a
 * wall left through a long outage should not need every picture's 重试 pressed by hand). An event, not a poll: it costs
 * nothing while the network stays away.
 */
export type FailurePlan =
  | { kind: 'codec'; message: string }
  | { kind: 'retry'; phase: 'loading' | 'error'; message: string; wait?: number; online: 'none' | 'sooner' | 'restart' }

export function planFailure(retries: StreamRetries, text: string, reason: FailureReason, codec: string, random = Math.random()): FailurePlan {
  if (reason === 'media' && codec !== 'auto') return { kind: 'codec', message: '所选编码起播失败，正在恢复自动选择' }
  const { wait, gaveUp } = retries.next(reason, random)
  return { kind: 'retry', phase: gaveUp ? 'error' : 'loading', message: gaveUp && wait !== undefined ? `${text}，稍后自动重试` : text, wait,
    online: !gaveUp ? 'none' : wait === undefined ? 'restart' : 'sooner' }
}

/**
 * A stream whose sender went quiet without closing raises no error in mpegts.js or hls.js: the picture freezes while the
 * player still says it is playing. `running` is false while the user has it paused (the buffer fills and stops by design).
 */
export function starved(sinceNewData: number, lead: number, running: boolean): boolean {
  return running && lead < 1 && sinceNewData >= STARVED_MS
}

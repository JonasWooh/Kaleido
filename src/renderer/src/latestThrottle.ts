/** About 60 a second: a drag's steps sent to the main process, whatever the display's refresh rate (pointer moves follow it). */
export const DRAG_SEND_MS = 16

export interface LatestThrottle<T> {
  /** The newest value; sent at once when the last send is `ms` ago, otherwise when it is. */
  push(value: T): void
  /** Sends a value still waiting now (the end of a drag). */
  flush(): void
  /** Drops a value still waiting. */
  cancel(): void
}

/** Sends the newest of a quick series of values at most once per `ms`; the last one always goes out. */
export function latestThrottle<T>(send: (value: T) => void, ms = DRAG_SEND_MS, clock: {
  now: () => number
  later: (run: () => void, ms: number) => unknown
  clear: (timer: unknown) => void
} = { now: () => performance.now(), later: (run, wait) => setTimeout(run, wait), clear: timer => clearTimeout(timer as ReturnType<typeof setTimeout>) }): LatestThrottle<T> {
  let sentAt = -Infinity, timer: unknown, waiting: { value: T } | undefined
  const fire = (): void => {
    timer = undefined
    if (!waiting) return
    const { value } = waiting
    waiting = undefined
    sentAt = clock.now()
    send(value)
  }
  const stop = (): void => { if (timer !== undefined) clock.clear(timer); timer = undefined }
  return {
    push(value) {
      waiting = { value }
      if (timer !== undefined) return
      const wait = sentAt + ms - clock.now()
      if (wait <= 0) fire()
      else timer = clock.later(fire, wait)
    },
    flush() { stop(); fire() },
    cancel() { stop(); waiting = undefined },
  }
}

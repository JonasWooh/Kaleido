/** Waits after a step that failed, longer each time it fails again in a row (the last one repeats). */
export const STEP_RETRY_MS = [30_000, 60_000, 5 * 60_000] as const

interface Timers {
  set: (callback: () => void, ms: number) => { unref?: () => unknown }
  clear: (timer: unknown) => void
}
const nodeTimers: Timers = { set: (callback, ms) => setTimeout(callback, ms), clear: timer => clearTimeout(timer as ReturnType<typeof setTimeout>) }

/**
 * Work done in small steps between other requests (archive-worker.ts): `step` does one and says whether more is left;
 * the next follows `pause` ms later. A step that throws is reported and tried again after `STEP_RETRY_MS`, so one
 * passing disk error does not leave the work undone until the next start. `schedule` replaces a step already waiting.
 */
export function backgroundSteps(step: () => boolean, pause: number, report: (error: unknown) => void, timers: Timers = nodeTimers): { schedule: (delay: number) => void; stop: () => void } {
  let timer: unknown, failures = 0
  const schedule = (delay: number): void => {
    timers.clear(timer)
    const next = timers.set(run, delay)
    next.unref?.()
    timer = next
  }
  const run = (): void => {
    timer = undefined
    let more: boolean
    try { more = step(); failures = 0 }
    catch (error) {
      report(error)
      schedule(STEP_RETRY_MS[Math.min(failures++, STEP_RETRY_MS.length - 1)])
      return
    }
    if (more) schedule(pause)
  }
  return { schedule, stop: () => { timers.clear(timer); timer = undefined } }
}

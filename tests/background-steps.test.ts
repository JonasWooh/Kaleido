import { expect, test } from 'bun:test'
import { backgroundSteps, STEP_RETRY_MS } from '../src/main/background-steps'

function fakeTimers() {
  const waiting: { run: () => void; ms: number }[] = []
  return {
    waiting,
    timers: { set: (run: () => void, ms: number) => { const timer = { run, ms }; waiting.push(timer); return timer },
      clear: (timer: unknown) => { const at = waiting.indexOf(timer as never); if (at >= 0) waiting.splice(at, 1) } },
    next(): number { const timer = waiting.shift()!; timer.run(); return timer.ms },
  }
}

test('a step that fails is tried again after a growing wait, and the work then carries on', () => {
  const clock = fakeTimers(), errors: unknown[] = []
  const results: (boolean | Error)[] = [true, new Error('disk I/O error'), new Error('disk I/O error'), new Error('disk I/O error'), new Error('disk I/O error'), true, false]
  let steps = 0
  const work = backgroundSteps(() => { const result = results[steps++]; if (result instanceof Error) throw result; return result }, 50, error => errors.push(error), clock.timers)
  work.schedule(5000)
  const waits: number[] = []
  while (clock.waiting.length) waits.push(clock.next())
  expect(waits).toEqual([5000, 50, ...STEP_RETRY_MS, STEP_RETRY_MS.at(-1)!, 50])
  expect(steps).toBe(results.length)
  expect(errors).toHaveLength(4)
})

test('after a success the wait starts short again; scheduling replaces a step already waiting; stop ends it', () => {
  const clock = fakeTimers()
  let fail = true
  const work = backgroundSteps(() => { if (fail) throw new Error('busy'); return false }, 50, () => {}, clock.timers)
  work.schedule(10)
  expect(clock.next()).toBe(10)
  expect(clock.waiting.map(timer => timer.ms)).toEqual([STEP_RETRY_MS[0]])
  fail = false
  work.schedule(20)
  expect(clock.waiting.map(timer => timer.ms)).toEqual([20])
  clock.next()
  expect(clock.waiting).toHaveLength(0)
  fail = true
  work.schedule(10); clock.next()
  expect(clock.waiting.map(timer => timer.ms)).toEqual([STEP_RETRY_MS[0]])
  work.stop()
  expect(clock.waiting).toHaveLength(0)
})

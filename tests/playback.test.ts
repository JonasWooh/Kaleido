import { expect, test } from 'bun:test'
import { PlaybackCoordinator, PlaybackPolicy } from '../src/main/playback'

test('independent room leases survive other rooms and stale same-room cleanup', () => {
  const leases = new PlaybackCoordinator(() => {})
  leases.claim('old', 1, 10); leases.claim('two', 2, 20); leases.claim('new', 1, 11)
  leases.release('old', 10); leases.releaseClient(10)
  expect(leases.canPlay(1, 'new')).toBe(true); expect(leases.canPlay(2, 'two')).toBe(true)
  leases.stopRoom(1); expect(leases.canPlay(1, 'new')).toBe(false); expect(leases.canPlay(2, 'two')).toBe(true)
  leases.reset(); expect(leases.canPlay(2, 'two')).toBe(false)
})
test('multi-picture defaults to one voice; silence and closing never pick another voice', () => {
  const policy = new PlaybackPolicy()
  policy.open(1); policy.open(2); policy.open(1)
  expect(policy.snapshot()).toEqual({ mode: 'multi-single', playing: [1, 2], listening: [1] })
  policy.listen(2); expect(policy.snapshot().listening).toEqual([2])
  policy.listen(2); policy.open(3); expect(policy.snapshot().listening).toEqual([])
  policy.listen(1); policy.pause(1)
  expect(policy.snapshot()).toEqual({ mode: 'multi-single', playing: [2, 3], listening: [] })
})
test('mixing is opt-in, leaving it retains the most recently selected voice without resuming paused pictures', () => {
  const policy = new PlaybackPolicy()
  policy.open(1); policy.open(2); policy.setMode('multi-mix'); policy.listen(2)
  expect(policy.snapshot().listening).toEqual([1, 2])
  policy.setMode('multi-single'); expect(policy.snapshot().listening).toEqual([2])
  policy.setMode('single'); expect(policy.snapshot().playing).toEqual([2])
  policy.setMode('multi-mix'); expect(policy.snapshot().playing).toEqual([2])
  policy.open(1); expect(policy.snapshot().listening).toEqual([2])
})
test('single-picture transfers its selected sound but respects deliberate silence', () => {
  const policy = new PlaybackPolicy(); policy.setMode('single')
  policy.open(1); policy.open(2)
  expect(policy.snapshot()).toEqual({ mode: 'single', playing: [2], listening: [2] })
  policy.listen(2); policy.open(3)
  expect(policy.snapshot()).toEqual({ mode: 'single', playing: [3], listening: [] })
})
test('a fourth playing room is rejected without disturbing three existing rooms; pausing frees its slot', () => {
  const policy = new PlaybackPolicy(); [1, 2, 3].forEach(id => policy.open(id))
  const before = policy.snapshot()
  expect(() => policy.open(4)).toThrow('已播放 3 路'); expect(policy.snapshot()).toEqual(before)
  policy.pause(2); policy.open(4); expect(policy.snapshot().playing).toEqual([1, 3, 4])
  expect(() => policy.setMode('invalid' as never)).toThrow(); expect(policy.snapshot().mode).toBe('multi-single')
})

test('configurable limits preserve existing playback, enforce new starts and allow explicit unlimited playback', () => {
  const policy = new PlaybackPolicy()
  policy.setLimit(6); [1, 2, 3, 4, 5, 6].forEach(id => policy.open(id))
  expect(() => policy.open(7)).toThrow('已播放 6 路')
  policy.setLimit(3); expect(policy.snapshot().playing).toEqual([1, 2, 3, 4, 5, 6])
  expect(() => policy.open(7)).toThrow(); policy.open(1)
  policy.setLimit(null); policy.open(7); expect(policy.snapshot().playing).toHaveLength(7)
  for (const limit of [0, -1, NaN, Infinity, 1.5, '6']) expect(() => policy.setLimit(limit as number)).toThrow()
  policy.reset(); expect(policy.limit).toBe(null)
})

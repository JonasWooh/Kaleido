import { expect, test } from 'bun:test'
import { createRecordingAwake } from '../src/main/recording-awake'

const system = () => {
  const calls: string[] = []
  let next = 7
  return { calls, start: () => { calls.push(`start ${next}`); return next++ }, stop: (id: number) => { calls.push(`stop ${id}`) } }
}

test('a Mac is kept from idle sleep from the first recording to the last, with one assertion however many record', () => {
  const mac = system(), awake = createRecordingAwake({ ...mac, platform: 'darwin' })
  awake.update(0)
  expect(mac.calls).toEqual([])
  awake.update(1); awake.update(3); awake.update(1)
  expect(mac.calls).toEqual(['start 7'])
  expect(awake.held).toBe(true)
  awake.update(0); awake.update(0)
  expect(mac.calls).toEqual(['start 7', 'stop 7'])
  expect(awake.held).toBe(false)
  // The next recording takes a new assertion, and gives back that one.
  awake.update(2); awake.update(0)
  expect(mac.calls).toEqual(['start 7', 'stop 7', 'start 8', 'stop 8'])
})

test('other systems are left as they were', () => {
  for (const platform of ['win32', 'linux'] as const) {
    const other = system(), awake = createRecordingAwake({ ...other, platform })
    awake.update(2); awake.update(0)
    expect(other.calls).toEqual([])
    expect(awake.held).toBe(false)
  }
})

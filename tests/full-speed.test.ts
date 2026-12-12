import { expect, test } from 'bun:test'
import { createFullSpeed } from '../src/main/full-speed'

const settle = () => new Promise(resolve => setTimeout(resolve, 0))

test('each process is handled once, new ones on the next refresh', async () => {
  let pids = [10, 11]
  const runs: string[] = []
  const speed = createFullSpeed({ pids: () => pids, platform: 'win32', run: async (_script, input) => { runs.push(input); return input.split(',').map(id => `${id} ok`).join('\n') } })
  speed.refresh()
  expect(runs).toEqual([]) // Off until switched on.
  speed.setEnabled(true)
  await settle()
  expect(runs).toEqual(['10,11'])
  speed.refresh()
  await settle()
  expect(runs).toEqual(['10,11'])
  pids = [10, 11, 12, 0, -1, 1.5]
  speed.refresh()
  await settle()
  expect(runs).toEqual(['10,11', '12'])
})

test('one run at a time; processes that appear meanwhile go into the next', async () => {
  let pids = [1]
  const runs: string[] = [], finish: (() => void)[] = []
  const speed = createFullSpeed({ pids: () => pids, platform: 'win32', run: (_script, input) => { runs.push(input); return new Promise(resolve => finish.push(() => resolve(''))) } })
  speed.setEnabled(true)
  pids = [1, 2]; speed.refresh()
  pids = [1, 2, 3]; speed.refresh()
  expect(runs).toEqual(['1'])
  finish[0](); await settle()
  expect(runs).toEqual(['1', '2,3'])
  finish[1](); await settle()
  expect(runs).toEqual(['1', '2,3'])
})

test('does nothing off Windows, and a failed run is reported, not thrown or repeated', async () => {
  const elsewhere: string[] = []
  const other = createFullSpeed({ pids: () => [1], platform: 'linux', run: async (_script, input) => { elsewhere.push(input); return '' } })
  other.setEnabled(true); await settle()
  expect(elsewhere).toEqual([])

  const logs: string[] = []
  let calls = 0
  const failing = createFullSpeed({ pids: () => [5], platform: 'win32', log: message => logs.push(message), run: async () => { calls++; throw new Error('no powershell') } })
  failing.setEnabled(true); await settle()
  failing.refresh(); await settle()
  expect(calls).toBe(1)
  expect(logs).toEqual(['[full-speed] 未能运行：no powershell'])

  const refused = createFullSpeed({ pids: () => [7, 8], platform: 'win32', log: message => logs.push(message), run: async () => '7 ok\r\n8 refused\r\n' })
  refused.setEnabled(true); await settle()
  expect(logs.at(-1)).toBe('[full-speed] 未能设置：8 refused')
})

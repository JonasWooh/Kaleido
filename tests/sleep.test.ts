import { expect, test } from 'bun:test'
import { sleepLevel, validSleep } from '../src/shared/sleep'

test('sleep presets and custom whole minutes are bounded, one night at most', () => {
  const plan = { action: 'stop', minutes: 15, fade: true }
  for (const minutes of [1, 15, 30, 45, 60, 1440]) expect(validSleep({ ...plan, minutes })).toBe(true)
  for (const minutes of [-1, 0, 0.5, 1441, Infinity, '15', null]) expect(validSleep({ ...plan, minutes })).toBe(false)
  for (const value of [null, {}, { ...plan, action: 'quit' }, { ...plan, fade: 1 }, { ...plan, also: 1 }]) expect(validSleep(value)).toBe(false)
})

test('the fade never raises the selected level, even after a suspended clock or a volume change', () => {
  expect(sleepLevel(.4, undefined, 0)).toBe(.4)
  expect(sleepLevel(.4, 90000, 0)).toBe(.4)
  expect(sleepLevel(.4, 90000, 30000)).toBe(.4)
  expect(sleepLevel(.4, 90000, 60000)).toBe(.1)
  expect(sleepLevel(.8, 90000, 60000)).toBe(.2)
  expect(sleepLevel(.4, 90000, 90000)).toBe(0)
  expect(sleepLevel(.4, 90000, 190000)).toBe(0)
})

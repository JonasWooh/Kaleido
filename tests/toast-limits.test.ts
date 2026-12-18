import { expect, test } from 'bun:test'
import { fitToasts, MAX_NOTICES, MAX_REMINDERS, type Limited } from '../src/renderer/src/toastLimits'

type Item = Limited & { id: string }
const add = (list: Item[], item: Item): Item[] => fitToasts([...list, item])
const ids = (list: Item[]): string[] => list.map(item => item.id)
const reminder = (id: string, kind = 'live'): Item => ({ id, tone: 'info', kind, action: {} })

test('a burst of reminders never pushes out an error or a question waiting for its button', () => {
  let list: Item[] = [
    { id: 'close-failed', tone: 'error' },
    { id: 'still-close', tone: 'info', action: {} },
  ]
  for (let i = 0; i < 6; i++) list = add(list, reminder(`live-${i}`, i % 3 === 0 ? 'highlight' : i % 3 === 1 ? 'dynamic' : 'live'))
  expect(ids(list)).toEqual(['close-failed', 'still-close', 'live-3', 'live-4', 'live-5'])
  expect(list.filter(item => item.kind).length).toBe(MAX_REMINDERS)
})

test('reminders keep their own room: a burst of notices does not push them out either', () => {
  let list: Item[] = [reminder('live-1')]
  for (let i = 0; i < 5; i++) list = add(list, { id: `copied-${i}`, tone: 'ok' })
  expect(ids(list)).toEqual(['live-1', 'copied-2', 'copied-3', 'copied-4'])
})

test('a full group lets the oldest plain notice go first, then the oldest of the rest; the newest always stays', () => {
  let list: Item[] = [
    { id: 'error-1', tone: 'error' },
    { id: 'saved', tone: 'ok' },
    { id: 'undo', tone: 'info', action: {} },
  ]
  list = add(list, { id: 'error-2', tone: 'error' })
  expect(ids(list)).toEqual(['error-1', 'undo', 'error-2'])
  list = add(list, { id: 'copied', tone: 'ok' })
  expect(ids(list)).toEqual(['undo', 'error-2', 'copied'])
  expect(list.length).toBe(MAX_NOTICES)
})

test('one on its way out is not counted and is left to finish leaving', () => {
  const list = add([
    { id: 'gone', tone: 'error', leaving: true },
    { id: 'a', tone: 'info' }, { id: 'b', tone: 'info' }, { id: 'c', tone: 'info' },
  ], { id: 'd', tone: 'error' })
  expect(ids(list)).toEqual(['gone', 'b', 'c', 'd'])
})

test('within the limits nothing changes', () => {
  const list: Item[] = [{ id: 'a', tone: 'error' }, reminder('b')]
  expect(fitToasts(list)).toEqual(list)
})

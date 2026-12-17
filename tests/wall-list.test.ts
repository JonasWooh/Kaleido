import { expect, test } from 'bun:test'
import { hideOnWall, keepOpenHidden, showOnWall, wallAddition, wallRemoval, wallTiles } from '../src/renderer/src/wallList'

const room = (roomId: number) => ({ info: { roomId } })

test('the wall shows the columns not taken off it and not closing, then the rooms open in the wall only', () => {
  const columns = [room(1), room(2), room(3)], wallOnly = [room(9)]
  expect(wallTiles(columns, wallOnly, new Set(), new Set()).map(r => r.info.roomId)).toEqual([1, 2, 3, 9])
  expect(wallTiles(columns, wallOnly, new Set([2]), new Set([3])).map(r => r.info.roomId)).toEqual([1, 9])
  expect(wallTiles([], [], new Set([5]), new Set())).toEqual([])
})

test('taking a room off the wall hides a column and closes a wall-only room; adding brings a column back', () => {
  const wallOnly = new Set([9])
  expect(wallRemoval(1, wallOnly)).toBe('hide')
  expect(wallRemoval(9, wallOnly)).toBe('close')
  expect(wallAddition(1, [1, 2])).toBe('show')
  expect(wallAddition(7, [1, 2])).toBe('open')
  const none: ReadonlySet<number> = new Set()
  const hidden = hideOnWall(none, 1)
  expect([...hidden]).toEqual([1])
  // Nothing changes: the same set, so React does not render the window again.
  expect(hideOnWall(hidden, 1)).toBe(hidden)
  expect(showOnWall(none, 1)).toBe(none)
  expect([...showOnWall(hidden, 1)]).toEqual([])
  expect([...hidden]).toEqual([1]) // never changed in place
})

test('a closed column leaves the wall\'s hidden list; while all are open it stays the same set', () => {
  const hidden: ReadonlySet<number> = new Set([1, 2])
  expect(keepOpenHidden(hidden, new Set([1, 2, 3]))).toBe(hidden)
  expect([...keepOpenHidden(hidden, new Set([2, 3]))]).toEqual([2])
  expect([...keepOpenHidden(hidden, new Set())]).toEqual([])
})

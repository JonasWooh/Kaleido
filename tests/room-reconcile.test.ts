import { expect, test } from 'bun:test'
import { createRoomReconciler, keptRooms } from '../src/main/room-reconcile'

function setup(open: number[], busy: number[] = []) {
  const rooms = new Set(open), closed: number[] = []
  const reconciler = createRoomReconciler({ openRooms: () => rooms, close: id => { closed.push(id); rooms.delete(id) }, busy: id => busy.includes(id) })
  return { rooms, closed, reconciler }
}

test('after a reload, the old page\'s rooms the new page neither asked for nor keeps are closed, once', () => {
  const { rooms, closed, reconciler } = setup([1, 2, 3, 4])
  expect(reconciler.inherited(1)).toBe(false)
  reconciler.pageReplaced()
  expect(reconciler.inherited(1)).toBe(true)
  reconciler.claimed(1) // restored
  expect(reconciler.inherited(1)).toBe(false)
  rooms.add(9); reconciler.claimed(9) // opened in the new page
  // 2: a restore that failed and is still listed; 3: removed after it failed; 4: open but missing from the saved list.
  expect(reconciler.reconcile([1, 2, 9])).toEqual([3, 4])
  expect(reconciler.inherited(2)).toBe(false)
  expect(closed).toEqual([3, 4])
  expect([...rooms]).toEqual([1, 2, 9])
  // A second report finds nothing left to close, whatever it says.
  expect(reconciler.reconcile([])).toEqual([])
})

test('the first page of a run, a room asked for meanwhile and a room paying are never closed', () => {
  const first = setup([5])
  expect(first.reconciler.reconcile([])).toEqual([]) // no reload: nothing inherited
  const { closed, reconciler } = setup([1, 2, 3], [3])
  reconciler.pageReplaced()
  // Asked for by a short number the page did not know as 2: claimed when the main process resolved it.
  reconciler.claimed(2)
  expect(reconciler.reconcile([])).toEqual([1])
  expect(closed).toEqual([1])
})

test('a room the old page had that is already closed is left alone; a second reload starts over', () => {
  const { rooms, closed, reconciler } = setup([1, 2])
  reconciler.pageReplaced()
  rooms.delete(2) // closed from the new page before it reported
  reconciler.pageReplaced() // reloaded again before the report
  expect(reconciler.reconcile([])).toEqual([1])
  expect(closed).toEqual([1])
})

test('a join of the old page that finishes after the reload is closed unless the new page asked for the room', () => {
  const { rooms, closed, reconciler } = setup([1])
  const old = reconciler.page()
  reconciler.pageReplaced()
  expect(reconciler.page()).not.toBe(old)
  // Before the report: noted with the old page's rooms, closed by the report unless kept.
  rooms.add(5); expect(reconciler.orphaned(5)).toBe(false)
  // The new page restored 6 already: its own.
  rooms.add(6); reconciler.claimed(6); expect(reconciler.orphaned(6)).toBe(false)
  // Noted, then asked for by the new page: off the note again.
  rooms.add(7); expect(reconciler.orphaned(7)).toBe(false); reconciler.claimed(7)
  expect(reconciler.reconcile([6, 7])).toEqual([1, 5])
  // After the report: closed at once, unless asked for or paying.
  rooms.add(8); expect(reconciler.orphaned(8)).toBe(true)
  expect(reconciler.orphaned(6)).toBe(false)
  expect(closed).toEqual([1, 5, 8])
  expect([...rooms].sort()).toEqual([6, 7])
  const paying = setup([], [3])
  paying.reconciler.pageReplaced()
  paying.reconciler.reconcile([])
  paying.rooms.add(3)
  expect(paying.reconciler.orphaned(3)).toBe(false)
  expect(paying.closed).toEqual([])
})

test('the kept list is checked', () => {
  expect(keptRooms([1, 2])).toEqual([1, 2])
  for (const bad of [null, 'x', [0], [1.5], ['1'], Array(1001).fill(1)]) expect(() => keptRooms(bad)).toThrow('无效的直播间列表')
})

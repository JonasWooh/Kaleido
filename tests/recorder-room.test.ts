import { expect, test } from 'bun:test'
import { RecorderRoomViews, recorderRoomView } from '../src/renderer/src/recorderRoom'
import { MAX_RECORDINGS, type RecorderSnapshot, type RecordingState } from '../src/shared/recorder'

const recording = (roomId: number, ms: number): RecordingState => ({ roomId, name: `主播${roomId}`, phase: 'recording', auto: false, startedAt: 1, bytes: ms * 100, ms, files: 1 })
const snapshot = (recordings: RecordingState[], more: Partial<RecorderSnapshot> = {}): RecorderSnapshot =>
  ({ settings: { qn: 10000, splitMinutes: 0, autoRooms: [3] }, folder: 'C:\\录像', defaultFolder: 'C:\\录像', recordings, crowded: [], finished: [], ...more })

test('a room\'s 录像 button is drawn again only when its own room changed, not at every push of a growing file', () => {
  const views = new RecorderRoomViews(), rooms = Array.from({ length: 12 }, (_, index) => index + 1)
  // What useSyncExternalStore does: a render whenever the value read after a push is another object.
  const renders = new Map(rooms.map(roomId => [roomId, 0])), last = new Map<number, unknown>()
  const push = (next: RecorderSnapshot | undefined): void => {
    for (const roomId of rooms) {
      const value = views.get(next, roomId)
      // Asked again for the same snapshot (as React does during a render), the same object.
      expect(views.get(next, roomId)).toBe(value)
      if (last.get(roomId) !== value) { renders.set(roomId, renders.get(roomId)! + 1); last.set(roomId, value) }
    }
  }
  push(undefined)
  expect(views.get(undefined, 1)).toMatchObject({ ready: false, listed: false, full: false })
  // A minute of one push a second while room 1 records: room 1 is drawn each time, every other room once.
  for (let second = 0; second < 60; second++) push(snapshot([recording(1, second * 1000)]))
  expect(renders.get(1)).toBe(61)
  for (const roomId of rooms.slice(1)) expect(renders.get(roomId)).toBe(2)
  // What every button shows changes for all of them: every place taken.
  const full = snapshot(Array.from({ length: MAX_RECORDINGS }, (_, index) => recording(100 + index, 1000)))
  push(full)
  expect(views.get(full, 2).full).toBe(true)
  for (const roomId of rooms.slice(1)) expect(renders.get(roomId)).toBe(3)
})

test('a room\'s view holds what its button shows of the state', () => {
  const state = recording(3, 5000)
  const view = recorderRoomView(snapshot([state], { crowded: [4], watched: [{ roomId: 3, state: 'next' }], finished: [{ roomId: 3, name: '主播3', auto: false, endedAt: 9, bytes: 1, ms: 1, files: 1 }] }), 3)
  expect(view).toMatchObject({ ready: true, state, listed: true, full: false, crowded: false, qn: 10000, splitMinutes: 0, folder: 'C:\\录像', held: 'next', last: { endedAt: 9 } })
  expect(recorderRoomView(snapshot([], { crowded: [4] }), 4)).toMatchObject({ crowded: true, listed: false })
})

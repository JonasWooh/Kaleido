import { expect, test } from 'bun:test'
import { isCurrentLayout, layoutPlan, MAX_LAYOUTS, normalizeLayouts } from '../src/renderer/src/layouts'

const valid = (width: number): boolean => width >= 340 && width <= 1400
const layout = (id: string, roomIds: number[], extra: object = {}) =>
  ({ id, name: `方案 ${id}`, rooms: roomIds.map((roomId) => ({ roomId, label: `主播 ${roomId}` })), widths: {}, updatedAt: 1, ...extra })

test('stored layouts are cleaned: bad entries, duplicate ids/rooms, foreign or invalid widths', () => {
  const result = normalizeLayouts([
    layout('a', [1, 2, 2, -1], { widths: { 1: 500, 2: 100, 9: 600 }, name: '  同传组  ' }),
    layout('a', [3]),
    { id: 'b', name: '', rooms: [{ roomId: 1 }] },
    { id: 'c', name: '空', rooms: [] },
    { id: 'd', name: '无标签', rooms: [{ roomId: 7 }] },
    null, 'x',
  ], valid)
  expect(result).toEqual([
    { id: 'a', name: '同传组', rooms: [{ roomId: 1, label: '主播 1' }, { roomId: 2, label: '主播 2' }], widths: { 1: 500 }, updatedAt: 1 },
    { id: 'd', name: '无标签', rooms: [{ roomId: 7, label: '直播间 7' }], widths: {}, updatedAt: 0 },
  ])
  expect(normalizeLayouts({}, valid)).toEqual([])
  expect(normalizeLayouts(Array.from({ length: 30 }, (_, i) => layout(String(i), [i + 1])), valid)).toHaveLength(MAX_LAYOUTS)
})

test('switching plan keeps shared rooms, closes the rest and opens missing ones in layout order', () => {
  expect(layoutPlan([1, 2, 3], layout('x', [4, 2, 5]))).toEqual({ close: [1, 3], open: [{ roomId: 4, label: '主播 4' }, { roomId: 5, label: '主播 5' }] })
  expect(layoutPlan([], layout('x', [1]))).toEqual({ close: [], open: [{ roomId: 1, label: '主播 1' }] })
})

test('a layout is current only with the same rooms in the same order', () => {
  expect(isCurrentLayout([1, 2], layout('x', [1, 2]), {}, () => false)).toBe(true)
  const visual = layout('visual', [1, 2], { widths: { 1: 720 }, players: [1] })
  expect(isCurrentLayout([1, 2], visual, { 1: 360 }, () => false)).toBe(false)
  expect(isCurrentLayout([1, 2], visual, { 1: 720 }, () => false)).toBe(false)
  expect(isCurrentLayout([1, 2], visual, { 1: 720, 2: 360 }, id => id === 1)).toBe(false)
  expect(isCurrentLayout([1, 2], visual, { 1: 720 }, id => id === 1)).toBe(true)
  expect(isCurrentLayout([1, 2], layout('legacy', [1, 2]), {}, () => true)).toBe(true)
  expect(isCurrentLayout([2, 1], layout('x', [1, 2]), {}, () => false)).toBe(false)
  expect(isCurrentLayout([1, 2, 3], layout('x', [1, 2]), {}, () => false)).toBe(false)
  // A width set to the default (a click on the column's edge used to write it) is the same as none.
  expect(isCurrentLayout([1, 2], layout('x', [1, 2]), { 1: 500 }, () => false, 500)).toBe(true)
  expect(isCurrentLayout([1, 2], layout('x', [1, 2], { widths: { 2: 500 } }), {}, () => false, 500)).toBe(true)
  expect(isCurrentLayout([1, 2], layout('x', [1, 2]), { 1: 540 }, () => false, 500)).toBe(false)
})

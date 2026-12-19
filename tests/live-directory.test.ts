import { expect, test } from 'bun:test'
import { pinnedRow } from '../src/renderer/src/directoryPin'

// 直播列表's mode row (LiveDirectory.tsx): pinned is what draws its shadow and keeps a screen of space under a list that is
// still loading after a switch, so the row stays in place.
test('the mode row is pinned only once the list has moved', () => {
  // In the focus navigation the row starts two pixels above the box's edge (margin -14 px in 12 px of padding): at rest
  // that is not pinned. It once was, from the first frame.
  expect(pinnedRow(98, 100, 0)).toBe(false)
  // Scrolled: held one pixel past the edge, pinned.
  expect(pinnedRow(99, 100, 40)).toBe(true)
  expect(pinnedRow(99, 100, 0.5)).toBe(true)
  // In the drawer the row is below its heading until the list has moved that far.
  expect(pinnedRow(160, 100, 40)).toBe(false)
  expect(pinnedRow(100, 100, 60)).toBe(false)
})

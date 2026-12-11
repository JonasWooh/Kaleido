import { expect, test } from 'bun:test'
import { appendLimited } from '../src/shared/appendLimited'

test('append preserves held snapshots, including oversized batches and changing limits', () => {
  let live: number[] = [], received = 0
  for (const limit of [200, 5000, 50000, 200]) {
    for (const size of [1, limit, 7, limit + 1]) {
      const held = live, previous = [...held]
      const incoming = Array.from({ length: size }, () => ++received)
      live = appendLimited(held, incoming, limit)
      expect(live).toEqual([...previous, ...incoming].slice(-limit))
      expect(held).toEqual(previous)
    }
  }
})

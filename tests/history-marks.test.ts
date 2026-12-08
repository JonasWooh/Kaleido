import { expect, test } from 'bun:test'
import { HISTORY_GAP_MS, breakLabel, dayLabel, momentLabel, spanLabel } from '../src/renderer/src/historyMarks'

const at = (year: number, month: number, day: number, hour = 0, minute = 0, second = 0): number => new Date(year, month - 1, day, hour, minute, second).getTime()
const now = at(2026, 12, 8, 14, 30)

test('a day is named as it would be said: 今天, 昨天, 前天, then the date, with the year when it is another one', () => {
  expect(dayLabel(at(2026, 12, 8, 0, 0), now)).toBe('今天')
  expect(dayLabel(at(2026, 12, 8, 23, 59), now)).toBe('今天')
  expect(dayLabel(at(2026, 12, 7, 23, 59, 59), now)).toBe('昨天')
  expect(dayLabel(at(2026, 12, 6, 0, 0), now)).toBe('前天')
  expect(dayLabel(at(2026, 12, 5, 12), now)).toBe('12月5日 周六')
  expect(dayLabel(at(2026, 1, 1, 12), now)).toBe('1月1日 周四')
  expect(dayLabel(at(2025, 12, 31, 12), now)).toBe('2025年12月31日 周三')
  // By the calendar, not by hours: ten minutes ago can be yesterday.
  expect(dayLabel(at(2026, 12, 7, 23, 55), at(2026, 12, 8, 0, 5))).toBe('昨天')
  expect(momentLabel(at(2026, 12, 7, 21, 3, 40), now)).toBe('昨天 21:03')
  expect(momentLabel(at(2026, 11, 30, 9, 5), now)).toBe('11月30日 周一 09:05')
})

test('a length of time keeps the two units that matter', () => {
  const minute = 60_000, hour = 60 * minute, day = 24 * hour
  expect(spanLabel(20_000)).toBe('1 分钟')
  expect(spanLabel(40 * minute)).toBe('40 分钟')
  expect(spanLabel(2 * hour)).toBe('2 小时')
  expect(spanLabel(2 * hour + 13 * minute)).toBe('2 小时 13 分')
  expect(spanLabel(3 * day + 5 * hour + 20 * minute)).toBe('3 天 5 小时')
  expect(spanLabel(3 * day + 20 * minute)).toBe('3 天')
  expect(spanLabel(12 * day + 5 * hour)).toBe('12 天')
})

test('a line goes above a saved record after half an hour of nothing, or past midnight; none above one that simply follows', () => {
  const evening = at(2026, 12, 7, 21, 0)
  expect(breakLabel(evening, evening + 5_000, now)).toBeUndefined()
  expect(breakLabel(evening, evening + HISTORY_GAP_MS - 1, now)).toBeUndefined()
  expect(breakLabel(evening, evening + HISTORY_GAP_MS, now)).toBe('昨天 21:30 · 距上一条 30 分钟')
  // Another broadcast, the day after.
  expect(breakLabel(at(2026, 12, 6, 23, 41), at(2026, 12, 7, 20, 2), now)).toBe('昨天 20:02 · 距上一条 20 小时 21 分')
  expect(breakLabel(at(2026, 11, 20, 22, 0), at(2026, 12, 8, 13, 0), now)).toBe('今天 13:00 · 距上一条 17 天')
  // A broadcast that runs past midnight: the new day is named, with no gap to speak of.
  expect(breakLabel(at(2026, 12, 6, 23, 59, 50), at(2026, 12, 7, 0, 0, 4), now)).toBe('昨天')
  // Records out of order by a clock correction are not a new sitting.
  expect(breakLabel(evening, evening - 2_000, now)).toBeUndefined()
})

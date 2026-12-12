/**
 * What tells saved records from the live list, and one sitting of saved records from the next.
 *
 * A column pages back into what was saved to disk, which can be last night's broadcast or last month's. Its rows look
 * like the live ones and carry only a time of day, so without these marks an old broadcast reads as part of today's.
 */

/** Saved records further apart than this belong to different sittings: another broadcast, or the app was closed between. */
export const HISTORY_GAP_MS = 30 * 60_000

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
const DAY_MS = 86_400_000
const two = (value: number): string => String(value).padStart(2, '0')
const dayStart = (ts: number): number => { const day = new Date(ts); day.setHours(0, 0, 0, 0); return day.getTime() }

/** The day of `ts` as someone would say it at `now`: 今天, 昨天, 前天, then the date (with its year when that is not this one). */
export function dayLabel(ts: number, now: number): string {
  // Rounded: a day with a clock change is 23 or 25 hours long.
  const days = Math.round((dayStart(now) - dayStart(ts)) / DAY_MS)
  if (days === 0) return '今天'
  if (days === 1) return '昨天'
  if (days === 2) return '前天'
  const day = new Date(ts)
  return `${day.getFullYear() === new Date(now).getFullYear() ? '' : `${day.getFullYear()}年`}${day.getMonth() + 1}月${day.getDate()}日 ${WEEKDAYS[day.getDay()]}`
}

/** Day and time of day to the minute. */
export function momentLabel(ts: number, now: number): string {
  const at = new Date(ts)
  return `${dayLabel(ts, now)} ${two(at.getHours())}:${two(at.getMinutes())}`
}

/** A length of time in the two largest units that matter: 40 分钟, 2 小时 13 分, 3 天 5 小时, 12 天. */
export function spanLabel(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000))
  if (minutes < 60) return `${minutes} 分钟`
  if (minutes < 24 * 60) return minutes % 60 ? `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分` : `${minutes / 60} 小时`
  const days = Math.floor(minutes / 1440), hours = Math.floor((minutes % 1440) / 60)
  return days < 7 && hours ? `${days} 天 ${hours} 小时` : `${days} 天`
}

/**
 * The line above a saved record that does not follow straight on from the one before it: after a gap, when it was and
 * how long nothing was saved; past midnight without a gap, the new day. Nothing for a record that simply follows.
 */
export function breakLabel(previousTs: number, ts: number, now: number): string | undefined {
  const gap = ts - previousTs
  if (gap >= HISTORY_GAP_MS) return `${momentLabel(ts, now)} · 距上一条 ${spanLabel(gap)}`
  return gap >= 0 && dayStart(ts) !== dayStart(previousTs) ? dayLabel(ts, now) : undefined
}

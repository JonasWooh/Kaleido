/**
 * How many notices stay at once. Reminders (开播, 动态, 高亮) and the app's own notices are counted apart, so a burst
 * of reminders never pushes out an error or a question still waiting for its button.
 */
export const MAX_REMINDERS = 3
export const MAX_NOTICES = 3

export interface Limited {
  tone: 'error' | 'info' | 'ok'
  /** Already on its way out: no longer counted. */
  leaving?: boolean
  action?: unknown
  /** Set on reminders only. */
  kind?: string
}

/** Errors and notices with a button go last: the one says what failed, the other may still be answered. */
const kept = (item: Limited): boolean => item.tone === 'error' || item.action !== undefined

/**
 * Trims a list (oldest first, newest last) to the limits. The newest always stays. Within a full group the oldest
 * plain notice goes first, then the oldest of the rest.
 */
export function fitToasts<T extends Limited>(list: readonly T[]): T[] {
  let next = list as T[]
  for (const [reminder, max] of [[true, MAX_REMINDERS], [false, MAX_NOTICES]] as const) {
    const inGroup = (item: T): boolean => !item.leaving && (item.kind !== undefined) === reminder
    let count = 0
    for (const item of next) if (inGroup(item)) count++
    while (count > max) {
      const newest = next[next.length - 1]
      const candidates = next.filter(item => item !== newest && inGroup(item))
      const victim = candidates.find(item => !kept(item)) ?? candidates[0]
      if (!victim) break
      next = next.filter(item => item !== victim)
      count--
    }
  }
  return next
}

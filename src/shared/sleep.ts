export type SleepAction = 'mute' | 'stop'
export interface SleepRequest { minutes: number; action: SleepAction; fade: boolean }
export interface SleepTimer extends SleepRequest { id: number; at: number }

/** One night, up to a full day. The app never writes a pending shutdown or changes system power settings. */
export const MAX_SLEEP_MINUTES = 24 * 60
export const FADE_MS = 60_000
export const validMinutes = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= MAX_SLEEP_MINUTES
export function validSleep(value: unknown): value is SleepRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const r = value as Partial<SleepRequest>
  return validMinutes(r.minutes) && (r.action === 'mute' || r.action === 'stop') && typeof r.fade === 'boolean' &&
    Object.keys(value).every(k => k === 'minutes' || k === 'action' || k === 'fade')
}

/** Output amplitude only. Recalculate against the deadline on each tick and on each new media element. */
export function sleepLevel(level: number, until: number | undefined, now: number): number {
  if (until === undefined || until - now >= FADE_MS) return level
  const left = Math.max(0, until - now) / FADE_MS
  return level * left * left
}

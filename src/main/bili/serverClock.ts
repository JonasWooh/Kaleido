/**
 * How far this computer's clock is from Bilibili's, read from the `Date` header of its API replies.
 *
 * SC end times are on Bilibili's clock (`end_time`) and the countdown compares them with this computer's: with a
 * clock a minute fast every SC counted down and left the board a minute early. The web page counts down the seconds
 * left from the moment it got them, so its clock does not matter there.
 *
 * A reply's `Date` is whole seconds, stamped before the reply travels; a cached reply adds its `Age`. Local receipt
 * minus that is the clock difference plus the travel time plus up to a second, so never less than the difference
 * while Bilibili's own clock is right: the smallest of the last few minutes' samples is the estimate. Below
 * {@link SKEW_THRESHOLD_MS} it is taken as none, so a correct clock keeps the exact end times Bilibili states.
 */

/** Samples older than this are dropped when a new one arrives; the newest are kept however old. */
const WINDOW_MS = 5 * 60_000
const MAX_SAMPLES = 64
/** One sample may be up to a second plus the travel time too large; differences smaller than this are not corrected. */
export const SKEW_THRESHOLD_MS = 2000

let samples: { at: number; value: number }[] = []
let reported = 0

/** One reply's `Date` (and `Age`) header, received at `local` on this computer's clock. */
export function noteServerDate(date: string | null | undefined, age?: string | null, local = Date.now()): void {
  const server = Date.parse(date ?? '')
  if (!Number.isFinite(server)) return
  const cached = Number(age)
  samples = samples.filter(sample => local - sample.at < WINDOW_MS)
  samples.push({ at: local, value: local - server - (cached > 0 ? cached * 1000 : 0) })
  if (samples.length > MAX_SAMPLES) samples.shift()
  const skew = clockSkew()
  // Logged once per change of a second or more, for a report that says the countdowns were off.
  if (Math.abs(skew - reported) >= 1000) {
    reported = skew
    console.warn(skew ? `[clock] this computer's clock is ${Math.abs(skew / 1000).toFixed(1)} s ${skew > 0 ? 'ahead of' : 'behind'} Bilibili's; SC countdowns are corrected`
      : '[clock] this computer\'s clock agrees with Bilibili\'s again')
  }
}

/** Milliseconds this computer's clock is ahead of Bilibili's (negative: behind); 0 when unknown or within the threshold. */
export function clockSkew(): number {
  if (!samples.length) return 0
  const skew = Math.min(...samples.map(sample => sample.value))
  return Math.abs(skew) < SKEW_THRESHOLD_MS ? 0 : skew
}

/** Tests only. */
export function resetServerClock(): void {
  samples = []; reported = 0
}

/**
 * Keeps a live picture close to the edge without stalling. Instead of mpegts.js's fixed thresholds it adapts:
 *  - warm-up: the first seconds keep a larger cushion (the CDN connection is still ramping up), then drift down;
 *  - stalls: each recent stall raises the target for a while, so a shaky network settles instead of stalling again;
 *  - playback rate: slightly faster (≤1.1×) above the target, slightly slower (0.95×) when the cushion is nearly gone;
 *  - jump: far behind (start-up backlog, long stall) it seeks straight to the target.
 * Chromium keeps the audio pitch at these rates.
 */
export interface LatencyTargets {
  /** Seconds of buffer to aim for once warmed up. */
  target: number
  /** Above target + this, speed up. */
  sync: number
  /** Above this many seconds behind, jump. */
  chase: number
  /**
   * HLS only: how far the buffer swings between segment arrivals (the segment length). Playback then slows down as soon
   * as the buffer is half a swing under the target, not only when nearly empty, so it settles around the target instead
   * of wherever start-up left it.
   */
  swing?: number
}

export interface LatencyState {
  startedAt: number
  stalls: number[]
  /** Set once the start-up hold is over. */
  started: boolean
}

export interface LatencyDecision {
  /** Playback rate to apply. */
  rate: number
  /** Seconds of buffer to keep when jumping; undefined means no jump. */
  jumpTo?: number
  /** The target in effect now (shown to the user). */
  target: number
}

export const WARMUP_MS = 8000
export const WARMUP_TARGET = 1.5
export const STALL_WINDOW_MS = 30_000
export const STALL_STEP = 0.4
export const MAX_BOOST = 2
const FAST = 1.1
const SLOW = 0.95

/**
 * Start-up hold: Chromium starts playing as soon as a few frames are decoded. When the CDN's GOP backlog is short, data
 * then only arrives in real time and the picture stalls right away (seen as "stutters at first, then fine"). Holding
 * until this much is buffered avoids it, at the cost of a fraction of a second at start; never longer than the cap.
 */
export const START_BUFFER = 0.8
export const MAX_START_HOLD_MS = 2500

export const createLatencyState = (now: number): LatencyState => ({ startedAt: now, stalls: [], started: false })

/**
 * HLS arrives a whole segment at a time, a moment after a playlist reload notices it, so the buffer swings by about one
 * segment between arrivals. Keep at least 1.5 segments, and only speed up once the buffer is a whole segment above the
 * target, or every arrival would trigger a burst of 1.1×. FLV (`segment` 0) keeps the targets as they are.
 */
export function segmentedTargets(targets: LatencyTargets, segment: number): LatencyTargets {
  if (!(segment > 0)) return targets
  const target = Math.max(targets.target, 1.5 * segment)
  return { target, sync: target + Math.max(targets.sync - targets.target, segment), chase: Math.max(targets.chase, target + 2 * segment), swing: segment }
}

/** True while playback should stay paused at start-up; flips `started` once enough is buffered or the cap passes. */
export function holdAtStart(state: LatencyState, buffer: number, now: number): boolean {
  if (state.started) return false
  if (buffer >= START_BUFFER || now - state.startedAt >= MAX_START_HOLD_MS) state.started = true
  return !state.started
}

export function recordStall(state: LatencyState, now: number): void {
  state.stalls = [...state.stalls.filter((t) => now - t < STALL_WINDOW_MS), now]
}

export function effectiveTarget(state: LatencyState, targets: LatencyTargets, now: number): number {
  const recent = state.stalls.filter((t) => now - t < STALL_WINDOW_MS).length
  const boosted = targets.target + Math.min(MAX_BOOST, recent * STALL_STEP)
  return now - state.startedAt < WARMUP_MS ? Math.max(boosted, WARMUP_TARGET) : boosted
}

/**
 * How much buffer a jump keeps. HLS lands half a segment above the target: the buffer only drains after a jump until the
 * next segment lands, so landing on the target itself leaves it about half a segment short on average (a start-up jump
 * on room 1907445415 was followed by a brief stall, 2026-11-28).
 */
export const jumpLead = (targets: LatencyTargets, target: number): number => target + (targets.swing ?? 0) / 2

/** The lead can cross gaps. Only the range containing the playhead counts as playable buffer. */
export function playbackBuffer(ranges: TimeRanges, time: number): { continuous: number; lead: number } {
  const lead = ranges.length ? Math.max(0, ranges.end(ranges.length - 1) - time) : 0
  for (let index = ranges.length - 1; index >= 0; index--) {
    if (ranges.start(index) <= time) return { continuous: Math.max(0, ranges.end(index) - time), lead }
  }
  return { continuous: 0, lead }
}

export function bufferedSeekTime(ranges: TimeRanges, time: number, keep: number, useShortRange = false): number | undefined {
  if (!ranges.length) return
  const start = ranges.start(ranges.length - 1), end = ranges.end(ranges.length - 1)
  const target = end - keep
  if (target < start && !useShortRange) return
  const seek = Math.max(start, target)
  if (seek > time && seek < end) return seek
}

export function decide(state: LatencyState, targets: LatencyTargets, buffer: number, now: number, lead = buffer): LatencyDecision {
  const target = effectiveTarget(state, targets, now)
  // Never jump closer than twice the target: right after a jump the buffer must still cover a little jitter.
  const chase = Math.max(targets.chase, target * 2)
  if (lead > chase) return { rate: 1, jumpTo: jumpLead(targets, target), target }
  if (buffer > target + Math.max(0.2, targets.sync - targets.target)) return { rate: FAST, target }
  if (buffer < Math.max(target * 0.4, targets.swing ? target - targets.swing / 2 : 0)) return { rate: SLOW, target }
  return { rate: 1, target }
}

/** The regular controller sees only the headroom *beyond* the viewer's offset.
 * Keep its warm-up, stall cushion and segment timing; never chase the offset. */
export function calibratedDecision(state: LatencyState, targets: LatencyTargets, continuous: number, now: number, lead: number, offset: number): LatencyDecision {
  const result = decide(state, targets, continuous - offset, now, lead - offset)
  if (offset) {
    result.target += offset
    if (result.jumpTo !== undefined) result.jumpTo += offset
  }
  return result
}

export const LATENCY_TICK_MS = 250
export type LiveAdjustment = { seek: number } | { waitMs: number } | { rate: number }

/**
 * Change one stream by a relative duration. Its clock need not agree with
 * any other camera's. Keep the original running playhead until the change
 * settles: a seek takes time too, which otherwise adds up on every click.
 * Once settled the regular latency controller takes over again.
 */
export class AlignmentClock {
  offset = 0
  private origin?: { time: number; when: number }

  cancel(): void { this.origin = undefined }

  move(offset: number, ranges: TimeRanges, time: number, now: number, targetBuffer = START_BUFFER): LiveAdjustment | undefined {
    const changed = this.offset !== offset
    if (!changed && !this.origin) return
    for (let i = ranges.length - 1; i >= 0; i--) {
      const start = ranges.start(i), end = ranges.end(i)
      if (time < start || time >= end) continue
      this.origin ??= { time: time + this.offset, when: now }
      this.offset = offset
      const target = this.origin.time + (now - this.origin.when) / 1000 - offset
      const remaining = target - time
      // No buffered past yet. Hold this decoder only, for the missing time.
      if (changed && target < start) return { waitMs: -remaining * 1000 }
      const reserve = Math.min(START_BUFFER, targetBuffer)
      if (remaining > 0 && end - target < reserve) {
        // A network stall consumed part of the delay. Do not seek off the
        // end of the buffer while undoing it.
        this.cancel()
        if (changed && end - reserve > time) return { seek: end - reserve }
        return
      }
      // Large steps take a single seek. Settle the residual (including
      // decoder preroll) using the same speed limits as normal playback.
      // If it can be corrected in one controller interval, avoid a seek.
      const oneTick = (remaining > 0 ? FAST - 1 : 1 - SLOW) * LATENCY_TICK_MS / 1000
      if (changed && Math.abs(remaining) > oneTick) return { seek: target }
      // Within 5 ms (a twentieth of a step) stop adjusting the rate.
      if (Math.abs(remaining) <= 0.005) { this.cancel(); return }
      return { rate: Math.min(FAST, Math.max(SLOW, 1 + remaining * 1000 / LATENCY_TICK_MS)) }
    }
    this.cancel()
  }
}

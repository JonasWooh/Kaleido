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

export function decide(state: LatencyState, targets: LatencyTargets, buffer: number, now: number): LatencyDecision {
  const target = effectiveTarget(state, targets, now)
  // Never jump closer than twice the target: right after a jump the buffer must still cover a little jitter.
  const chase = Math.max(targets.chase, target * 2)
  if (buffer > chase) return { rate: 1, jumpTo: target, target }
  if (buffer > target + Math.max(0.2, targets.sync - targets.target)) return { rate: FAST, target }
  if (buffer < target * 0.4) return { rate: SLOW, target }
  return { rate: 1, target }
}

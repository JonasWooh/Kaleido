/**
 * 补帧 (prototype): the timing rules of frameInterpolation.ts, apart from the graphics code so they can be tested.
 *
 * A frame between two frames of the stream can only be made once the later one is there. So when frame N arrives the
 * picture between N-1 and N is worked out and shown a little later (what the work takes, with a margin), and N itself
 * half a frame time after that: everything is seen half a frame time plus the time of the work later than without
 * it. That delay is the price of 补帧.
 */

/** Frames of the stream whose times are this much further apart than usual are not neighbours: one was dropped, or the stream jumped. */
export const GAP_FACTOR = 1.6
/** One pair's work taking longer than this is a hitch. */
export const SLOW_PAIR_MS = 200
export const SLOW_PAIRS_TO_STOP = 5
export const STATS_WINDOW_MS = 2000
export const WINDOWS_TO_STOP = 2
/** The stream's frame time is taken from this many recent frames. */
export const INTERVAL_SAMPLES = 30

export function median(values: readonly number[]): number | undefined {
  if (!values.length) return undefined
  const sorted = [...values].sort((a, b) => a - b), middle = sorted.length >> 1
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

/** The time between two frames of the stream in milliseconds, from the differences of their media times (seconds). */
export function streamInterval(mediaTimes: readonly number[]): number | undefined {
  const steps: number[] = []
  for (let i = 1; i < mediaTimes.length; i++) { const step = (mediaTimes[i] - mediaTimes[i - 1]) * 1000; if (step > 1 && step < 500) steps.push(step) }
  return steps.length >= 3 ? median(steps) : undefined
}

/**
 * The stream's frame time as one caught frame shows it: the step of the media time, over how many frames the video put
 * out since the last one caught. Without the division a card that takes longer than a frame time catches every second
 * frame, the steps all read double, and a 60-frame stream passes for a 30-frame one whose "neighbours" are two apart.
 */
export function frameStep(previousMediaTime: number, mediaTime: number, presented: number): number | undefined {
  const step = (mediaTime - previousMediaTime) * 1000 / Math.max(1, presented)
  return step > 1 && step < 500 ? step : undefined
}
export const intervalOf = (steps: readonly number[]): number | undefined => steps.length >= 3 ? median(steps) : undefined
/**
 * Frames caught without a frame time of the stream (`intervalOf`) before 补帧 gives up. Four frames are enough for
 * one; a step of half a second or more is not counted, so a stream of about 2 frames a second or fewer never has one.
 */
export const UNMEASURED_FRAMES_TO_STOP = 12
/**
 * The stream's frame time, kept frame by frame as frameInterpolation.ts catches them: each call takes the step of one
 * caught frame (`frameStep`, undefined for the first or a step not counted) and gives the frame time known so far (the
 * last one stays when the recent steps say nothing), and whether to give up because `UNMEASURED_FRAMES_TO_STOP` frames
 * have passed without one ever being known.
 */
export function frameClock(): (step: number | undefined) => { interval: number | undefined; giveUp: boolean } {
  const steps: number[] = []
  let interval: number | undefined, unmeasured = 0
  return step => {
    if (step !== undefined) { steps.push(step); if (steps.length > INTERVAL_SAMPLES) steps.shift() }
    interval = intervalOf(steps) ?? interval
    return { interval, giveUp: interval === undefined && ++unmeasured >= UNMEASURED_FRAMES_TO_STOP }
  }
}

/** Whether a frame follows the one before it directly, so a picture between them means something. */
export const neighbours = (previousMediaTime: number, mediaTime: number, intervalMs: number): boolean => {
  const step = (mediaTime - previousMediaTime) * 1000
  return step > 0 && step < intervalMs * GAP_FACTOR
}

/**
 * Twice the stream's frames have to fit on the display: a 60 Hz display shows a 30-frame stream doubled, and has no
 * room for the frames between those of a 60-frame one.
 */
export const displayFastEnough = (displayIntervalMs: number, streamIntervalMs: number): boolean => displayIntervalMs <= streamIntervalMs / 2 * 1.15

/** How long after a frame arrives the picture before it is shown, as a multiple of what a pair takes, and at most this share of the frame time. */
export const LAG_MARGIN = 1.15
export const LAG_LIMIT = 0.8
/**
 * The work for one pair has to be done before the next frame of the stream arrives, with room to spare. (It used to be
 * half of this, when the picture in between went on screen the moment it was ready; with 超分 on top that stepped down
 * all the time.)
 */
export const overBudget = (averageMs: number, streamIntervalMs: number): boolean => averageMs > streamIntervalMs * LAG_LIMIT

/** How much later the picture is seen than without 补帧. */
export const addedDelay = (streamIntervalMs: number, averageMs = 0): number => streamIntervalMs / 2 + averageMs

const rate = (perSecond: number): string => perSecond >= 99.5 ? String(Math.round(perSecond)) : perSecond.toFixed(1).replace(/\.0$/, '')
/** The hover text: what goes in, what comes out, what it costs. */
export function interpolationDetail(width: number, height: number, state: { sourceFps?: number; outputFps?: number; averageMs?: number; intervalMs?: number; between?: number }): string {
  const rates = state.sourceFps && state.outputFps ? `，${rate(state.sourceFps)} → ${rate(state.outputFps)} 帧/秒` : ''
  const share = state.between === undefined ? '' : `，其中 ${Math.round(state.between * 100)}% 的间隔补了帧`
  const cost = state.averageMs === undefined ? '' : `，每对帧计算约 ${state.averageMs < 10 ? state.averageMs.toFixed(1) : Math.round(state.averageMs)} 毫秒`
  const delay = state.intervalMs === undefined ? '' : `，画面比不补帧晚约 ${Math.round(addedDelay(state.intervalMs, state.averageMs))} 毫秒`
  return `补帧 ×2（实验）：${width}×${height}${rates}${share}${cost}${delay}。快速运动、字幕和场景切换处可能有拖影`
}

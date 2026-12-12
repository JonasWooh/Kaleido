import type { EnhancementMode, EnhancementStrength } from '@shared/player'

/** Never change a stream's decode size or queue video frames to make an enhancement fit. */
export function enhancementSize(width: number, height: number, viewWidth: number, viewHeight: number, dpr: number) {
  if (![width, height, viewWidth, viewHeight, dpr].every(v => Number.isFinite(v) && v > 0) || width * height > 3840 * 2160) return undefined
  const scale = Math.min(2, Math.max(1, Math.min(viewWidth * dpr / width, viewHeight * dpr / height)), 4096 / width, 4096 / height, Math.sqrt(3840 * 2160 / (width * height)))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

/** Anime4K's restore networks, lightest first: they take out compression noise and soft edges without changing the size. */
export type RestoreModel = 'soft' | 'm' | 'vl'
export interface EnhancementPlan {
  kind: 'anime' | 'light'
  /** `anime`: the restore network run at the picture's own size. */
  restore?: RestoreModel
  /** `anime`: the 2x network after the restore. `light`: Lanczos to the shown size before sharpening. */
  upscale: boolean
  /** `light`: CAS sharpness, 0 to 1. */
  sharpness: number
  /** The canvas: what is handed to the screen. */
  width: number
  height: number
  /** What is being done, in the words shown to the user. */
  label: string
}

const FULL_HD = 1920 * 1080
/** A picture shown less than this much larger than it is gains nothing from a 2x network (Anime4K's own presets use the same line). */
const UPSCALE_FROM = 1.2
export const CAS_SHARPNESS: Record<EnhancementStrength, number> = { low: 0.1, medium: 0.4, high: 0.8 }
const RESTORE_BY_STRENGTH: Record<EnhancementStrength, RestoreModel> = { low: 'soft', medium: 'm', high: 'vl' }
const RESTORE_LABEL: Record<RestoreModel, string> = { soft: '柔和修复', m: '修复', vl: '高质量修复' }
const lighter = (model: RestoreModel): RestoreModel | undefined => model === 'vl' ? 'm' : model === 'm' ? 'soft' : undefined

/**
 * What to do with a picture of `width`×`height` shown at `size`, and what to fall back to, step by step, when the
 * graphics card cannot keep up: the first plan is the one asked for, each later one costs less, and 轻量增强 is last.
 *
 * 动漫超分 always restores first: a 1080p stream in a 1080p window has nothing to enlarge, and what is wrong with it is
 * the compression. The 2x network runs only when the picture is shown clearly larger than it is, and only up to 1080p
 * of input (it writes four times the pixels). A larger input is restored at its own size instead of being handed to a
 * different algorithm.
 */
export function enhancementLadder(mode: Exclude<EnhancementMode, 'off'>, strength: EnhancementStrength, width: number, height: number, size: { width: number; height: number }): EnhancementPlan[] {
  const enlarged = size.width > width || size.height > height
  const light: EnhancementPlan = { kind: 'light', upscale: enlarged, sharpness: CAS_SHARPNESS[strength], width: size.width, height: size.height, label: enlarged ? 'Lanczos 放大 + 锐化' : '锐化' }
  if (mode === 'clarity') return [light]
  const large = width * height > FULL_HD
  const upscale = !large && size.width >= width * UPSCALE_FROM && size.height >= height * UPSCALE_FROM
  // The largest network on a picture above 1080p is more than a frame's time on any card this was measured on.
  const first = large && RESTORE_BY_STRENGTH[strength] === 'vl' ? 'm' : RESTORE_BY_STRENGTH[strength]
  const anime = (restore: RestoreModel, enlarge: boolean): EnhancementPlan => ({ kind: 'anime', restore, upscale: enlarge, sharpness: 0,
    width: enlarge ? size.width : width, height: enlarge ? size.height : height, label: `${RESTORE_LABEL[restore]}${enlarge ? ' + 2 倍放大' : ''}` })
  const plans = [anime(first, upscale)]
  const next = lighter(first)
  if (next) plans.push(anime(next, upscale))
  if (upscale) plans.push(anime(next ?? first, false))
  if (plans[plans.length - 1].restore !== 'soft') plans.push(anime('soft', false))
  return [...plans, light]
}

/**
 * A plan that proved too much for the graphics card. A step down is kept as these, not as a place in the ladder and
 * not as the plan it came to: the ladder has another shape when the window is resized across the line where the 2x
 * network comes in. What failed with the 2x network says nothing about the same restore without it, so a window made
 * small gets the larger network back; what failed without it has failed with it too.
 */
export type PlanCap = Pick<EnhancementPlan, 'kind' | 'restore' | 'upscale'>
const RESTORE_WEIGHT: Record<RestoreModel, number> = { soft: 1, m: 2, vl: 3 }
/** Whether `plan` asks at least as much of the graphics card as `failed` in every respect: no smaller network, and the 2x network if that one had it. */
export const asHeavy = (plan: PlanCap, failed: PlanCap): boolean => plan.kind === 'anime' && failed.kind === 'anime' &&
  RESTORE_WEIGHT[plan.restore ?? 'soft'] >= RESTORE_WEIGHT[failed.restore ?? 'soft'] && (plan.upscale || !failed.upscale)
/** The plan of `ladder` to run: the first that is not as heavy as one that failed. 轻量增强, the last of every ladder, always may. */
export function ladderStep(ladder: readonly EnhancementPlan[], failed: readonly PlanCap[] = []): number {
  const at = ladder.findIndex(plan => !failed.some(one => asHeavy(plan, one)))
  return at < 0 ? ladder.length - 1 : at
}
export const capKey = (failed: readonly PlanCap[] = []): string => failed.map(one => `${one.kind}/${one.restore ?? ''}/${one.upscale ? 2 : 1}`).sort().join(',')
/**
 * Records that the running plan proved too much; false when that is known already. Until the cheaper plan is put in
 * place the old one keeps running and keeps being slow: counted again, the list (and its `capKey`) changed under the
 * plan being made ready, which was then thrown away and made again the same, for as long as the card stayed busy.
 */
export function recordFailure(failed: PlanCap[], plan: PlanCap): boolean {
  if (failed.some(one => asHeavy(plan, one))) return false
  failed.push({ kind: plan.kind, restore: plan.restore, upscale: plan.upscale })
  return true
}
/** The few words on the player's bar: what is being done. The cost and the sizes are the hover text. */
export const enhancementBarText = (label: string, steppedDown: boolean): string => `${steppedDown ? '已降档：' : ''}${label.replace(/^Lanczos /, '')}`
type Report = { status: 'off' | 'preparing' | 'active' | 'unavailable' }
/**
 * Whether the processed picture is the one on screen, from what 超分 and 补帧 report: the player shows its canvas by
 * it, the bar offers 对比 by it. With 补帧 on, the chain says, and 超分 inside it reports the same. Once the chain has
 * given up, 超分 runs by itself when it was chosen too, and its own state decides; 补帧 alone that failed shows the
 * original picture.
 */
export function showsProcessed(enhancement: Report & { mode: EnhancementMode } | undefined, interpolation: Report & { on: boolean } | undefined): boolean {
  if (interpolation?.on && interpolation.status !== 'unavailable') return interpolation.status === 'active'
  return !!enhancement && enhancement.mode !== 'off' && enhancement.status === 'active'
}
/** A new size of the window is built for once it has stood this long: every size passed while dragging is not. */
export const RESIZE_SETTLE_MS = 250

/** One frame's work taking longer than this is a hitch: the frame is given up, the enhancement is not. */
export const SLOW_FRAME_MS = 200
/** This many hitches in a row are not a hitch any more: the next cheaper plan takes over. */
export const SLOW_FRAMES_TO_STEP_DOWN = 5
/** Work that has not come back after this long is taken for a lost graphics device. */
export const HUNG_FRAME_MS = 3000
/** How often the cost is averaged and reported. */
export const STATS_WINDOW_MS = 2000
/** This many windows in a row over the budget step down. */
export const WINDOWS_TO_STEP_DOWN = 2

/** A frame's work may take up to this share of the time between two frames of the stream. */
export const overBudget = (averageMs: number, frameIntervalMs: number): boolean => averageMs > frameIntervalMs * 0.9
/** The time between two frames of the stream, from how many it presented in how long; 30 a second when that is not known. */
export function frameInterval(presented: number, elapsedMs: number): number {
  if (!(presented > 0) || !(elapsedMs > 0)) return 1000 / 30
  return Math.min(50, Math.max(1000 / 120, elapsedMs / presented))
}

/** The hover text: what is done, from which size to which, and what it costs. */
export function enhancementDetail(plan: EnhancementPlan, width: number, height: number, averageMs: number | undefined, frameIntervalMs: number, steppedDown: boolean, saturated = false): string {
  const sizes = plan.width === width && plan.height === height ? `${width}×${height}` : `${width}×${height} → ${plan.width}×${plan.height}`
  const cost = averageMs === undefined ? '' : `，每帧约 ${averageMs < 10 ? averageMs.toFixed(1) : Math.round(averageMs)} 毫秒（每帧间隔 ${Math.round(frameIntervalMs)} 毫秒）`
  return `${plan.label}：${sizes}${cost}${steppedDown ? '。显卡处理不过来，已自动降了一档' : ''}${saturated ? '。显卡仍然处理不过来，画面可能掉帧' : ''}`
}

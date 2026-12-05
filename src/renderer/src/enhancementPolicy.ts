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
 * What a step down came to, kept as the plan itself and not as its place in the ladder: the ladder has another shape
 * when the window is resized across the line where the 2x network comes in, and the same place in it would then be a
 * plan lighter than needed, or heavier than the one that just proved too much.
 */
export type PlanCap = Pick<EnhancementPlan, 'kind' | 'restore' | 'upscale'>
const RESTORE_WEIGHT: Record<RestoreModel, number> = { soft: 1, m: 2, vl: 3 }
/** Whether `plan` asks no more of the graphics card than `cap` in any respect: no larger network, no 2x network the cap does without. */
export const planWithin = (plan: PlanCap, cap: PlanCap): boolean => plan.kind === 'light' ||
  (cap.kind === 'anime' && RESTORE_WEIGHT[plan.restore ?? 'soft'] <= RESTORE_WEIGHT[cap.restore ?? 'soft'] && (!plan.upscale || cap.upscale))
/** The plan of `ladder` to run: its first, or after a step down the first that stays within what was stepped down to. */
export function ladderStep(ladder: readonly EnhancementPlan[], cap?: PlanCap): number {
  if (!cap) return 0
  const at = ladder.findIndex(plan => planWithin(plan, cap))
  return at < 0 ? ladder.length - 1 : at
}
export const capKey = (cap?: PlanCap): string => cap ? `${cap.kind}/${cap.restore ?? ''}/${cap.upscale ? 2 : 1}` : ''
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

import type { SuperChatTier } from './types'

/**
 * Reservations ("预约任务"): send a danmaku or an SC once, on live start, on a title change, or at a time.
 * A reserved SC is paid without another click, so every limit for it is deliberately narrow.
 */
export const SC_RESERVATION_COUNTDOWN_MS = 10_000
export const MAX_ACTIVE_SC_RESERVATIONS = 3
export const MAX_ACTIVE_DANMAKU_RESERVATIONS = 10
export const MAX_TITLE_KEYWORDS = 5
export const MAX_TITLE_KEYWORD_LENGTH = 20
/** Upper bound before the account's own limit is known; the main process checks the real one. */
export const MAX_RESERVED_DANMAKU_LENGTH = 100
export const MIN_RESERVATION_POLL_SECONDS = 10
export const MAX_RESERVATION_POLL_SECONDS = 60
export const DEFAULT_RESERVATION_POLL_SECONDS = 15
export const MAX_RESERVATION_DELAY_SECONDS = 600
export const DEFAULT_RESERVATION_DELAY_SECONDS = 10
export const RESERVATION_VALID_HOURS = [6, 24, 72] as const
export const MIN_RESERVATION_LEAD_MS = 60_000
export const MAX_RESERVATION_AHEAD_MS = 72 * 3600_000
/** A timer that fires this late (sleep, suspended app) is treated as missed, never sent. */
export const RESERVATION_LATE_TOLERANCE_MS = 5 * 60_000

export type ReservationAction = 'superchat' | 'danmaku'

export type ScReservationTrigger =
  | { kind: 'time'; at: number; requireLive: boolean }
  | { kind: 'anchor'; delaySeconds: number; pollSeconds: number; validHours: number }
  | { kind: 'live'; delaySeconds: number; pollSeconds: number; validHours: number }
  /**
   * The title differs from the one seen when the reservation was made (and contains one of `keywords`, if any).
   * `orLive`: a live start counts too, whichever comes first (titles are usually changed before going live).
   */
  | { kind: 'title'; delaySeconds: number; pollSeconds: number; validHours: number; keywords: string[]; orLive: boolean }

/** Triggers that wait for the room to change (background connection + fallback polling). */
export type WatchTrigger = Extract<ScReservationTrigger, { kind: 'live' | 'title' | 'anchor' }>
export const isWatchTrigger = (trigger: ScReservationTrigger): trigger is WatchTrigger => trigger.kind !== 'time'

export interface ScReservationRequest {
  roomId: number
  /** Default `superchat` (the original request shape). */
  action?: ReservationAction
  /** SC only. */
  tierId?: number
  text: string
  trigger: ScReservationTrigger
  /** SC only: the CNY total typed by the user; required for every reserved SC, whatever the amount. */
  amountText?: string
  /** Bound to one displayed SC confirmation, including the known (possibly empty) title for title triggers. */
  confirmation?: {
    id: string
    uid: number
    anchorUid: number
    tier: SuperChatTier
    baselineTitle?: string
  }
}

export type ScReservationPhase =
  | 'waiting' | 'checking' | 'countdown' | 'sending'
  | 'sent' | 'pending' | 'unknown' | 'failed' | 'cancelled' | 'expired'

export const ACTIVE_RESERVATION_PHASES: readonly ScReservationPhase[] = ['waiting', 'checking', 'countdown', 'sending']

export interface ScReservation {
  id: string
  revision: number
  action: ReservationAction
  roomId: number
  anchorUid: number
  anchorName: string
  uid: number
  /** SC only (0 for danmaku). */
  tierId: number
  /** CNY; 0 for danmaku. */
  price: number
  totalGold: number
  text: string
  trigger: ScReservationTrigger
  createdAt: number
  /** Watch triggers: when waiting ends without the change. */
  expiresAt: number
  phase: ScReservationPhase
  /** Watch triggers: whether the background danmaku connection is up (push is the fast path; polling is the fallback). */
  watch?: 'connected' | 'connecting'
  /** Title trigger: the title when the reservation was made; any other title counts as a change. */
  baselineTitle?: string
  /** What fired it (`title` and `orLive` can be either). */
  detectedBy?: 'live' | 'title' | 'anchor'
  /** Countdown end (the order is placed then) or, after detection, the end of the chosen delay. */
  fireAt?: number
  /** Stable across the countdown and the last cancellable checks, until the POST starts. */
  countdownAt?: number
  message?: string
  orderId?: string
  finishedAt?: number
}

export const isActiveReservation = (item: ScReservation): boolean => ACTIVE_RESERVATION_PHASES.includes(item.phase)

const integer = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max

/** Splits typed keywords on commas, spaces or 、; trims, de-duplicates, drops empty ones. */
export function parseTitleKeywords(text: string): string[] {
  return [...new Set(text.split(/[,，、\s]+/).map((k) => k.trim()).filter(Boolean))]
}

/** A changed title that (if keywords are given) contains one of them, ignoring case. */
export function titleMatches(title: string | undefined, baseline: string, keywords: readonly string[]): boolean {
  if (typeof title !== 'string' || !title.trim() || title === baseline) return false
  const lower = title.toLowerCase()
  return !keywords.length || keywords.some((k) => lower.includes(k.toLowerCase()))
}

function watchFields(trigger: { delaySeconds: unknown; pollSeconds: unknown; validHours: unknown }, label: string) {
  if (!integer(trigger.delaySeconds, 0, MAX_RESERVATION_DELAY_SECONDS)) throw new Error(`${label}后延迟须为 0–${MAX_RESERVATION_DELAY_SECONDS} 秒的整数`)
  if (!integer(trigger.pollSeconds, MIN_RESERVATION_POLL_SECONDS, MAX_RESERVATION_POLL_SECONDS)) {
    throw new Error(`备用检测间隔须为 ${MIN_RESERVATION_POLL_SECONDS}–${MAX_RESERVATION_POLL_SECONDS} 秒的整数`)
  }
  if (!(RESERVATION_VALID_HOURS as readonly number[]).includes(trigger.validHours as number)) throw new Error('无效的有效期')
  return { delaySeconds: trigger.delaySeconds as number, pollSeconds: trigger.pollSeconds as number, validHours: trigger.validHours as number }
}

export function normalizeScReservationRequest(value: ScReservationRequest, now: number): ScReservationRequest & { action: ReservationAction } {
  if (!value || typeof value !== 'object') throw new Error('无效的预约')
  const action = value.action ?? 'superchat'
  if (action !== 'superchat' && action !== 'danmaku') throw new Error('无效的预约类型')
  if (!integer(value.roomId, 1, Number.MAX_SAFE_INTEGER)) throw new Error('无效的直播间号')
  if (typeof value.text !== 'string' || !value.text.trim()) throw new Error(action === 'superchat' ? 'SC 内容不能为空' : '弹幕内容不能为空')
  if (action === 'superchat') {
    if (!integer(value.tierId, 1, Number.MAX_SAFE_INTEGER)) throw new Error('请选择 SC 档位')
    if (typeof value.amountText !== 'string' || !value.amountText.trim()) throw new Error('请输入金额以确认预约')
  } else if ([...value.text.trim()].length > MAX_RESERVED_DANMAKU_LENGTH) throw new Error(`弹幕最多 ${MAX_RESERVED_DANMAKU_LENGTH} 字`)
  const trigger = value.trigger
  if (!trigger || typeof trigger !== 'object') throw new Error('请选择触发方式')
  let normalized: ScReservationTrigger
  if (trigger.kind === 'time') {
    if (!integer(trigger.at, now + MIN_RESERVATION_LEAD_MS, now + MAX_RESERVATION_AHEAD_MS)) {
      throw new Error('定时须在 1 分钟之后、72 小时之内')
    }
    if (typeof trigger.requireLive !== 'boolean') throw new Error('无效的定时选项')
    normalized = { kind: 'time', at: trigger.at, requireLive: trigger.requireLive }
  } else if (trigger.kind === 'anchor') {
    normalized = { kind: 'anchor', ...watchFields(trigger, '主播发言') }
  } else if (trigger.kind === 'live') {
    normalized = { kind: 'live', ...watchFields(trigger, '开播') }
  } else if (trigger.kind === 'title') {
    if (!Array.isArray(trigger.keywords) || !trigger.keywords.every((k) => typeof k === 'string')) throw new Error('无效的标题关键词')
    const keywords = parseTitleKeywords(trigger.keywords.join(' '))
    if (keywords.length > MAX_TITLE_KEYWORDS) throw new Error(`标题关键词最多 ${MAX_TITLE_KEYWORDS} 个`)
    if (keywords.some((k) => k.length > MAX_TITLE_KEYWORD_LENGTH)) throw new Error(`每个关键词最多 ${MAX_TITLE_KEYWORD_LENGTH} 字`)
    if (typeof trigger.orLive !== 'boolean') throw new Error('无效的标题选项')
    normalized = { kind: 'title', ...watchFields(trigger, '检测到'), keywords, orLive: trigger.orLive }
  } else throw new Error('请选择触发方式')
  const shared = { roomId: value.roomId, text: value.text.trim(), trigger: normalized }
  if (action === 'danmaku') return { action, ...shared }
  const seen = value.confirmation
  if (!seen || typeof seen.id !== 'string' || !/^[\w-]{1,100}$/.test(seen.id) ||
      !integer(seen.uid, 1, Number.MAX_SAFE_INTEGER) || !integer(seen.anchorUid, 1, Number.MAX_SAFE_INTEGER) ||
      !seen.tier || seen.tier.id !== value.tierId) throw new Error('请重新核对预约信息')
  if (normalized.kind === 'title' && typeof seen.baselineTitle !== 'string') throw new Error('未读到当前标题，请刷新后重新预约')
  return { action, ...shared, tierId: value.tierId, amountText: value.amountText!.trim(),
    confirmation: { id: seen.id, uid: seen.uid, anchorUid: seen.anchorUid, tier: { ...seen.tier }, baselineTitle: seen.baselineTitle } }
}

export function describeTrigger(trigger: ScReservationTrigger): string {
  if (trigger.kind === 'time') {
    const at = new Date(trigger.at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
    return `${at} 发送${trigger.requireLive ? '（仅在直播中）' : ''}`
  }
  const delay = trigger.delaySeconds ? ` ${trigger.delaySeconds} 秒后` : '时'
  if (trigger.kind === 'anchor') return `主播发送弹幕${delay}发送`
  if (trigger.kind === 'live') return `开播${delay}发送`
  const words = trigger.keywords.length ? `（含「${trigger.keywords.join('」或「')}」）` : ''
  return `改标题${words}${trigger.orLive ? '或开播' : ''}${delay}发送`
}

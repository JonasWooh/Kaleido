/** A reserved SC is paid without another click, so every limit here is deliberately narrow. */
export const SC_RESERVATION_COUNTDOWN_MS = 10_000
export const MAX_ACTIVE_SC_RESERVATIONS = 3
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

export type ScReservationTrigger =
  | { kind: 'time'; at: number; requireLive: boolean }
  | { kind: 'live'; delaySeconds: number; pollSeconds: number; validHours: number }

export interface ScReservationRequest {
  roomId: number
  tierId: number
  text: string
  trigger: ScReservationTrigger
  /** The CNY total typed by the user; required for every reservation, whatever the amount. */
  amountText: string
}

export type ScReservationPhase =
  | 'waiting' | 'checking' | 'countdown' | 'sending'
  | 'sent' | 'pending' | 'unknown' | 'failed' | 'cancelled' | 'expired'

export const ACTIVE_RESERVATION_PHASES: readonly ScReservationPhase[] = ['waiting', 'checking', 'countdown', 'sending']

export interface ScReservation {
  id: string
  revision: number
  roomId: number
  anchorUid: number
  anchorName: string
  uid: number
  tierId: number
  /** CNY. */
  price: number
  totalGold: number
  text: string
  trigger: ScReservationTrigger
  createdAt: number
  /** Live trigger: when waiting ends without a broadcast. */
  expiresAt: number
  phase: ScReservationPhase
  /** Live trigger: whether the background danmaku connection is up (push is the fast path; polling is the fallback). */
  watch?: 'connected' | 'connecting'
  /** Countdown end (the order is placed then) or, after detection, the end of the chosen delay. */
  fireAt?: number
  message?: string
  orderId?: string
  finishedAt?: number
}

export const isActiveReservation = (item: ScReservation): boolean => ACTIVE_RESERVATION_PHASES.includes(item.phase)

const integer = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max

export function normalizeScReservationRequest(value: ScReservationRequest, now: number): ScReservationRequest {
  if (!value || typeof value !== 'object') throw new Error('无效的预约')
  if (!integer(value.roomId, 1, Number.MAX_SAFE_INTEGER)) throw new Error('无效的直播间号')
  if (!integer(value.tierId, 1, Number.MAX_SAFE_INTEGER)) throw new Error('请选择 SC 档位')
  if (typeof value.text !== 'string' || !value.text.trim()) throw new Error('SC 内容不能为空')
  if (typeof value.amountText !== 'string' || !value.amountText.trim()) throw new Error('请输入金额以确认预约')
  const trigger = value.trigger
  if (!trigger || typeof trigger !== 'object') throw new Error('请选择触发方式')
  let normalized: ScReservationTrigger
  if (trigger.kind === 'time') {
    if (!integer(trigger.at, now + MIN_RESERVATION_LEAD_MS, now + MAX_RESERVATION_AHEAD_MS)) {
      throw new Error('定时须在 1 分钟之后、72 小时之内')
    }
    if (typeof trigger.requireLive !== 'boolean') throw new Error('无效的定时选项')
    normalized = { kind: 'time', at: trigger.at, requireLive: trigger.requireLive }
  } else if (trigger.kind === 'live') {
    if (!integer(trigger.delaySeconds, 0, MAX_RESERVATION_DELAY_SECONDS)) throw new Error(`开播后延迟须为 0–${MAX_RESERVATION_DELAY_SECONDS} 秒的整数`)
    if (!integer(trigger.pollSeconds, MIN_RESERVATION_POLL_SECONDS, MAX_RESERVATION_POLL_SECONDS)) {
      throw new Error(`备用检测间隔须为 ${MIN_RESERVATION_POLL_SECONDS}–${MAX_RESERVATION_POLL_SECONDS} 秒的整数`)
    }
    if (!(RESERVATION_VALID_HOURS as readonly number[]).includes(trigger.validHours)) throw new Error('无效的有效期')
    normalized = { kind: 'live', delaySeconds: trigger.delaySeconds, pollSeconds: trigger.pollSeconds, validHours: trigger.validHours }
  } else throw new Error('请选择触发方式')
  return { roomId: value.roomId, tierId: value.tierId, text: value.text.trim(), amountText: value.amountText.trim(), trigger: normalized }
}

export function describeTrigger(trigger: ScReservationTrigger): string {
  if (trigger.kind === 'time') {
    const at = new Date(trigger.at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
    return `${at} 发送${trigger.requireLive ? '（仅在直播中）' : ''}`
  }
  return `开播${trigger.delaySeconds ? ` ${trigger.delaySeconds} 秒后` : '时'}发送`
}

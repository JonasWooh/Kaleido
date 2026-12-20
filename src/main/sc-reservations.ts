import { randomUUID } from 'node:crypto'
import { amountMatches, yuan } from '../shared/money'
import { sameSuperChatTier, superChatBlockedReason, SUPER_CHAT_CLOSED } from '../shared/superChatEligibility'
import {
  isActiveReservation, isWatchTrigger, MAX_ACTIVE_DANMAKU_RESERVATIONS, MAX_ACTIVE_SC_RESERVATIONS, normalizeScReservationRequest,
  RESERVATION_LATE_TOLERANCE_MS, type ReservationAction, SC_RESERVATION_COUNTDOWN_MS, type ScReservation, type ScReservationPhase,
  type ScReservationRequest, titleMatches,
} from '../shared/scReservation'
import type { RevenueCatalog, RevenueQuote, RevenueReceipt, RoomInfo, RoomSendConfig, RoomStatus, ChatEvent, SendDanmakuResult, SuperChatTier } from '../shared/types'
import { PAYMENTS_LOCKED, PAYMENTS_LOCKED_RESERVATION } from '../shared/payments'
import { PaymentPaused, type RevenueService } from './bili/revenue'

type Timer = ReturnType<typeof setTimeout>
/** Failed fallback reads back off up to this interval so an outage never turns into a request storm. */
const MAX_POLL_BACKOFF_MS = 120_000
/** Finished reservations stay listed (this run only) so their results can be read. */
const MAX_FINISHED = 20
/** A reserved danmaku waits out the room's send interval (or a manual send in progress) this many times at most. */
const MAX_DANMAKU_WAITS = 3
const MAX_PAYMENT_WAIT_MS = 30_000
const PAYMENT_QUEUE_INTERVAL_MS = 250
/**
 * What a countdown must leave after it ends for the last reads and signing before the POST (room, tier, balance), so a
 * countdown seen just before the deadline is not one that can only end in an expiry.
 */
const SUBMIT_MARGIN_MS = 20_000
const COUNTDOWN_INTERRUPTED = '倒计时中断，回到应用后重新计时'
const COUNTDOWN_MISSED = '期限内未看到完整倒计时，未发送'
const EXIT_PAUSE = '等待退出确认'
const APP_EXIT_REASON = '应用已退出，预约已取消'
const RESULT_TITLE: Partial<Record<ScReservationPhase, string>> = {
  sent: '已发送', pending: '待派发', unknown: '结果待核实', failed: '未发送', cancelled: '已取消', expired: '已过期' }

/**
 * The system notification when a reserved SC enters its countdown while the app is in the background. `shown`: the
 * window is on screen (not minimized or hidden), so the countdown runs without the user doing anything.
 */
export function countdownNotice(item: ScReservation, shown: boolean): { title: string; body: string } {
  const seconds = SC_RESERVATION_COUNTDOWN_MS / 1000
  return { title: '预约 SC 即将发送', body: `${item.anchorName} · ¥${item.price}，${shown
    ? `约 ${seconds} 秒后付款；点击回到应用可取消`
    : `回到应用后倒计时 ${seconds} 秒再付款，可取消`}` }
}

/**
 * The system notification for how a reserved SC announced by `countdownNotice` ended. None for the user's own cancel
 * or for the app quitting: nobody needs telling, and a toast would pop up as the app closes.
 */
export function reservationResultNotice(item: ScReservation): { title: string; body: string } | undefined {
  if (item.phase === 'cancelled' && (item.message?.startsWith('已手动取消') || item.message === APP_EXIT_REASON)) return undefined
  return { title: `预约 SC ${RESULT_TITLE[item.phase] ?? '已结束'}`, body: `${item.anchorName} · ¥${item.price}：${item.message ?? ''}` }
}

export interface ScReservationPayment {
  roomId: number
  tierId: number
  tier: SuperChatTier
  text: string
  uid: number
  anchorUid: number
  totalGold: number
  amountText: string
  requireLive: boolean
  titleChange?: { baseline: string; keywords: string[] }
}

function knownTitle(room?: Partial<RoomInfo>): string | undefined {
  return !room?.titleUnavailable && typeof room?.title === 'string' ? room.title : undefined
}

/** A manual payment started while preparing a quote. No order has been submitted. */
class ReservationPaymentBusy extends Error {}

/**
 * How a reserved SC is paid (the `pay` given to the service in index.ts): the manual SC's own prepare → confirm, so at
 * trigger time the room is read again and everything decided anew. A room that has closed SC since is refused by that
 * prepare, before anything is sent. Account, anchor and amount must still be the ones confirmed when it was reserved.
 */
export function payThroughRevenue(revenue: Pick<RevenueService, 'prepare' | 'cancel' | 'confirm' | 'isAnyPaying'>) {
  return async (payment: ScReservationPayment, beforeSubmit: () => void): Promise<RevenueReceipt> => {
    const quote = await revenue.prepare({ source: 'superchat', roomId: payment.roomId, tierId: payment.tierId, text: payment.text }, 'reservation')
    const matches = (current: RevenueQuote) => current.uid === payment.uid && current.room.roomId === payment.roomId &&
      current.room.anchorUid === payment.anchorUid && current.totalGold === payment.totalGold &&
      current.source === 'superchat' && current.text === payment.text && sameSuperChatTier(current.tier, payment.tier)
    const changed = '账号、主播、房间或 SC 档位与预约时不一致'
    if (!matches(quote)) {
      revenue.cancel(quote.id)
      throw new Error(changed)
    }
    if (revenue.isAnyPaying()) {
      revenue.cancel(quote.id)
      throw new ReservationPaymentBusy()
    }
    return revenue.confirm(quote.id, payment.amountText, (fresh) => {
      if (!matches(fresh)) throw new Error(changed)
      if (payment.requireLive && fresh.room.liveStatus !== 1) throw new Error('付款前主播未在直播')
      const change = payment.titleChange
      if (change && !titleMatches(knownTitle(fresh.room), change.baseline, change.keywords)) throw new Error('付款前标题不符合预约条件')
      beforeSubmit()
    }, 'reservation')
  }
}

type RoomRead = Pick<RoomInfo, 'roomId' | 'anchorUid' | 'liveStatus'> & Partial<Pick<RoomInfo, 'title' | 'anchorName' | 'titleUnavailable'>>

interface Task {
  state: ScReservation
  amountText: string
  tier?: SuperChatTier
  paymentVersion?: number
  room: RoomInfo
  timer?: Timer
  expiry?: Timer
  /** Set at detection, before any delays or async work; never renewed by a slow read. */
  paymentDeadline?: number
  queuedAt?: number
  /** Survives watcher teardown. A duplicate socket notice must not cause a tight HTTP recheck loop. */
  rejected: Partial<Record<'live' | 'title', { title?: string; delay: number; retryAt: number }>>
  lastHostMessage?: string
  submitted: boolean
  /**
   * The service's `generation` when the running countdown began. An exit question asked since then, even one opened and
   * answered 取消 while a single read before the POST was in flight, leaves no other trace once it is answered.
   */
  countdownGeneration?: number
}

/** One background connection per room, shared by every reservation waiting on that room. */
interface Watcher {
  stop: () => void
  tasks: Set<Task>
  state: 'connected' | 'connecting'
  timer?: Timer
  at?: number
  polling?: boolean
  delay?: number
}

/**
 * Reservations ("预约任务"): a danmaku or an SC sent once on live start, on a title change or at a time.
 * A reserved SC's amount is confirmed (typed) when it is made; at trigger time everything is re-read and the same
 * once-only payment path as a manual SC is used, after a cancellable countdown. Nothing is retried and nothing
 * survives a restart, a login change or a renderer reload.
 */
export class ScReservationService {
  private tasks = new Map<string, Task>()
  private watchers = new Map<number, Watcher>()
  private finished: ScReservation[] = []
  private revision = 0
  private generation = 0
  private paused = false
  private processing?: Task
  private readonly confirmations = new Set<string>()
  private readonly revocations = new Map<number, number>()
  private disposed = false

  constructor(private readonly deps: {
    uid: () => number
    /** The superchat catalog (room, wallet, tiers), read fresh. */
    catalog: (roomId: number) => Promise<RevenueCatalog>
    /** A fresh HTTP read of the room, used for fallback polling and every recheck. */
    roomInfo: (roomId: number) => Promise<RoomRead>
    /** Opens a background danmaku connection for live-start / title pushes; returns its stop function. */
    watch: (room: RoomInfo, onStatus: (status: RoomStatus) => void, onEvent: (event: ChatEvent, receivedAt?: number) => void) => () => void
    /** Calls beforeSubmit immediately before the once-only POST. Throws only before submission. */
    pay: (payment: ScReservationPayment, beforeSubmit: () => void) => Promise<RevenueReceipt>
    /** The payment lock: an SC can only be reserved while the account has payments switched on. */
    paymentsAllowed: (uid: number) => boolean
    paymentVersion: (uid: number) => number
    paymentBusy: () => boolean
    /**
     * The countdown banner ending at `fireAt` has been seen since that countdown began and is seen now. Asked with
     * `fireAt = now + countdown`, it says whether a countdown starting now would be seen.
     */
    countdownVisible: (id: string, fireAt: number) => boolean
    /** The banner went out of sight for longer than a brief transition since the countdown ending at `fireAt` began. */
    countdownInterrupted?: (id: string, fireAt: number) => boolean
    /** Danmaku: the account's send permission and length limit in the room. */
    danmakuConfig?: (roomId: number) => Promise<RoomSendConfig>
    /** Danmaku: sends once; `beforePost` runs right before the POST. */
    sendDanmaku?: (roomId: number, text: string, beforePost: () => void) => Promise<SendDanmakuResult>
    /** Danmaku: milliseconds until the room's send interval allows another message. */
    availableIn?: (roomId: number) => number
    publish: (list: ScReservation[]) => void
    now?: () => number
    setTimer?: (run: () => void, ms: number) => Timer
    clearTimer?: (timer: Timer) => void
  }) {}

  private now(): number { return this.deps.now?.() ?? Date.now() }
  private setTimer(run: () => void, ms: number): Timer { return (this.deps.setTimer ?? setTimeout)(run, Math.max(0, ms)) }
  private clearTimer(timer: Timer | undefined): void { if (timer !== undefined) (this.deps.clearTimer ?? clearTimeout)(timer) }
  private current(task: Task): boolean { return !this.disposed && this.tasks.get(task.state.id) === task }
  private count(action: ReservationAction): number { return [...this.tasks.values()].filter((t) => t.state.action === action).length }

  list(): ScReservation[] {
    const uid = this.deps.uid()
    const active = [...this.tasks.values()].filter(task => task.state.uid === uid).map(task => ({ ...task.state }))
    return [...active.sort((a, b) => a.createdAt - b.createdAt), ...this.finished.filter(item => item.uid === uid).map(item => ({ ...item }))]
  }

  submittedCount(): number { return [...this.tasks.values()].filter(t => t.submitted && t.state.action === 'superchat').length }

  pause(): void {
    this.paused = true
    this.generation++
    // Asking whether to quit stops a running countdown at once, however briefly it is asked; it starts over in full once
    // answered 取消 and seen. One already past its countdown is stopped by checkPayment before the POST.
    for (const task of [...this.tasks.values()]) {
      if (task.state.phase === 'countdown' && task.state.countdownAt !== undefined) this.awaitCountdown(task, EXIT_PAUSE)
    }
  }

  resume(): void {
    this.paused = false
    for (const task of [...this.tasks.values()]) if (!task.submitted) this.checkSubmissionWindow(task)
    this.countdownSeen()
  }

  private publish(task?: Task): void {
    if (task) task.state.revision = ++this.revision
    this.deps.publish(this.list())
  }

  async create(value: ScReservationRequest): Promise<ScReservation> {
    if (this.disposed || this.paused) throw new Error('应用正在退出')
    const uid = this.deps.uid()
    if (!uid) throw new Error('请先登录')
    const request = normalizeScReservationRequest(value, this.now())
    if (request.action === 'danmaku') return this.createTask(request, uid)
    const seen = request.confirmation!
    if (seen.uid !== uid) throw new Error('付款账号已变化，请重新预约')
    const key = `${uid}:${seen.id}`
    if (this.confirmations.has(key)) throw new Error('请勿重复预约，请查看预约列表')
    this.confirmations.add(key)
    try { return await this.createTask(request, uid) }
    catch (err) { this.confirmations.delete(key); throw err }
  }

  private async createTask(request: ScReservationRequest & { action: ReservationAction }, uid: number): Promise<ScReservation> {
    const limit = request.action === 'superchat' ? MAX_ACTIVE_SC_RESERVATIONS : MAX_ACTIVE_DANMAKU_RESERVATIONS
    const full = `最多同时保留 ${limit} 个${request.action === 'superchat' ? ' SC ' : '弹幕'}预约`
    if (this.count(request.action) >= limit) throw new Error(full)
    const generation = this.generation
    let room: RoomInfo, totalGold = 0, amountText = ''
    let confirmedTier: SuperChatTier | undefined, paymentVersion: number | undefined
    if (request.action === 'superchat') {
      if (!this.deps.paymentsAllowed(uid)) throw new Error(PAYMENTS_LOCKED)
      const seen = request.confirmation!
      paymentVersion = this.deps.paymentVersion(uid)
      const revoked = this.revocations.get(uid)
      const catalog = await this.deps.catalog(request.roomId)
      if (this.disposed || generation !== this.generation || this.deps.uid() !== uid) throw new Error('登录状态已变化，未设置预约')
      if (!this.deps.paymentsAllowed(uid) || this.deps.paymentVersion(uid) !== paymentVersion || this.revocations.get(uid) !== revoked) throw new Error(PAYMENTS_LOCKED)
      if (catalog.room.anchorUid !== seen.anchorUid) throw new Error('主播已变化，请返回重新预约')
      // A room that has not opened SC has no tiers at all: said as such, not as a tier that went away. At trigger time
      // the payment's own prepare reads the room again and refuses the same way.
      if (catalog.superChatClosed) throw new Error(SUPER_CHAT_CLOSED)
      const tier = catalog.tiers.find(item => item.id === request.tierId)
      if (!tier) throw new Error('该 SC 档位已不可用，请刷新')
      const blocked = superChatBlockedReason(tier)
      if (blocked) throw new Error(blocked)
      if (!sameSuperChatTier(tier, seen.tier)) throw new Error('SC 档位已变化，请返回重新预约')
      confirmedTier = { ...tier }
      if (request.text.length > tier.maxLength) throw new Error(`SC 内容过长（${request.text.length}/${tier.maxLength}）`)
      totalGold = tier.price * 1000
      if (!amountMatches(request.amountText!, totalGold)) throw new Error(`请输入金额 ${yuan(totalGold)} 以确认预约`)
      if (catalog.wallet.gold < totalGold) throw new Error('电池余额不足，请先在 B 站充值')
      room = catalog.room
      amountText = request.amountText!
    } else {
      if (!this.deps.danmakuConfig || !this.deps.sendDanmaku) throw new Error('暂不支持预约弹幕')
      const [config, info] = await Promise.all([this.deps.danmakuConfig(request.roomId), this.deps.roomInfo(request.roomId)])
      if (this.disposed || generation !== this.generation || this.deps.uid() !== uid) throw new Error('登录状态已变化，未设置预约')
      if (!config.canSend) throw new Error(config.reason ?? '当前账号不能在该直播间发送弹幕')
      const length = [...request.text].length
      if (length > config.maxLength) throw new Error(`弹幕太长了（${length}/${config.maxLength}）`)
      room = { shortId: 0, anchorName: '', ...info, title: info.title ?? '', titleUnavailable: knownTitle(info) === undefined }
    }
    const trigger = request.trigger
    if (room.roomId !== request.roomId) throw new Error('房间已变化，请重新预约')
    if (trigger.kind === 'title') {
      const title = knownTitle(room)
      if (title === undefined) throw new Error('未读到当前标题，请刷新后重新预约')
      if (request.action === 'superchat' && title !== request.confirmation!.baselineTitle) throw new Error('当前标题已变化，请返回重新预约')
    }
    if ((trigger.kind === 'live' || (trigger.kind === 'title' && trigger.orLive)) && room.liveStatus === 1) {
      throw new Error(trigger.kind === 'live'
        ? '主播正在直播，无法设置「开播时」，请直接发送或改用定时'
        : '主播正在直播，请取消勾选「开播时也触发」')
    }
    if (this.count(request.action) >= limit) throw new Error(full)
    const now = this.now()
    if (trigger.kind === 'time' && trigger.at <= now) throw new Error('预定时间已过，请重新预约')
    const task: Task = {
      amountText, room, tier: confirmedTier, paymentVersion, submitted: false, rejected: {},
      state: { id: randomUUID(), revision: 0, action: request.action, roomId: room.roomId, anchorUid: room.anchorUid,
        anchorName: room.anchorName || `直播间 ${room.roomId}`, uid, tierId: confirmedTier?.id ?? 0,
        price: confirmedTier?.price ?? 0, totalGold, text: request.text, trigger,
        createdAt: now, phase: 'waiting',
        ...(trigger.kind === 'title' ? { baselineTitle: room.title } : {}),
        expiresAt: trigger.kind === 'time' ? trigger.at + RESERVATION_LATE_TOLERANCE_MS : now + trigger.validHours * 3600_000 },
    }
    this.tasks.set(task.state.id, task)
    try {
      task.expiry = this.setTimer(() => this.expire(task), task.state.expiresAt - now)
      if (trigger.kind === 'time') task.timer = this.setTimer(() => void this.fireAtTime(task), trigger.at - now)
      else this.startWaiting(task)
      this.publish(task)
      return { ...task.state }
    } catch (error) {
      // A failed setup must not leave a live task behind if its caller retries.
      this.remove(task)
      throw error
    }
  }

  cancel(id: string): ScReservation[] {
    const task = this.tasks.get(id)
    if (!task || task.state.uid !== this.deps.uid()) throw new Error('预约已结束')
    if (task.submitted) throw new Error(task.state.action === 'superchat' ? '订单正在提交，无法取消' : '弹幕正在发送，无法取消')
    this.finish(task, 'cancelled', '已手动取消，未发送')
    return this.list()
  }

  /** Removes a finished entry from the list. */
  dismiss(id: string): ScReservation[] {
    this.finished = this.finished.filter(item => item.id !== id || item.uid !== this.deps.uid())
    this.publish()
    return this.list()
  }

  /**
   * Any other source of room state (open columns, the reminder monitor's changes) shortens detection further. A stale
   * or wrong report costs one HTTP recheck at most: nothing is paid on it (see recheck).
   */
  observe(roomId: number, liveStatus: number | undefined, title?: string): void {
    for (const task of [...this.tasks.values()]) if (task.state.roomId === roomId) this.consider(task, liveStatus, title)
  }

  observeEvent(event: ChatEvent, receivedAt?: number): void {
    if (event.kind !== 'danmaku' || !event.uid || event.recent) return
    const now = this.now()
    if (!Number.isFinite(event.ts) || event.ts < now - 30_000 || event.ts > now + 10_000) return
    for (const task of this.tasks.values()) {
      const { trigger, roomId, anchorUid, createdAt } = task.state
      if (trigger.kind !== 'anchor' || roomId !== event.roomId || anchorUid !== event.uid || task.state.phase !== 'waiting') continue
      // A live socket message can be held while fetching history. Its server timestamp alone cannot prove freshness.
      if (event.ts < createdAt || (receivedAt !== undefined && receivedAt <= createdAt) || task.lastHostMessage === event.id) continue
      task.lastHostMessage = event.id
      this.detected(task, 'anchor')
    }
  }

  /**
   * Called after each banner visibility report and when the window is hidden: a waiting countdown starts once its banner
   * is seen, and a running one that went out of sight goes back to waiting. Neither ever pays by itself.
   */
  countdownSeen(): void {
    for (const task of [...this.tasks.values()]) {
      if (task.state.action !== 'superchat' || task.state.phase !== 'countdown' || !this.current(task)) continue
      const { id, countdownAt } = task.state
      if (countdownAt === undefined) this.startCountdown(task)
      else if (this.deps.countdownInterrupted ? this.deps.countdownInterrupted(id, countdownAt) : !this.deps.countdownVisible(id, countdownAt)) {
        this.awaitCountdown(task, COUNTDOWN_INTERRUPTED)
      }
    }
  }

  /** Login change, renderer reload: a reservation must never outlive the context it was confirmed in. */
  reset(reason = '登录状态已变化，预约已取消'): void {
    this.generation++
    // Work already being submitted completes on its own and keeps its real result.
    for (const task of [...this.tasks.values()]) if (!task.submitted) this.finish(task, 'cancelled', reason)
    this.publish()
  }

  /**
   * Payments were switched off for this account: its reserved SCs end, its reserved danmaku stay. One already being
   * submitted completes and keeps its real result, as with every other cancel.
   */
  cancelPayments(uid: number): void {
    this.revocations.set(uid, (this.revocations.get(uid) ?? 0) + 1)
    for (const task of [...this.tasks.values()]) {
      if (task.state.action === 'superchat' && task.state.uid === uid && !task.submitted) this.finish(task, 'cancelled', PAYMENTS_LOCKED_RESERVATION)
    }
  }

  dispose(): void {
    this.reset(APP_EXIT_REASON)
    this.disposed = true
  }

  /** Fires a waiting task when the room's state satisfies its trigger. */
  private consider(task: Task, liveStatus: number | undefined, title: string | undefined): void {
    const trigger = task.state.trigger
    if (!this.current(task) || task.state.phase !== 'waiting' || !isWatchTrigger(trigger)) return
    const now = this.now()
    const onLive = trigger.kind === 'live' || (trigger.kind === 'title' && trigger.orLive)
    if (onLive && liveStatus === 1 && now >= (task.rejected.live?.retryAt ?? 0)) {
      this.detected(task, 'live')
      return
    }
    if (trigger.kind !== 'title' || !titleMatches(title, task.state.baselineTitle!, trigger.keywords)) return
    const rejected = task.rejected.title
    if (!rejected || rejected.title !== title || now >= rejected.retryAt) this.detected(task, 'title', title)
  }

  private attach(task: Task): void {
    const roomId = task.state.roomId
    let watcher = this.watchers.get(roomId)
    if (!watcher) {
      const entry: Watcher = { stop: () => {}, tasks: new Set(), state: 'connecting' }
      entry.stop = this.deps.watch(task.room, (status) => this.onWatchStatus(roomId, entry, status), (event, receivedAt) => {
        if (this.watchers.get(roomId) === entry) this.observeEvent(event, receivedAt)
      })
      this.watchers.set(roomId, entry)
      watcher = entry
    }
    watcher.tasks.add(task)
    task.state.watch = watcher.state
  }

  private detach(task: Task): void {
    const watcher = this.watchers.get(task.state.roomId)
    task.state.watch = undefined
    if (!watcher?.tasks.delete(task)) return
    if (watcher.tasks.size) { this.schedulePoll([...watcher.tasks][0]); return }
    this.watchers.delete(task.state.roomId)
    this.clearTimer(watcher.timer)
    watcher.stop()
  }

  private onWatchStatus(roomId: number, watcher: Watcher, status: RoomStatus): void {
    if (this.watchers.get(roomId) !== watcher) return
    watcher.state = status.state === 'connected' ? 'connected' : 'connecting'
    for (const task of [...watcher.tasks]) {
      if (!this.current(task) || task.state.phase !== 'waiting') continue
      if (task.state.watch !== watcher.state) { task.state.watch = watcher.state; this.publish(task) }
      this.consider(task, status.liveStatus, status.title)
    }
  }

  private startWaiting(task: Task): void {
    const trigger = task.state.trigger
    if (!isWatchTrigger(trigger)) return
    task.state.phase = 'waiting'
    task.state.fireAt = undefined
    task.state.detectedBy = undefined
    task.paymentDeadline = undefined
    this.attach(task)
    if (trigger.kind !== 'anchor') this.schedulePoll(task)
  }

  private schedulePoll(task: Task): void {
    const roomId = task.state.roomId, watcher = this.watchers.get(roomId)
    if (!watcher || watcher.polling) return
    const intervals = [...watcher.tasks].flatMap(t => isWatchTrigger(t.state.trigger) && t.state.trigger.kind !== 'anchor' && t.state.phase === 'waiting' ? [t.state.trigger.pollSeconds * 1000] : [])
    if (!intervals.length) { this.clearTimer(watcher.timer); watcher.timer = undefined; watcher.at = undefined; return }
    const base = Math.min(...intervals), delay = Math.max(base, watcher.delay ?? 0)
    if (watcher.timer !== undefined && (watcher.at ?? Infinity) <= this.now() + delay) return
    this.clearTimer(watcher.timer)
    watcher.at = this.now() + delay
    watcher.timer = this.setTimer(async () => {
      watcher.timer = undefined; watcher.at = undefined; watcher.polling = true
      try {
        const info = await this.deps.roomInfo(roomId)
        if (this.watchers.get(roomId) !== watcher) return
        watcher.delay = 0
        for (const waiting of [...watcher.tasks]) this.consider(waiting, info.liveStatus, knownTitle(info))
      } catch {
        watcher.delay = Math.min(MAX_POLL_BACKOFF_MS, Math.max(base, watcher.delay ?? base) * 2)
      } finally {
        watcher.polling = false
        if (this.watchers.get(roomId) === watcher && watcher.tasks.size) this.schedulePoll([...watcher.tasks][0])
      }
    }, delay)
  }

  private detected(task: Task, by: 'live' | 'title' | 'anchor', title?: string): void {
    const trigger = task.state.trigger
    if (!this.current(task) || task.state.phase !== 'waiting' || !isWatchTrigger(trigger)) return
    this.detach(task)
    task.state.phase = 'checking'
    task.state.detectedBy = by
    task.state.message = by === 'anchor' ? '已检测到主播弹幕' : by === 'live' ? '已检测到开播' : `已检测到新标题「${title}」`
    task.state.fireAt = this.now() + trigger.delaySeconds * 1000
    task.paymentDeadline = task.state.fireAt + RESERVATION_LATE_TOLERANCE_MS
    this.clearTimer(task.timer)
    task.timer = this.setTimer(() => void this.recheck(task, title), trigger.delaySeconds * 1000)
    this.publish(task)
  }

  /** After the delay, the change must still hold over HTTP; otherwise the reservation keeps waiting. */
  private async recheck(task: Task, title?: string): Promise<void> {
    task.timer = undefined
    const trigger = task.state.trigger
    if (!this.current(task) || task.state.phase !== 'checking' || !isWatchTrigger(trigger) || !this.checkSubmissionWindow(task)) return
    let info: RoomRead | undefined, error: unknown
    try { info = await this.deps.roomInfo(task.state.roomId) } catch (err) { error = err }
    if (!this.current(task) || task.state.phase !== 'checking' || !this.checkSubmissionWindow(task)) return
    if (info && (info.roomId !== task.state.roomId || info.anchorUid !== task.state.anchorUid)) { this.finish(task, 'failed', '直播间主播信息与预约时不一致，未发送'); return }
    const byLive = task.state.detectedBy === 'live'
    const holds = trigger.kind === 'anchor' ? !!info : byLive
      ? info?.liveStatus === 1
      : trigger.kind === 'title' && titleMatches(knownTitle(info), task.state.baselineTitle!, trigger.keywords)
    if (holds) { this.proceed(task); return }
    if (trigger.kind !== 'anchor') {
      const key = byLive ? 'live' : 'title'
      const previous = task.rejected[key]
      const delay = previous && previous.title === title ? Math.min(MAX_POLL_BACKOFF_MS, previous.delay * 2) : trigger.pollSeconds * 1000
      task.rejected[key] = { title, delay, retryAt: this.now() + delay }
    }
    // A brief or misreported change (or a CDN-cached read): keep waiting until the reservation expires.
    this.startWaiting(task)
    task.state.message = error
      ? `复核失败（${error instanceof Error ? error.message : String(error)}），继续等待`
      : byLive ? '复核时未在直播，继续等待' : '复核时标题未变化或不含关键词，继续等待'
    this.publish(task)
  }

  private async fireAtTime(task: Task): Promise<void> {
    task.timer = undefined
    if (!this.current(task) || task.state.phase !== 'waiting' || task.state.trigger.kind !== 'time') return
    if (this.now() - task.state.trigger.at > RESERVATION_LATE_TOLERANCE_MS) {
      this.finish(task, 'expired', '已错过预定时间（可能因电脑休眠），未发送'); return
    }
    task.state.phase = 'checking'
    task.state.message = '正在核对直播间'
    this.publish(task)
    try {
      const info = await this.deps.roomInfo(task.state.roomId)
      if (!this.current(task) || task.state.phase !== 'checking') return
      if (info.roomId !== task.state.roomId || info.anchorUid !== task.state.anchorUid) { this.finish(task, 'failed', '直播间主播信息与预约时不一致，未发送'); return }
      if (task.state.trigger.requireLive && info.liveStatus !== 1) { this.finish(task, 'failed', '预定时间主播未在直播，未发送'); return }
    } catch (err) {
      if (this.current(task)) this.finish(task, 'failed', `直播间状态查询失败（${err instanceof Error ? err.message : String(err)}），未发送`)
      return
    }
    this.proceed(task)
  }

  /** SC: the last-chance countdown, then payment. Danmaku: sent right away (it costs nothing). */
  private proceed(task: Task): void {
    if (task.state.action === 'superchat') this.countdown(task)
    else this.queueDanmaku(task)
  }

  /** Whether the live state must still hold when sending: live triggers, a title task fired by going live, or a timed one asking for it. */
  private requireLive(task: Task): boolean {
    const trigger = task.state.trigger
    return trigger.kind === 'live' || (trigger.kind === 'time' && trigger.requireLive) || task.state.detectedBy === 'live'
  }

  private queueDanmaku(task: Task, attempt = 0): void {
    if (!this.current(task) || !this.checkSubmissionWindow(task)) return
    const { roomId, uid } = task.state
    if (this.deps.uid() !== uid) { this.finish(task, 'failed', '登录账号已变化，未发送'); return }
    if (!attempt) {
      task.state.fireAt = undefined
      task.state.message = '准备发送弹幕'
      this.publish(task)
    }
    // The cooldown is still cancellable. Its timer belongs to the task, just like the initial delay.
    const wait = this.deps.availableIn?.(roomId) ?? 0
    if (wait > 0) task.timer = this.setTimer(() => void this.sendDanmaku(task, attempt), wait + 50)
    else void this.sendDanmaku(task, attempt)
  }

  private async sendDanmaku(task: Task, attempt: number): Promise<void> {
    task.timer = undefined
    if (!this.current(task) || !this.checkSubmissionWindow(task)) return
    if (this.paused) { task.timer = this.setTimer(() => void this.sendDanmaku(task, attempt), PAYMENT_QUEUE_INTERVAL_MS); return }
    const { roomId, text } = task.state
    try {
      const result = await this.deps.sendDanmaku!(roomId, text, () => this.beginSubmission(task))
      this.finish(task, 'sent', result.warning ? `已发送，但${result.warning}` : '弹幕已发送')
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      if (!task.submitted && attempt + 1 < MAX_DANMAKU_WAITS && /发送太快|正在发送/.test(reason)) {
        this.queueDanmaku(task, attempt + 1)
        return
      }
      // After the POST left, a transport error says nothing about whether the danmaku went out.
      this.finish(task, task.submitted ? 'unknown' : 'failed', task.submitted ? `发送结果不确定：${reason}` : `未发送：${reason}`)
    }
  }

  /**
   * The SC's last chance to be cancelled. The 10 seconds only count while the banner is seen: until then (window
   * minimized, hidden or behind a native dialog) the reservation waits, within the same deadline as before.
   */
  private countdown(task: Task): void {
    if (!this.current(task) || !this.checkSubmissionWindow(task)) return
    task.paymentDeadline = Math.min(task.state.expiresAt, task.paymentDeadline ?? Infinity,
      this.now() + SC_RESERVATION_COUNTDOWN_MS + RESERVATION_LATE_TOLERANCE_MS)
    this.awaitCountdown(task)
  }

  /** Back to "waiting to be seen": no countdown runs and nothing is paid until the banner is seen again. */
  private awaitCountdown(task: Task, message?: string): void {
    task.state.phase = 'countdown'
    task.state.message = message
    task.state.fireAt = task.state.countdownAt = undefined
    task.queuedAt = undefined
    this.clearTimer(task.timer)
    task.timer = undefined
    if (this.startCountdown(task) || !this.current(task)) return
    // The last moment a full countdown can still start (see lastCountdownStart); after it the reservation ends unpaid.
    task.timer = this.setTimer(() => this.countdownMissed(task), this.lastCountdownStart(task) - this.now())
    this.publish(task)
  }

  /** A countdown starting later would end too close to the deadline for the reads before the POST. */
  private lastCountdownStart(task: Task): number {
    return Math.min(task.state.expiresAt, task.paymentDeadline ?? Infinity) - SC_RESERVATION_COUNTDOWN_MS - SUBMIT_MARGIN_MS
  }

  private startCountdown(task: Task): boolean {
    if (this.paused || !this.current(task) || task.state.phase !== 'countdown' || task.state.countdownAt !== undefined) return false
    const now = this.now(), fireAt = now + SC_RESERVATION_COUNTDOWN_MS
    if (now > this.lastCountdownStart(task) || !this.deps.countdownVisible(task.state.id, fireAt)) return false
    task.state.message = undefined
    task.state.fireAt = task.state.countdownAt = fireAt
    task.countdownGeneration = this.generation
    this.clearTimer(task.timer)
    task.timer = this.setTimer(() => void this.pay(task), SC_RESERVATION_COUNTDOWN_MS)
    this.publish(task)
    return true
  }

  private countdownMissed(task: Task): void {
    task.timer = undefined
    if (!this.current(task) || task.state.phase !== 'countdown' || task.state.countdownAt !== undefined) return
    this.finish(task, 'expired', COUNTDOWN_MISSED)
  }

  private checkPayment(task: Task): boolean {
    if (!this.current(task) || !this.checkSubmissionWindow(task)) return false
    const { id, uid, countdownAt } = task.state
    if (this.deps.uid() !== uid) { this.finish(task, 'failed', '登录账号已变化，未发送'); return false }
    if (!this.deps.paymentsAllowed(uid) || task.paymentVersion !== this.deps.paymentVersion(uid)) {
      this.finish(task, 'cancelled', PAYMENTS_LOCKED_RESERVATION)
      return false
    }
    if (countdownAt === undefined || task.countdownGeneration !== this.generation || !this.deps.countdownVisible(id, countdownAt)) {
      // Not seen all the way through, or the exit question was asked since it began (answered 取消 by now, or this would
      // not be reached): nothing is sent, and the full countdown starts again once it is seen.
      this.awaitCountdown(task, COUNTDOWN_INTERRUPTED)
      return false
    }
    return true
  }

  /** Only wait before entering the payment path. No retry is ever scheduled for a submitted order. */
  private waitForPayment(task: Task, justBusy = false): boolean {
    if (task.queuedAt !== undefined && this.now() - task.queuedAt >= MAX_PAYMENT_WAIT_MS) {
      this.finish(task, 'expired', '等待其他付款超时，未发送')
      return true
    }
    if (!justBusy && !this.paused && (!this.processing || this.processing === task) && !this.deps.paymentBusy()) return false
    // Asking whether to quit: the countdown stops and starts over once the question is answered and the banner seen.
    if (this.paused && !justBusy) {
      this.awaitCountdown(task, EXIT_PAUSE)
      return true
    }
    if (task.queuedAt === undefined) {
      task.queuedAt = this.now()
      task.state.message = this.paused ? EXIT_PAUSE : '等待其他付款完成'
      this.publish(task)
    }
    task.timer = this.setTimer(() => void this.pay(task), PAYMENT_QUEUE_INTERVAL_MS)
    return true
  }

  private async pay(task: Task): Promise<void> {
    task.timer = undefined
    if (!this.current(task) || !this.checkSubmissionWindow(task)) return
    if (task.state.phase === 'countdown') {
      task.state.phase = 'checking'
      task.state.message = '付款前再次核对直播间'
      this.publish(task)
    }
    if (task.state.phase !== 'checking' || this.waitForPayment(task) || !this.checkPayment(task)) return
    this.processing = task
    const { roomId, tierId, text, uid, anchorUid, totalGold, trigger, detectedBy, baselineTitle } = task.state
    const requireLive = this.requireLive(task)
    const titleChange = trigger.kind === 'title' && detectedBy === 'title' ? { baseline: baselineTitle!, keywords: trigger.keywords } : undefined
    try {
      const info = await this.deps.roomInfo(roomId)
      if (!this.current(task) || !this.checkSubmissionWindow(task) || this.waitForPayment(task) || !this.checkPayment(task)) return
      if (info.roomId !== roomId || info.anchorUid !== anchorUid) throw new Error('直播间主播信息与预约时不一致')
      if (requireLive && info.liveStatus !== 1) throw new Error('付款前主播未在直播')
      if (titleChange && !titleMatches(knownTitle(info), titleChange.baseline, titleChange.keywords)) throw new Error('付款前标题不符合预约条件')
      const receipt = await this.deps.pay({ roomId, tierId, tier: task.tier!, text, uid, anchorUid, totalGold, amountText: task.amountText, requireLive,
        ...(titleChange ? { titleChange } : {}) },
        () => this.beginSubmission(task))
      const phase: ScReservationPhase = receipt.state === 'accepted' ? 'sent' : receipt.state
      this.finish(task, phase, receipt.message, receipt.orderId)
    } catch (err) {
      if (err instanceof ReservationPaymentBusy && !task.submitted && this.current(task)) {
        this.waitForPayment(task, true)
        return
      }
      // The exit question opened during the payment's own reads (RevenueService refuses while it is asked): nothing was
      // sent, so the SC goes back to waiting and counts a full countdown again once the question is answered「取消」.
      if (err instanceof PaymentPaused && !task.submitted && this.current(task)) {
        this.awaitCountdown(task, EXIT_PAUSE)
        return
      }
      // The last check before the POST found the countdown out of sight and put it back to waiting (see checkPayment).
      if (!task.submitted && this.current(task) && (task.state.phase as ScReservationPhase) === 'countdown') return
      const reason = err instanceof Error ? err.message : String(err)
      this.finish(task, task.submitted ? 'unknown' : 'failed', task.submitted ? `付款结果不确定：${reason}` : `未发送：${reason}`)
    } finally {
      this.processing = undefined
    }
  }

  /** Both senders call this once, after signing. A suspended app can resume here before the expiry timer runs. */
  private beginSubmission(task: Task): void {
    if (!this.current(task) || task.state.phase !== 'checking') throw new Error('预约已取消或失效')
    if (!this.checkSubmissionWindow(task)) throw new Error('预约已过期，未发送')
    if (this.paused) {
      // An SC goes back to its countdown, which starts over once the question is answered (pay() returns quietly).
      if (task.state.action === 'superchat') this.awaitCountdown(task, EXIT_PAUSE)
      throw new Error('正在确认退出')
    }
    if (task.state.action === 'superchat' && !this.checkPayment(task)) throw new Error('付款确认已失效')
    if (this.deps.uid() !== task.state.uid) throw new Error('登录账号已变化')
    task.submitted = true
    task.state.phase = 'sending'
    task.state.fireAt = task.state.countdownAt = undefined
    task.state.message = undefined
    this.clearTimer(task.expiry)
    task.expiry = undefined
    this.publish(task)
  }

  private checkSubmissionWindow(task: Task): boolean {
    if (this.now() >= task.state.expiresAt) {
      this.expire(task)
      return false
    }
    if (task.paymentDeadline !== undefined && this.now() > task.paymentDeadline) {
      this.finish(task, 'expired', '已错过预约时间（可能因电脑休眠），未发送')
      return false
    }
    return true
  }

  private expire(task: Task): void {
    // Expiry only cancels work that has not submitted anything. Its real result must always survive.
    if (task.submitted) return
    const trigger = task.state.trigger
    this.finish(task, 'expired', trigger.kind === 'time'
      ? '已错过预定时间（可能因电脑休眠），未发送'
      : task.state.phase !== 'waiting' ? '预约已超过有效期，未发送'
      : trigger.kind === 'anchor' ? '有效期内未检测到主播弹幕，未发送'
      : trigger.kind === 'live' ? '有效期内未检测到开播，未发送'
      : `有效期内未检测到改标题${trigger.orLive ? '或开播' : ''}，未发送`)
  }

  private remove(task: Task): void {
    this.tasks.delete(task.state.id)
    this.detach(task)
    for (const timer of [task.timer, task.expiry]) this.clearTimer(timer)
    task.timer = task.expiry = undefined
  }

  private finish(task: Task, phase: ScReservationPhase, message: string, orderId?: string): void {
    if (this.tasks.get(task.state.id) !== task || !isActiveReservation(task.state)) return
    this.remove(task)
    Object.assign(task.state, { phase, message, orderId, fireAt: undefined, countdownAt: undefined, finishedAt: this.now() })
    task.state.revision = ++this.revision
    this.finished = [{ ...task.state }, ...this.finished].slice(0, MAX_FINISHED)
    if (!this.disposed) this.publish()
  }
}

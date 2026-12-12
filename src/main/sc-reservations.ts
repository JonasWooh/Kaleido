import { randomUUID } from 'node:crypto'
import { amountMatches, yuan } from '../shared/money'
import { superChatBlockedReason, SUPER_CHAT_CLOSED } from '../shared/superChatEligibility'
import {
  isActiveReservation, isWatchTrigger, MAX_ACTIVE_DANMAKU_RESERVATIONS, MAX_ACTIVE_SC_RESERVATIONS, normalizeScReservationRequest,
  RESERVATION_LATE_TOLERANCE_MS, type ReservationAction, SC_RESERVATION_COUNTDOWN_MS, type ScReservation, type ScReservationPhase,
  type ScReservationRequest, titleMatches,
} from '../shared/scReservation'
import type { RevenueCatalog, RevenueReceipt, RoomInfo, RoomSendConfig, RoomStatus, ChatEvent, SendDanmakuResult } from '../shared/types'
import { PAYMENTS_LOCKED, PAYMENTS_LOCKED_RESERVATION } from '../shared/payments'
import type { RevenueService } from './bili/revenue'

type Timer = ReturnType<typeof setTimeout>
/** Failed fallback reads back off up to this interval so an outage never turns into a request storm. */
const MAX_POLL_BACKOFF_MS = 120_000
/** Finished reservations stay listed (this run only) so their results can be read. */
const MAX_FINISHED = 20
/** A reserved danmaku waits out the room's send interval (or a manual send in progress) this many times at most. */
const MAX_DANMAKU_WAITS = 3

export interface ScReservationPayment {
  roomId: number
  tierId: number
  text: string
  uid: number
  anchorUid: number
  totalGold: number
  amountText: string
  requireLive: boolean
}

/**
 * How a reserved SC is paid (the `pay` given to the service in index.ts): the manual SC's own prepare → confirm, so at
 * trigger time the room is read again and everything decided anew. A room that has closed SC since is refused by that
 * prepare, before anything is sent. Account, anchor and amount must still be the ones confirmed when it was reserved.
 */
export function payThroughRevenue(revenue: Pick<RevenueService, 'prepare' | 'cancel' | 'confirm'>) {
  return async (payment: ScReservationPayment, beforeSubmit: () => void): Promise<RevenueReceipt> => {
    const quote = await revenue.prepare({ source: 'superchat', roomId: payment.roomId, tierId: payment.tierId, text: payment.text })
    if (quote.uid !== payment.uid || quote.room.anchorUid !== payment.anchorUid || quote.totalGold !== payment.totalGold) {
      revenue.cancel(quote.id)
      throw new Error('账号、主播或金额与预约时不一致')
    }
    return revenue.confirm(quote.id, payment.amountText, (fresh) => {
      if (payment.requireLive && fresh.room.liveStatus !== 1) throw new Error('付款前主播未在直播')
      beforeSubmit()
    }, 'reservation')
  }
}

type RoomRead = Pick<RoomInfo, 'roomId' | 'anchorUid' | 'liveStatus'> & Partial<Pick<RoomInfo, 'title' | 'anchorName'>>

interface Task {
  state: ScReservation
  amountText: string
  room: RoomInfo
  timer?: Timer
  poll?: Timer
  expiry?: Timer
  pollDelay: number
  /** Last permitted submission time after the visible countdown; never renewed by a slow read. */
  paymentDeadline?: number
  submitted: boolean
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
  private disposed = false

  constructor(private readonly deps: {
    uid: () => number
    /** The superchat catalog (room, wallet, tiers), read fresh. */
    catalog: (roomId: number) => Promise<RevenueCatalog>
    /** A fresh HTTP read of the room, used for fallback polling and every recheck. */
    roomInfo: (roomId: number) => Promise<RoomRead>
    /** Opens a background danmaku connection for live-start / title pushes; returns its stop function. */
    watch: (room: RoomInfo, onStatus: (status: RoomStatus) => void, onEvent: (event: ChatEvent) => void) => () => void
    /** Calls beforeSubmit immediately before the once-only POST. Throws only before submission. */
    pay: (payment: ScReservationPayment, beforeSubmit: () => void) => Promise<RevenueReceipt>
    /** The payment lock: an SC can only be reserved while the account has payments switched on. */
    paymentsAllowed: (uid: number) => boolean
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
  private wait(ms: number): Promise<void> { return new Promise((resolve) => this.setTimer(resolve, ms)) }
  private current(task: Task): boolean { return !this.disposed && this.tasks.get(task.state.id) === task }
  private count(action: ReservationAction): number { return [...this.tasks.values()].filter((t) => t.state.action === action).length }

  list(): ScReservation[] {
    const active = [...this.tasks.values()].map(task => ({ ...task.state }))
    return [...active.sort((a, b) => a.createdAt - b.createdAt), ...this.finished.map(item => ({ ...item }))]
  }

  private publish(task?: Task): void {
    if (task) task.state.revision = ++this.revision
    this.deps.publish(this.list())
  }

  async create(value: ScReservationRequest): Promise<ScReservation> {
    if (this.disposed) throw new Error('应用正在退出')
    const uid = this.deps.uid()
    if (!uid) throw new Error('请先登录')
    const request = normalizeScReservationRequest(value, this.now())
    const limit = request.action === 'superchat' ? MAX_ACTIVE_SC_RESERVATIONS : MAX_ACTIVE_DANMAKU_RESERVATIONS
    const full = `最多同时保留 ${limit} 个${request.action === 'superchat' ? ' SC ' : '弹幕'}预约`
    if (this.count(request.action) >= limit) throw new Error(full)
    const generation = this.generation
    let room: RoomInfo, tierId = 0, price = 0, totalGold = 0, amountText = ''
    if (request.action === 'superchat') {
      if (!this.deps.paymentsAllowed(uid)) throw new Error(PAYMENTS_LOCKED)
      const catalog = await this.deps.catalog(request.roomId)
      if (this.disposed || generation !== this.generation || this.deps.uid() !== uid) throw new Error('登录状态已变化，未设置预约')
      if (!this.deps.paymentsAllowed(uid)) throw new Error(PAYMENTS_LOCKED)
      // A room that has not opened SC has no tiers at all: said as such, not as a tier that went away. At trigger time
      // the payment's own prepare reads the room again and refuses the same way.
      if (catalog.superChatClosed) throw new Error(SUPER_CHAT_CLOSED)
      const tier = catalog.tiers.find(item => item.id === request.tierId)
      if (!tier) throw new Error('该 SC 档位已不可用，请刷新')
      const blocked = superChatBlockedReason(tier)
      if (blocked) throw new Error(blocked)
      if (request.text.length > tier.maxLength) throw new Error(`SC 内容过长（${request.text.length}/${tier.maxLength}）`)
      totalGold = tier.price * 1000
      if (!amountMatches(request.amountText!, totalGold)) throw new Error(`请输入金额 ${yuan(totalGold)} 以确认预约`)
      if (catalog.wallet.gold < totalGold) throw new Error('电池余额不足，请先在 B 站充值')
      room = catalog.room
      tierId = tier.id
      price = tier.price
      amountText = request.amountText!
    } else {
      if (!this.deps.danmakuConfig || !this.deps.sendDanmaku) throw new Error('暂不支持预约弹幕')
      const [config, info] = await Promise.all([this.deps.danmakuConfig(request.roomId), this.deps.roomInfo(request.roomId)])
      if (this.disposed || generation !== this.generation || this.deps.uid() !== uid) throw new Error('登录状态已变化，未设置预约')
      if (!config.canSend) throw new Error(config.reason ?? '当前账号不能在这个直播间发送弹幕')
      const length = [...request.text].length
      if (length > config.maxLength) throw new Error(`弹幕太长了（${length}/${config.maxLength}）`)
      room = { shortId: 0, anchorName: '', title: '', ...info } as RoomInfo
    }
    const trigger = request.trigger
    if ((trigger.kind === 'live' || (trigger.kind === 'title' && trigger.orLive)) && room.liveStatus === 1) {
      throw new Error(trigger.kind === 'live'
        ? '主播正在直播。「开播时发送」需要在未开播时设置，现在可直接发送或改用定时'
        : '主播正在直播，「开播也算」已经没有意义。可以取消勾选，只检测改标题')
    }
    if (this.count(request.action) >= limit) throw new Error(full)
    const now = this.now()
    const task: Task = {
      amountText, room, submitted: false, pollDelay: isWatchTrigger(trigger) ? trigger.pollSeconds * 1000 : 0,
      state: { id: randomUUID(), revision: 0, action: request.action, roomId: room.roomId, anchorUid: room.anchorUid,
        anchorName: room.anchorName || `直播间 ${room.roomId}`, uid, tierId, price, totalGold, text: request.text, trigger,
        createdAt: now, phase: 'waiting',
        ...(trigger.kind === 'title' ? { baselineTitle: room.title ?? '' } : {}),
        expiresAt: trigger.kind === 'time' ? trigger.at + RESERVATION_LATE_TOLERANCE_MS : now + trigger.validHours * 3600_000 },
    }
    this.tasks.set(task.state.id, task)
    if (trigger.kind === 'time') {
      task.timer = this.setTimer(() => void this.fireAtTime(task), trigger.at - now)
    } else {
      task.expiry = this.setTimer(() => this.expire(task), task.state.expiresAt - now)
      this.startWaiting(task)
    }
    this.publish(task)
    return { ...task.state }
  }

  cancel(id: string): ScReservation[] {
    const task = this.tasks.get(id)
    if (!task) throw new Error('预约已结束')
    if (task.state.phase === 'sending') throw new Error(task.state.action === 'superchat' ? '订单正在提交，无法取消' : '弹幕正在发送，无法取消')
    this.finish(task, 'cancelled', '已手动取消，未发送')
    return this.list()
  }

  /** Removes a finished entry from the list. */
  dismiss(id: string): ScReservation[] {
    this.finished = this.finished.filter(item => item.id !== id)
    this.publish()
    return this.list()
  }

  /** Any other source of room state (open columns, the reminder monitor) shortens detection further. */
  observe(roomId: number, liveStatus: number | undefined, title?: string): void {
    for (const task of [...this.tasks.values()]) if (task.state.roomId === roomId) this.consider(task, liveStatus, title)
  }

  observeEvent(event: ChatEvent): void {
    if (event.kind !== 'danmaku' || !event.uid) return
    for (const task of this.tasks.values()) if (task.state.trigger.kind === 'anchor' && task.state.roomId === event.roomId && task.state.anchorUid === event.uid && event.ts >= Math.floor(task.state.createdAt / 1000) * 1000 && event.ts >= this.now() - 30_000 && event.ts <= this.now() + 10_000) this.detected(task, 'anchor')
  }

  /** Login change, renderer reload: a reservation must never outlive the context it was confirmed in. */
  reset(reason = '登录状态已变化，预约已取消'): void {
    this.generation++
    // Work already being submitted completes on its own and keeps its real result.
    for (const task of [...this.tasks.values()]) if (task.state.phase !== 'sending') this.finish(task, 'cancelled', reason)
  }

  /**
   * Payments were switched off for this account: its reserved SCs end, its reserved danmaku stay. One already being
   * submitted completes and keeps its real result, as with every other cancel.
   */
  cancelPayments(uid: number): void {
    for (const task of [...this.tasks.values()]) {
      if (task.state.action === 'superchat' && task.state.uid === uid && task.state.phase !== 'sending') this.finish(task, 'cancelled', PAYMENTS_LOCKED_RESERVATION)
    }
  }

  dispose(): void {
    this.reset('应用已退出，预约已取消')
    this.disposed = true
  }

  /** Fires a waiting task when the room's state satisfies its trigger. */
  private consider(task: Task, liveStatus: number | undefined, title: string | undefined): void {
    const trigger = task.state.trigger
    if (!this.current(task) || task.state.phase !== 'waiting' || !isWatchTrigger(trigger)) return
    if ((trigger.kind === 'live' || (trigger.kind === 'title' && trigger.orLive)) && liveStatus === 1) this.detected(task, 'live')
    else if (trigger.kind === 'title' && titleMatches(title, task.state.baselineTitle ?? '', trigger.keywords)) this.detected(task, 'title', title)
  }

  private attach(task: Task): void {
    const roomId = task.state.roomId
    let watcher = this.watchers.get(roomId)
    if (!watcher) {
      const entry: Watcher = { stop: () => {}, tasks: new Set(), state: 'connecting' }
      this.watchers.set(roomId, entry)
      entry.stop = this.deps.watch(task.room, (status) => this.onWatchStatus(roomId, entry, status), event => { if (this.watchers.get(roomId) === entry) this.observeEvent(event) })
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

  private stopDetection(task: Task): void {
    this.detach(task)
    this.clearTimer(task.poll)
    task.poll = undefined
  }

  private startWaiting(task: Task): void {
    const trigger = task.state.trigger
    if (!isWatchTrigger(trigger)) return
    task.state.phase = 'waiting'
    task.state.fireAt = undefined
    task.state.detectedBy = undefined
    task.paymentDeadline = undefined
    this.attach(task)
    task.pollDelay = trigger.pollSeconds * 1000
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
        for (const waiting of [...watcher.tasks]) this.consider(waiting, info.liveStatus, info.title)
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
    this.stopDetection(task)
    task.state.phase = 'checking'
    task.state.detectedBy = by
    task.state.message = by === 'anchor' ? '已检测到主播弹幕' : by === 'live' ? '已检测到开播' : `已检测到新标题「${title}」`
    task.state.fireAt = this.now() + trigger.delaySeconds * 1000
    this.clearTimer(task.timer)
    task.timer = this.setTimer(() => void this.recheck(task), trigger.delaySeconds * 1000)
    this.publish(task)
  }

  /** After the delay, the change must still hold over HTTP; otherwise the reservation keeps waiting. */
  private async recheck(task: Task): Promise<void> {
    task.timer = undefined
    const trigger = task.state.trigger
    if (!this.current(task) || task.state.phase !== 'checking' || !isWatchTrigger(trigger)) return
    let info: RoomRead | undefined, error: unknown
    try { info = await this.deps.roomInfo(task.state.roomId) } catch (err) { error = err }
    if (!this.current(task) || task.state.phase !== 'checking') return
    if (info && info.anchorUid !== task.state.anchorUid) { this.finish(task, 'failed', '直播间主播信息与预约时不一致，未发送'); return }
    const byLive = task.state.detectedBy === 'live'
    const holds = trigger.kind === 'anchor' ? !!info : byLive
      ? info?.liveStatus === 1
      : trigger.kind === 'title' && titleMatches(info?.title, task.state.baselineTitle ?? '', trigger.keywords)
    if (holds) { this.proceed(task); return }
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
      this.finish(task, 'expired', '错过了预定时间（电脑可能休眠或应用被挂起），未发送'); return
    }
    task.state.phase = 'checking'
    task.state.message = '正在核对直播间'
    this.publish(task)
    try {
      const info = await this.deps.roomInfo(task.state.roomId)
      if (!this.current(task) || task.state.phase !== 'checking') return
      if (info.anchorUid !== task.state.anchorUid) { this.finish(task, 'failed', '直播间主播信息与预约时不一致，未发送'); return }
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
    else void this.sendDanmaku(task)
  }

  /** Whether the live state must still hold when sending: live triggers, a title task fired by going live, or a timed one asking for it. */
  private requireLive(task: Task): boolean {
    const trigger = task.state.trigger
    return trigger.kind === 'live' || (trigger.kind === 'time' && trigger.requireLive) || task.state.detectedBy === 'live'
  }

  private async sendDanmaku(task: Task): Promise<void> {
    if (!this.current(task) || !this.checkPaymentWindow(task)) return
    const { roomId, text, uid } = task.state
    if (this.deps.uid() !== uid) { this.finish(task, 'failed', '登录账号已变化，未发送'); return }
    task.state.phase = 'sending'
    task.state.fireAt = undefined
    task.state.message = undefined
    this.clearTimer(task.expiry)
    task.expiry = undefined
    this.publish(task)
    for (let attempt = 0; ; attempt++) {
      // Waiting for the room's send interval (or a manual send in progress) is not a retry: nothing was posted yet.
      const wait = this.deps.availableIn?.(roomId) ?? 0
      if (wait > 0) await this.wait(wait + 50)
      if (!this.current(task)) return
      let posted = false
      try {
        const result = await this.deps.sendDanmaku!(roomId, text, () => {
          if (!this.current(task)) throw new Error('预约已取消')
          if (this.deps.uid() !== uid) throw new Error('登录账号已变化')
          posted = true
          task.submitted = true
        })
        this.finish(task, 'sent', result.warning ? `已发送，但${result.warning}` : '弹幕已发送')
        return
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err)
        if (!posted && attempt + 1 < MAX_DANMAKU_WAITS && /发送太快|正在发送/.test(reason)) continue
        // After the POST left, a transport error says nothing about whether the danmaku went out.
        this.finish(task, posted ? 'unknown' : 'failed', posted ? `发送结果不确定：${reason}` : `未发送：${reason}`)
        return
      }
    }
  }

  private countdown(task: Task): void {
    if (!this.current(task) || !this.checkPaymentWindow(task)) return
    task.state.phase = 'countdown'
    task.state.message = undefined
    task.state.fireAt = this.now() + SC_RESERVATION_COUNTDOWN_MS
    task.paymentDeadline = Math.min(task.state.expiresAt, task.state.fireAt + RESERVATION_LATE_TOLERANCE_MS)
    this.clearTimer(task.timer)
    task.timer = this.setTimer(() => void this.pay(task), SC_RESERVATION_COUNTDOWN_MS)
    this.publish(task)
  }

  private async pay(task: Task): Promise<void> {
    task.timer = undefined
    if (!this.current(task) || task.state.phase !== 'countdown') return
    if (!this.checkPaymentWindow(task)) return
    if (this.deps.uid() !== task.state.uid) { this.finish(task, 'failed', '登录账号已变化，未发送'); return }
    task.state.phase = 'checking'
    task.state.fireAt = undefined
    task.state.message = '付款前再次核对直播间'
    this.publish(task)
    const { roomId, tierId, text, uid, anchorUid, totalGold } = task.state
    const requireLive = this.requireLive(task)
    try {
      const info = await this.deps.roomInfo(roomId)
      if (!this.current(task) || !this.checkPaymentWindow(task)) return
      if (info.anchorUid !== anchorUid) throw new Error('直播间主播信息与预约时不一致')
      if (requireLive && info.liveStatus !== 1) throw new Error('付款前主播未在直播')
      const receipt = await this.deps.pay({ roomId, tierId, text, uid, anchorUid, totalGold, amountText: task.amountText, requireLive }, () => {
        // Reads/signing may outlast cancellation, expiry or a suspension. Guard at the POST boundary too.
        if (!this.current(task) || task.state.phase !== 'checking') throw new Error('预约已取消或失效')
        if (!this.checkPaymentWindow(task)) throw new Error('预约已过期，未提交订单')
        if (this.deps.uid() !== uid) throw new Error('登录账号已变化')
        task.submitted = true
        task.state.phase = 'sending'
        task.state.message = undefined
        this.clearTimer(task.expiry)
        task.expiry = undefined
        this.publish(task)
      })
      const phase: ScReservationPhase = receipt.state === 'accepted' ? 'sent' : receipt.state
      this.finish(task, phase, receipt.message, receipt.orderId)
    } catch (err) {
      this.finish(task, 'failed', `未发送：${err instanceof Error ? err.message : String(err)}`)
    }
  }

  private checkPaymentWindow(task: Task): boolean {
    if (this.now() >= task.state.expiresAt) {
      this.expire(task)
      return false
    }
    if (task.paymentDeadline !== undefined && this.now() > task.paymentDeadline) {
      this.finish(task, 'expired', '付款倒计时已超时（电脑可能休眠或应用被挂起），未发送')
      return false
    }
    return true
  }

  private expire(task: Task): void {
    // Expiry only cancels work that has not submitted anything. Its real result must always survive.
    if (task.submitted) return
    const trigger = task.state.trigger
    this.finish(task, 'expired', trigger.kind === 'time'
      ? '错过了预定时间（电脑可能休眠或应用被挂起），未发送'
      : task.state.phase !== 'waiting' ? '预约已超过有效期，未发送'
      : trigger.kind === 'anchor' ? '有效期内未检测到主播弹幕，未发送'
      : trigger.kind === 'live' ? '有效期内未检测到开播，未发送'
      : `有效期内未检测到改标题${trigger.orLive ? '或开播' : ''}，未发送`)
  }

  private finish(task: Task, phase: ScReservationPhase, message: string, orderId?: string): void {
    if (this.tasks.get(task.state.id) !== task || !isActiveReservation(task.state)) return
    this.stopDetection(task)
    for (const timer of [task.timer, task.expiry]) this.clearTimer(timer)
    task.timer = task.expiry = undefined
    Object.assign(task.state, { phase, message, orderId, fireAt: undefined, finishedAt: this.now() })
    this.tasks.delete(task.state.id)
    task.state.revision = ++this.revision
    this.finished = [{ ...task.state }, ...this.finished].slice(0, MAX_FINISHED)
    if (!this.disposed) this.publish()
  }
}

import { randomUUID } from 'node:crypto'
import { amountMatches, yuan } from '../shared/money'
import { superChatBlockedReason } from '../shared/superChatEligibility'
import {
  isActiveReservation, MAX_ACTIVE_SC_RESERVATIONS, normalizeScReservationRequest, RESERVATION_LATE_TOLERANCE_MS,
  SC_RESERVATION_COUNTDOWN_MS, type ScReservation, type ScReservationPhase, type ScReservationRequest,
} from '../shared/scReservation'
import type { RevenueCatalog, RevenueReceipt, RoomInfo, RoomStatus } from '../shared/types'

type Timer = ReturnType<typeof setTimeout>
/** Failed fallback reads back off up to this interval so an outage never turns into a request storm. */
const MAX_POLL_BACKOFF_MS = 120_000
/** Finished reservations stay listed (this run only) so their results can be read. */
const MAX_FINISHED = 20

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

interface Task {
  state: ScReservation
  amountText: string
  room: RoomInfo
  timer?: Timer
  poll?: Timer
  expiry?: Timer
  pollDelay: number
  stopWatch?: () => void
  /** Last permitted submission time after the visible countdown; never renewed by a slow read. */
  paymentDeadline?: number
  submitted: boolean
}

/**
 * Reserved Super Chats: the amount is confirmed (typed) when the reservation is made; at trigger time everything is
 * re-read and the same once-only payment path as a manual SC is used. Nothing is retried and nothing survives a
 * restart, a login change or a renderer reload.
 */
export class ScReservationService {
  private tasks = new Map<string, Task>()
  private finished: ScReservation[] = []
  private revision = 0
  private generation = 0
  private disposed = false

  constructor(private readonly deps: {
    uid: () => number
    /** The superchat catalog (room, wallet, tiers), read fresh. */
    catalog: (roomId: number) => Promise<RevenueCatalog>
    /** A fresh HTTP read of the room, used for fallback polling and the recheck before paying. */
    roomInfo: (roomId: number) => Promise<Pick<RoomInfo, 'roomId' | 'anchorUid' | 'liveStatus'>>
    /** Opens a background danmaku connection for live-start pushes; returns its stop function. */
    watch: (room: RoomInfo, onStatus: (status: RoomStatus) => void) => () => void
    /** Calls beforeSubmit immediately before the once-only POST. Throws only before submission. */
    pay: (payment: ScReservationPayment, beforeSubmit: () => void) => Promise<RevenueReceipt>
    publish: (list: ScReservation[]) => void
    now?: () => number
    setTimer?: (run: () => void, ms: number) => Timer
    clearTimer?: (timer: Timer) => void
  }) {}

  private now(): number { return this.deps.now?.() ?? Date.now() }
  private setTimer(run: () => void, ms: number): Timer { return (this.deps.setTimer ?? setTimeout)(run, Math.max(0, ms)) }
  private clearTimer(timer: Timer | undefined): void { if (timer !== undefined) (this.deps.clearTimer ?? clearTimeout)(timer) }
  private current(task: Task): boolean { return !this.disposed && this.tasks.get(task.state.id) === task }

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
    if (this.tasks.size >= MAX_ACTIVE_SC_RESERVATIONS) throw new Error(`最多同时保留 ${MAX_ACTIVE_SC_RESERVATIONS} 个预约`)
    const generation = this.generation
    const catalog = await this.deps.catalog(request.roomId)
    if (this.disposed || generation !== this.generation || this.deps.uid() !== uid) throw new Error('登录状态已变化，未设置预约')
    const tier = catalog.tiers.find(item => item.id === request.tierId)
    if (!tier) throw new Error('该 SC 档位已不可用，请刷新')
    const blocked = superChatBlockedReason(tier)
    if (blocked) throw new Error(blocked)
    if (request.text.length > tier.maxLength) throw new Error(`SC 内容过长（${request.text.length}/${tier.maxLength}）`)
    const totalGold = tier.price * 1000
    if (!amountMatches(request.amountText, totalGold)) throw new Error(`请输入金额 ${yuan(totalGold)} 以确认预约`)
    if (catalog.wallet.gold < totalGold) throw new Error('电池余额不足，请先在 B 站充值')
    if (request.trigger.kind === 'live' && catalog.room.liveStatus === 1) {
      throw new Error('主播正在直播。「开播时发送」需要在未开播时设置，现在可直接发送或改用定时')
    }
    if (this.tasks.size >= MAX_ACTIVE_SC_RESERVATIONS) throw new Error(`最多同时保留 ${MAX_ACTIVE_SC_RESERVATIONS} 个预约`)
    const now = this.now(), trigger = request.trigger
    const task: Task = {
      amountText: request.amountText, room: catalog.room, submitted: false,
      pollDelay: trigger.kind === 'live' ? trigger.pollSeconds * 1000 : 0,
      state: { id: randomUUID(), revision: 0, roomId: catalog.room.roomId, anchorUid: catalog.room.anchorUid,
        anchorName: catalog.room.anchorName || `直播间 ${catalog.room.roomId}`, uid, tierId: tier.id, price: tier.price,
        totalGold, text: request.text, trigger, createdAt: now, phase: 'waiting',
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
    if (task.state.phase === 'sending') throw new Error('订单正在提交，无法取消')
    this.finish(task, 'cancelled', '已手动取消，未发送')
    return this.list()
  }

  /** Removes a finished entry from the list. */
  dismiss(id: string): ScReservation[] {
    this.finished = this.finished.filter(item => item.id !== id)
    this.publish()
    return this.list()
  }

  /** Any other source of live status (open columns, the reminder monitor) shortens detection further. */
  observe(roomId: number, liveStatus: number | undefined): void {
    if (liveStatus !== 1) return
    for (const task of this.tasks.values()) {
      if (task.state.roomId === roomId && task.state.trigger.kind === 'live' && task.state.phase === 'waiting') this.detected(task)
    }
  }

  /** Login change, renderer reload: a reservation must never outlive the context it was confirmed in. */
  reset(reason = '登录状态已变化，预约已取消'): void {
    this.generation++
    // An order already being submitted completes on its own and keeps its real result.
    for (const task of [...this.tasks.values()]) if (task.state.phase !== 'sending') this.finish(task, 'cancelled', reason)
  }

  dispose(): void {
    this.reset('应用已退出，预约已取消')
    this.disposed = true
  }

  private stopDetection(task: Task): void {
    task.stopWatch?.()
    task.stopWatch = undefined
    this.clearTimer(task.poll)
    task.poll = undefined
    task.state.watch = undefined
  }

  private startWaiting(task: Task): void {
    const trigger = task.state.trigger
    if (trigger.kind !== 'live') return
    task.state.phase = 'waiting'
    task.state.fireAt = undefined
    task.paymentDeadline = undefined
    task.state.watch = 'connecting'
    task.stopWatch = this.deps.watch(task.room, status => {
      if (!this.current(task) || task.state.phase !== 'waiting') return
      const watch = status.state === 'connected' ? 'connected' : 'connecting'
      if (task.state.watch !== watch) { task.state.watch = watch; this.publish(task) }
      if (status.liveStatus === 1) this.detected(task)
    })
    task.pollDelay = trigger.pollSeconds * 1000
    this.schedulePoll(task)
  }

  private schedulePoll(task: Task): void {
    this.clearTimer(task.poll)
    task.poll = this.setTimer(async () => {
      task.poll = undefined
      if (!this.current(task) || task.state.phase !== 'waiting' || task.state.trigger.kind !== 'live') return
      const base = task.state.trigger.pollSeconds * 1000
      try {
        const info = await this.deps.roomInfo(task.state.roomId)
        if (!this.current(task) || task.state.phase !== 'waiting') return
        task.pollDelay = base
        if (info.liveStatus === 1) { this.detected(task); return }
      } catch {
        task.pollDelay = Math.min(MAX_POLL_BACKOFF_MS, Math.max(base, task.pollDelay * 2))
      }
      if (this.current(task) && task.state.phase === 'waiting') this.schedulePoll(task)
    }, task.pollDelay)
  }

  private detected(task: Task): void {
    if (!this.current(task) || task.state.phase !== 'waiting' || task.state.trigger.kind !== 'live') return
    this.stopDetection(task)
    task.state.phase = 'checking'
    task.state.message = '已检测到开播'
    task.state.fireAt = this.now() + task.state.trigger.delaySeconds * 1000
    this.clearTimer(task.timer)
    task.timer = this.setTimer(() => void this.recheckLive(task), task.state.trigger.delaySeconds * 1000)
    this.publish(task)
  }

  private async recheckLive(task: Task): Promise<void> {
    task.timer = undefined
    if (!this.current(task) || task.state.phase !== 'checking') return
    let info: Pick<RoomInfo, 'anchorUid' | 'liveStatus'> | undefined, error: unknown
    try { info = await this.deps.roomInfo(task.state.roomId) } catch (err) { error = err }
    if (!this.current(task) || task.state.phase !== 'checking') return
    if (info && info.anchorUid !== task.state.anchorUid) { this.finish(task, 'failed', '直播间主播信息与预约时不一致，未发送'); return }
    if (info?.liveStatus === 1) { this.countdown(task); return }
    // A brief or misreported start: keep waiting until the reservation expires.
    this.startWaiting(task)
    task.state.message = error
      ? `复核直播状态失败（${error instanceof Error ? error.message : String(error)}），继续等待`
      : '复核时未在直播，继续等待'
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
    this.countdown(task)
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
    const requireLive = task.state.trigger.kind === 'live' || task.state.trigger.requireLive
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
    // Expiry only cancels work that has not submitted an order. Its real receipt must always survive.
    if (task.submitted) return
    this.finish(task, 'expired', task.state.trigger.kind === 'time'
      ? '错过了预定时间（电脑可能休眠或应用被挂起），未发送'
      : task.state.phase === 'waiting' ? '有效期内未检测到开播，未发送' : '预约已超过有效期，未发送')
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

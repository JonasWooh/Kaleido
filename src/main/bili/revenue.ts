import { randomUUID } from 'node:crypto'
import type { RevenueCatalog, RevenueQuote, RevenueReceipt, RevenueRequest, RevenueSource } from '@shared/types'
import { integer, parseReceipt, superChatNotOpened, type RevenueGateway } from './revenue-api'
import { amountMatches, paymentChecks } from '../../shared/money'
import { customSuperChat, sameSuperChatTier, superChatBlockedReason, SUPER_CHAT_CLOSED } from '../../shared/superChatEligibility'
import type { LedgerOrigin, LedgerVerdict } from '../../shared/ledger'
import type { PaymentRecorder } from '../ledger'
import { PAYMENTS_LOCKED, type PaymentConfirmations } from '../../shared/payments'

/**
 * Refused because the exit question is open (pause()); nothing was sent. Typed so a reserved SC can go back to its
 * countdown instead of ending, while a manual payment still reads the same message.
 */
export class PaymentPaused extends Error { constructor() { super('确认已失效，未发送') } }

interface Session { uid: number; csrf: string }
interface Prepared {
  quote: RevenueQuote
  request: RevenueRequest
  path: string
  form: Record<string, string | number>
}

export class RevenueService {
  private readonly quotes = new Map<string, Prepared & { revision: number }>()
  private busy = false
  private submitted = false
  private paused = false
  hasSubmitted(): boolean { return this.submitted }
  pause(): void { this.paused = true }
  resume(): void { this.paused = false }
  private busyRoom?: number
  private reads = new Map<string, Promise<RevenueCatalog>>()
  isAnyPaying(): boolean { return this.busy }
  /** Paying in this room, or a reserved SC for it being quoted (closing the room then would end it unpaid). */
  isPaying(roomId: number): boolean { return this.busyRoom === roomId || this.reserving.has(roomId) }
  /** Rooms with a reserved SC's prepare in progress, counted; its confirm follows within the same microtask run. */
  private readonly reserving = new Map<number, number>()
  private generation = 0
  private confirmationGeneration = 0
  /** Counts rooms being closed, and remembers each room's last time: closing one room never touches another's payment. */
  private leaves = 0
  private readonly leftAt = new Map<number, number>()
  private leftSince(mark: number, ...roomIds: number[]): boolean { return roomIds.some(id => (this.leftAt.get(id) ?? 0) > mark) }
  private readonly totals = new Map<number, { spentGold: number; unsettledGold: number }>()
  private readonly uncertain = new Map<string, { uid: number; gold: number; verdict?: LedgerVerdict }>()

  constructor(
    private readonly api: RevenueGateway,
    private readonly session: () => Promise<Session>,
    private readonly now: () => number = Date.now,
    /** Local ledger; it records, it never decides whether a payment goes ahead. */
    private readonly recorder?: PaymentRecorder,
    /** The payment lock (payment-consent.ts). Without one, nothing is ever paid. */
    private readonly allowed: (uid: number) => boolean = () => false,
    private readonly confirmations?: (uid: number) => PaymentConfirmations,
    private readonly paymentVersion: (uid: number) => number = () => 0,
  ) {
    recorder?.onVerdict?.((id, verdict) => {
      const item = this.uncertain.get(id)
      if (!item || item.verdict === verdict) return
      const totals = this.accountTotals(item.uid)
      if (item.verdict === 'charged') totals.spentGold -= item.gold
      if (!item.verdict) totals.unsettledGold -= item.gold
      if (verdict === 'charged') totals.spentGold += item.gold
      if (!verdict) totals.unsettledGold += item.gold
      item.verdict = verdict
    })
  }

  private accountTotals(uid: number) {
    let totals = this.totals.get(uid)
    if (!totals) this.totals.set(uid, totals = { spentGold: 0, unsettledGold: 0 })
    return totals
  }

  private unlocked(uid: number, revision: number): void {
    if (!this.allowed(uid)) throw new Error(PAYMENTS_LOCKED)
    if (this.paused) throw new PaymentPaused()
    if (this.paymentVersion(uid) !== revision) throw new Error('确认已失效，未发送')
  }

  /** Discard the old page's quotes and any payment that has yet to leave the app. */
  invalidateConfirmations(): void { this.confirmationGeneration++; this.quotes.clear() }

  reset(): void { this.generation++; this.invalidateConfirmations(); this.reads.clear() }

  leave(roomId: number): void {
    for (const [id, value] of this.quotes) if (value.quote.room.roomId === roomId) this.quotes.delete(id)
    this.leftAt.set(roomId, ++this.leaves)
  }

  catalog(roomId: number, source: RevenueSource, fresh = false): Promise<RevenueCatalog> {
    const key = roomId + ':' + source, cached = this.reads.get(key)
    if (!fresh && cached) return cached
    const promise = this.readCatalog(roomId, source).finally(() => {
      if (this.reads.get(key) === promise) this.reads.delete(key)
    })
    if (!fresh) this.reads.set(key, promise)
    return promise
  }

  private async readCatalog(roomId: number, source: RevenueSource, checkedSession?: Session): Promise<RevenueCatalog> {
    integer(roomId, '房间号', 1)
    if (!['gold', 'bag', 'superchat'].includes(source)) throw new Error('无效的赠送类型')
    if (!checkedSession) await this.session()
    const room = await this.api.room(roomId)
    integer(room.anchorUid, '主播 UID', 1)
    const [wallet, panel, tiers] = await Promise.all([
      this.api.wallet(room),
      source === 'gold' ? this.api.gifts(room)
        : source === 'bag' ? this.api.bag(room).then((gifts) => ({ gifts, tabs: [] }))
        : Promise.resolve({ gifts: [], tabs: [] }),
      // A room that has not opened SC is a state of the room, told as one: no tiers, and nothing reported as failed.
      source === 'superchat' ? this.api.tiers(room).catch((error) => { if (superChatNotOpened(error)) return undefined; throw error }) : Promise.resolve([]),
    ])
    integer(wallet.gold, '余额')
    if (!tiers) return { room, source, wallet, gifts: panel.gifts, tabs: panel.tabs, tiers: [], customAmount: false, superChatClosed: true }
    return { room, source, wallet, gifts: panel.gifts, tabs: panel.tabs, tiers: [...tiers],
      ...(source === 'superchat' ? { customAmount: (tiers as { customAmount?: boolean }).customAmount !== false } : {}) }
  }

  /**
   * `reservation`: a reserved SC's own quote, confirmed right after (sc-reservations.ts `payThroughRevenue`). It leaves
   * the room's manual quotes alone, so a confirmation page open in that room stays valid, and while it is read the room
   * counts as paying. Every check is the same as for a manual quote.
   */
  async prepare(input: RevenueRequest, origin: 'manual' | 'reservation' = 'manual'): Promise<RevenueQuote> {
    if (origin !== 'reservation') return this.quote(input, false)
    const roomId = input?.roomId
    this.reserving.set(roomId, (this.reserving.get(roomId) ?? 0) + 1)
    try { return await this.quote(input, true) } finally {
      const left = (this.reserving.get(roomId) ?? 1) - 1
      if (left > 0) this.reserving.set(roomId, left)
      else this.reserving.delete(roomId)
    }
  }

  private async quote(input: RevenueRequest, reservation: boolean): Promise<RevenueQuote> {
    if (this.busy) throw new Error('有一笔赠送正在处理，请稍后重试')
    const generation = this.generation, leaves = this.leaves
    const confirmationGeneration = this.confirmationGeneration
    const session = await this.session()
    const revision = this.paymentVersion(session.uid)
    this.unlocked(session.uid, revision)
    // Copy only the supported request fields; never accept a price or recipient UID from the renderer.
    const request = this.validate(input)
    const prepared = await this.build(request, session)
    const current = await this.session()
    if (confirmationGeneration !== this.confirmationGeneration) throw new Error('确认已失效，未发送')
    if (generation !== this.generation || current.uid !== session.uid || this.leftSince(leaves, request.roomId, prepared.quote.room.roomId)) throw new Error('账号或房间状态已变化，请重新确认')
    // A new manual quote replaces the room's earlier ones (only the latest page can be confirmed); a reserved SC's does not.
    for (const [id, value] of this.quotes) {
      if (value.quote.expiresAt <= this.now() || (!reservation && value.quote.room.roomId === request.roomId)) this.quotes.delete(id)
    }
    this.unlocked(session.uid, revision)
    this.quotes.set(prepared.quote.id, { ...prepared, revision })
    return prepared.quote
  }

  cancel(id: string): void { this.quotes.delete(id) }

  async confirm(id: string, amountText = '', beforeSubmit?: (quote: Readonly<RevenueQuote>) => void,
    origin: LedgerOrigin | 'direct' = 'manual'): Promise<RevenueReceipt> {
    if (this.busy) throw new Error('有一笔赠送正在处理，请勿重复点击')
    const prepared = this.quotes.get(id)
    if (!prepared) throw new Error('确认已失效，请重新核对订单')
    this.quotes.delete(id) // Consume synchronously, before any await, including on failure.
    this.unlocked(prepared.quote.uid, prepared.revision)
    if (prepared.quote.expiresAt <= this.now()) throw new Error('确认已过期，请重新核对金额和余额')
    // A quote can outlive a preference change. Neither a pending read nor a later opt-out can waive an earlier check.
    const checkApproval = () => {
      const { quote } = prepared
      const checks = paymentChecks(this.confirmations?.(quote.uid), quote.totalGold)
      if (origin === 'direct' && (!quote.canPayDirectly || !checks.canPayDirectly)) throw new Error('请重新核对订单')
      if ((origin === 'reservation' || quote.requiresAmountInput || checks.requiresAmountInput) &&
          (typeof amountText !== 'string' || !amountMatches(amountText, quote.totalGold))) {
        throw new Error('请输入本次应付金额以确认')
      }
    }
    checkApproval()
    this.busy = true
    this.busyRoom = prepared.quote.room.roomId
    this.reads.clear()
    const generation = this.generation, leaves = this.leaves
    const confirmationGeneration = this.confirmationGeneration
    /** This payment's own room was closed after the confirmation; any other room closing is none of its business. */
    const roomLeft = (): boolean => this.leftSince(leaves, prepared.request.roomId, prepared.quote.room.roomId)
    try {
      const session = await this.session()
      if (session.uid !== prepared.quote.uid) throw new Error('登录账号已变化，请重新确认')
      const fresh = await this.build(prepared.request, session)
      if (fresh.quote.totalGold !== prepared.quote.totalGold || fresh.quote.description !== prepared.quote.description ||
        (prepared.request.source === 'superchat' && !sameSuperChatTier(fresh.quote.tier, prepared.quote.tier)) ||
        fresh.quote.room.anchorUid !== prepared.quote.room.anchorUid || JSON.stringify(fresh.form) !== JSON.stringify(prepared.form)) {
        throw new Error('礼物、价格或收件主播发生变化，请重新确认')
      }
      const current = await this.session()
      if (generation !== this.generation || roomLeft() || current.uid !== session.uid || current.csrf !== session.csrf) {
        throw new Error('登录或房间状态已变化，请重新确认')
      }
      if (confirmationGeneration !== this.confirmationGeneration) throw new Error('确认已失效，未发送')
      if (prepared.quote.expiresAt <= this.now()) throw new Error('确认已过期，请重新核对金额和余额')
      let submitted = false
      let entry: string | undefined
      let receipt: RevenueReceipt
      try {
        // This POST is deliberately sent exactly once. Never retry a payment after a timeout.
        receipt = parseReceipt(prepared.request.source, await this.api.post(fresh.quote.room, fresh.path, fresh.form, () => {
          if (generation !== this.generation || roomLeft() || confirmationGeneration !== this.confirmationGeneration ||
            prepared.quote.expiresAt <= this.now()) throw new Error('确认已失效，未发送')
          // Switched off while this order was being checked: the last moment it can still be stopped.
          this.unlocked(session.uid, prepared.revision)
          checkApproval()
          const original = prepared.quote
          if (origin !== 'reservation' && original.totalGold > 0) {
            const ledger = this.recorder?.month(session.uid)
            const totals = this.accountTotals(session.uid)
            if (original.wallet.gold !== fresh.quote.wallet.gold || original.ledger?.spentGold !== ledger?.spentGold ||
                original.ledger?.reminderGold !== ledger?.reminderGold || original.sessionSpentGold !== totals.spentGold ||
                original.unsettledGold !== totals.unsettledGold) throw new Error('余额或消费记录已变化，请重新核对订单')
          }
          beforeSubmit?.(fresh.quote)
          // Written before the request leaves, so a crash during it still leaves a record to check.
          entry = this.recorder?.begin(fresh.quote, origin === 'direct' ? 'manual' : origin)
          submitted = this.submitted = true
        }))
      } catch (err) {
        if (!submitted) throw err
        receipt = { state: 'unknown', message: '请求已提交，结果待确认。请先核对 B 站余额和订单，勿重复付款' }
      }
      if (entry) this.recorder!.settle(entry, receipt)
      const totals = this.accountTotals(session.uid)
      if (receipt.state === 'accepted' || receipt.state === 'pending') totals.spentGold += fresh.quote.totalGold
      else if (receipt.state === 'unknown') {
        totals.unsettledGold += fresh.quote.totalGold
        if (entry && fresh.quote.totalGold) this.uncertain.set(entry, { uid: session.uid, gold: fresh.quote.totalGold })
      }
      receipt.sessionSpentGold = totals.spentGold
      receipt.unsettledGold = totals.unsettledGold
      const ledger = this.recorder?.month(session.uid)
      if (ledger) receipt.ledger = ledger
      // Independent readbacks run together; neither may change the payment result or retry the POST.
      await Promise.all([
        (async () => {
          try {
            if (generation === this.generation && !roomLeft()) {
              const wallet = await this.api.wallet(fresh.quote.room)
              if (generation !== this.generation || roomLeft()) return
              receipt.wallet = wallet
              if (entry) this.recorder!.balance(entry, receipt.wallet.gold)
              if (prepared.request.source === 'bag') {
                const bagId = prepared.request.bagId
                const bags = await this.api.bag(fresh.quote.room)
                const remaining = bags.find((g) => g.bagId === bagId)
                receipt.bagRemaining = remaining?.availableQuantity ?? remaining?.maxQuantity ?? 0
              }
            }
          } catch { receipt.refreshWarning = '余额或背包刷新失败，请以 B 站记录为准' }
        })(),
        (async () => {
          if (prepared.request.source !== 'superchat' || generation !== this.generation || roomLeft()) return
          try {
            const tiers = await this.api.tiers(fresh.quote.room)
            if (generation === this.generation && !roomLeft()) receipt.superChatTiers = tiers
          } catch {
            receipt.superChatEligibilityError = 'SC 资格刷新失败，请手动刷新；订单状态以上方为准'
          }
        })(),
      ])
      return receipt
    } finally { this.busy = false; this.submitted = false; this.busyRoom = undefined; this.reads.clear() }
  }

  private validate(input: RevenueRequest): RevenueRequest {
    if (!input || typeof input !== 'object') throw new Error('无效的赠送请求')
    const roomId = integer(input.roomId, '房间号', 1)
    if (input.source === 'superchat') {
      if (typeof input.text !== 'string' || !input.text.trim()) throw new Error('SC 内容不能为空')
      if ('customBatteries' in input && input.customBatteries !== undefined) {
        if ('tierId' in input && (input as { tierId?: unknown }).tierId !== undefined) throw new Error('无效的赠送请求')
        return { source: input.source, roomId, customBatteries: integer(input.customBatteries, 'SC 金额', 1), text: input.text.trim() }
      }
      return { source: input.source, roomId, tierId: integer((input as { tierId?: unknown }).tierId, 'SC 档位', 1), text: input.text.trim() }
    }
    if (input.source !== 'gold' && input.source !== 'bag') throw new Error('无效的赠送类型')
    return { source: input.source, roomId, giftId: integer(input.giftId, '礼物 ID', 1),
      quantity: integer(input.quantity, '礼物数量', 1),
      bagId: input.source === 'bag' ? integer(input.bagId, '背包 ID', 1) : undefined }
  }

  private async build(request: RevenueRequest, session: Session): Promise<Prepared> {
    const catalog = await this.readCatalog(request.roomId, request.source, session)
    const { room, wallet } = catalog
    let totalGold: number, unitGold: number, description: string, quantity: number, path: string
    let bagRemaining: number | undefined
    let bagValueGold: number | undefined
    const notices: string[] = []
    const common = { platform: 'pc', csrf: session.csrf, csrf_token: session.csrf }
    let form: Record<string, string | number>
    let tier: RevenueCatalog['tiers'][number] | undefined
    if (request.source === 'superchat') {
      if (catalog.superChatClosed) throw new Error(SUPER_CHAT_CLOSED)
      if ('customBatteries' in request) {
        // The amount comes from the page, so everything about it is decided again here: the room's own switch, the
        // lowest and the highest amount, the multiple of ten and the tier it is sent as.
        if (catalog.customAmount === false) throw new Error('该直播间不支持自定义 SC 金额')
        const custom = customSuperChat(catalog.tiers, request.customBatteries)
        if ('error' in custom) throw new Error(custom.error)
        tier = custom.tier
        totalGold = integer(custom.totalGold, 'SC 总价', 1)
        description = `醒目留言 SC · 自定义 ${request.customBatteries} 电池`
        notices.push(`按 ¥${tier.price} 档位发送（最多 ${tier.maxLength} 字，展示时长同该档位）。`)
      } else {
        tier = catalog.tiers.find((t) => t.id === request.tierId)
        if (!tier) throw new Error('该 SC 价格档位已不可用，请刷新')
        const blocked = superChatBlockedReason(tier)
        if (blocked) throw new Error(blocked)
        totalGold = integer(tier.price * 1000, 'SC 总价', 1)
        description = `醒目留言 SC · ¥${tier.price}`
      }
      if (tier.eligibility?.description) notices.push(`B 站档位说明：${tier.eligibility.description}`)
      if (request.text.length > tier.maxLength) throw new Error(`SC 内容过长（${request.text.length}/${tier.maxLength}）`)
      unitGold = totalGold
      quantity = 1
      path = '/xlive/revenue/v1/order/createOrder'
      form = { ...common, context_id: room.roomId, context_type: 1, ruid: room.anchorUid, goods_id: 12,
        goods_num: 1, pay_gold: totalGold, parent_area_id: room.parentAreaId ?? 0, area_id: room.areaId ?? 0,
        biz_extra: JSON.stringify({ msg: request.text, level: tier.level, biz_id: tier.id, trans_key: '', sc_image_id: 0 }) }
    } else {
      const gift = catalog.gifts.find((g) => g.id === request.giftId && g.bagId === request.bagId)
      if (!gift) throw new Error('礼物已不可用，请刷新礼物列表')
      if (gift.disabledReason) throw new Error(gift.disabledReason)
      if (request.quantity > gift.maxQuantity) throw new Error(`礼物数量超过上限（${gift.maxQuantity}）`)
      if (gift.warning) notices.push(`B 站提示：${gift.warning}。能否送出以 B 站校验为准，被拒不扣费。`)
      if (gift.notice) notices.push(gift.notice)
      totalGold = request.source === 'bag' ? 0 : integer(gift.unitGold * request.quantity, '礼物总价', 1)
      unitGold = gift.unitGold
      bagRemaining = gift.availableQuantity ?? gift.maxQuantity
      // Silver bag gifts have no battery value; only gold ones are shown as consumed value in the ledger.
      if (request.source === 'bag' && gift.coinType === 'gold' && gift.sendPrice) bagValueGold = gift.sendPrice * request.quantity
      description = gift.name
      quantity = request.quantity
      path = request.source === 'bag' ? '/xlive/revenue/v2/gift/sendBagMultiUser' : '/xlive/revenue/v2/gift/sendGoldMultiUser'
      form = { ...common, uid: session.uid, gift_id: gift.id, ruid: room.anchorUid, send_ruid: 0,
        gift_num: quantity, coin_type: gift.coinType, bag_id: gift.bagId ?? 0, biz_code: 'Live', biz_id: room.roomId,
        price: gift.sendPrice ?? gift.unitGold, receive_users: JSON.stringify([{ uid: room.anchorUid }]),
        storm_beat_id: 0, metadata: '', statistics: JSON.stringify({ platform: 'pc', pc_client: 'pcWeb', appId: 100 }),
        live_statistics: JSON.stringify({ pc_client: 'pcWeb', jumpfrom: '-99998', room_category: '-99998' }) }
    }
    if (wallet.gold < totalGold) throw new Error('电池余额不足，请先在 B 站充值后刷新')
    const ledger = this.recorder?.month(session.uid)
    const totals = this.accountTotals(session.uid)
    return { request, path, form, quote: { id: randomUUID(), expiresAt: this.now() + 60_000,
      ...(tier ? { tier: { ...tier } } : {}),
      ...(bagValueGold ? { bagValueGold } : {}), ...(ledger ? { ledger } : {}),
      uid: session.uid, room: { ...room }, source: request.source, description, quantity, totalGold, unitGold, wallet: { ...wallet }, bagRemaining,
      ...paymentChecks(this.confirmations?.(session.uid), totalGold), sessionSpentGold: totals.spentGold, unsettledGold: totals.unsettledGold,
      text: request.source === 'superchat' ? request.text : undefined, ...(notices.length ? { notices } : {}) } }
  }
}

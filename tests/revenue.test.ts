import { describe, expect, test } from 'bun:test'
import { RevenueCatalogCache } from '../src/renderer/src/revenueCatalog'
import type { RevenueRequest, RoomInfo, GiftOption, SuperChatTier } from '../src/shared/types'
import { RevenueService } from '../src/main/bili/revenue'
import { integer, parseBag, parseGiftCatalog, parseReceipt, parseSuperChatConfig, parseWallet, superChatNotOpened, type RevenueGateway } from '../src/main/bili/revenue-api'
import { BiliApiError } from '../src/main/bili/http'
import { amountMatches, yuan } from '../src/shared/money'
import { customSuperChat, SC_CUSTOM_MAX_BATTERIES, superChatBlockedReason, SUPER_CHAT_CLOSED } from '../src/shared/superChatEligibility'
import { PAYMENTS_LOCKED, type PaymentConfirmations } from '../src/shared/payments'
import { payThroughRevenue } from '../src/main/sc-reservations'

function fixture(confirmations?: (uid: number) => PaymentConfirmations) {
  let now = 1_000_000
  let uid = 123
  let balance = 100_000
  let response = { code: 0, message: 'OK', data: { status: 5, order_id: 'order-1' } }
  let postError = false
  let authChecks = 0
  let hold: Promise<void> | undefined
  // Accounts that switched payments on (payment-consent.ts); the fixture's account has.
  const unlocked = new Set([123])
  const revisions = new Map<number, number>()
  const room: RoomInfo = { roomId: 456, shortId: 0, anchorUid: 789, anchorName: '测试主播', title: '测试直播', liveStatus: 0 }
  let gifts: GiftOption[] = [{ id: 10, name: '测试礼物', unitGold: 100, maxQuantity: 99, coinType: 'gold' }]
  const bags: GiftOption[] = [{ id: 20, name: '背包礼物', unitGold: 0, maxQuantity: 3, bagId: 30, coinType: 'silver' }]
  let tiers: SuperChatTier[] = [{ id: 40, price: 30, level: 1, maxLength: 20, seconds: 60 }]
  const posts: { path: string; form: Record<string, string | number> }[] = []
  const api: RevenueGateway = {
    room: async () => ({ ...room }), wallet: async () => ({ gold: balance }),
    gifts: async () => ({ gifts, tabs: [{ id: 'gift', name: '礼物', giftIds: gifts.map((g) => g.id) }] }),
    bag: async () => bags, tiers: async () => tiers,
    post: async (_room, path, form, beforeSend) => {
      await hold
      beforeSend()
      posts.push({ path, form })
      if (postError) throw new Error('timeout')
      return response
    },
  }
  const service = new RevenueService(api, async () => {
    authChecks++
    if (!uid) throw new Error('请先登录')
    return { uid, csrf: 'test-csrf' }
  }, () => now, undefined, id => unlocked.has(id), confirmations, id => revisions.get(id) ?? 0)
  const gift: RevenueRequest = { source: 'gold', roomId: room.roomId, giftId: 10, quantity: 2 }
  const sc: RevenueRequest = { source: 'superchat', roomId: room.roomId, tierId: 40, text: '测试留言' }
  return { service, posts, room, gift, sc, api, authChecks: () => authChecks,
    time: (value: number) => { now = value }, account: (value: number) => { uid = value },
    balance: (value: number) => { balance = value }, gifts: (value: GiftOption[]) => { gifts = value },
    tiers: (value: SuperChatTier[]) => { tiers = value },
    response: (value: typeof response) => { response = value }, failPost: () => { postError = true },
    hold: (value: Promise<void>) => { hold = value },
    payments: (id: number, on: boolean) => {
      if (on) unlocked.add(id)
      else { unlocked.delete(id); revisions.set(id, (revisions.get(id) ?? 0) + 1) }
    },
  }
}

describe('payment audit regressions', () => {
  test('revocation survives immediate re-enable at quote, approval and final send', async () => {
    for (const stage of ['quote', 'approval', 'send']) {
      const f = fixture()
      const relock = () => { f.payments(123, false); f.payments(123, true) }
      if (stage === 'quote') {
        const tiers = f.api.tiers
        f.api.tiers = room => { relock(); return tiers(room) }
        await expect(f.service.prepare(f.sc)).rejects.toThrow('失效')
      } else {
        const q = await f.service.prepare(f.sc)
        if (stage === 'approval') relock()
        else {
          const post = f.api.post
          f.api.post = (...args) => { relock(); return post(...args) }
        }
        await expect(f.service.confirm(q.id)).rejects.toThrow('失效')
      }
      expect(f.posts).toHaveLength(0)
    }
  })

  test('a native exit prompt cannot leave a signing payment running behind it', async () => {
    const f = fixture(), q = await f.service.prepare(f.gift)
    const post = f.api.post
    f.api.post = (...args) => { f.service.pause(); return post(...args) }
    await expect(f.service.confirm(q.id)).rejects.toThrow('失效')
    expect(f.posts).toHaveLength(0)
    f.api.post = post
    f.service.resume()
    expect((await f.service.confirm((await f.service.prepare(f.gift)).id)).state).toBe('accepted')
  })

  test('SC display time and length cannot change at a constant price even when checks are off', async () => {
    for (const change of [{ seconds: 10 }, { maxLength: 10 }]) {
      const f = fixture(() => ({ review: false, highValue: false }))
      const q = await f.service.prepare(f.sc)
      f.tiers([{ ...q.tier!, ...change }])
      await expect(f.service.confirm(q.id, '', undefined, 'direct')).rejects.toThrow('变化')
      expect(f.posts).toHaveLength(0)
    }
  })

  test('wallet changes and intervening spending in another room invalidate stale review figures', async () => {
    const f = fixture()
    const first = await f.service.prepare(f.sc)
    f.balance(90_000)
    await expect(f.service.confirm(first.id)).rejects.toThrow('重新核对')
    const a = await f.service.prepare(f.sc)
    f.api.room = async roomId => ({ ...f.room, roomId })
    const b = await f.service.prepare({ ...f.sc, roomId: 789 })
    await f.service.confirm(b.id)
    await expect(f.service.confirm(a.id)).rejects.toThrow('重新核对')
    expect(f.posts).toHaveLength(1)
  })

  test('paid and uncertain amounts stay with their own account across logins', async () => {
    const f = fixture()
    await f.service.confirm((await f.service.prepare(f.sc)).id)
    f.failPost()
    await f.service.confirm((await f.service.prepare(f.gift)).id)
    f.payments(777, true); f.account(777); f.service.reset()
    expect(await f.service.prepare(f.sc)).toMatchObject({ sessionSpentGold: 0, unsettledGold: 0 })
    f.account(123); f.service.reset()
    expect(await f.service.prepare(f.sc)).toMatchObject({ sessionSpentGold: 30000, unsettledGold: 200 })
  })

  test('receipt conflicts are uncertain, explicit refusals stay failed and all preserve order IDs', () => {
    const data = { order_id: 'bill' }
    for (const source of ['gold', 'bag', 'superchat'] as const) {
      expect(parseReceipt(source, { code: 0, data: { ...data, status: 5 }, message: '' })).toMatchObject({ state: 'accepted', orderId: 'bill' })
      expect(parseReceipt(source, { code: -400, data, message: '' })).toMatchObject({ state: 'failed', orderId: 'bill' })
      for (const status of [5, 'DISPATCH_SUCCESS', 'WAITING_DISPATCH']) {
        expect(parseReceipt(source, { code: -400, data: { ...data, status }, message: '' })).toMatchObject({ state: 'unknown', orderId: 'bill' })
      }
    }
  })

  test('the strictest sub-option lock wins in either tab order', () => {
    const entry = (locked: boolean) => ({ gift_id: 1, gift_scene: { pay_type: 'send_gift' }, special: { is_use: 1 },
      upgrade_gift: [{ gift_id: 2, locked, lock_tip: '未解锁' }] })
    for (const locked of [false, true]) {
      const { gifts } = parseGiftCatalog({
        gift_config: { base_config: { list: [1, 2].map(id => ({ id, name: '礼物', price: 1000, coin_type: 'gold', goods_id: 15, draw: 0, max_send_limit: 50 })) }, room_config: [] },
        gift_data: { room_gift_list: { gold_list: [entry(locked)] }, tab_list: [{ tab_id: 5, list: [entry(!locked)] }] },
      })
      expect(gifts.find(g => g.id === 1)?.variants).toHaveLength(1)
      expect(gifts.find(g => g.id === 2)?.disabledReason).toBe('未解锁')
    }
  })
})

describe('a room that has not opened SC', () => {
  test('is a state of the catalog, not a failed read; any other refusal of the tier list still fails', async () => {
    const f = fixture()
    f.api.tiers = async () => { throw new BiliApiError(100001, '该房间未开通留言功能! [100001]') }
    const catalog = await f.service.catalog(456, 'superchat')
    expect([catalog.superChatClosed, catalog.tiers, catalog.customAmount, catalog.wallet.gold]).toEqual([true, [], false, 100_000])
    expect((await f.service.catalog(456, 'gold')).superChatClosed).toBeUndefined()
    await expect(f.service.prepare(f.sc)).rejects.toThrow(SUPER_CHAT_CLOSED)
    await expect(f.service.prepare({ source: 'superchat', roomId: 456, customBatteries: 300, text: '留言' })).rejects.toThrow(SUPER_CHAT_CLOSED)
    expect(f.posts).toHaveLength(0)
    // The same code with other words, other codes, and errors that are not B 站's answer are failures as before.
    for (const error of [new BiliApiError(100001, '系统繁忙 [100001]'), new BiliApiError(-352, '该房间未开通留言功能!'), new Error('该房间未开通留言功能! [100001]')]) {
      f.api.tiers = async () => { throw error }
      await expect(f.service.catalog(456, 'superchat', true)).rejects.toBe(error)
      expect(superChatNotOpened(error)).toBe(false)
    }
  })

  test('a reserved SC that fires after the room closed SC is refused by its own prepare, before anything is sent', async () => {
    const f = fixture()
    const pay = payThroughRevenue(f.service)
    const payment = { roomId: 456, tierId: 40, tier: (await f.api.tiers(f.room))[0], text: '测试留言', uid: 123, anchorUid: 789, totalGold: 30_000, amountText: '30', requireLive: false }
    let submits = 0
    // Open: the same path pays once.
    expect((await pay(payment, () => { submits++ })).state).toBe('accepted')
    expect([submits, f.posts.length]).toEqual([1, 1])
    f.api.tiers = async () => { throw new BiliApiError(100001, '该房间未开通留言功能! [100001]') }
    await expect(pay(payment, () => { submits++ })).rejects.toThrow(SUPER_CHAT_CLOSED)
    expect([submits, f.posts.length]).toEqual([1, 1])
  })
})

describe('the payment lock', () => {
  test('an account that has not switched payments on can read the panel but never prepare or pay', async () => {
    const f = fixture()
    f.payments(123, false)
    expect((await f.service.catalog(456, 'superchat')).tiers).toHaveLength(1)
    await expect(f.service.prepare(f.sc)).rejects.toThrow(PAYMENTS_LOCKED)
    await expect(f.service.prepare(f.gift)).rejects.toThrow(PAYMENTS_LOCKED)
    expect(f.posts).toHaveLength(0)
  })

  test('it is per account: another account signed in later is locked until it switches payments on itself', async () => {
    const f = fixture()
    f.account(999)
    await expect(f.service.prepare(f.gift)).rejects.toThrow(PAYMENTS_LOCKED)
    f.payments(999, true)
    expect((await f.service.confirm((await f.service.prepare(f.gift)).id)).state).toBe('accepted')
    expect(f.posts).toHaveLength(1)
  })

  test('switching off after the review, or while the order is being checked, still stops it before the POST', async () => {
    const f = fixture()
    const reviewed = await f.service.prepare(f.gift)
    f.payments(123, false)
    await expect(f.service.confirm(reviewed.id)).rejects.toThrow(PAYMENTS_LOCKED)
    // The confirmation was used up: switching on again does not revive it.
    f.payments(123, true)
    await expect(f.service.confirm(reviewed.id)).rejects.toThrow('已失效')

    let release!: () => void
    f.hold(new Promise(resolve => { release = resolve }))
    const checking = f.service.confirm((await f.service.prepare(f.sc)).id)
    await Promise.resolve()
    f.payments(123, false)
    release()
    await expect(checking).rejects.toThrow(PAYMENTS_LOCKED)
    expect(f.posts).toHaveLength(0)
  })

  test('without a lock wired in, nothing is ever paid', async () => {
    const f = fixture()
    const bare = new RevenueService(f.api, async () => ({ uid: 123, csrf: 'c' }))
    await expect(bare.prepare(f.gift)).rejects.toThrow(PAYMENTS_LOCKED)
  })
})

describe('manual gift and SC payments', () => {
  test('page invalidation stops a payment waiting to submit and permits a fresh confirmation', async () => {
    const f = fixture()
    let release!: () => void, reached!: () => void
    const signing = new Promise<void>(resolve => { release = resolve })
    const started = new Promise<void>(resolve => { reached = resolve })
    const post = f.api.post
    f.api.post = async (...args) => { reached(); await signing; return post(...args) }
    const quote = await f.service.prepare(f.gift)
    const confirm = f.service.confirm(quote.id)
    await started
    f.service.invalidateConfirmations()
    release()
    await expect(confirm).rejects.toThrow('确认已失效')
    expect(f.posts).toHaveLength(0)
    expect((await f.service.confirm((await f.service.prepare(f.gift)).id)).state).toBe('accepted')
    expect(f.posts).toHaveLength(1)
  })

  test('page invalidation leaves an already submitted order and wallet readback intact', async () => {
    const f = fixture()
    let release!: () => void, reached!: () => void
    const pending = new Promise<void>(resolve => { release = resolve })
    const submitted = new Promise<void>(resolve => { reached = resolve })
    const post = f.api.post
    f.api.post = async (...args) => { const result = await post(...args); reached(); await pending; return result }
    const confirm = f.service.confirm((await f.service.prepare(f.gift)).id)
    await submitted
    f.service.invalidateConfirmations()
    release()
    expect(await confirm).toMatchObject({ state: 'accepted', wallet: { gold: 100_000 } })
    expect(f.posts).toHaveLength(1)
  })

  test('loading and preparing never place an order; price/recipient come from the main process', async () => {
    const f = fixture()
    await f.service.catalog(456, 'gold')
    expect(f.authChecks()).toBe(1)
    const q = await f.service.prepare({ ...f.gift, totalGold: 1, ruid: 999 } as RevenueRequest)
    expect(q.totalGold).toBe(200)
    expect(q.room.anchorUid).toBe(789)
    expect(f.posts).toHaveLength(0)
    expect(f.authChecks()).toBe(3)
    expect((await f.service.confirm(q.id)).state).toBe('accepted')
    expect(f.authChecks()).toBe(5)
    expect(f.posts).toHaveLength(1)
    expect(f.posts[0].path).toEndWith('sendGoldMultiUser')
    expect(f.posts[0].form).toMatchObject({ csrf: 'test-csrf', csrf_token: 'test-csrf', gift_id: 10,
      gift_num: 2, price: 100, uid: 123, ruid: 789, biz_id: 456, coin_type: 'gold' })
  })

  test('SC uses the server tier ID, integer gold amount, exact text and no extra image charge', async () => {
    const f = fixture()
    const q = await f.service.prepare(f.sc)
    expect(q.totalGold).toBe(30_000)
    // The server decides whether an offline room accepts SC; there is no client-side live gate.
    expect(q.room.liveStatus).toBe(0)
    await f.service.confirm(q.id)
    expect(f.posts[0].form).toMatchObject({ context_id: 456, context_type: 1, ruid: 789, goods_id: 12, goods_num: 1, pay_gold: 30_000 })
    expect(JSON.parse(String(f.posts[0].form.biz_extra))).toEqual({ msg: '测试留言', level: 1, biz_id: 40, trans_key: '', sc_image_id: 0 })
  })

  test('SC daily eligibility is enforced during preparation and revalidated before payment', async () => {
    const daily = (canBuy: boolean) => parseSuperChatConfig({ rate: 1000, price_configs: [{ id: 2, price: 2, level: 0,
      limit: 40, second: 5, type_detail: { can_buy: canBuy, not_buy_desc: '今日次数已用完', desc: '每天可发送一次' } }] })
    const f = fixture(), request: RevenueRequest = { ...f.sc, tierId: 2 }
    f.tiers(daily(false))
    expect((await f.service.catalog(456, 'superchat')).tiers[0].eligibility?.status).toBe('unavailable')
    await expect(f.service.prepare(request)).rejects.toThrow('今日次数已用完')
    f.tiers(daily(true)); const quote = await f.service.prepare(request)
    expect(quote.notices).toEqual(['B 站档位说明：每天可发送一次'])
    f.tiers(daily(false))
    await expect(f.service.confirm(quote.id)).rejects.toThrow('今日次数已用完')
    expect(f.posts).toHaveLength(0)
    // A consumed confirmation cannot be reused even if the server later restores eligibility.
    f.tiers(daily(true)); await expect(f.service.confirm(quote.id)).rejects.toThrow('确认已失效')
    const fresh = await f.service.prepare(request); await f.service.confirm(fresh.id)
    expect(f.posts).toHaveLength(1)
  })

  test('unknown daily SC eligibility cannot become purchasable through a forged UI request', async () => {
    const f = fixture()
    f.tiers([{ id: 2, price: 2, maxLength: 40, seconds: 5 }])
    await expect(f.service.prepare({ ...f.sc, tierId: 2 } as RevenueRequest)).rejects.toThrow('暂无法确认')
    expect(f.posts).toHaveLength(0)
    f.tiers([{ id: 40, price: 30, maxLength: 20, seconds: 60 }])
    expect((await f.service.prepare(f.sc)).totalGold).toBe(30000)
  })

  test('SC receipts refresh eligibility from the server and never infer quota use from an accepted order', async () => {
    for (const canBuyAfter of [true, false]) {
      const f = fixture()
      const available: SuperChatTier = { id: 40, price: 2, maxLength: 40, seconds: 5, eligibility: { status: 'available' } }
      f.tiers([available])
      const post = f.api.post
      f.api.post = async (...args) => { const result = await post(...args); f.tiers([{ ...available,
        eligibility: canBuyAfter ? { status: 'available' } : { status: 'unavailable', reason: '今日已用完' } }]); return result }
      const quote = await f.service.prepare(f.sc), receipt = await f.service.confirm(quote.id)
      expect(receipt.state).toBe('accepted')
      expect(receipt.superChatTiers?.[0].eligibility?.status).toBe(canBuyAfter ? 'available' : 'unavailable')
      expect(f.posts).toHaveLength(1)
    }
  })

  test('post-payment qualification failures preserve accepted, pending and unknown results without retry', async () => {
    for (const [status, expected] of [[5, 'accepted'], [2, 'pending'], [999, 'unknown']] as const) {
      const f = fixture(); f.response({ code: 0, message: 'OK', data: { status, order_id: 'order-1' } })
      const post = f.api.post
      f.api.post = async (...args) => { const result = await post(...args); f.api.tiers = async () => { throw Error('资格接口断网') }; return result }
      const quote = await f.service.prepare(f.sc), receipt = await f.service.confirm(quote.id)
      expect(receipt.state).toBe(expected)
      expect(receipt.superChatEligibilityError).toContain('资格刷新失败')
      expect(receipt.wallet).toEqual({ gold: 100000 })
      expect(f.posts).toHaveLength(1)
    }
  })

  test('SC eligibility still refreshes when the independent wallet refresh fails', async () => {
    const f = fixture(), post = f.api.post
    f.api.post = async (...args) => { const result = await post(...args); f.api.wallet = async () => { throw Error('wallet offline') }; return result }
    const quote = await f.service.prepare(f.sc), receipt = await f.service.confirm(quote.id)
    expect(receipt.state).toBe('accepted'); expect(receipt.refreshWarning).toBeDefined()
    expect(receipt.superChatTiers).toHaveLength(1)
    expect(receipt.superChatEligibilityError).toBeUndefined()
  })

  test('bag gifts consume inventory and cost zero even when the wallet is empty', async () => {
    const f = fixture(); f.balance(0)
    const q = await f.service.prepare({ source: 'bag', roomId: 456, giftId: 20, bagId: 30, quantity: 3 })
    expect(q.totalGold).toBe(0)
    await f.service.confirm(q.id)
    expect(f.posts[0].path).toEndWith('sendBagMultiUser')
    expect(f.posts[0].form).toMatchObject({ bag_id: 30, gift_num: 3, coin_type: 'silver', price: 0 })
  })

  test('rejects insufficient balance at review and again before payment', async () => {
    const f = fixture(); f.balance(100)
    await expect(f.service.prepare(f.gift)).rejects.toThrow('余额不足')
    f.balance(1000)
    const q = await f.service.prepare(f.gift)
    f.balance(0)
    await expect(f.service.confirm(q.id)).rejects.toThrow('余额不足')
    expect(f.posts).toHaveLength(0)
  })

  test('validates inventory, quantities, unknown IDs, content and safe integer amounts', async () => {
    const f = fixture()
    for (const quantity of [0, -1, 1.5, 100, Number.MAX_SAFE_INTEGER]) {
      await expect(f.service.prepare({ ...f.gift, quantity } as RevenueRequest)).rejects.toThrow()
    }
    await expect(f.service.prepare({ source: 'bag', roomId: 456, giftId: 20, bagId: 30, quantity: 4 })).rejects.toThrow()
    await expect(f.service.prepare({ ...f.sc, text: ' ' } as RevenueRequest)).rejects.toThrow()
    await expect(f.service.prepare({ ...f.sc, text: '字'.repeat(21) } as RevenueRequest)).rejects.toThrow('过长')
    await expect(f.service.prepare({ ...f.sc, tierId: 999 } as RevenueRequest)).rejects.toThrow('档位')
    expect(f.posts).toHaveLength(0)
  })

  test('a quote is single use, including on failure; cancel discards it', async () => {
    const f = fixture()
    const q = await f.service.prepare(f.gift)
    await f.service.confirm(q.id)
    await expect(f.service.confirm(q.id)).rejects.toThrow()
    const q2 = await f.service.prepare(f.gift)
    f.service.cancel(q2.id)
    await expect(f.service.confirm(q2.id)).rejects.toThrow()
    expect(f.posts).toHaveLength(1)
  })

  test('expired, logged-out and account-switched confirmations never send', async () => {
    for (const change of ['expiry', 'logout', 'account'] as const) {
      const f = fixture(); const q = await f.service.prepare(f.gift)
      if (change === 'expiry') f.time(q.expiresAt)
      else f.account(change === 'logout' ? 0 : 321)
      await expect(f.service.confirm(q.id)).rejects.toThrow()
      expect(f.posts).toHaveLength(0)
    }
  })

  test('changed price or recipient requires a new confirmation', async () => {
    for (const change of ['price', 'recipient'] as const) {
      const f = fixture(); const q = await f.service.prepare(f.gift)
      if (change === 'price') f.gifts([{ id: 10, name: '测试礼物', unitGold: 200, maxQuantity: 99, coinType: 'gold' }])
      else f.room.anchorUid = 999
      await expect(f.service.confirm(q.id)).rejects.toThrow('变化')
      expect(f.posts).toHaveLength(0)
    }
  })

  test('concurrent confirmations across rooms are serialized and never duplicate a POST', async () => {
    const f = fixture(); let release!: () => void
    f.hold(new Promise<void>((resolve) => { release = resolve }))
    const q = await f.service.prepare(f.gift)
    const first = f.service.confirm(q.id)
    await expect(f.service.confirm(q.id)).rejects.toThrow('正在处理')
    await expect(f.service.prepare(f.sc)).rejects.toThrow('正在处理')
    release(); await first
    expect(f.posts).toHaveLength(1)
  })

  test('timeout gives an unknown result and is never retried', async () => {
    const f = fixture(); f.failPost()
    const q = await f.service.prepare(f.sc)
    expect((await f.service.confirm(q.id)).state).toBe('unknown')
    await expect(f.service.confirm(q.id)).rejects.toThrow()
    expect(f.posts).toHaveLength(1)
  })

  test('an HTTP 200 without an integer result code is unsettled, preserves a usable order ID and never retries', async () => {
    for (const [body, orderId] of [
      ['{}', undefined],
      ['{"code":null}', undefined],
      ['{"code":"0","data":{"status":5,"order_id":"ok"}}', 'ok'],
      ['{"code":"-1","data":{"order_id":123}}', '123'],
      ['{"code":false,"data":{"order_id":{}}}', undefined],
      ['{"code":1.5}', undefined],
    ] as const) {
      for (const source of ['gift', 'sc'] as const) {
        const f = fixture()
        f.response(JSON.parse(body))
        const quote = await f.service.prepare(f[source])
        const receipt = await f.service.confirm(quote.id)
        expect(receipt).toMatchObject({ state: 'unknown', sessionSpentGold: 0, unsettledGold: quote.totalGold })
        expect(receipt.orderId).toBe(orderId)
        await expect(f.service.confirm(quote.id)).rejects.toThrow('已失效')
        expect(f.posts).toHaveLength(1)
      }
    }
  })

  test('reset, room closure and expiry while signing invalidate the send', async () => {
    for (const action of ['reset', 'close', 'expiry'] as const) {
      const f = fixture(); let release!: () => void, reached!: () => void
      const reachedPost = new Promise<void>((resolve) => { reached = resolve })
      const hold = new Promise<void>((resolve) => { release = resolve })
      const post = f.api.post
      f.api.post = async (...args) => { reached(); await hold; return post(...args) }
      const q = await f.service.prepare(f.gift)
      const sending = f.service.confirm(q.id)
      await reachedPost
      if (action === 'reset') f.service.reset()
      else if (action === 'close') f.service.leave(456)
      else f.time(q.expiresAt)
      release(); await expect(sending).rejects.toThrow('失效')
      expect(f.posts).toHaveLength(0)
    }
  })

  test('closing another room while signing leaves this room\'s payment alone', async () => {
    const f = fixture(); let release!: () => void, reached!: () => void
    const reachedPost = new Promise<void>((resolve) => { reached = resolve })
    const hold = new Promise<void>((resolve) => { release = resolve })
    const post = f.api.post
    f.api.post = async (...args) => { reached(); await hold; return post(...args) }
    const q = await f.service.prepare(f.gift)
    const sending = f.service.confirm(q.id)
    await reachedPost
    f.service.leave(789)
    release()
    expect((await sending).state).toBe('accepted')
    expect(f.posts).toHaveLength(1)
    // Another room closing between the quote and its confirmation does not spoil the quote either.
    const next = await f.service.prepare(f.gift)
    f.service.leave(789)
    expect((await f.service.confirm(next.id)).state).toBe('accepted')
  })

  test('a reserved SC paying in a room leaves that room\'s open confirmation page valid, and its order still checked', async () => {
    const f = fixture()
    const manual = await f.service.prepare(f.gift)
    const pay = payThroughRevenue(f.service)
    const payment = { roomId: 456, tierId: 40, tier: (await f.api.tiers(f.room))[0], text: '测试留言', uid: 123, anchorUid: 789, totalGold: 30_000, amountText: '30', requireLive: false }
    expect((await pay(payment, () => {})).state).toBe('accepted')
    // The page was not replaced; its figures are now out of date, so it asks for a fresh review instead of paying.
    f.balance(70_000)
    await expect(f.service.confirm(manual.id)).rejects.toThrow('余额或消费记录已变化')
    expect(f.posts).toHaveLength(1)
    // A manual quote still replaces the room's earlier one.
    const older = await f.service.prepare(f.gift)
    await f.service.prepare(f.gift)
    await expect(f.service.confirm(older.id)).rejects.toThrow('确认已失效')
  })

  test('the room of a reserved SC being quoted counts as paying, so it cannot be closed under it', async () => {
    const f = fixture(); let release!: () => void, reached!: () => void
    const reachedRoom = new Promise<void>((resolve) => { reached = resolve })
    const hold = new Promise<void>((resolve) => { release = resolve })
    const room = f.api.room
    f.api.room = async (roomId) => { reached(); await hold; return room(roomId) }
    const quoting = f.service.prepare(f.sc, 'reservation')
    await reachedRoom
    expect([f.service.isPaying(456), f.service.isPaying(999), f.service.isAnyPaying()]).toEqual([true, false, false])
    release()
    await quoting
    expect(f.service.isPaying(456)).toBe(false)
    // A manual quote being read does not hold its room; a failed reserved one lets go too.
    f.api.room = async (roomId) => { expect(f.service.isPaying(456)).toBe(false); return room(roomId) }
    await f.service.prepare(f.sc)
    f.api.room = async () => { throw new Error('网络错误') }
    await expect(f.service.prepare(f.sc, 'reservation')).rejects.toThrow('网络错误')
    expect(f.service.isPaying(456)).toBe(false)
  })

  test('reservation submission guards inspect the freshly re-read room and reject before POST', async () => {
    const f = fixture()
    f.room.liveStatus = 1
    const quote = await f.service.prepare(f.sc)
    f.room.liveStatus = 0
    await expect(f.service.confirm(quote.id, '', fresh => {
      if (fresh.room.liveStatus !== 1) throw Error('付款前主播未在直播')
    })).rejects.toThrow('付款前主播未在直播')
    expect(f.posts).toHaveLength(0)
  })

  test('a reservation guard cancelled during signing never becomes an unknown payment or retries', async () => {
    const f = fixture()
    let release!: () => void, reached!: () => void, cancelled = false
    const hold = new Promise<void>(resolve => { release = resolve })
    const atSigning = new Promise<void>(resolve => { reached = resolve })
    const post = f.api.post
    f.api.post = async (...args) => { reached(); await hold; return post(...args) }
    const quote = await f.service.prepare(f.sc)
    const result = f.service.confirm(quote.id, '', () => { if (cancelled) throw Error('预约已取消') })
    await atSigning; cancelled = true; release()
    await expect(result).rejects.toThrow('预约已取消')
    expect(f.posts).toHaveLength(0)
    await expect(f.service.confirm(quote.id)).rejects.toThrow('确认已失效')
  })
})

describe('Bilibili revenue response contracts', () => {
  test('wallet requires an explicit integer balance; missing never means zero', () => {
    expect(parseWallet({ gold: '30000' })).toEqual({ gold: 30000 })
    expect(parseWallet({ gold: 0 })).toEqual({ gold: 0 })
    for (const gold of [undefined, null, -1, 1.5, ' ', 'oops']) expect(() => parseWallet({ gold })).toThrow()
    expect(() => integer(Number.MAX_SAFE_INTEGER + 1, '金额')).toThrow()
  })

  test('regular gift catalog joins room availability with base prices and locks special flows', () => {
    const base = { id: 10, name: '礼物', price: 100, coin_type: 'gold', goods_id: 15, draw: 0, has_imaged_gift: 0, max_send_limit: 99 }
    const value = { gift_config: { base_config: { list: [base, { ...base, id: 11, draw: 1 }, { ...base, id: 12, goods_id: 7 }] }, room_config: [] },
      gift_data: { room_gift_list: { gold_list: [10, 11, 12].map((id) => ({ gift_id: id, special: { is_use: 1, special_type: 0 } })) } } }
    const { gifts, tabs } = parseGiftCatalog(value)
    expect(tabs).toEqual([{ id: 'gift', name: '礼物', giftIds: [10, 11, 12] }])
    expect(gifts[0]).toMatchObject({ id: 10, unitGold: 100, maxQuantity: 99 })
    expect(gifts[0].disabledReason).toBeUndefined()
    expect(gifts[1].disabledReason).toContain('抽奖')
    expect(gifts[2].disabledReason).toContain('大航海')
  })

  test('gift panel mirrors the web tabs and keeps image-effect gifts sendable', () => {
    const gift = (id: number, extra: Record<string, unknown> = {}) =>
      ({ id, name: `礼物${id}`, price: 100 * id, coin_type: 'gold', goods_id: 15, draw: 0, has_imaged_gift: 0, max_send_limit: 5000, ...extra })
    const entry = (id: number, extra: Record<string, unknown> = {}) =>
      ({ gift_id: id, gift_scene: { pay_type: 'send_gift', scene: 'default_gift' }, special: { is_use: 1, special_type: 0, tips: '' }, ...extra })
    const value = {
      gift_config: { base_config: { list: [
        gift(1, { has_imaged_gift: 1, web_light: { corner_mark: '秋日' } }), gift(2, { goods_id: 167 }), gift(3), gift(4),
        gift(5, { goods_id: 7, desc: '开通1个月舰长' }), gift(6), gift(7), gift(8, { price: 0 }), gift(9),
      ] }, room_config: [] },
      gift_data: {
        room_gift_list: { gold_list: [
          entry(1), entry(2), entry(3, { special: { is_use: 1, special_type: 3 } }),
          entry(4, { gift_scene: { pay_type: 'interactive_pay', scene: 'traffic_gift' } }), entry(8, { special: { is_use: 1, special_type: 4 } }),
          entry(9, { special: { is_use: 0, special_type: 0, tips: '金风雅会活动限定礼物' } }),
        ] },
        tab_list: [
          { tab_id: 9, tab_name: '粉丝团', list: [entry(6), entry(3),
            entry(7, { gift_tag: [2004], special: { is_use: 0, special_type: 0, tips: '收集亲密度，解锁赠送权益' } })] },
          { tab_id: 2, tab_name: '航海', list: [entry(5, { gift_scene: { pay_type: 'interactive_pay', scene: 'guard_gift' } }), entry(99)] },
        ],
      },
    }
    const { gifts, tabs } = parseGiftCatalog(value)
    const byId = new Map(gifts.map((g) => [g.id, g]))
    expect(tabs).toEqual([
      { id: 'gift', name: '礼物', giftIds: [1, 2, 3, 4, 8, 9] },
      { id: 'tab-9', name: '粉丝团', giftIds: [6, 3, 7] },
      { id: 'tab-2', name: '航海', giftIds: [5] },
    ])
    expect(gifts).toHaveLength(9)
    // has_imaged_gift only drives display effects on the web; blind boxes (goods 167) still use sendGoldMultiUser.
    expect(byId.get(1)).toMatchObject({ unitGold: 100, corner: '秋日', maxQuantity: 5000 })
    expect(byId.get(1)!.disabledReason).toBeUndefined()
    expect(byId.get(2)!.disabledReason).toBeUndefined()
    expect(byId.get(6)!.disabledReason).toBeUndefined()
    // special_type 3 (粉丝团灯牌) is a normal send on the web; the notice survives the merge with the 粉丝团 page.
    expect(byId.get(3)!.disabledReason).toBeUndefined()
    expect(byId.get(3)!.notice).toContain('粉丝团')
    expect(byId.get(4)!.disabledReason).toContain('单独购买')
    expect(byId.get(5)).toMatchObject({ guardDescription: '开通1个月舰长', maxQuantity: 1 })
    expect(byId.get(5)!.disabledReason).toContain('大航海')
    // The web click handler itself only enforces the lock for 亲密之旅 (gift_tag 2004)…
    expect(byId.get(7)!.disabledReason).toBe('收集亲密度，解锁赠送权益')
    // …other locks are sendable with Bilibili's tip as a warning; the server decides.
    expect(byId.get(9)!.disabledReason).toBeUndefined()
    expect(byId.get(9)!.warning).toBe('金风雅会活动限定礼物')
    expect(byId.get(8)!.disabledReason).toContain('红包')
  })

  test('eligibility takes precedence over an official action in either tab order', () => {
    const official = { gift_id: 13, gift_scene: { pay_type: 'interactive_pay' } }
    const locked = { gift_id: 13, gift_tag: [2004], special: { is_use: 0, tips: '资格不足' } }
    for (const [first, second] of [[official, locked], [locked, official]]) {
      const { gifts } = parseGiftCatalog({
        gift_config: { base_config: { list: [{ id: 13, name: '示例', price: 100, max_send_limit: 1, coin_type: 'gold', draw: 0 }] }, room_config: [] },
        gift_data: { room_gift_list: { gold_list: [first] }, tab_list: [{ tab_id: 2, list: [second] }] },
      })
      expect(gifts[0].disabledReason).toBe('资格不足')
      expect(gifts[0].officialAction).toBeUndefined()
    }
  })

  test('sub-options of any card become gifts of their own, with their own price and limits', async () => {
    const gift = (id: number, extra: Record<string, unknown> = {}) =>
      ({ id, name: `礼物${id}`, price: 1000, coin_type: 'gold', goods_id: 15, draw: 0, max_send_limit: 5000, count_map: [{ num: 1 }], ...extra })
    const entry = (id: number, extra: Record<string, unknown> = {}) =>
      ({ gift_id: id, gift_scene: { pay_type: 'send_gift', scene: 'default_gift' }, special: { is_use: 1, special_type: 0, tips: '' }, ...extra })
    const upgrade = (id: number, extra: Record<string, unknown> = {}) => ({ gift_id: id, alias: `款${id}`, desc: '+5电池', locked: false, lock_tip: '', ...extra })
    const { gifts, tabs } = parseGiftCatalog({
      gift_config: { base_config: { list: [gift(1), gift(2, { price: 1500, max_send_limit: 20, count_map: [{ num: 1 }, { num: 10 }] }), gift(3), gift(4, { draw: 1 }),
        gift(5), gift(6), gift(7, { goods_id: 7 }), gift(8), gift(9), gift(10), gift(11, { price: 'oops' })] }, room_config: [] },
      gift_data: {
        room_gift_list: { gold_list: [
          // Twice the same, itself, one without a config and one whose config cannot be read: each is left out.
          entry(1, { upgrade_gift: [upgrade(2), upgrade(3, { locked: true, lock_tip: '粉丝团 5 级解锁' }), upgrade(4), upgrade(2), upgrade(1), upgrade(99), upgrade(11), 'junk'] }),
          entry(5, { special: { is_use: 0, special_type: 3, tips: '活动限定' }, upgrade_gift: [upgrade(6, { alias: ' ', locked: true })] }),
          entry(7, { gift_scene: { pay_type: 'interactive_pay', scene: 'guard_gift' }, upgrade_gift: [upgrade(8)] }),
          entry(9, { upgrade_gift: null }), entry(10, { upgrade_gift: { gift_id: 2 } }),
        ] },
        tab_list: [{ tab_id: 9, tab_name: '粉丝团', list: [entry(1, { upgrade_gift: [upgrade(2), upgrade(5)] })] }],
      },
    })
    const byId = new Map(gifts.map((g) => [g.id, g]))
    // No page lists a sub-option; it is reached through its card only.
    expect(tabs).toEqual([{ id: 'gift', name: '礼物', giftIds: [1, 5, 7, 9, 10] }, { id: 'tab-9', name: '粉丝团', giftIds: [1] }])
    expect(byId.get(1)!.variants).toEqual([{ giftId: 2, label: '款2' }, { giftId: 3, label: '款3' }, { giftId: 4, label: '款4' }, { giftId: 5, label: '款5' }])
    expect(byId.get(2)).toMatchObject({ unitGold: 1500, maxQuantity: 20, presets: [1, 10] })
    expect(byId.get(2)!.disabledReason).toBeUndefined()
    expect(byId.get(3)!.disabledReason).toBe('粉丝团 5 级解锁')
    // The same rules as any other gift: a lottery gift stays refused as a sub-option.
    expect(byId.get(4)!.disabledReason).toContain('抽奖')
    // The card's lock tip and side effect stay in view on its sub-option, as on the web.
    expect(byId.get(5)!.variants).toEqual([{ giftId: 6, label: '礼物6' }])
    expect(byId.get(6)).toMatchObject({ disabledReason: 'B 站显示此选项尚未解锁', warning: '活动限定', notice: expect.stringContaining('粉丝团') })
    // A card that cannot be sent here offers nothing under it.
    expect(byId.get(7)!.variants).toBeUndefined()
    expect(byId.has(8)).toBe(false)
    expect(byId.get(9)!.variants).toBeUndefined()
    expect(byId.get(10)!.variants).toBeUndefined()
    expect(byId.has(11)).toBe(false)

    // Sent as the sub-option's own gift: its ID and its price, nothing about the card.
    const f = fixture()
    f.gifts(gifts)
    const quote = await f.service.prepare({ source: 'gold', roomId: 456, giftId: 2, quantity: 3 })
    expect(quote).toMatchObject({ description: '礼物2', unitGold: 1500, totalGold: 4500, quantity: 3 })
    await f.service.confirm(quote.id)
    expect(f.posts[0].path).toContain('sendGoldMultiUser')
    expect(f.posts[0].form).toMatchObject({ gift_id: 2, gift_num: 3, price: 1500, coin_type: 'gold' })
    await expect(f.service.prepare({ source: 'gold', roomId: 456, giftId: 2, quantity: 21 })).rejects.toThrow('超过上限')
    await expect(f.service.prepare({ source: 'gold', roomId: 456, giftId: 3, quantity: 1 })).rejects.toThrow('粉丝团 5 级解锁')
    expect(f.posts).toHaveLength(1)
  })

  test('a sub-option counts as locked for any lock value that is not plainly off', () => {
    const values: unknown[] = [true, 1, '1', 'true', 'yes', ' locked ', 2, {}, ' ', false, 0, '', '0', 'false', ' FALSE ', null, undefined]
    const { gifts } = parseGiftCatalog({
      gift_config: { base_config: { list: [1, ...values.map((_, index) => 100 + index)].map((id) =>
        ({ id, name: `礼物${id}`, price: 1000, coin_type: 'gold', goods_id: 15, draw: 0, max_send_limit: 50 })) }, room_config: [] },
      gift_data: { room_gift_list: { gold_list: [{ gift_id: 1, gift_scene: { pay_type: 'send_gift' }, special: { is_use: 1 },
        upgrade_gift: values.map((locked, index) => ({ gift_id: 100 + index, locked, lock_tip: index === 0 ? ' 粉丝团 5 级解锁 ' : '' })) }] } },
    })
    const byId = new Map(gifts.map((g) => [g.id, g]))
    expect(values.map((_, index) => byId.get(100 + index)!.disabledReason ?? null)).toEqual([
      '粉丝团 5 级解锁', ...Array(8).fill('B 站显示此选项尚未解锁'), ...Array(8).fill(null)])
    // A locked one is never sent in more than one, and offers no preset counts.
    expect(byId.get(101)).toMatchObject({ maxQuantity: 1, presets: undefined })
    expect(byId.get(109)!.maxQuantity).toBe(50)
  })

  test('gift warnings and notices reach the confirmation quote', async () => {
    const f = fixture()
    f.gifts([{ id: 10, name: '九秋飞仙', unitGold: 100, maxQuantity: 99, coinType: 'gold', warning: '活动限定礼物', notice: '送出后会加入该主播的粉丝团' }])
    const quote = await f.service.prepare(f.gift)
    expect(quote.notices).toEqual([expect.stringContaining('活动限定礼物'), '送出后会加入该主播的粉丝团'])
    expect(f.posts).toHaveLength(0)
  })

  test('bag filters expired, locked, other-room and non-gift entries and retains coin type', () => {
    const base = { type: 1, gift_id: 10, gift_name: '背包礼物', gift_num: 9, max_send_limit: 2, bag_id: 1, expire_at: 0 }
    const value = { gift_config: [{ id: 10, coin_type: 'gold', price: 200 }], list: [base,
      { ...base, bag_id: 2, expire_at: 1 }, { ...base, bag_id: 3, is_locked: 1 },
      { ...base, bag_id: 4, bind_roomid: 999 }, { ...base, type: 2 }] }
    expect(parseBag(value, 456, 2000)).toEqual([expect.objectContaining({ id: 10, bagId: 1, unitGold: 0, sendPrice: 200, maxQuantity: 2, coinType: 'gold' })])
  })

  test('SC uses dynamic config limits and blocks unavailable currencies or banned users', () => {
    const config = { rate: 1000, price_configs: [{ id: 40, price: 30, level: 1, limit: 20, second: 60 }] }
    expect(parseSuperChatConfig(config)[0]).toMatchObject({ id: 40, maxLength: 20, price: 30 })
    expect(() => parseSuperChatConfig({ ...config, rate: 100 })).toThrow()
    expect(() => parseSuperChatConfig({ ...config, user_ban_info: { limited: true } })).toThrow()
  })

  test('SC config retains authoritative eligibility, badge and reasons without labelling every rejection as daily exhaustion', () => {
    const parse = (detail: unknown) => parseSuperChatConfig({ rate: 1000, price_configs: [
      { id: 2, price: 2, level: 0, limit: 40, second: 5, type_detail: detail },
      { id: 30, price: 30, limit: 40, second: 60 },
    ] })
    const available = parse({ can_buy: true, button_text: '每天限1次', desc: '粉丝团用户每天可发送一次' })
    expect(available[0].eligibility).toMatchObject({ status: 'available', badge: '每天限1次', description: '粉丝团用户每天可发送一次' })
    expect(superChatBlockedReason(available[0])).toBeUndefined()
    const used = parse({ can_buy: false, button_text: '今日已用', not_buy_desc: '今日次数已用完' })
    expect(used[0].eligibility).toMatchObject({ status: 'unavailable', badge: '今日已用', reason: '今日次数已用完' })
    expect(superChatBlockedReason(used[0])).toBe('今日次数已用完')
    expect(parse({ can_buy: false, not_buy_desc: '加入粉丝团后可购买' })[0].eligibility?.reason).toBe('加入粉丝团后可购买')
    expect(superChatBlockedReason(used[1])).toBeUndefined()
    for (const detail of [undefined, null, {}, [], { can_buy: 'true' }, { can_buy: 1 }, 'bad']) {
      expect(parse(detail)[0].eligibility?.status).toBe('unknown')
      expect(superChatBlockedReason(parse(detail)[0])).toContain('暂无法确认')
    }
    expect(parse({ can_buy: false })[0].eligibility?.reason).toBe('该 SC 档位当前不可购买')
  })

  test('SC level of 0 or missing is accepted and passed through like the official page', () => {
    const tiers = parseSuperChatConfig({ rate: 1000, price_configs: [
      { id: 41, price: 50, level: 0, limit: 40, second: 120 },
      { id: 40, price: 30, limit: 20, second: 60 },
    ] })
    expect(tiers.map((t) => [t.id, t.level])).toEqual([[40, undefined], [41, 0]])
    expect(() => parseSuperChatConfig({ rate: 1000, price_configs: [{ id: 40, price: 30, level: 'x', limit: 20, second: 60 }] }))
      .toThrow('¥30 档位的 SC 等级字段异常："x"')
  })

  test('SC biz_extra omits a missing level instead of inventing one', async () => {
    const f = fixture()
    f.tiers([{ id: 40, price: 30, maxLength: 20, seconds: 60 }])
    const quote = await f.service.prepare({ source: 'superchat', roomId: 456, tierId: 40, text: '测试留言' })
    await f.service.confirm(quote.id)
    expect(JSON.parse(String(f.posts[0].form.biz_extra))).toEqual({ msg: '测试留言', biz_id: 40, trans_key: '', sc_image_id: 0 })
  })

  test('numeric and string order statuses distinguish accepted, pending, failed and unknown', () => {
    for (const status of [5, 'DISPATCH_SUCCESS']) expect(parseReceipt('superchat', { code: 0, message: '', data: { status } }).state).toBe('accepted')
    for (const status of [2, 4, 'WAITING_DISPATCH', 'DISPATCH_PENDING']) expect(parseReceipt('superchat', { code: 0, message: '', data: { status } }).state).toBe('pending')
    expect(parseReceipt('superchat', { code: 0, message: '', data: { status: 12 } }).state).toBe('failed')
    expect(parseReceipt('superchat', { code: 0, message: '', data: { status: 999 } }).state).toBe('unknown')
    expect(parseReceipt('superchat', { code: 0, message: '', data: { status: [5], order_id: 'check' } })).toMatchObject({ state: 'unknown', orderId: 'check' })
    expect(parseReceipt('superchat', { code: -400, message: '操作被拒绝', data: null }).state).toBe('failed')
    expect(parseReceipt('superchat', { code: 1300012, message: '', data: null }).message).toContain('余额不足')
  })

  test('currency formatting preserves thousandths and typed amounts compare as integers', () => {
    expect(yuan(1)).toBe('0.001')
    expect(yuan(198000)).toBe('198')
    expect(amountMatches('198.00', 198000)).toBe(true)
    for (const text of ['', '198x', '1e2', '100.0001', '99.99']) expect(amountMatches(text, 100000)).toBe(false)
  })
})

describe('per-account review and amount checks', () => {
  test('a direct order needs both the original quote and current permission for its own account', async () => {
    const options = { review: true, highValue: false }
    const f = fixture(uid => { expect(uid).toBe(123); return options })
    const reviewed = await f.service.prepare(f.gift)
    options.review = false
    await expect(f.service.confirm(reviewed.id, '', undefined, 'direct')).rejects.toThrow('重新核对')
    const direct = await f.service.prepare(f.gift)
    options.review = true
    await expect(f.service.confirm(direct.id, '', undefined, 'direct')).rejects.toThrow('重新核对')
    expect(f.posts).toHaveLength(0)
    const manual = await f.service.prepare(f.gift)
    await f.service.confirm(manual.id)
    expect(f.posts).toHaveLength(1)
  })

  test('a high-value check cannot be waived after the quote or bypassed with a direct submission', async () => {
    const options = { review: false, highValue: true }
    const f = fixture(() => options)
    f.tiers([{ id: 40, price: 100, maxLength: 50, seconds: 120 }])
    const first = await f.service.prepare(f.sc)
    expect(first).toMatchObject({ requiresAmountInput: true, canPayDirectly: false })
    options.highValue = false
    await expect(f.service.confirm(first.id)).rejects.toThrow('金额')
    const next = await f.service.prepare(f.sc)
    expect(next).toMatchObject({ requiresAmountInput: false, canPayDirectly: true })
    options.highValue = true
    await expect(f.service.confirm(next.id)).rejects.toThrow('金额')
    await expect(f.service.confirm((await f.service.prepare(f.sc)).id, '100', undefined, 'direct')).rejects.toThrow('重新核对')
    expect(f.posts).toHaveLength(0)
    options.highValue = false
    await f.service.confirm((await f.service.prepare(f.sc)).id, '', undefined, 'direct')
    expect(f.posts).toHaveLength(1)
  })

  test('switching a check back on during the final request preparation prevents sending', async () => {
    for (const key of ['review', 'highValue'] as const) {
      const options = { review: false, highValue: false }
      const f = fixture(() => options)
      f.tiers([{ id: 40, price: 100, maxLength: 50, seconds: 120 }])
      const order = await f.service.prepare(f.sc)
      const post = f.api.post
      f.api.post = (...args) => { options[key] = true; return post(...args) }
      await expect(f.service.confirm(order.id, '', undefined, 'direct')).rejects.toThrow('重新核对')
      expect(f.posts).toHaveLength(0)
    }
  })

  test('a reserved SC always needs the originally confirmed amount even with both manual checks off', async () => {
    const f = fixture(() => ({ review: false, highValue: false }))
    const pay = payThroughRevenue(f.service)
    const payment = { roomId: 456, tierId: 40, tier: (await f.api.tiers(f.room))[0], text: '测试留言', uid: 123, anchorUid: 789, totalGold: 30_000, amountText: '', requireLive: false }
    await expect(pay(payment, () => {})).rejects.toThrow('金额')
    expect(f.posts).toHaveLength(0)
    await pay({ ...payment, amountText: '30' }, () => {})
    expect(f.posts).toHaveLength(1)
  })
})

test('high value payment requires a typed amount in the main process by default', async () => {
  for (const amount of ['', '1', '100']) {
    const f = fixture()
    f.tiers([{ id: 40, price: 100, level: 2, maxLength: 50, seconds: 120 }])
    const q = await f.service.prepare(f.sc)
    expect(q.requiresAmountInput).toBe(true)
    if (amount === '100') { await f.service.confirm(q.id, amount); expect(f.posts).toHaveLength(1) }
    else { await expect(f.service.confirm(q.id, amount)).rejects.toThrow('金额'); expect(f.posts).toHaveLength(0) }
  }
})

test('session spending separates confirmed charges from unknown outcomes and refreshes balances', async () => {
  const f = fixture()
  const first = await f.service.prepare(f.gift)
  const receipt = await f.service.confirm(first.id)
  expect(receipt.sessionSpentGold).toBe(200)
  expect(receipt.wallet?.gold).toBe(100000)
  f.failPost()
  const second = await f.service.prepare(f.gift)
  const unknown = await f.service.confirm(second.id)
  expect(unknown.sessionSpentGold).toBe(200)
  expect(unknown.unsettledGold).toBe(200)
  const third = await f.service.prepare(f.gift)
  expect(third.sessionSpentGold).toBe(200)
  expect(third.unsettledGold).toBe(200)
})

test('refresh failure does not change an accepted payment into a payment failure', async () => {
  const f = fixture()
  const original = f.api.post
  f.api.post = async (...args) => {
    const result = await original(...args)
    f.api.wallet = async () => { throw new Error('offline') }
    return result
  }
  const q = await f.service.prepare(f.gift)
  const receipt = await f.service.confirm(q.id)
  expect(receipt.state).toBe('accepted')
  expect(receipt.refreshWarning).toContain('刷新失败')
  expect(f.posts).toHaveLength(1)
})

test('inventory changes and disabled guard purchases are rejected by the main process', async () => {
  const f = fixture()
  const q = await f.service.prepare({ source: 'bag', roomId: 456, giftId: 20, bagId: 30, quantity: 3 })
  f.api.bag = async () => []
  await expect(f.service.confirm(q.id)).rejects.toThrow('不可用')
  f.gifts([{ id: 10, name: '舰长一号', unitGold: 198000, maxQuantity: 1, coinType: 'gold', disabledReason: '大航海独立购买' }])
  await expect(f.service.prepare({ source: 'gold', roomId: 456, giftId: 10, quantity: 1 })).rejects.toThrow('大航海')
  expect(f.posts).toHaveLength(0)
})

test('bag gifts refresh their remaining inventory after submission', async () => {
  const f = fixture()
  const post = f.api.post
  f.api.post = async (...args) => { const result = await post(...args); f.api.bag = async () => []; return result }
  const q = await f.service.prepare({ source: 'bag', roomId: 456, giftId: 20, bagId: 30, quantity: 3 })
  const receipt = await f.service.confirm(q.id)
  expect(receipt.bagRemaining).toBe(0)
  expect(receipt.sessionSpentGold).toBe(0)
})

test('catalog opening reads coalesce, explicit refresh and payments re-read; payment room stays busy until its result', async () => {
  const f = fixture(); let rooms = 0, wallets = 0
  const originalRoom = f.api.room, originalWallet = f.api.wallet
  f.api.room = async id => { rooms++; return originalRoom(id) }
  f.api.wallet = async room => { wallets++; return originalWallet(room) }
  await Promise.all(Array.from({ length: 6 }, () => f.service.catalog(456, 'superchat')))
  expect(rooms).toBe(1); expect(wallets).toBe(1)
  await f.service.catalog(456, 'superchat', true); expect(rooms).toBe(2)
  const quote = await f.service.prepare(f.sc)
  let release!: () => void; f.hold(new Promise<void>(resolve => { release = resolve }))
  const payment = f.service.confirm(quote.id)
  expect(f.service.isPaying(456)).toBe(true); expect(f.service.isPaying(999)).toBe(false)
  release(); await payment; expect(f.service.isPaying(456)).toBe(false)
})

test('daily eligibility does not disappear when server changes character limits or duration', () => {
  const tiers=parseSuperChatConfig({rate:1000,price_configs:[{id:2,price:2,limit:80,second:10}]})
  expect(tiers[0].eligibility?.status).toBe('unknown'); expect(superChatBlockedReason(tiers[0])).toContain('无法确认')
})

test('panel display cache coalesces reads, retains data across failures and rejects payment-stale reads', async () => {
  const f = fixture()
  f.tiers([{id:2,price:2,maxLength:40,seconds:5,eligibility:{status:'available'}}])
  let calls = 0, offline = false
  let release!: () => void
  let gate = new Promise<void>(resolve => { release = resolve })
  const cache = new RevenueCatalogCache(async source => { calls++; if (offline) throw Error('offline'); await gate; return f.service.catalog(456, source) })
  const first = cache.read('superchat')
  expect(cache.read('superchat')).toBe(first)
  release(); await first
  expect(calls).toBe(1)
  expect(cache.snapshot().superchat?.value.tiers.length).toBeGreaterThan(0)
  const saved = cache.snapshot().superchat
  offline = true; await expect(cache.read('superchat')).rejects.toThrow('offline')
  expect(cache.snapshot().superchat).toBe(saved)
  offline = false
  gate = new Promise<void>(resolve => { release = resolve })
  const late = cache.read('superchat')
  cache.paid({state:'accepted',message:'ok',wallet:{gold:1234}})
  release(); expect(await late).toBeUndefined()
  expect(cache.snapshot().superchat?.value.wallet.gold).toBe(1234)
  expect(cache.snapshot().superchat?.stale).toBe(true)
  expect(cache.snapshot().superchat).not.toBe(saved)
  expect(cache.snapshot().superchat?.value.tiers.find(tier=>tier.price===2)?.eligibility?.status).toBe('unknown')
  // A newly scoped room/account starts empty rather than showing the previous owner's wallet or eligibility.
  const other = new RevenueCatalogCache(async () => { throw Error('offline') })
  expect(other.snapshot()).toEqual({})
  await expect(other.read('gold')).rejects.toThrow('offline')
  expect(cache.snapshot().superchat?.value.wallet.gold).toBe(1234)
})

describe('an SC amount typed in by hand', () => {
  const tiers: SuperChatTier[] = [
    { id: 2, price: 2, level: 0, maxLength: 40, seconds: 5, eligibility: { status: 'available' } },
    { id: 30, price: 30, level: 1, maxLength: 40, seconds: 60 }, { id: 50, price: 50, level: 2, maxLength: 50, seconds: 120 }, { id: 1000, price: 1000, level: 5, maxLength: 100, seconds: 3600 }]
  const custom = (f: ReturnType<typeof fixture>, customBatteries: number): RevenueRequest => ({ source: 'superchat', roomId: f.room.roomId, customBatteries, text: '测试留言' })

  test('the tier follows from the amount as on the official page, and the rules are the page\'s', () => {
    expect(customSuperChat(tiers, 450)).toEqual({ tier: tiers[1], totalGold: 45_000 })
    expect(customSuperChat(tiers, 500)).toEqual({ tier: tiers[2], totalGold: 50_000 })
    expect(customSuperChat(tiers, 20)).toEqual({ tier: tiers[0], totalGold: 2000 })
    expect(customSuperChat(tiers, SC_CUSTOM_MAX_BATTERIES)).toEqual({ tier: tiers[3], totalGold: 100_000_000 })
    expect(customSuperChat([...tiers].reverse(), 450)).toEqual({ tier: tiers[1], totalGold: 45_000 })
    for (const [value, error] of [[10, '最少 20 电池'], [SC_CUSTOM_MAX_BATTERIES + 10, '单次最多 100 万电池'], [455, '请输入整十的电池数量'], [0, '请输入电池数量（整数）'], [-30, '请输入电池数量（整数）'], [30.5, '请输入电池数量（整数）'], ['300', '请输入电池数量（整数）'], [NaN, '请输入电池数量（整数）']] as const)
      expect(customSuperChat(tiers, value)).toEqual({ error })
    expect(customSuperChat([], 300)).toEqual({ error: '当前没有可用的 SC 档位' })
    expect(customSuperChat(tiers, 30_001)).toEqual({ error: '请输入整十的电池数量' })
    // An amount that would be sent as a tier that cannot be bought is refused here, not left to the server.
    const used = [{ ...tiers[0], eligibility: { status: 'unavailable' as const, reason: '今日已用' } }, ...tiers.slice(1)]
    expect(customSuperChat(used, 250)).toEqual({ error: '该金额对应 ¥2 档位（今日已用）' })
    expect(customSuperChat(used, 300)).toMatchObject({ tier: tiers[1] })
  })

  test('the order carries the amount typed and the tier it falls in; the page cannot choose either', async () => {
    const f = fixture(); f.tiers(tiers); f.balance(10_000_000)
    expect((await f.service.catalog(456, 'superchat')).customAmount).toBe(true)
    const quote = await f.service.prepare(custom(f, 450))
    expect(quote).toMatchObject({ totalGold: 45_000, unitGold: 45_000, description: '醒目留言 SC · 自定义 450 电池', requiresAmountInput: false, quantity: 1 })
    expect(quote.notices).toEqual(['按 ¥30 档位发送（最多 40 字，展示时长同该档位）。'])
    expect((await f.service.confirm(quote.id)).state).toBe('accepted')
    expect(f.posts).toHaveLength(1)
    expect(f.posts[0].form).toMatchObject({ pay_gold: 45_000, goods_id: 12, goods_num: 1, ruid: 789 })
    expect(JSON.parse(String(f.posts[0].form.biz_extra))).toEqual({ msg: '测试留言', level: 1, biz_id: 30, trans_key: '', sc_image_id: 0 })
    // The length limit is the tier's; a large amount is typed in again like any other.
    await expect(f.service.prepare({ ...custom(f, 450), text: 'x'.repeat(41) })).rejects.toThrow('SC 内容过长（41/40）')
    expect((await f.service.prepare(custom(f, 1000))).requiresAmountInput).toBe(true)
    // What the page may not send.
    for (const bad of [455, 10, 2_000_000, 30.5, '45x', -450, 0, null]) await expect(f.service.prepare(custom(f, bad as number))).rejects.toThrow()
    await expect(f.service.prepare({ ...custom(f, 450), tierId: 50 } as RevenueRequest)).rejects.toThrow('无效的赠送请求')
    f.balance(40_000)
    await expect(f.service.prepare(custom(f, 450))).rejects.toThrow('电池余额不足')
    expect(f.posts).toHaveLength(1)
  })

  test('a room that takes no custom amount, and a change between the review and the payment, both stop it', async () => {
    const f = fixture(); f.balance(10_000_000)
    f.tiers(Object.assign([...tiers], { customAmount: false }))
    expect((await f.service.catalog(456, 'superchat')).customAmount).toBe(false)
    await expect(f.service.prepare(custom(f, 450))).rejects.toThrow('这个直播间不支持自定义 SC 金额')
    f.tiers(tiers)
    const quote = await f.service.prepare(custom(f, 450))
    // The ¥30 tier is gone when it is confirmed: the same amount would now be sent as another tier.
    f.tiers(tiers.filter(tier => tier.id !== 30))
    await expect(f.service.confirm(quote.id)).rejects.toThrow('发生变化')
    expect(f.posts).toHaveLength(0)
  })

  test('a non-multiple of ten cannot be sent even when both confirmation steps are off', async () => {
    const f = fixture(() => ({ review: false, highValue: false }))
    f.tiers(tiers); f.balance(10_000_000)
    for (const value of [301, 30_001]) {
      await expect(f.service.prepare(custom(f, value))).rejects.toThrow('请输入整十的电池数量')
    }
    expect(f.posts).toHaveLength(0)
    const quote = await f.service.prepare(custom(f, 310))
    expect(quote.canPayDirectly).toBe(true)
    await f.service.confirm(quote.id, '', undefined, 'direct')
    expect(f.posts[0].form.pay_gold).toBe(31_000)
  })

  test('the room\'s own switch is read from the configuration, on unless it says no', () => {
    const config = (more: object) => ({ rate: 1000, price_configs: [{ id: 30, price: 30, limit: 40, second: 60 }], ...more })
    expect(parseSuperChatConfig(config({})).customAmount).toBe(true)
    expect(parseSuperChatConfig(config({ custom_gold: true })).customAmount).toBe(true)
    expect(parseSuperChatConfig(config({ custom_gold: false })).customAmount).toBe(false)
  })
})

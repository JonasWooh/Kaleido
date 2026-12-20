import { expect, test } from 'bun:test'
import { countdownNotice, payThroughRevenue, reservationResultNotice, ScReservationService, type ScReservationPayment } from '../src/main/sc-reservations'
import { normalizeScReservationRequest, parseTitleKeywords, titleMatches, type ScReservation, type ScReservationRequest } from '../src/shared/scReservation'
import type { RevenueQuote, RevenueReceipt, RoomInfo, RoomStatus } from '../src/shared/types'
import { PAYMENTS_LOCKED, PAYMENTS_LOCKED_RESERVATION } from '../src/shared/payments'
import { SUPER_CHAT_CLOSED } from '../src/shared/superChatEligibility'
import { RevenueService } from '../src/main/bili/revenue'

const HOUR = 3600_000
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
const tier = { id: 30, price: 30, maxLength: 40, seconds: 60 }
const confirmation = () => ({ id: crypto.randomUUID(), uid: 123, anchorUid: 789, tier, baselineTitle: '日常杂谈' })
const liveRequest = (patch: Partial<ScReservationRequest> = {}): ScReservationRequest => ({ roomId: 456, tierId: 30, text: '开播快乐',
  confirmation: { ...confirmation(), tier: { ...tier, id: patch.tierId ?? tier.id } },
  amountText: '30', trigger: { kind: 'live', delaySeconds: 5, pollSeconds: 15, validHours: 6 }, ...patch })

function fixture(pay?: ReturnType<typeof payThroughRevenue>) {
  let now = 1_000_000, uid = 123, liveStatus = 0, gold = 100_000, seq = 0, title = '日常杂谈', available = 0
  let canSend = true
  let paymentsOn = true
  let paymentVersion = 0, visible = true, busy = false
  let scClosed = false
  let sending: (text: string, beforePost: () => void) => Promise<{ warning?: string }> = async (_text, beforePost) => { beforePost(); return {} }
  const danmaku: string[] = []
  let roomError: Error | undefined
  let roomHold: Promise<void> | undefined
  let preparing: Promise<void> | undefined
  let catalogHold: Promise<void> | undefined
  let paying: (payment: ScReservationPayment) => Promise<RevenueReceipt> = async () => ({ state: 'accepted', message: '已派发', orderId: 'o-1' })
  const timers = new Map<number, { at: number; run: () => void }>()
  const payments: ScReservationPayment[] = [], published: ScReservation[][] = [], roomReads: number[] = []
  const watchers: { status: (s: RoomStatus) => void; stopped: boolean }[] = []
  const room = { roomId: 456, shortId: 0, anchorUid: 789, anchorName: '测试主播', title: '', liveStatus: 0 } as unknown as RoomInfo
  const service = new ScReservationService({
    uid: () => uid,
    catalog: async () => (await catalogHold, { room: { ...room, liveStatus, title } as RoomInfo, source: 'superchat', wallet: { gold }, gifts: [], tabs: [],
      ...(scClosed ? { tiers: [], customAmount: false, superChatClosed: true }
        : { tiers: [{ id: 30, price: 30, maxLength: 40, seconds: 60 }, { id: 2, price: 2, maxLength: 40, seconds: 5, eligibility: { status: 'unavailable' as const, reason: '今日已用' } }] }) }),
    roomInfo: async () => { roomReads.push(now); await roomHold; if (roomError) throw roomError; return { ...room, liveStatus: liveStatus as 0, title } },
    danmakuConfig: async () => canSend ? { canSend: true, maxLength: 20 } : { canSend: false, maxLength: 20, reason: '你已被禁言' },
    sendDanmaku: async (_roomId, text, beforePost) => { const result = await sending(text, () => { beforePost(); danmaku.push(text) }); available = 1500; return result },
    availableIn: () => available,
    watch: (_room, status) => { const watcher = { status, stopped: false }; watchers.push(watcher); return () => { watcher.stopped = true } },
    // Like payThroughRevenue, whose prepare reads the room again and refuses a closed SC (run for real in revenue.test.ts).
    pay: pay ?? (async (payment, beforeSubmit) => { await preparing; if (scClosed) throw new Error(SUPER_CHAT_CLOSED); beforeSubmit(); payments.push(payment); return paying(payment) }),
    paymentsAllowed: (id) => paymentsOn && id === uid,
    paymentVersion: () => paymentVersion,
    paymentBusy: () => busy,
    // Seen: the banner of what the page last received. A countdown not yet started is asked about one starting now.
    countdownVisible: (id, fireAt) => visible && published.at(-1)?.some(entry => entry.id === id && (entry.countdownAt ?? now + 10_000) === fireAt) === true,
    publish: (list) => published.push(list),
    now: () => now,
    setTimer: (run, ms) => { const id = ++seq; timers.set(id, { at: now + ms, run }); return id as unknown as ReturnType<typeof setTimeout> },
    clearTimer: (timer) => { timers.delete(timer as unknown as number) },
  })
  return {
    service, payments, published, roomReads, watchers, timers, danmaku, room, now: () => now,
    consentChanged: () => { paymentVersion++ },
    visible: (value: boolean) => { visible = value },
    busy: (value: boolean) => { busy = value },
    sending: (fn: typeof sending) => { sending = fn },
    set: (patch: { uid?: number; live?: number; gold?: number; roomError?: Error | undefined; title?: string; canSend?: boolean; available?: number; payments?: boolean; scClosed?: boolean }) => {
      if (patch.payments !== undefined) paymentsOn = patch.payments
      if (patch.scClosed !== undefined) scClosed = patch.scClosed
      if (patch.title !== undefined) title = patch.title
      if (patch.canSend !== undefined) canSend = patch.canSend
      if (patch.available !== undefined) available = patch.available
      if (patch.uid !== undefined) uid = patch.uid
      if (patch.live !== undefined) liveStatus = patch.live
      if (patch.gold !== undefined) gold = patch.gold
      if ('roomError' in patch) roomError = patch.roomError
    },
    paying: (fn: typeof paying) => { paying = fn },
    holdRoom: (value?: Promise<void>) => { roomHold = value },
    preparing: (value?: Promise<void>) => { preparing = value },
    holdCatalog: (value?: Promise<void>) => { catalogHold = value },
    latest: () => published.at(-1) ?? [],
    advance: async (ms: number) => {
      const target = now + ms
      while (true) {
        const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0]
        if (!next || next[1].at > target) break
        // A late timer (after `jump`) fires at the current time, like a suspended machine waking up.
        timers.delete(next[0]); now = Math.max(now, next[1].at); next[1].run(); await settle()
      }
      now = target; await settle()
    },
    jump: (ms: number) => { now += ms },
  }
}

test('requests are validated before anything is read', () => {
  const now = 1_000_000
  expect(() => normalizeScReservationRequest(liveRequest({ amountText: ' ' }), now)).toThrow('金额')
  expect(() => normalizeScReservationRequest(liveRequest({ text: '  ' }), now)).toThrow('内容')
  for (const pollSeconds of [9, 61, 15.5]) expect(() => normalizeScReservationRequest(liveRequest({ trigger: { kind: 'live', delaySeconds: 0, pollSeconds, validHours: 6 } }), now)).toThrow('间隔')
  expect(() => normalizeScReservationRequest(liveRequest({ trigger: { kind: 'live', delaySeconds: 601, pollSeconds: 15, validHours: 6 } }), now)).toThrow('延迟')
  expect(() => normalizeScReservationRequest(liveRequest({ trigger: { kind: 'live', delaySeconds: 0, pollSeconds: 15, validHours: 5 } }), now)).toThrow('有效期')
  for (const at of [now + 30_000, now + 73 * HOUR, NaN]) expect(() => normalizeScReservationRequest(liveRequest({ trigger: { kind: 'time', at, requireLive: false } }), now)).toThrow('定时')
  expect(normalizeScReservationRequest(liveRequest({ text: ' 你好 ' }), now).text).toBe('你好')
})

test('creating re-reads the room and enforces amount, eligibility, balance, live state and the active limit', async () => {
  const f = fixture()
  await expect(f.service.create(liveRequest({ amountText: '3' }))).rejects.toThrow('请输入金额 30')
  await expect(f.service.create(liveRequest({ tierId: 2, amountText: '2' }))).rejects.toThrow('今日已用')
  await expect(f.service.create(liveRequest({ text: '长'.repeat(41) }))).rejects.toThrow('过长')
  f.set({ gold: 29_999 }); await expect(f.service.create(liveRequest())).rejects.toThrow('余额不足'); f.set({ gold: 100_000 })
  f.set({ live: 1 }); await expect(f.service.create(liveRequest())).rejects.toThrow('正在直播'); f.set({ live: 0 })
  f.set({ uid: 0 }); await expect(f.service.create(liveRequest())).rejects.toThrow('登录'); f.set({ uid: 123 })
  for (let i = 0; i < 3; i++) await f.service.create(liveRequest())
  await expect(f.service.create(liveRequest())).rejects.toThrow('最多')
  expect(f.service.list().map(item => item.phase)).toEqual(['waiting', 'waiting', 'waiting'])
  expect(f.payments).toHaveLength(0)
})

test('a room that has not opened SC refuses a reservation in those words; one that closes later is refused at payment', async () => {
  const f = fixture()
  f.set({ scClosed: true })
  // Before the tier is looked up, so it is not told as a tier that went away; nothing is set up or read further.
  await expect(f.service.create(liveRequest())).rejects.toThrow(SUPER_CHAT_CLOSED)
  await expect(f.service.create(liveRequest({ tierId: 99 }))).rejects.toThrow(SUPER_CHAT_CLOSED)
  expect([f.service.list(), f.watchers.length, f.timers.size]).toEqual([[], 0, 0])
  // Made while open, closed by the time it fires: the payment's own prepare refuses, and the result says why. That
  // prepare refusing a closed room through the real payThroughRevenue is in revenue.test.ts.
  f.set({ scClosed: false })
  await f.service.create(liveRequest({ trigger: { kind: 'time', at: f.now() + HOUR, requireLive: false } }))
  f.set({ scClosed: true })
  await f.advance(HOUR + 10_000)
  expect(f.latest()[0]).toMatchObject({ phase: 'failed', message: `未发送：${SUPER_CHAT_CLOSED}` })
  expect(f.payments).toHaveLength(0)
})

test('a live push is rechecked over HTTP after the delay, then counts down and pays exactly once', async () => {
  const f = fixture()
  const created = await f.service.create(liveRequest())
  expect(created).toMatchObject({ phase: 'waiting', watch: 'connecting', totalGold: 30_000, anchorUid: 789 })
  expect(JSON.stringify(created)).not.toContain('amountText')
  f.watchers[0].status({ roomId: 456, state: 'connected' }); await settle()
  expect(f.latest()[0].watch).toBe('connected')
  f.set({ live: 1 })
  f.watchers[0].status({ roomId: 456, state: 'connected', liveStatus: 1 }); await settle()
  expect(f.latest()[0]).toMatchObject({ phase: 'checking', fireAt: f.now() + 5000 })
  expect(f.watchers[0].stopped).toBe(true)
  await f.advance(5000)
  expect(f.latest()[0]).toMatchObject({ phase: 'countdown', fireAt: f.now() + 10_000 })
  expect(f.payments).toHaveLength(0)
  await f.advance(9_999); expect(f.payments).toHaveLength(0)
  await f.advance(1)
  expect(f.payments).toEqual([{ roomId: 456, tierId: 30, tier, text: '开播快乐', uid: 123, anchorUid: 789, totalGold: 30_000, amountText: '30', requireLive: true }])
  expect(f.latest()[0]).toMatchObject({ phase: 'sent', orderId: 'o-1', message: '已派发' })
  await f.advance(10 * HOUR)
  expect(f.payments).toHaveLength(1)
  expect(f.timers.size).toBe(0)
})

test('a start that the recheck does not confirm goes back to waiting; polling is the fallback and backs off on errors', async () => {
  const f = fixture()
  await f.service.create(liveRequest())
  f.service.observe(456, 1) // e.g. a stale reminder snapshot; the room itself still reads offline
  await f.advance(5000)
  expect(f.latest()[0]).toMatchObject({ phase: 'waiting', message: '复核时未在直播，继续等待' })
  expect(f.watchers).toHaveLength(2)
  expect(f.watchers[1].stopped).toBe(false)
  const reads = f.roomReads.length
  f.set({ roomError: new Error('412') })
  await f.advance(15_000); await f.advance(30_000); await f.advance(60_000)
  const gaps = f.roomReads.slice(reads).map((at, i, all) => i ? at - all[i - 1] : 0).slice(1)
  expect(gaps).toEqual([30_000, 60_000])
  f.set({ roomError: undefined, live: 1 })
  await f.advance(120_000)
  expect(f.latest()[0].phase).toBe('checking')
  await f.advance(5000 + 10_000)
  expect(f.payments).toHaveLength(1)
})

test('cancelling stops everything; an order being submitted cannot be cancelled or reset away', async () => {
  const f = fixture()
  const { id } = await f.service.create(liveRequest())
  f.set({ live: 1 }); f.service.observe(456, 1); await f.advance(5000)
  expect(f.latest()[0].phase).toBe('countdown')
  f.service.cancel(id)
  await f.advance(HOUR)
  expect(f.payments).toHaveLength(0)
  expect(f.latest()[0]).toMatchObject({ phase: 'cancelled', message: '已手动取消，未发送' })
  expect(() => f.service.cancel(id)).toThrow('已结束')

  let release!: (receipt: RevenueReceipt) => void
  f.paying(() => new Promise(resolve => { release = resolve }))
  f.set({ live: 0 })
  const second = await f.service.create(liveRequest())
  f.set({ live: 1 }); f.service.observe(456, 1); await f.advance(15_000)
  expect(f.service.list()[0].phase).toBe('sending')
  expect(() => f.service.cancel(second.id)).toThrow('正在提交')
  f.service.reset()
  expect(f.service.list()[0].phase).toBe('sending')
  release({ state: 'unknown', message: '结果待核实', orderId: 'o-2' })
  await settle()
  expect(f.service.list()[0]).toMatchObject({ phase: 'unknown', orderId: 'o-2' })
  expect(f.payments).toHaveLength(1) // only the second reservation; the cancelled one never paid
})

test('timed reservations: on time they pay, missed timers expire, offline rooms fail when live is required', async () => {
  const f = fixture()
  await f.service.create(liveRequest({ trigger: { kind: 'time', at: f.now() + HOUR, requireLive: false } }))
  await f.advance(HOUR)
  expect(f.latest()[0].phase).toBe('countdown')
  await f.advance(10_000)
  expect(f.payments).toHaveLength(1)

  const late = fixture()
  await late.service.create(liveRequest({ trigger: { kind: 'time', at: late.now() + HOUR, requireLive: false } }))
  late.jump(HOUR + 6 * 60_000) // the machine slept past the time; the timer only fires now
  await late.advance(0)
  expect(late.latest()[0]).toMatchObject({ phase: 'expired' })
  expect(late.latest()[0].message).toContain('错过')
  expect(late.payments).toHaveLength(0)

  const offline = fixture()
  await offline.service.create(liveRequest({ trigger: { kind: 'time', at: offline.now() + HOUR, requireLive: true } }))
  await offline.advance(HOUR + 10_000)
  expect(offline.latest()[0]).toMatchObject({ phase: 'failed', message: '预定时间主播未在直播，未发送' })
  expect(offline.payments).toHaveLength(0)
})

test('login changes, failed payments and expiry never pay or retry', async () => {
  const f = fixture()
  await f.service.create(liveRequest())
  f.set({ live: 1 }); f.service.observe(456, 1); await f.advance(5000)
  f.set({ uid: 999 })
  await f.advance(10_000)
  expect(f.latest()).toEqual([])
  f.set({ uid: 123 })
  expect(f.service.list()[0]).toMatchObject({ phase: 'failed', message: '登录账号已变化，未发送' })
  expect(f.payments).toHaveLength(0)

  const failing = fixture()
  failing.paying(async () => ({ state: 'failed', message: '未发送：余额不足' }))
  await failing.service.create(liveRequest())
  failing.set({ live: 1 }); failing.service.observe(456, 1); await failing.advance(15_000)
  expect(failing.latest()[0]).toMatchObject({ phase: 'failed', message: '未发送：余额不足' })
  await failing.advance(10 * HOUR)
  expect(failing.payments).toHaveLength(1)

  const expiring = fixture()
  await expiring.service.create(liveRequest())
  await expiring.advance(6 * HOUR)
  expect(expiring.latest()[0]).toMatchObject({ phase: 'expired', message: '有效期内未检测到开播，未发送' })
  expect(expiring.watchers[0].stopped).toBe(true)
  expect(expiring.timers.size).toBe(0)

  const reset = fixture()
  await reset.service.create(liveRequest())
  reset.service.reset('界面已刷新，预约已取消')
  expect(reset.latest()[0]).toMatchObject({ phase: 'cancelled', message: '界面已刷新，预约已取消' })
  expect(reset.timers.size).toBe(0)
  expect(reset.service.dismiss(reset.latest()[0].id)).toEqual([])
})

test('live-only reservations recheck after the countdown and refuse offline or replay rooms', async () => {
  for (const kind of ['live', 'time'] as const) {
    for (const live of [0, 2]) {
      const f = fixture()
      if (kind === 'time') {
        f.set({ live: 1 })
        await f.service.create(liveRequest({ trigger: { kind, at: f.now() + 60000, requireLive: true } }))
        await f.advance(60000)
      } else {
        await f.service.create(liveRequest())
        f.set({ live: 1 }); f.service.observe(456, 1); await f.advance(5000)
      }
      expect(f.latest()[0].phase).toBe('countdown')
      f.set({ live }); await f.advance(10000)
      expect(f.latest()[0]).toMatchObject({ phase: 'failed', message: '未发送：付款前主播未在直播' })
      expect(f.payments).toHaveLength(0)
      expect(f.timers.size).toBe(0)
    }
  }
})

test('a failed last live-status read prevents payment without retry', async () => {
  const f = fixture()
  await f.service.create(liveRequest())
  f.set({ live: 1 }); f.service.observe(456, 1); await f.advance(5000)
  f.set({ roomError: Error('最后一次状态查询失败') }); await f.advance(10000)
  expect(f.latest()[0]).toMatchObject({ phase: 'failed', message: '未发送：最后一次状态查询失败' })
  await f.advance(3600_000)
  expect(f.payments).toHaveLength(0)
})

test('suspension during a visible countdown expires both live and timed reservations', async () => {
  for (const kind of ['live', 'time'] as const) {
    const f = fixture()
    if (kind === 'time') {
      await f.service.create(liveRequest({ trigger: { kind, at: f.now() + 60000, requireLive: false } }))
      await f.advance(60000)
    } else {
      await f.service.create(liveRequest())
      f.set({ live: 1 }); f.service.observe(456, 1); await f.advance(5000)
    }
    expect(f.latest()[0].phase).toBe('countdown')
    f.jump(6 * 60000); await f.advance(0)
    expect(f.latest()[0].phase).toBe('expired')
    expect(f.payments).toHaveLength(0)
    expect(f.timers.size).toBe(0)
  }
})

test('cancelling during the last status read prevents a late response from submitting', async () => {
  const f = fixture(), task = await f.service.create(liveRequest())
  f.set({ live: 1 }); f.service.observe(456, 1); await f.advance(5000)
  let release!: () => void
  f.holdRoom(new Promise<void>(resolve => { release = resolve }))
  await f.advance(10000)
  expect(f.latest()[0].phase).toBe('checking')
  f.service.cancel(task.id); release(); await settle()
  expect(f.latest()[0].phase).toBe('cancelled')
  expect(f.payments).toHaveLength(0)
  expect(f.timers.size).toBe(0)
})

test('cancellation, reset and suspension while preparing are guarded again at the POST boundary', async () => {
  for (const action of ['cancel', 'reset', 'suspend'] as const) {
    const f = fixture(), task = await f.service.create(liveRequest())
    f.set({ live: 1 }); f.service.observe(456, 1); await f.advance(5000)
    let release!: () => void
    f.preparing(new Promise<void>(resolve => { release = resolve }))
    await f.advance(10000)
    expect(f.latest()[0].phase).toBe('checking')
    if (action === 'cancel') f.service.cancel(task.id)
    else if (action === 'reset') f.service.reset()
    else f.jump(6 * 60000)
    release(); await settle()
    expect(f.latest()[0].phase).toBe(action === 'suspend' ? 'expired' : 'cancelled')
    expect(f.payments).toHaveLength(0)
    expect(f.timers.size).toBe(0)
  }
})

test('expiry while an order is in flight preserves every real receipt instead of reporting not sent', async () => {
  for (const [state, phase] of [['accepted', 'sent'], ['pending', 'pending'], ['unknown', 'unknown'], ['failed', 'failed']] as const) {
    const f = fixture()
    let release!: (receipt: RevenueReceipt) => void
    f.paying(() => new Promise(resolve => { release = resolve }))
    const task = await f.service.create(liveRequest({ trigger: { kind: 'live', delaySeconds: 0, pollSeconds: 15, validHours: 6 } }))
    // The last moment a countdown may start: it ends 20 seconds before the expiry, which then passes mid-order.
    f.jump(task.expiresAt - f.now() - 30000)
    f.set({ live: 1 }); f.service.observe(456, 1); await f.advance(0)
    expect(f.latest()[0].phase).toBe('countdown')
    await f.advance(10000)
    expect(f.payments).toHaveLength(1)
    expect(f.latest()[0].phase).toBe('sending')
    await f.advance(20000)
    expect(f.latest()[0].phase).toBe('sending')
    release({ state, message: '实际订单结果', orderId: 'last-second-order' }); await settle()
    expect(f.latest()[0]).toMatchObject({ phase, message: '实际订单结果', orderId: 'last-second-order' })
    await f.advance(3600_000)
    expect(f.payments).toHaveLength(1)
    expect(f.timers.size).toBe(0)
  }
})

test('expiry during preparation cancels the reservation before any POST', async () => {
  const f = fixture()
  let release!: () => void
  f.preparing(new Promise<void>(resolve => { release = resolve }))
  const task = await f.service.create(liveRequest({ trigger: { kind: 'live', delaySeconds: 0, pollSeconds: 15, validHours: 6 } }))
  f.jump(task.expiresAt - f.now() - 30000)
  f.set({ live: 1 }); f.service.observe(456, 1); await f.advance(0); await f.advance(10000)
  expect(f.latest()[0].phase).toBe('checking')
  await f.advance(20000)
  expect(f.latest()[0]).toMatchObject({ phase: 'expired', message: '预约已超过有效期，未发送' })
  release(); await settle()
  expect(f.payments).toHaveLength(0)
  expect(f.latest()[0].phase).toBe('expired')
})

test('a slow pre-countdown HTTP read cannot extend the original timed deadline', async () => {
  const f = fixture()
  await f.service.create(liveRequest({ trigger: { kind: 'time', at: f.now() + 60000, requireLive: false } }))
  let release!: () => void
  f.holdRoom(new Promise<void>(resolve => { release = resolve }))
  await f.advance(60000)
  expect(f.latest()[0].phase).toBe('checking')
  f.jump(6 * 60000); release(); await settle()
  expect(f.latest()[0].phase).toBe('expired')
  expect(f.payments).toHaveLength(0)
  expect(f.timers.size).toBe(0)
})

const titleTrigger = (patch: Partial<{ keywords: string[]; orLive: boolean; delaySeconds: number }> = {}) =>
  ({ kind: 'title' as const, delaySeconds: 0, pollSeconds: 15, validHours: 6, keywords: [] as string[], orLive: false, ...patch })
const danmakuRequest = (patch: Partial<ScReservationRequest> = {}): ScReservationRequest =>
  ({ action: 'danmaku', roomId: 456, text: '来了来了', trigger: { kind: 'live', delaySeconds: 0, pollSeconds: 15, validHours: 6 }, ...patch })

test('title triggers and danmaku requests are validated', () => {
  const now = 1_000_000
  expect(parseTitleKeywords(' 开播，测试、 开播  B ')).toEqual(['开播', '测试', 'B'])
  expect(titleMatches('今晚开播啦', '日常', ['开播'])).toBe(true)
  expect(titleMatches('日常', '日常', [])).toBe(false)
  expect(titleMatches('新标题', '日常', [])).toBe(true)
  expect(titleMatches('NEW Game', '日常', ['new game'])).toBe(true)
  expect(titleMatches('其他', '日常', ['开播'])).toBe(false)
  expect(normalizeScReservationRequest(liveRequest({ trigger: titleTrigger({ keywords: ['开播', ' 开播 ', ''] }) }), now).trigger)
    .toMatchObject({ kind: 'title', keywords: ['开播'] })
  expect(() => normalizeScReservationRequest(liveRequest({ trigger: titleTrigger({ keywords: ['a', 'b', 'c', 'd', 'e', 'f'] }) }), now)).toThrow('最多 5')
  expect(() => normalizeScReservationRequest(liveRequest({ trigger: titleTrigger({ keywords: ['长'.repeat(21)] }) }), now)).toThrow('20 字')
  // A danmaku needs no tier or amount, but has its own length cap.
  expect(normalizeScReservationRequest(danmakuRequest(), now)).toMatchObject({ action: 'danmaku', text: '来了来了' })
  expect(() => normalizeScReservationRequest(danmakuRequest({ text: '字'.repeat(101) }), now)).toThrow('100')
})

test('a title change fires an SC: push → HTTP recheck → countdown → pays once, without requiring live', async () => {
  const f = fixture()
  const created = await f.service.create(liveRequest({ trigger: titleTrigger({ keywords: ['开播'], delaySeconds: 3 }) }))
  expect(created).toMatchObject({ baselineTitle: '日常杂谈', phase: 'waiting' })
  // A change without the keyword does nothing.
  f.watchers[0].status({ roomId: 456, state: 'connected', title: '杂谈第二弹' }); await settle()
  expect(f.latest()[0].phase).toBe('waiting')
  f.set({ title: '马上开播！' })
  f.watchers[0].status({ roomId: 456, state: 'connected', title: '马上开播！' }); await settle()
  expect(f.latest()[0]).toMatchObject({ phase: 'checking', detectedBy: 'title', message: '已检测到新标题「马上开播！」' })
  await f.advance(3000)
  expect(f.latest()[0].phase).toBe('countdown')
  await f.advance(10_000)
  expect(f.payments).toHaveLength(1)
  expect(f.payments[0].requireLive).toBe(false)
  expect(f.latest()[0].phase).toBe('sent')
})

test('a title push the HTTP recheck does not confirm goes back to waiting; polling catches the change later', async () => {
  const f = fixture()
  await f.service.create(liveRequest({ trigger: titleTrigger() }))
  f.watchers[0].status({ roomId: 456, state: 'connected', title: '新标题' }); await settle() // HTTP still serves the old title
  await f.advance(0)
  expect(f.latest()[0]).toMatchObject({ phase: 'waiting', message: '复核时标题未变化或不含关键词，继续等待' })
  f.set({ title: '新标题' })
  await f.advance(15_000)
  expect(f.latest()[0].phase).toBe('countdown')
})

test('repeated contradictory pushes back off across socket restarts without blocking a new matching signal', async () => {
  for (const by of ['live', 'title']) {
    const f = fixture()
    await f.service.create(liveRequest({ trigger: titleTrigger({ orLive: true }) }))
    const signal = () => f.watchers.at(-1)!.status({ roomId: 456, state: 'connected',
      ...(by === 'live' ? { liveStatus: 1 } : { title: '过期标题' }) })
    signal()
    await f.advance(0)
    for (const delay of [15, 30, 60, 120, 120]) {
      const count = f.watchers.length
      await f.advance(delay * 1000 - 1)
      for (let duplicate = 0; duplicate < 5; duplicate++) { signal(); await f.advance(0) }
      expect(f.latest()[0].phase).toBe('waiting')
      expect(f.watchers.length).toBe(count)
      await f.advance(1)
      signal()
      await f.advance(0)
      expect(f.watchers.length).toBe(count + 1)
    }
    f.set({ title: '真正的新标题' })
    f.service.observe(456, by === 'live' ? 1 : 0, '真正的新标题')
    await f.advance(0)
    expect(f.latest()[0]).toMatchObject({ phase: 'countdown', detectedBy: 'title' })
    f.service.dispose()
  }
})

test('"开播时也触发": whichever comes first; a live start requires live at payment; refused while already live', async () => {
  const f = fixture()
  await f.service.create(liveRequest({ trigger: titleTrigger({ orLive: true }) }))
  f.set({ live: 1 })
  f.watchers[0].status({ roomId: 456, state: 'connected', liveStatus: 1 }); await settle()
  expect(f.latest()[0]).toMatchObject({ phase: 'checking', detectedBy: 'live' })
  await f.advance(10_000)
  expect(f.payments[0].requireLive).toBe(true)
  await expect(f.service.create(liveRequest({ trigger: titleTrigger({ orLive: true }) }))).rejects.toThrow('开播时也触发')
  // Only watching the title is still allowed while live.
  await expect(f.service.create(liveRequest({ trigger: titleTrigger() }))).resolves.toMatchObject({ phase: 'waiting' })
})

test('reserved danmaku: checked on creation, sent once when triggered, no countdown', async () => {
  const f = fixture()
  f.set({ canSend: false }); await expect(f.service.create(danmakuRequest())).rejects.toThrow('禁言'); f.set({ canSend: true })
  await expect(f.service.create(danmakuRequest({ text: '字'.repeat(21) }))).rejects.toThrow('太长')
  const created = await f.service.create(danmakuRequest())
  expect(created).toMatchObject({ action: 'danmaku', price: 0, totalGold: 0, anchorName: '测试主播' })
  f.set({ live: 1 })
  f.watchers[0].status({ roomId: 456, state: 'connected', liveStatus: 1 }); await settle()
  await f.advance(0)
  expect(f.danmaku).toEqual(['来了来了'])
  expect(f.payments).toHaveLength(0)
  expect(f.latest()[0]).toMatchObject({ phase: 'sent', message: '弹幕已发送' })
  await f.advance(HOUR)
  expect(f.danmaku).toHaveLength(1)
})

test('reserved danmaku waits out the send interval, never re-posts, and reports an unknown result honestly', async () => {
  const f = fixture()
  await f.service.create(danmakuRequest({ trigger: { kind: 'time', at: f.now() + 60_000, requireLive: false } }))
  f.set({ available: 1200 }) // someone just sent manually
  await f.advance(60_000)
  expect(f.danmaku).toHaveLength(0)
  f.set({ available: 0 })
  await f.advance(1250)
  expect(f.danmaku).toEqual(['来了来了'])
  // A transport failure after the POST left is "unknown", not "not sent", and is never retried.
  f.set({ available: 0 })
  f.sending(async (_text, beforePost) => { beforePost(); throw new Error('网络中断') })
  await f.service.create(danmakuRequest({ trigger: { kind: 'time', at: f.now() + 60_000, requireLive: false } }))
  await f.advance(62_000)
  expect(f.latest()[0]).toMatchObject({ phase: 'unknown', message: '发送结果不确定：网络中断' })
  expect(f.danmaku).toHaveLength(2)
  // A refusal before posting is "not sent".
  f.set({ available: 0 })
  f.sending(async () => { throw new Error('你已被禁言 [1003]') })
  await f.service.create(danmakuRequest({ trigger: { kind: 'time', at: f.now() + 60_000, requireLive: false } }))
  await f.advance(62_000)
  expect(f.latest()[0]).toMatchObject({ phase: 'failed', message: '未发送：你已被禁言 [1003]' })
})

test('reserved danmaku remain cancellable and expire while waiting for the room cooldown', async () => {
  for (const action of ['reset', 'cancel', 'expire', 'suspend'] as const) {
    const f = fixture(), task = await f.service.create(danmakuRequest())
    if (action === 'expire' || action === 'suspend') f.jump(task.expiresAt - f.now() - 1000)
    f.set({ available: 1500, live: 1 })
    f.service.observe(456, 1)
    await f.advance(100)
    expect(f.latest()[0].phase).toBe('checking')
    if (action === 'reset') f.service.reset('界面已刷新，预约已取消')
    if (action === 'cancel') f.service.cancel(task.id)
    if (action === 'suspend') f.jump(2000)
    await f.advance(2000)
    expect(f.latest()[0].phase).toBe(action === 'reset' || action === 'cancel' ? 'cancelled' : 'expired')
    expect(f.danmaku).toHaveLength(0)
    expect(f.timers.size).toBe(0)
  }
})

test('a timed danmaku rechecks cancellation and its deadline after signing, even before late timers run', async () => {
  for (const action of ['reset', 'cancel', 'expire', 'signing-error'] as const) {
    const f = fixture()
    const task = await f.service.create(danmakuRequest({ trigger: { kind: 'time', at: f.now() + 60_000, requireLive: false } }))
    let release!: () => void
    const signing = new Promise<void>(resolve => { release = resolve })
    f.sending(async (_text, beforePost) => {
      await signing
      if (action === 'signing-error') throw Error('签名失败')
      beforePost()
      return {}
    })
    await f.advance(60_000)
    expect(f.latest()[0].phase).toBe('checking')
    if (action === 'reset') f.service.reset()
    if (action === 'cancel') f.service.cancel(task.id)
    if (action === 'expire') f.jump(task.expiresAt - f.now())
    release(); await settle()
    expect(f.latest()[0].phase).toBe(action === 'signing-error' ? 'failed' : action === 'expire' ? 'expired' : 'cancelled')
    expect(f.danmaku).toHaveLength(0)
    expect(f.timers.size).toBe(0)
  }
})

test('a danmaku already posted keeps its result through reset and expiry, without posting again', async () => {
  const f = fixture(), task = await f.service.create(danmakuRequest())
  let release!: () => void
  const response = new Promise<void>(resolve => { release = resolve })
  f.sending(async (_text, beforePost) => { beforePost(); await response; return {} })
  f.set({ live: 1 }); f.service.observe(456, 1); await f.advance(0)
  expect(() => f.service.cancel(task.id)).toThrow('正在发送')
  f.service.reset()
  await f.advance(task.expiresAt - f.now())
  expect(f.latest()[0].phase).toBe('sending')
  release(); await settle()
  expect(f.latest()[0].phase).toBe('sent')
  expect(f.danmaku).toEqual(['来了来了'])
  expect(f.timers.size).toBe(0)
})

test('tasks share one background connection per room; limits are counted per kind', async () => {
  const f = fixture()
  const a = await f.service.create(danmakuRequest())
  await f.service.create(danmakuRequest({ text: '第二条', trigger: titleTrigger() }))
  await f.service.create(liveRequest())
  expect(f.watchers).toHaveLength(1)
  f.service.cancel(a.id)
  expect(f.watchers[0].stopped).toBe(false)
  // One push reaches every task of the room: the title task fires, the live one keeps waiting.
  f.set({ title: '新标题' })
  f.watchers[0].status({ roomId: 456, state: 'connected', title: '新标题' }); await settle()
  await f.advance(0)
  expect(f.danmaku).toEqual(['第二条'])
  expect(f.service.list().filter((i) => i.phase === 'waiting')).toHaveLength(1)
  f.service.reset()
  expect(f.watchers[0].stopped).toBe(true)
  for (let i = 0; i < 10; i++) await f.service.create(danmakuRequest())
  await expect(f.service.create(danmakuRequest())).rejects.toThrow('最多同时保留 10 个弹幕预约')
  await expect(f.service.create(liveRequest())).resolves.toMatchObject({ action: 'superchat' })
})

test('host danmaku triggers only from the confirmed UID and live connection; SC keeps countdown/cancellation, danmaku sends once', async () => {
  const f = fixture(), trigger = { kind: 'anchor' as const, delaySeconds: 0, pollSeconds: 15, validHours: 6 }
  const sc = await f.service.create(liveRequest({ trigger }))
  await f.advance(16000); expect(f.roomReads).toHaveLength(0)
  const event = { kind: 'danmaku' as const, id: 'host', roomId: 456, uid: 789, uname: '主播', text: '来了', ts: f.now() }
  f.service.observeEvent({ ...event, uid: 999 }); expect(f.service.list()[0].phase).toBe('waiting')
  f.service.observeEvent(event); f.service.observeEvent(event); await f.advance(0)
  expect(f.service.list()[0].phase).toBe('countdown'); expect(f.payments).toHaveLength(0)
  f.service.cancel(sc.id); await f.advance(10000); expect(f.payments).toHaveLength(0)
  await f.service.create(liveRequest({ action: 'danmaku', trigger }))
  f.service.observeEvent({ ...event, ts: f.now() }); await f.advance(0)
  expect(f.danmaku).toEqual(['开播快乐']); expect(f.payments).toHaveLength(0)
  await f.service.create(liveRequest({ trigger }))
  f.service.observeEvent({ ...event, ts: f.now() }); await f.advance(10000)
  expect(f.payments).toHaveLength(1); expect(f.payments[0].requireLive).toBe(false)
})

test('reservations in one room share one fallback polling clock', async () => {
  const f=fixture()
  await f.service.create(liveRequest()); await f.service.create(liveRequest({action:'danmaku'}))
  const initial=f.roomReads.length
  await f.advance(15000)
  expect(f.roomReads.length-initial).toBe(1)
  expect(f.watchers).toHaveLength(1)
  f.service.dispose()
})

test('the payment lock: no SC is reserved while it is on, and switching off ends reserved SCs but not danmaku', async () => {
  const f = fixture()
  f.set({ payments: false })
  await expect(f.service.create(liveRequest())).rejects.toThrow(PAYMENTS_LOCKED)
  // Reserved danmaku cost nothing and are not behind the lock.
  const danmaku = await f.service.create(danmakuRequest())
  f.set({ payments: true })
  const sc = await f.service.create(liveRequest())
  f.service.cancelPayments(999) // another account's switch touches nothing here
  expect(f.service.list().map(item => item.phase)).toEqual(['waiting', 'waiting'])
  f.set({ payments: false })
  f.service.cancelPayments(123)
  expect(f.service.list().find(item => item.id === sc.id)).toMatchObject({ phase: 'cancelled', message: PAYMENTS_LOCKED_RESERVATION })
  expect(f.service.list().find(item => item.id === danmaku.id)?.phase).toBe('waiting')
  f.set({ live: 1 }); f.service.observe(456, 1); await f.advance(HOUR)
  expect(f.payments).toHaveLength(0)
  expect(f.danmaku).toEqual(['来了来了'])
  f.service.dispose()
})

test('switching payments off while an SC reservation is being made refuses it', async () => {
  const f = fixture()
  let release!: () => void
  f.holdCatalog(new Promise(resolve => { release = resolve }))
  const making = f.service.create(liveRequest())
  await Promise.resolve()
  f.set({ payments: false })
  release()
  await expect(making).rejects.toThrow(PAYMENTS_LOCKED)
  expect(f.service.list()).toHaveLength(0)
})

test('SC creation binds the displayed payer, room, payee and tier, even when the price is unchanged', async () => {
  const f = fixture()
  await expect(f.service.create(liveRequest({ confirmation: undefined }))).rejects.toThrow('核对预约')
  await expect(f.service.create(liveRequest({ roomId: 457 }))).rejects.toThrow('房间')
  await expect(f.service.create(liveRequest({ confirmation: { ...confirmation(), uid: 999 } }))).rejects.toThrow('付款账号')
  await expect(f.service.create(liveRequest({ confirmation: { ...confirmation(), anchorUid: 999 } }))).rejects.toThrow('主播')
  for (const patch of [{ seconds: 120 }, { maxLength: 60 }, { level: 9 }, { price: 40 }]) {
    await expect(f.service.create(liveRequest({ confirmation: { ...confirmation(), tier: { ...tier, ...patch } } }))).rejects.toThrow('档位')
  }
  expect(f.service.list()).toEqual([])
  expect(f.watchers).toHaveLength(0)
})

test('a title must be known and match the displayed baseline, including title-or-live and a real empty title', async () => {
  const f = fixture()
  const request = liveRequest({ trigger: titleTrigger({ orLive: true }), confirmation: { ...confirmation(), baselineTitle: '' } })
  f.set({ title: '' })
  f.room.titleUnavailable = true
  await expect(f.service.create(request)).rejects.toThrow('未读到当前标题')
  await expect(f.service.create(danmakuRequest({ trigger: titleTrigger() }))).rejects.toThrow('未读到当前标题')
  f.room.titleUnavailable = false
  f.set({ title: '日常杂谈' })
  await expect(f.service.create(request)).rejects.toThrow('标题已变化')
  await expect(f.service.create({ ...request, confirmation: { ...confirmation(), baselineTitle: undefined } })).rejects.toThrow('未读到当前标题')
  await f.advance(60_000)
  expect(f.service.list()).toEqual([])
  f.set({ title: '' })
  await expect(f.service.create(request)).resolves.toMatchObject({ baselineTitle: '' })
  await f.advance(30_000)
  expect(f.latest()[0].phase).toBe('waiting')
  f.set({ title: '开播啦' })
  await f.advance(25_000)
  expect(f.payments).toHaveLength(1)
})

test('a title that reverts, stops matching or becomes unknown during countdown cannot be paid', async () => {
  for (const title of ['日常杂谈', '其他内容', undefined]) {
    const f = fixture()
    await f.service.create(liveRequest({ trigger: titleTrigger({ keywords: ['歌回'] }) }))
    f.set({ title: '今晚歌回' })
    f.service.observe(456, 0, '今晚歌回')
    await f.advance(0)
    expect(f.latest()[0].phase).toBe('countdown')
    f.room.titleUnavailable = title === undefined
    if (title) f.set({ title })
    await f.advance(10_000)
    expect(f.latest()[0].phase).toBe('failed')
    expect(f.payments).toHaveLength(0)
  }
})

test('the same confirmation cannot create a second task in flight, after success or after dismissal', async () => {
  const f = fixture(), request = liveRequest()
  let release!: () => void
  f.holdCatalog(new Promise(resolve => { release = resolve }))
  const first = f.service.create(request)
  await expect(f.service.create(request)).rejects.toThrow('重复预约')
  release()
  const created = await first
  await expect(f.service.create(request)).rejects.toThrow('重复预约')
  f.service.cancel(created.id)
  f.service.dismiss(created.id)
  await expect(f.service.create(request)).rejects.toThrow('重复预约')
  expect(f.service.list()).toEqual([])
})

test('revocation while creating an SC invalidates it even if re-enabled before the catalog returns', async () => {
  for (const action of ['revoke', 'revision', 'reload', 'exit']) {
    const f = fixture()
    let release!: () => void
    f.holdCatalog(new Promise(resolve => { release = resolve }))
    const creating = f.service.create(liveRequest())
    if (action === 'revoke') { f.set({ payments: false }); f.service.cancelPayments(123); f.set({ payments: true }) }
    if (action === 'revision') f.consentChanged()
    if (action === 'reload') f.service.reset()
    if (action === 'exit') { f.service.pause(); f.service.resume() }
    release()
    await expect(creating).rejects.toThrow()
    expect(f.service.list()).toEqual([])
  }
})

test('an old or previously held host message cannot trigger, and sleep during detection or recheck expires it', async () => {
  for (const stage of ['delay', 'recheck']) {
    const f = fixture()
    f.jump(500)
    await f.service.create(liveRequest({ trigger: { kind: 'anchor', delaySeconds: 10, pollSeconds: 15, validHours: 6 } }))
    const event = { kind: 'danmaku' as const, id: 'host', roomId: 456, uid: 789, uname: '主播', text: '来了', ts: f.now() }
    f.service.observeEvent({ ...event, ts: f.now() - 122 })
    f.service.observeEvent({ ...event, recent: true })
    f.service.observeEvent(event, f.now() - 1)
    expect(f.service.list()[0].phase).toBe('waiting')
    f.service.observeEvent(event)
    let release!: () => void
    f.holdRoom(new Promise(resolve => { release = resolve }))
    if (stage === 'recheck') await f.advance(10_000)
    f.jump(2 * HOUR)
    release()
    await f.advance(15_000)
    expect(f.latest()[0].phase).toBe('expired')
    expect(f.payments).toHaveLength(0)
    expect(f.published.some(list => list.some(task => task.phase === 'countdown'))).toBe(false)
  }
})

test('a failed host-message check ignores a replay of the same event when the watcher reattaches', async () => {
  const f = fixture()
  await f.service.create(liveRequest({ trigger: { kind: 'anchor', delaySeconds: 0, pollSeconds: 15, validHours: 6 } }))
  const event = { kind: 'danmaku' as const, id: 'host-1', roomId: 456, uid: 789, uname: '主播', text: '来了', ts: f.now() }
  f.set({ roomError: new Error('网络中断') })
  f.service.observeEvent(event)
  await f.advance(0)
  f.set({ roomError: undefined })
  f.service.observeEvent(event)
  await f.advance(0)
  expect(f.latest()[0].phase).toBe('waiting')
  f.service.observeEvent({ ...event, id: 'host-2' })
  await f.advance(0)
  expect(f.latest()[0].phase).toBe('countdown')
})

test('visibility, consent and exit are checked at the last possible moment, before the POST', async () => {
  for (const action of ['hidden', 'lost', 'lock', 'revision', 'exit']) {
    const f = fixture()
    await f.service.create(liveRequest())
    let release!: () => void
    f.preparing(new Promise(resolve => { release = resolve }))
    f.set({ live: 1 }); f.service.observe(456, 1)
    if (action === 'hidden') f.visible(false)
    await f.advance(15_000)
    if (action === 'lost') f.visible(false)
    if (action === 'lock') f.service.cancelPayments(123)
    if (action === 'revision') f.consentChanged()
    if (action === 'exit') f.service.pause()
    release()
    await f.advance(60_000)
    expect(f.payments).toHaveLength(0)
    if (action === 'hidden' || action === 'lost' || action === 'exit') {
      // Never seen, out of sight at the POST boundary, or asking whether to quit there: nothing is sent and the
      // countdown waits to be seen again.
      expect(f.latest()[0]).toMatchObject({ phase: 'countdown', fireAt: undefined, countdownAt: undefined })
      expect(f.latest()[0].message).toBe(action === 'lost' ? '倒计时中断，回到应用后重新计时' : action === 'exit' ? '等待退出确认' : undefined)
      if (action === 'exit') {
        // Still asking: seen or not, it does not start.
        f.service.countdownSeen()
        expect(f.latest()[0].countdownAt).toBeUndefined()
        f.service.resume()
      } else { f.visible(true); f.service.countdownSeen() }
      await f.advance(9_999); expect(f.payments).toHaveLength(0)
      await f.advance(1); expect(f.payments).toHaveLength(1)
    } else expect(['failed', 'cancelled']).toContain(f.latest()[0].phase)
  }
})

test('the countdown runs only while seen: it starts when seen, starts over after going out of sight, and ends unpaid if never seen', async () => {
  const f = fixture()
  f.visible(false)
  await f.service.create(liveRequest())
  f.set({ live: 1 }); f.service.observe(456, 1); await f.advance(5000)
  expect(f.latest()[0]).toMatchObject({ phase: 'countdown', fireAt: undefined })
  // Minimized while it waited: still nothing, however long (within the deadline).
  await f.advance(60_000); f.service.countdownSeen()
  expect(f.payments).toHaveLength(0)
  f.visible(true); f.service.countdownSeen()
  expect(f.latest()[0]).toMatchObject({ phase: 'countdown', fireAt: f.now() + 10_000, countdownAt: f.now() + 10_000 })
  await f.advance(4000)
  f.visible(false); f.service.countdownSeen()
  expect(f.latest()[0]).toMatchObject({ phase: 'countdown', fireAt: undefined, message: '倒计时中断，回到应用后重新计时' })
  await f.advance(20_000); expect(f.payments).toHaveLength(0)
  // Back in front: a full 10 seconds again, then paid once.
  f.visible(true); f.service.countdownSeen()
  await f.advance(9_999); expect(f.payments).toHaveLength(0)
  await f.advance(1); expect(f.payments).toHaveLength(1)
  await f.advance(HOUR); expect(f.payments).toHaveLength(1)
  expect(f.timers.size).toBe(0)

  // Never seen: the reservation ends unpaid once a full countdown, plus the reads before the POST, could no longer end
  // before the deadline (5 minutes after the trigger).
  const lastStart = 5 * 60_000 - 10_000 - 20_000
  for (const kind of ['live', 'time'] as const) {
    const g = fixture()
    g.visible(false)
    if (kind === 'time') {
      await g.service.create(liveRequest({ trigger: { kind, at: g.now() + 60_000, requireLive: false } }))
      await g.advance(60_000)
    } else {
      await g.service.create(liveRequest())
      g.set({ live: 1 }); g.service.observe(456, 1); await g.advance(5000)
    }
    await g.advance(lastStart - 1)
    expect(g.latest()[0]).toMatchObject({ phase: 'countdown', fireAt: undefined })
    await g.advance(1)
    expect(g.latest()[0]).toMatchObject({ phase: 'expired', message: '期限内未看到完整倒计时，未发送' })
    expect(g.payments).toHaveLength(0)
    expect(g.timers.size).toBe(0)
  }
})

test('background notices say whether the countdown runs by itself, and stay quiet for the user\'s cancel and for quitting', async () => {
  const f = fixture()
  await f.service.create(liveRequest())
  const item = f.latest()[0]
  expect(countdownNotice(item, true).body).toBe('测试主播 · ¥30，约 10 秒后付款；点击回到应用可取消')
  expect(countdownNotice(item, false).body).toBe('测试主播 · ¥30，回到应用后倒计时 10 秒再付款，可取消')
  f.service.cancel(item.id)
  expect(reservationResultNotice(f.latest()[0])).toBeUndefined()
  await f.service.create(liveRequest())
  f.service.reset()
  expect(reservationResultNotice(f.latest()[0])).toEqual({ title: '预约 SC 已取消', body: '测试主播 · ¥30：登录状态已变化，预约已取消' })
  await f.service.create(liveRequest())
  f.service.dispose()
  expect(f.latest()[0].message).toBe('应用已退出，预约已取消')
  expect(reservationResultNotice(f.latest()[0])).toBeUndefined()
})

test('a countdown seen at the last moment it may start still leaves time to pay', async () => {
  const f = fixture()
  f.visible(false)
  await f.service.create(liveRequest())
  f.set({ live: 1 }); f.service.observe(456, 1); await f.advance(5000)
  // 20 seconds of reads after the countdown: the room read and the payment's own prepare take this long.
  let release!: () => void
  f.holdRoom(new Promise(resolve => { release = resolve }))
  await f.advance(5 * 60_000 - 10_000 - 20_000 - 1)
  expect(f.latest()[0]).toMatchObject({ phase: 'countdown', fireAt: undefined })
  f.visible(true); f.service.countdownSeen()
  expect(f.latest()[0].countdownAt).toBe(f.now() + 10_000)
  await f.advance(10_000)
  await f.advance(20_000)
  release(); await settle()
  expect(f.payments).toHaveLength(1)
  expect(f.latest()[0].phase).toBe('sent')
})

test('simultaneous reservations serialize, remain cancellable in the queue, and re-read the room', async () => {
  for (const action of ['pay', 'cancel', 'offline', 'expired', 'locked']) {
    const f = fixture()
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    f.paying(async () => { await gate; return { state: 'accepted', message: '已受理' } })
    const first = await f.service.create(liveRequest())
    const second = await f.service.create(liveRequest({ text: '第二笔' }))
    f.set({ live: 1 }); f.service.observe(456, 1)
    await f.advance(15_000)
    expect(f.service.submittedCount()).toBe(1)
    expect(f.payments).toHaveLength(1)
    expect(f.service.list().find(task => task.id === second.id)?.message).toContain('等待')
    if (action === 'cancel') f.service.cancel(second.id)
    if (action === 'offline') f.set({ live: 0 })
    if (action === 'expired') await f.advance(30_000)
    if (action === 'locked') f.service.cancelPayments(123)
    release()
    await settle()
    await f.advance(1000)
    expect(f.service.submittedCount()).toBe(0)
    expect(f.service.list().find(task => task.id === first.id)?.phase).toBe('sent')
    expect(f.payments).toHaveLength(action === 'pay' ? 2 : 1)
    expect(f.service.list().find(task => task.id === second.id)?.phase).toBe(
      action === 'pay' ? 'sent' : action === 'offline' ? 'failed' : action === 'expired' ? 'expired' : 'cancelled')
  }
})

test('pausing for exit and manual payment contention block new orders and preserve deadlines', async () => {
  for (const action of ['exit', 'late', 'busy']) {
    const f = fixture()
    await f.service.create(liveRequest())
    f.set({ live: 1 }); f.service.observe(456, 1)
    await f.advance(5000)
    if (action === 'busy') f.busy(true)
    else f.service.pause()
    await f.advance(12_000)
    expect(f.payments).toHaveLength(0)
    if (action === 'late') f.jump(2 * HOUR)
    f.busy(false)
    f.service.resume()
    await f.advance(1000)
    expect(f.payments).toHaveLength(action === 'busy' ? 1 : 0)
    if (action !== 'exit') continue
    // The exit question stopped the countdown at its end; answered "取消", it starts over in full.
    expect(f.latest()[0]).toMatchObject({ phase: 'countdown', fireAt: f.now() + 9000 })
    await f.advance(8_999); expect(f.payments).toHaveLength(0)
    await f.advance(1); expect(f.payments).toHaveLength(1)
  }
})

test('another account cannot list, cancel or dismiss previous reservations', async () => {
  const f = fixture(), task = await f.service.create(liveRequest())
  f.set({ uid: 999 })
  expect(f.service.list()).toEqual([])
  expect(() => f.service.cancel(task.id)).toThrow('已结束')
  f.service.reset()
  expect(f.latest()).toEqual([])
  expect(f.service.dismiss(task.id)).toEqual([])
  f.set({ uid: 123 })
  expect(f.service.list()[0]).toMatchObject({ id: task.id, phase: 'cancelled' })
})

test('a manual payment during preparation discards its quote; new quotes still require the confirmed room and tier', async () => {
  for (const action of ['available', 'tier', 'room', 'payee', 'uid', 'amount']) {
    const quote: RevenueQuote = { id: 'first', tier, room: { roomId: 456, anchorUid: 789, shortId: 0, liveStatus: 1, title: '测试', anchorName: '主播' },
      uid: 123, text: '开播快乐', source: 'superchat', description: 'SC', totalGold: 30_000, unitGold: 30_000, quantity: 1,
      requiresAmountInput: true, sessionSpentGold: 0, unsettledGold: 0, wallet: { gold: 100_000 }, expiresAt: 2_000_000 }
    let reads = 0, submits = 0
    const discarded: string[] = []
    const f = fixture(payThroughRevenue({
      isAnyPaying: () => reads === 1,
      prepare: async () => ++reads === 1 ? quote : { ...quote, id: 'second' },
      cancel: id => { discarded.push(id) },
      confirm: async (id, _amount, beforeSubmit) => {
        const fresh = { ...quote, id, room: { ...quote.room } }
        if (action === 'tier') fresh.tier = { ...tier, seconds: 30 }
        if (action === 'room') fresh.room.roomId++
        if (action === 'payee') fresh.room.anchorUid++
        if (action === 'uid') fresh.uid++
        if (action === 'amount') fresh.totalGold++
        beforeSubmit!(fresh)
        submits++
        return { state: 'accepted', message: '已受理' }
      },
    }))
    await f.service.create(liveRequest())
    f.set({ live: 1 }); f.service.observe(456, 1)
    await f.advance(16_000)
    expect(discarded).toEqual(['first'])
    expect(reads).toBe(2)
    expect(submits).toBe(action === 'available' ? 1 : 0)
    expect(f.latest()[0].phase).toBe(action === 'available' ? 'sent' : 'failed')
  }
})

// The real RevenueService refuses while the exit question is open (app-lifecycle.ts pauses both); the stand-in pay above cannot.
test('the exit question opened during the payment\'s own reads sends it back to waiting; 取消 counts a full countdown again', async () => {
  for (const [during, answer] of [['quote', 'stay'], ['confirm', 'stay'], ['quote', 'quit'], ['confirm', 'quit']] as const) {
    let clock = () => 0, walletHold: Promise<void> | undefined, postHold: Promise<void> | undefined
    const posts: Record<string, string | number>[] = []
    const room = { roomId: 456, shortId: 0, anchorUid: 789, anchorName: '测试主播', title: '日常杂谈', liveStatus: 1 } as RoomInfo
    const revenue = new RevenueService({
      room: async () => ({ ...room }), wallet: async () => { await walletHold; return { gold: 100_000 } },
      gifts: async () => ({ gifts: [], tabs: [] }), bag: async () => [], tiers: async () => [{ ...tier }],
      post: async (_room, _path, form, beforeSend) => { await postHold; beforeSend(); posts.push(form); return { code: 0, message: 'OK', data: { status: 5, order_id: 'o-1' } } },
    }, async () => ({ uid: 123, csrf: 'csrf' }), () => clock(), undefined, () => true)
    const f = fixture(payThroughRevenue(revenue))
    clock = f.now
    const lifecycle = { pause: () => { f.service.pause(); revenue.pause() }, resume: () => { revenue.resume(); f.service.resume() } }
    await f.service.create(liveRequest())
    let release!: () => void
    const held = new Promise<void>(resolve => { release = resolve })
    if (during === 'quote') walletHold = held
    else postHold = held
    f.set({ live: 1 }); f.service.observe(456, 1)
    await f.advance(15_000)
    expect(f.latest()[0].phase).toBe('checking')
    lifecycle.pause()
    walletHold = postHold = undefined
    release(); await f.advance(0)
    expect(posts).toHaveLength(0)
    expect(f.latest()[0]).toMatchObject({ phase: 'countdown', message: '等待退出确认', fireAt: undefined, countdownAt: undefined })
    // Still asking: seen or not, it does not start.
    f.service.countdownSeen(); await f.advance(30_000)
    expect([posts.length, f.latest()[0].countdownAt]).toEqual([0, undefined])
    if (answer === 'quit') {
      f.service.dispose(); await f.advance(HOUR)
      expect(posts).toHaveLength(0)
      expect(f.latest()[0]).toMatchObject({ phase: 'cancelled', message: '应用已退出，预约已取消' })
      continue
    }
    lifecycle.resume()
    expect(f.latest()[0]).toMatchObject({ phase: 'countdown', countdownAt: f.now() + 10_000 })
    await f.advance(9_999); expect(posts).toHaveLength(0)
    await f.advance(1); expect(posts).toHaveLength(1)
    expect(f.latest()[0].phase).toBe('sent')
    await f.advance(HOUR); expect(posts).toHaveLength(1)
  }
})

// Opened and answered 取消 before anything comes back, the question leaves no other trace: paused is false again by the
// time the read returns and RevenueService no longer refuses. The countdown must still be counted again in full.
test('an exit question opened and answered 取消 within one wait before the POST still counts a full countdown again', async () => {
  for (const during of ['countdown', 'queued', 'room', 'quote', 'confirm'] as const) {
    let clock = () => 0, walletHold: Promise<void> | undefined, postHold: Promise<void> | undefined
    const posts: Record<string, string | number>[] = [], entries: string[] = []
    const room = { roomId: 456, shortId: 0, anchorUid: 789, anchorName: '测试主播', title: '日常杂谈', liveStatus: 1 } as RoomInfo
    const revenue = new RevenueService({
      room: async () => ({ ...room }), wallet: async () => { await walletHold; return { gold: 100_000 } },
      gifts: async () => ({ gifts: [], tabs: [] }), bag: async () => [], tiers: async () => [{ ...tier }],
      post: async (_room, _path, form, beforeSend) => { await postHold; beforeSend(); posts.push(form); return { code: 0, message: 'OK', data: { status: 5, order_id: 'o-1' } } },
    }, async () => ({ uid: 123, csrf: 'csrf' }), () => clock(),
    // The ledger entry is written right before the POST: one entry per order that left, none for one stopped here.
    { begin: () => { entries.push(`e${entries.length + 1}`); return entries.at(-1) }, settle: () => {}, balance: () => {}, month: () => undefined }, () => true)
    const f = fixture(payThroughRevenue(revenue))
    clock = f.now
    await f.service.create(liveRequest())
    f.set({ live: 1 }); f.service.observe(456, 1)
    await f.advance(5_000)
    expect(f.latest()[0]).toMatchObject({ phase: 'countdown', countdownAt: f.now() + 10_000 })
    let release = () => {}
    const held = new Promise<void>(resolve => { release = resolve })
    if (during === 'room') f.holdRoom(held)
    if (during === 'quote') walletHold = held
    if (during === 'confirm') postHold = held
    if (during === 'queued') f.busy(true)
    await f.advance(during === 'countdown' ? 3_000 : 10_000)
    expect(f.latest()[0].phase).toBe(during === 'countdown' ? 'countdown' : 'checking')
    f.service.pause(); revenue.pause()
    if (during === 'countdown') expect(f.latest()[0]).toMatchObject({ phase: 'countdown', message: '等待退出确认', countdownAt: undefined })
    revenue.resume(); f.service.resume()
    f.holdRoom(undefined); walletHold = postHold = undefined; f.busy(false)
    release(); await f.advance(during === 'queued' ? 250 : 0)
    expect([posts.length, entries.length]).toEqual([0, 0])
    expect(f.latest()[0]).toMatchObject({ phase: 'countdown' })
    // The next visibility report: a full 10 seconds from here, then paid once and recorded once.
    f.service.countdownSeen()
    expect(f.latest()[0].countdownAt).toBe(f.now() + 10_000)
    await f.advance(9_999); expect(posts).toHaveLength(0)
    await f.advance(1)
    expect([posts.length, entries.length, f.latest()[0].phase]).toEqual([1, 1, 'sent'])
    await f.advance(HOUR); expect(posts).toHaveLength(1)
  }
})

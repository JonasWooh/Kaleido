import { expect, spyOn, test } from 'bun:test'
import { parseCommand } from '../src/main/bili/parse'
import { giftPaidGold } from '../src/main/bili/gifts'
import { getRoomLotteries, parseAnchorLottery, parseLotteryCommand, parseLotteryInfo, parseRedPocket } from '../src/main/bili/lottery'
import { BiliApiError, initHttp } from '../src/main/bili/http'
import { invalidateWbiKey } from '../src/main/bili/wbi'
import type { CookieJar } from '../src/main/bili/cookies'
import { LotteryService } from '../src/main/lottery'
import { SessionRankService } from '../src/main/session-rank'
import { parseRank } from '../src/main/bili/community'
import { foldRepeated } from '../src/renderer/src/foldRepeated'
import { ageLines, enqueue, giftPriceTier, MAX_TICKER_LINES, MAX_TICKER_WAITING, mergeIntoLines, nextAgeAt, pushLine, TICKER_FADE_MS, tickerLine } from '../src/renderer/src/giftTickerLines'
import { normalizeDisplay, highlightMatcher, highlightParts } from '../src/renderer/src/displayPreferences'
import { formatCountdown } from '../src/shared/lottery'
import type { ChatEvent, GiftEvent } from '../src/shared/types'

// A minimal protobuf writer, so these fixtures are synthetic rather than captured from real viewers.
const varint = (value: number): number[] => { const out = []; while (value > 127) { out.push((value % 128) | 128); value = Math.floor(value / 128) } out.push(value); return out }
const num = (field: number, value: number): number[] => [...varint(field << 3), ...varint(value)]
const bytes = (field: number, value: number[]): number[] => [...varint((field << 3) | 2), ...varint(value.length), ...value]
const str = (field: number, value: string): number[] => bytes(field, [...Buffer.from(value)])
const encode = (value: number[]): string => Buffer.from(value).toString('base64')
const giftItem = (extra: number[] = []) => [...num(1, 31036), ...str(2, '小花花'), ...num(3, 2), ...num(7, 200), ...str(8, 'gold'), ...str(9, 'tid-1'), ...num(10, 1700000000), ...str(12, 'combo-1'), ...str(18, '投喂'), ...extra]
const broadcast = (items: number[][], extra: number[] = []) => encode([...num(1, 77), ...str(2, '观众甲'), ...str(3, 'https://i0.hdslb.com/face.jpg'), ...num(5, 3), ...extra, ...items.flatMap(item => bytes(10, item))])

test('SEND_GIFT_V2 is decoded into gift events using the live page field numbers', () => {
  const { events } = parseCommand(1, { cmd: 'SEND_GIFT_V2', data: { pb: broadcast([giftItem(bytes(35, str(2, '//i0.hdslb.com/gift.webp')))]) } })
  expect(events).toHaveLength(1)
  const gift = events![0] as GiftEvent
  expect(gift).toMatchObject({ kind: 'gift', id: 'gift-tid-1', tid: 'tid-1', roomId: 1, uid: 77, uname: '观众甲', giftName: '小花花', giftId: 31036, num: 2, coinType: 'gold', totalCoin: 200, paidGold: 200, comboId: 'combo-1', action: '投喂', guardLevel: 3, giftImage: 'https://i0.hdslb.com/gift.webp' })
  expect(gift.ts).toBe(1700000000000)
})

test('a V2 broadcast may list several gifts, and damaged payloads produce nothing', () => {
  const second = [...num(1, 2), ...str(2, '辣条'), ...num(3, 1), ...str(8, 'silver'), ...str(9, 'tid-2')]
  expect(parseCommand(1, { cmd: 'SEND_GIFT_V2', data: { pb: broadcast([giftItem(), second]) } }).events?.map(e => (e as GiftEvent).giftName)).toEqual(['小花花', '辣条'])
  for (const pb of [undefined, '', '不是base64', 'AAAA', 42]) expect(parseCommand(1, { cmd: 'SEND_GIFT_V2', data: { pb } }).events ?? []).toEqual([])
})

test('hidden senders lose their uid, and the identity falls back to the nested user info', () => {
  const info = (mystery: boolean) => bytes(15, [...num(1, 88), ...bytes(2, [...str(1, '内层昵称'), ...(mystery ? num(4, 1) : [])])])
  const plain = encode([...info(false), ...bytes(10, giftItem())])
  expect(parseCommand(1, { cmd: 'SEND_GIFT_V2', data: { pb: plain } }).events![0]).toMatchObject({ uid: 88, uname: '内层昵称' })
  const hidden = encode([...info(true), ...num(1, 88), ...bytes(10, giftItem())])
  expect(parseCommand(1, { cmd: 'SEND_GIFT_V2', data: { pb: hidden } }).events![0]).toMatchObject({ uid: 0 })
})

test('only money actually paid counts: free and backpack gifts are excluded, blind boxes count at the box price', () => {
  expect(giftPaidGold({ coinType: 'silver', bag: false, totalCoin: 100, num: 1 })).toBe(0)
  expect(giftPaidGold({ coinType: 'gold', bag: true, totalCoin: 100, num: 1 })).toBe(0)
  expect(giftPaidGold({ coinType: 'gold', bag: false, totalCoin: 500, num: 5 })).toBe(500)
  expect(giftPaidGold({ coinType: 'gold', bag: false, totalCoin: 100000, num: 2, blindPrice: 1000 })).toBe(2000)
  const bag = parseCommand(1, { cmd: 'SEND_GIFT_V2', data: { pb: broadcast([giftItem(bytes(31, num(1, 1)))]) } }).events![0] as GiftEvent
  expect(bag).toMatchObject({ bag: true, paidGold: 0 })
  const blind = parseCommand(1, { cmd: 'SEND_GIFT_V2', data: { pb: broadcast([giftItem()], bytes(9, num(6, 500))) } }).events![0] as GiftEvent
  expect(blind.paidGold).toBe(1000)
})

test('the old SEND_GIFT format keeps working and shares the id used for de-duplication', () => {
  const { event } = parseCommand(1, { cmd: 'SEND_GIFT', data: { tid: 'tid-1', uid: 5, uname: '乙', giftName: '花', num: 1, coin_type: 'gold', total_coin: 100 } })
  expect(event).toMatchObject({ id: 'gift-tid-1', tid: 'tid-1', paidGold: 100 })
  expect(parseCommand(1, { cmd: 'SEND_GIFT', data: { uid: 5, uname: '乙', giftName: '花', num: 1, coin_type: 'gold', total_coin: 100, bag_gift: { show_price: 1 } } }).event).toMatchObject({ bag: true, paidGold: 0 })
})

const gift = (id: string, comboId?: string, extra: Partial<GiftEvent> = {}): GiftEvent => ({ kind: 'gift', id, roomId: 1, ts: 0, uid: 1, uname: '甲', action: '投喂', giftName: '花', giftId: 1, num: 1, coinType: 'gold', totalCoin: 100, ...(comboId ? { comboId } : {}), ...extra })

test('gift colors follow unit value and remain stable through queued and visible combos', () => {
  for (const [unitGold, tier] of [[1, 'cyan'], [9_999, 'cyan'], [10_000, 'purple'], [99_999, 'purple'], [100_000, 'gold'], [999_999, 'gold'], [1_000_000, 'rose']] as const) {
    expect(giftPriceTier(gift('g', undefined, { totalCoin: unitGold * 10, num: 10 }))).toBe(tier)
  }
  const cheap = gift('a', 'same', { num: 1_000, totalCoin: 100_000 })
  const line = tickerLine(cheap, 0, 5)
  expect(line.priceTier).toBe('cyan')
  expect(mergeIntoLines([line], cheap, 1000, 5)[0]).toMatchObject({ num: 2_000, priceTier: 'cyan', expiresAt: 6000 })
  expect(enqueue([line], tickerLine(cheap, 1000, 5))[0]).toMatchObject({ num: 2_000, priceTier: 'cyan' })
  expect(giftPriceTier(gift('bag', undefined, { bag: true, paidGold: 0, totalCoin: 100_000 }))).toBe('gold')
  expect(giftPriceTier(gift('free', undefined, { coinType: 'silver', totalCoin: 1_000_000 }))).toBe('neutral')
  for (const totalCoin of [0, -1, NaN, Infinity]) expect(giftPriceTier(gift('bad', undefined, { totalCoin }))).toBe('neutral')
  for (const num of [0, -1, NaN, Infinity]) expect(giftPriceTier(gift('bad', undefined, { num }))).toBe('neutral')
})

test('ticker lines merge combos, cap what can be visible and fade on their own timer', () => {
  const first = tickerLine(gift('a', 'c1'), 0, 5)
  expect(first.expiresAt).toBe(5000)
  const merged = mergeIntoLines([first], gift('b', 'c1', { num: 2 }), 1000, 5)
  expect(merged[0]).toMatchObject({ key: 'a', num: 3, expiresAt: 6000 })
  const other = gift('c', 'c2')
  expect(mergeIntoLines(merged, other, 1000, 5)).toBe(merged)
  let lines: ReturnType<typeof pushLine> = []
  for (let i = 0; i < 5; i++) lines = pushLine(lines, tickerLine(gift(`g${i}`, `combo${i}`), i, 5))
  expect(lines.map(line => line.key)).toEqual(['g4', 'g3', 'g2'])
  expect(lines).toHaveLength(MAX_TICKER_LINES)
  // Nothing stays forever: a line fades at its time, then goes.
  const one = [tickerLine(gift('x', 'cx'), 0, 5)]
  expect(ageLines(one, 4999)).toBe(one)
  const fading = ageLines(one, 5000)
  expect(fading[0].leaving).toBe(true)
  expect(nextAgeAt(fading)).toBe(5000 + TICKER_FADE_MS)
  expect(ageLines(fading, 5000 + TICKER_FADE_MS)).toEqual([])
  expect(nextAgeAt([])).toBeUndefined()
})

test('a burst stays bounded: repeats add up while waiting and the newest gifts win', () => {
  let waiting = enqueue([], tickerLine(gift('a', 'same'), 0, 5))
  waiting = enqueue(waiting, tickerLine(gift('b', 'same', { num: 4 }), 0, 5))
  expect(waiting).toHaveLength(1)
  expect(waiting[0].num).toBe(5)
  for (let i = 0; i < 10; i++) waiting = enqueue(waiting, tickerLine(gift(`n${i}`, `c${i}`), 0, 5))
  expect(waiting).toHaveLength(MAX_TICKER_WAITING)
  expect(waiting.at(-1)!.key).toBe('n9')
})

const chat = (i: number, uid: number, text = '相同'): ChatEvent => ({ kind: 'danmaku', id: `d${i}`, roomId: 1, ts: i * 1000, uid, uname: `u${uid}`, text, guardLevel: 0, isAdmin: false })

test('the account\'s own danmaku are never merged, while others around them still are', () => {
  const prefs = normalizeDisplay({ mergeRepeated: true, mergeWindowSeconds: 30, mergeMinCount: 2, mergeMaxGap: 5 })
  const mine = [chat(0, 123), chat(1, 123), chat(2, 123)]
  expect(foldRepeated(mine, prefs, 123).map(row => row.count)).toEqual([1, 1, 1])
  expect(foldRepeated(mine, prefs, 0).map(row => row.count)).toEqual([3])
  const mixed = [chat(0, 5), chat(1, 123), chat(2, 6)]
  const rows = foldRepeated(mixed, prefs, 123)
  expect(rows.map(row => [row.event.id, row.count])).toEqual([['d0', 2], ['d1', 1]])
})

test('highlight rules mark words literally and match listed users', () => {
  const prefs = normalizeDisplay({ highlightKeywords: ['Hello', '主播', 'a.b'], highlightUsers: [{ uid: 9, name: '' }] })
  const matcher = highlightMatcher(prefs)
  expect(matcher.event(chat(0, 1, 'say HELLO'))).toBe(true)
  expect(matcher.event(chat(0, 1, '无关'))).toBe(false)
  expect(matcher.event(chat(0, 9, '无关'))).toBe(true)
  expect(matcher.event(gift('g'))).toBe(false)
  expect(highlightParts('say HELLO 主播', prefs.highlightKeywords)).toEqual([{ text: 'say ', hit: false }, { text: 'HELLO', hit: true }, { text: ' ', hit: false }, { text: '主播', hit: true }])
  // Not a regular expression.
  expect(highlightParts('axb', prefs.highlightKeywords)).toEqual([{ text: 'axb', hit: false }])
  expect(highlightParts('abc', [])).toEqual([{ text: 'abc', hit: false }])
})

test('display defaults: the gift hint is on, popups are opt-in, and seconds stay in range', () => {
  const defaults = normalizeDisplay({})
  expect(defaults).toMatchObject({ giftTicker: true, giftTickerFree: false, giftTickerSeconds: 5, lotteryIcon: true, lotteryPopup: false, highlightKeywords: [] })
  expect(normalizeDisplay({ giftTickerSeconds: 1 }).giftTickerSeconds).toBe(5)
  expect(normalizeDisplay({ giftTickerSeconds: 31 }).giftTickerSeconds).toBe(5)
  expect(normalizeDisplay({ giftTickerSeconds: 30 }).giftTickerSeconds).toBe(30)
  expect(normalizeDisplay({ giftTicker: false }).giftTicker).toBe(false)
})

test('lotteries parse from pushes and from the room read, using server time only as a difference', () => {
  const anchor = { id: 7, status: 1, time: 60, award_name: '人气票', award_num: 3, require_text: '关注主播', asset_icon: '//i0.hdslb.com/a.png', asset_icon_webp: 'https://i0.hdslb.com/a.webp' }
  expect(parseAnchorLottery(1, anchor, 1000)).toEqual({ kind: 'anchor', id: 7, roomId: 1, endsAt: 61000, icon: 'https://i0.hdslb.com/a.webp', title: '天选时刻：人气票 ×3', requirement: '关注主播' })
  expect(parseAnchorLottery(1, { ...anchor, gift_name: '小花花', gift_num: 2, require_text: '' }, 0)?.requirement).toBe('赠送 小花花 ×2')
  expect(parseAnchorLottery(1, { ...anchor, status: 2 })).toBeUndefined()
  expect(parseAnchorLottery(1, { ...anchor, time: 0 })).toBeUndefined()
  expect(parseAnchorLottery(1, null)).toBeUndefined()
  const red = { lot_id: 9, end_time: 2000, current_time: 1990, lot_status: 1, sender_name: '甲', icon_web: 'https://i0.hdslb.com/r.png' }
  expect(parseRedPocket(1, red, 5000)).toEqual({ kind: 'red', id: 9, roomId: 1, endsAt: 15000, icon: 'https://i0.hdslb.com/r.png', title: '人气红包：来自 甲' })
  expect(parseRedPocket(1, { ...red, lot_status: 2 })).toBeUndefined()
  expect(parseRedPocket(1, { ...red, end_time: 1000 })).toBeUndefined()
  expect(parseLotteryInfo(1, { anchor, popularity_red_pocket: [red, { lot_id: 0 }] }, 0).map(item => item.kind)).toEqual(['anchor', 'red'])
  expect(parseLotteryInfo(1, { anchor: null, popularity_red_pocket: null })).toEqual([])
  expect(parseLotteryCommand(1, 'ANCHOR_LOT_START', anchor, 0)).toMatchObject({ op: 'start' })
  expect(parseLotteryCommand(1, 'ANCHOR_LOT_START', {}, 0)).toEqual({ op: 'reread' })
  expect(parseLotteryCommand(1, 'ANCHOR_LOT_END', { id: 7 })).toEqual({ op: 'end', kind: 'anchor', id: 7 })
  expect(parseLotteryCommand(1, 'ANCHOR_LOT_CHECKSTATUS', { id: 7, status: 2 })).toEqual({ op: 'end', kind: 'anchor', id: 7 })
  expect(parseLotteryCommand(1, 'POPULARITY_RED_POCKET_V2_WINNER_LIST', { lot_id: 9 })).toEqual({ op: 'end', kind: 'red', id: 9 })
  expect(parseCommand(1, { cmd: 'ANCHOR_LOT_AWARD', data: { id: 7 } }).lottery).toEqual({ op: 'end', kind: 'anchor', id: 7 })
  expect(formatCountdown(61_000)).toBe('1:01')
  expect(formatCountdown(3_661_000)).toBe('1:01:01')
  expect(formatCountdown(-5)).toBe('0:00')
})

test('lottery reads use WBI, existing cookies and the room referrer, and preserve verification errors', async () => {
  const original = globalThis.fetch, requests: { url: URL; init?: RequestInit }[] = []
  let denied = false
  initHttp({ get: () => undefined, header: () => 'test=fake', applySetCookie: () => false } as unknown as CookieJar)
  invalidateWbiKey()
  try {
    globalThis.fetch = (async (input, init) => {
      const url = new URL(String(input)); requests.push({ url, init })
      if (url.pathname.endsWith('/nav')) return Response.json({ code: -101, data: { wbi_img: {
        img_url: 'https://test.invalid/abcdefghijklmnopqrstuvwxyz012345.png', sub_url: 'https://test.invalid/ABCDEFGHIJKLMNOPQRSTUVWXYZ678901.png',
      } } })
      return Response.json(denied ? { code: -352, message: '-352' } : { code: 0, data: { anchor: { id: 7, time: 60, award_name: '测试奖品' } } })
    }) as typeof fetch
    expect((await getRoomLotteries(5))[0]).toMatchObject({ id: 7, roomId: 5, title: '天选时刻：测试奖品' })
    const { url, init } = requests[1]
    expect(url.pathname).toBe('/xlive/lottery-interface/v1/lottery/getLotteryInfoWeb')
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ roomid: '5', need_guard: 'true', web_location: '444.8' })
    expect(url.searchParams.get('w_rid')).toMatch(/^[a-f0-9]{32}$/)
    expect(Number(url.searchParams.get('wts'))).toBeGreaterThan(0)
    expect(init?.headers).toMatchObject({ Cookie: 'test=fake', Referer: 'https://live.bilibili.com/5' })
    denied = true
    await expect(getRoomLotteries(5)).rejects.toMatchObject({ code: -352 })
    expect(requests).toHaveLength(3) // One key read and two explicit lottery reads; no automatic retries.
  } finally { globalThis.fetch = original; invalidateWbiKey() }
})

test('the lottery service tracks a room, expires entries and never re-reads on every heartbeat', async () => {
  let now = 1000, reads = 0
  const published: number[] = []
  let found = [{ kind: 'anchor' as const, id: 1, roomId: 5, endsAt: 1050, title: 'x' }]
  const service = new LotteryService({ now: () => now, read: async () => { reads++; return found }, publish: state => published.push(state.lotteries.length) })
  service.apply(5, { op: 'end', kind: 'anchor' }) // Unknown room: nothing happens.
  expect(published).toEqual([])
  const settle = () => new Promise(resolve => setTimeout(resolve, 0))
  service.open(5)
  await settle()
  expect(service.state(5).lotteries).toHaveLength(1)
  expect(reads).toBe(1)
  service.reconnected(5)
  expect(reads).toBe(1)
  now += 30_000
  found = []
  service.reconnected(5)
  expect(reads).toBe(2)
  await settle()
  service.apply(5, { op: 'start', lottery: { kind: 'red', id: 2, roomId: 5, endsAt: now + 60_000, title: 'y' } })
  expect(service.state(5).lotteries.map(item => item.id)).toEqual([2])
  service.apply(5, { op: 'end', kind: 'red', id: 3 })
  expect(service.state(5).lotteries).toHaveLength(1)
  service.apply(5, { op: 'end', kind: 'red' })
  expect(service.state(5).lotteries).toHaveLength(0)
  service.setPreferences(false, true)
  expect(service.state(5)).toMatchObject({ icon: false, popup: true })
  service.leave(5)
  expect(service.state(5).lotteries).toEqual([])
  service.dispose()
})

test('lottery pushes invalidate older reads, including end pushes before the initial read returns', async () => {
  for (const op of ['start', 'end'] as const) {
    let finish!: (value: ReturnType<typeof parseLotteryInfo>) => void
    const service = new LotteryService({ read: () => new Promise(resolve => { finish = resolve }), publish: () => {} })
    const lottery = { roomId: 5, kind: 'anchor' as const, id: 9, title: 'fixture', endsAt: Date.now() + 60_000 }
    try {
      service.open(5)
      service.apply(5, op === 'start' ? { op, lottery } : { op, kind: 'anchor', id: 9 })
      finish(op === 'start' ? [] : [lottery])
      await Promise.resolve()
      expect(service.state(5).lotteries.map(item => item.id)).toEqual(op === 'start' ? [9] : [])
    } finally { service.dispose() }
  }
})

test('lottery refresh pushes coalesce without overlapping reads and closed rooms cannot be resurrected', async () => {
  let now = 1000
  const replies: ((value: ReturnType<typeof parseLotteryInfo>) => void)[] = []
  const service = new LotteryService({ now: () => now, read: () => new Promise(resolve => replies.push(resolve)), publish: () => {} })
  const lottery = { roomId: 5, kind: 'anchor' as const, id: 10, title: 'fixture', endsAt: now + 60_000 }
  try {
    service.open(5)
    for (let i = 0; i < 10; i++) service.apply(5, { op: 'reread' })
    expect(replies).toHaveLength(1)
    now += 30_000
    service.reconnected(5)
    expect(replies).toHaveLength(1) // Still waiting for the initial response.
    replies[0]([]); await Promise.resolve()
    service.reconnected(5)
    expect(replies).toHaveLength(2)
    replies[1]([lottery]); await Promise.resolve()
    expect(service.state(5).lotteries.map(item => item.id)).toEqual([10])
    service.apply(5, { op: 'reread' }); service.leave(5); service.open(5); service.leave(5); service.open(5)
    replies[2]([lottery]); replies[3]([]); await Promise.resolve()
    expect(service.state(5).lotteries).toEqual([])
  } finally { service.dispose() }
})

test('verification pauses lottery queries across rooms while pushes, expiry and a new login still work', async () => {
  let now = 1000, reads = 0, denied = true
  const warning = spyOn(console, 'warn').mockImplementation(() => {})
  const service = new LotteryService({ now: () => now, read: async () => {
    reads++
    if (denied) throw new BiliApiError(-352, 'fixture')
    return []
  }, publish: () => {} })
  try {
    service.open(5); service.open(6); await Promise.resolve()
    expect(reads).toBe(2); expect(warning).toHaveBeenCalledTimes(1)
    now += 30_000
    for (let i = 0; i < 10; i++) { service.reconnected(5); service.apply(6, { op: 'reread' }) }
    expect(reads).toBe(2)
    service.apply(5, { op: 'start', lottery: { kind: 'anchor', roomId: 5, id: 7, endsAt: now + 60_000, title: '推送抽奖' } })
    expect(service.state(5).lotteries.map(item => item.id)).toEqual([7])
    service.apply(5, { op: 'end', kind: 'anchor', id: 7 })
    expect(service.state(5).lotteries).toEqual([])
    service.leave(5); service.open(5); expect(reads).toBe(2) // Reopening cannot bypass the pause.
    denied = false; now += 5 * 60_000
    service.reconnected(5); await Promise.resolve()
    expect(reads).toBe(3)
    denied = true; service.reconnected(6); await Promise.resolve()
    expect(reads).toBe(4); expect(warning).toHaveBeenCalledTimes(2)
    denied = false; service.sessionChanged(); await Promise.resolve()
    expect(reads).toBe(6) // A successful login need not wait for the old pause.
  } finally { service.dispose(); warning.mockRestore() }
})

test('queued lottery refreshes run once when the room interval ends', async () => {
  let now = 1000, reads = 0
  const service = new LotteryService({ now: () => now, read: async () => { reads++; return [] }, publish: () => {} })
  try {
    service.open(5); await Promise.resolve()
    now += 29_999
    for (let i = 0; i < 10; i++) service.apply(5, { op: 'reread' })
    expect(reads).toBe(1)
    now++
    await Bun.sleep(10)
    expect(reads).toBe(2)
  } finally { service.dispose() }
})

test('an old session challenge cannot pause the new session or overwrite its lottery state', async () => {
  const replies: { resolve: (value: ReturnType<typeof parseLotteryInfo>) => void; reject: (error: Error) => void }[] = []
  const service = new LotteryService({ read: () => new Promise((resolve, reject) => replies.push({ resolve, reject })), publish: () => {} })
  try {
    service.open(5); service.sessionChanged()
    expect(replies).toHaveLength(1)
    replies[0].reject(new BiliApiError(-352, 'old session')); await Promise.resolve()
    expect(replies).toHaveLength(2)
    replies[1].resolve([{ kind: 'anchor', roomId: 5, id: 9, endsAt: Date.now() + 60_000, title: '新会话' }]); await Promise.resolve()
    expect(service.state(5).lotteries.map(item => item.id)).toEqual([9])
  } finally { service.dispose() }
})

test('turning off lottery icons stops reads and popup preferences do not trigger extra queries', async () => {
  let reads = 0
  const service = new LotteryService({ read: async () => { reads++; return [] }, publish: () => {} })
  try {
    service.setPreferences(false, false); service.open(5); service.reconnected(5); service.apply(5, { op: 'reread' })
    expect(reads).toBe(0)
    service.setPreferences(true, false); await Promise.resolve()
    expect(reads).toBe(1)
    service.setPreferences(true, true); await Promise.resolve()
    expect(reads).toBe(1)
    service.setPreferences(false, false); service.sessionChanged()
    expect(reads).toBe(1)
  } finally { service.dispose() }
})

test('local totals and late high payers remain correct beyond 2000 people while only 100 rows are shown', () => {
  const rank = new SessionRankService()
  rank.open(1, 1)
  for (let uid = 1; uid <= 2000; uid++) rank.observe(gift('gift-' + uid, undefined, { uid, paidGold: 1000 }))
  rank.observe(gift('large', undefined, { uid: 2001, uname: '新付款者', paidGold: 1000000 }))
  expect(rank.state(1).totalGold).toBe(3000000)
  expect(rank.state(1).entries).toHaveLength(100)
  expect(rank.state(1).entries[0]).toMatchObject({ uid: 2001, paidGold: 1000000 })
  rank.observe(gift('more', undefined, { uid: 2001, paidGold: 1000 }))
  expect(rank.state(1).totalGold).toBe(3001000)
  expect(rank.state(1).entries[0].paidGold).toBe(1001000)
  rank.status({ roomId: 1, state: 'connected', liveStatus: 0 })
  rank.status({ roomId: 1, state: 'connected', liveStatus: 1 })
  expect(rank.state(1)).toMatchObject({ totalGold: 0, entries: [] })
  rank.observe(gift('new-stream', undefined, { uid: 2001, paidGold: 1000 }))
  expect(rank.state(1).totalGold).toBe(1000)
  rank.leave(1)
  expect(rank.state(1).totalGold).toBe(0)
})

test('the local tally adds up paid items only, resets on a new broadcast and flags gaps', () => {
  let now = 100
  const rank = new SessionRankService(() => now)
  rank.open(1, 1)
  rank.observe(gift('a', undefined, { uid: 5, uname: '甲', paidGold: 1000 }))
  rank.observe(gift('b', undefined, { uid: 5, uname: '甲改名', paidGold: 500 }))
  rank.observe(gift('c', undefined, { uid: 0, uname: '隐身', paidGold: 300 }))
  rank.observe(gift('free', undefined, { uid: 6, uname: '丙', coinType: 'silver', paidGold: 0 }))
  rank.observe(gift('old', undefined, { uid: 7, uname: '丁' })) // Older records have no paid amount: not counted as money.
  rank.observe({ kind: 'superchat', id: 's', roomId: 1, ts: 0, uid: 6, uname: '丙', text: 'x', price: 30 })
  rank.observe({ kind: 'guard', id: 'g', roomId: 1, ts: 0, uid: 8, uname: '戊', guardLevel: 3, num: 1, unit: '月', price: 198000 })
  rank.observe(chat(0, 5))
  rank.observe(gift('other', undefined, { roomId: 2, paidGold: 999 }))
  const state = rank.state(1)
  expect(state.totalGold).toBe(1000 + 500 + 300 + 30000 + 198000)
  expect(state.entries.map(entry => [entry.name, entry.paidGold])).toEqual([['戊', 198000], ['丙', 30000], ['甲改名', 1500], ['隐身', 300]])
  expect(state.entries.find(entry => entry.uid === 8)?.guardGold).toBe(198000)
  rank.status({ roomId: 1, state: 'reconnecting' })
  expect(rank.state(1).interrupted).toBe(true)
  rank.status({ roomId: 1, state: 'connected', liveStatus: 0 })
  expect(rank.state(1).entries).toHaveLength(4) // Still visible after the stream ends.
  now = 200
  rank.status({ roomId: 1, state: 'connected', liveStatus: 1 })
  expect(rank.state(1)).toMatchObject({ startedAt: 200, interrupted: false, totalGold: 0, entries: [] })
  rank.leave(1)
  expect(rank.state(1).entries).toEqual([])
})

test('official rank responses tolerate missing fields and hide hidden viewers', () => {
  const parsed = parseRank({ count: 7000, item: [
    { uid: 1, name: '旧名', rank: 1, score: 300, guard_level: 3, uinfo: { base: { name: '新名', face: 'https://i0.hdslb.com/a.jpg' } } },
    { uid: 2, name: '隐身', rank: 2, score: 120, is_mystery: true },
    { uid: 3, name: '', rank: 3, score: 5 },
    { uid: 4, name: '无分', rank: 4 },
  ], own_info: { rank: 42, score: 8, name: '我' } }, 'online', 5)
  expect(parsed.count).toBe(7000)
  expect(parsed.entries.map(entry => [entry.uid, entry.name, entry.score])).toEqual([[1, '新名', 300], [0, '隐身', 120]])
  expect(parsed.entries[0]).toMatchObject({ guardLevel: 3, face: 'https://i0.hdslb.com/a.jpg' })
  expect(parsed.own).toEqual({ rank: 42, score: 8, name: '我' })
  expect(parseRank({ own_info: { rank: -1, score: 0 } }, 'today', 5)).toEqual({ kind: 'today', count: 0, entries: [], fetchedAt: 5 })
  expect(parseRank(null, 'online', 5).entries).toEqual([])
})

test('daily zero placeholders keep the official order without claiming usable contribution values', () => {
  const raw = { count: 0, item: [{ uid: 1, name: '榜一', rank: 1, score: 0 }, { uid: 2, name: '榜二', rank: 2, score: 0 }] }
  const daily = parseRank(raw, 'today', 5)
  expect(daily.scoresUnavailable).toBe(true)
  expect(daily.entries.map(entry => [entry.rank, entry.name])).toEqual([[1, '榜一'], [2, '榜二']])
  expect(parseRank(raw, 'online', 5).scoresUnavailable).toBeUndefined()
  expect(parseRank({ ...raw, count: 2 }, 'today', 5).scoresUnavailable).toBeUndefined()
  expect(parseRank({ ...raw, item: [...raw.item, { uid: 3, name: '有分数', rank: 3, score: 12 }] }, 'today', 5).scoresUnavailable).toBeUndefined()
})

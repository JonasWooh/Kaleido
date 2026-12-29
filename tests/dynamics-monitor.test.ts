import { afterEach, expect, jest, test } from 'bun:test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DynamicFeedPage, DynamicsGateway } from '../src/main/bili/dynamics'
import { BiliApiError } from '../src/main/bili/http'
import { DynamicsMonitor } from '../src/main/dynamics-monitor'
import { DynamicsStore, emptyDynamicsData, parseDynamicsData, type DynamicsData, type DynamicsPersistence } from '../src/main/dynamics-store'
import { DEFAULT_DYNAMIC_REMINDERS, type DynamicItem, type DynamicKind, type DynamicNotice, type DynamicsState } from '../src/shared/dynamics'

const item = (id: string | number, uid: number, kind: DynamicKind = 'video', extra: Partial<DynamicItem> = {}): DynamicItem =>
  ({ id: String(id), kind, uid, name: `作者${uid}`, publishedAt: Number(id) * 1000, text: '', images: [], url: `https://t.bilibili.com/${id}`, ...extra })
const page = (items: DynamicItem[], extra: Partial<Omit<DynamicFeedPage, 'following'>> & { following?: [number, boolean][] } = {}): DynamicFeedPage =>
  ({ items, hasMore: extra.hasMore ?? false, following: new Map(extra.following ?? []), ...(extra.offset ? { offset: extra.offset } : {}), ...(extra.baseline ? { baseline: extra.baseline } : {}) })

class FakeGateway implements DynamicsGateway {
  pages: Record<string, DynamicFeedPage> = {}
  spaces = new Map<number, DynamicFeedPage>()
  count = 0
  calls: string[] = []
  error?: unknown
  gate?: Promise<void>
  private async step(call: string): Promise<void> {
    this.calls.push(call)
    await this.gate
    if (this.error) throw this.error
  }
  async updateCount(baseline: string) { await this.step(`update:${baseline}`); return this.count }
  async feed(offset = '') { await this.step(`feed:${offset}`); return this.pages[offset] ?? page([]) }
  followed = new Map<number, DynamicFeedPage>()
  async followedAuthor(uid: number) { await this.step(`followed:${uid}`); return this.followed.get(uid) ?? page([]) }
  async author(uid: number) { await this.step(`author:${uid}`); return this.spaces.get(uid) ?? page([]) }
}
class MemoryStore implements DynamicsPersistence {
  data: DynamicsData = emptyDynamicsData()
  get() { return structuredClone(this.data) }
  save(data: DynamicsData) { this.data = structuredClone(data) }
}
// Only the in-memory gateway's promise chain needs to settle.
const settle = () => new Promise<void>(resolve => setImmediate(resolve))

// Join a round already started by the timer. A missing timer must fail before poll() can start one.
function advanceToPoll(monitor: DynamicsMonitor, ms: number) {
  jest.advanceTimersByTime(ms)
  expect(monitor.state().checking).toBe(true)
  return monitor.poll()
}
const ON = { ...DEFAULT_DYNAMIC_REMINDERS, enabled: true }
const FAVORITES = [{ roomId: 1, name: '甲' }, { roomId: 2, name: '乙' }]

async function setup({ store = new MemoryStore(), gateway = new FakeGateway(), favorites = FAVORITES as unknown[], settings = ON,
  batch = undefined as ((roomIds: number[]) => Promise<Map<number, number>>) | undefined,
  detail = undefined as ((id: string) => Promise<DynamicItem>) | undefined,
  ensureChecked = undefined as (() => Promise<void>) | undefined } = {}) {
  // `nav`: what the login check finds after a "not logged in": the login expired (as in auth.ts, the account change is
  // announced before the check settles), or it stands.
  const clock = { now: 1_000_000 }, account = { uid: 10, rejections: 0, nav: 'expired' as 'expired' | 'stands' }, notices: DynamicNotice[] = [], states: DynamicsState[] = [], resolved: number[] = []
  const systemNotices: DynamicNotice[] = [], recent: string[] = []
  const uids: Record<number, number> = { 1: 1001, 2: 1002, 3: 1003 }
  const monitor: DynamicsMonitor = new DynamicsMonitor({ gateway, store, uid: () => account.uid, ...(batch ? { resolveUids: batch } : {}), ...(detail ? { detail } : {}),
    ...(ensureChecked ? { ensureChecked } : {}),
    resolveUid: async roomId => { resolved.push(roomId); if (!uids[roomId]) throw Error('没有这个房间'); return uids[roomId] },
    publish: state => states.push(state), notify: (notice, system, items) => { recent.push(...items.map(i => i.id)); notices.push(notice); if (system) systemNotices.push(system) },
    loginRejected: async () => { account.rejections++; await Promise.resolve(); if (account.nav === 'expired') { account.uid = 0; monitor.accountChanged() } },
    now: () => clock.now, random: () => 0.5, autoPoll: false, pause: async () => {}, publishMs: 0, log: () => {} })
  monitor.configure(settings)
  monitor.setFavorites(favorites)
  await settle()
  return { monitor, gateway, store, clock, account, notices, systemNotices, recent, states, resolved, uids, advance: (ms: number) => { clock.now += ms } }
}
/** The baseline round: the first page has these items. */
async function baseline(f: Awaited<ReturnType<typeof setup>>, items: DynamicItem[] = [item(100, 1001), item(99, 9999)], baselineId = '100') {
  f.gateway.pages[''] = page(items, { baseline: baselineId, offset: 'p2', hasMore: true })
  await f.monitor.poll()
}

test('the first round only builds the baseline and keeps favorites\' items without reminding', async () => {
  const f = await setup()
  expect(f.resolved).toEqual([1, 2])
  expect(f.monitor.state()).toMatchObject({ status: 'ok', resolving: 0, items: [], hasMore: false })
  await baseline(f, [item(100, 1001), item(99, 9999), item(98, 1002, 'live')])
  expect(f.gateway.calls).toEqual(['feed:'])
  expect(f.notices).toEqual([])
  const state = f.monitor.state()
  expect(state.items.map(i => i.id)).toEqual(['100', '98'])
  expect(state).toMatchObject({ unread: 0, readMark: '100', hasMore: true, checkedAt: 1_000_000 })
  expect(state.authors.map(a => [a.roomId, a.uid, a.name, a.followed, a.unread])).toEqual([[1, 1001, '甲', true, 0], [2, 1002, '乙', true, 0]])
  expect(f.store.data).toMatchObject({ account: 10, baseline: '100', cursor: 'p2', uids: { 1: 1001, 2: 1002 } })
})

test('a round without updates does not read the feed; new items remind once', async () => {
  const f = await setup()
  await baseline(f)
  f.gateway.calls = []
  await f.monitor.poll()
  expect(f.gateway.calls).toEqual(['update:100'])
  f.gateway.count = 2
  f.gateway.pages[''] = page([item(102, 1001, 'video', { title: '新视频' }), item(101, 9999), item(100, 1001)], { baseline: '102', offset: 'x', hasMore: true })
  await f.monitor.poll()
  expect(f.gateway.calls).toEqual(['update:100', 'update:100', 'feed:'])
  expect(f.notices).toEqual([{ items: [expect.objectContaining({ id: '102' })], count: 1, authors: 1, summary: false }])
  expect(f.monitor.state()).toMatchObject({ unread: 1, items: [{ id: '102' }, { id: '100' }] })
  expect(f.store.data.baseline).toBe('102')
  // The same page again: nothing new past the baseline, so no second reminder.
  f.gateway.calls = []
  await f.monitor.poll()
  expect(f.gateway.calls).toEqual(['update:102', 'feed:'])
  expect(f.notices).toHaveLength(1)
})

test('muted favorites, switched-off kinds and live cards are cached but never remind', async () => {
  const f = await setup({ favorites: [{ roomId: 1, name: '甲' }, { roomId: 2, name: '乙', dynamics: false }] })
  await baseline(f)
  f.gateway.count = 5
  f.gateway.pages[''] = page([item(105, 1002), item(104, 1001, 'forward'), item(103, 1001, 'live'), item(102, 1001, 'draw'), item(101, 1001, 'other'), item(100, 1001)], { baseline: '105' })
  await f.monitor.poll()
  expect(f.notices).toEqual([{ items: [expect.objectContaining({ id: '102' }), expect.objectContaining({ id: '101' })], count: 2, authors: 1, summary: false }])
  const state = f.monitor.state()
  expect(state.items.map(i => i.id)).toEqual(['105', '104', '103', '102', '101', '100'])
  expect(state.authors.map(a => [a.uid, a.muted, a.unread])).toEqual([[1001, false, 4], [1002, true, 0]])
  expect(state.unread).toBe(4)
  // With every favorite muted there is nothing to poll.
  f.monitor.setFavorites([{ roomId: 1, name: '甲', dynamics: false }])
  f.gateway.calls = []
  await f.monitor.poll()
  expect(f.gateway.calls).toEqual([])
})

test('old live recommendations, pinned cards and out-of-order rows do not hide the next page', async () => {
  const f = await setup()
  await baseline(f)
  f.gateway.count = 2
  f.gateway.pages[''] = page([item(120, 9999), item(88, 9999, 'live'), item(91, 9999), item(114, 9999),
    item(80, 9999, 'draw', { pinned: true }), item(85, 9999, 'live')], { offset: 'page2', hasMore: true, baseline: '121' })
  f.gateway.pages.page2 = page([item(110, 1001, 'draw'), item(100, 1001), item(98, 1002)], { offset: 'page3', hasMore: true })
  await f.monitor.poll()
  expect(f.gateway.calls).toEqual(['feed:', 'update:100', 'feed:', 'feed:page2'])
  expect(f.store.data.items.map(i => i.id)).toEqual(['110', '100', '98'])
  expect(f.notices.flatMap(n => n.items.map(i => i.id))).toEqual(['110'])
  expect(f.store.data.catchUp).toBeUndefined()
  expect(f.store.data.baseline).toBe('121')
  await f.monitor.poll()
  expect(f.notices).toHaveLength(1)
})

test('upgrade repairs up to three recent pages once even when update_num is zero and the cache is full', async () => {
  const store = new MemoryStore()
  store.data = parseDynamicsData({ version: 2, account: 10, uids: { 1: 1001, 2: 1002 }, baseline: '500', readMark: '500',
    items: Array.from({ length: 300 }, (_, i) => item(400 - i, 1001)) })
  expect(store.data.repairRecent).toBe(true)
  store.data = parseDynamicsData({ version: 3, ...store.data })
  const f = await setup({ store })
  f.gateway.pages[''] = page([item(400, 1001)], { offset: 'a', hasMore: true, baseline: '501' })
  f.gateway.pages.a = page([item(420, 1001, 'draw')], { offset: 'b', hasMore: true })
  f.gateway.pages.b = page([item(410, 1002)], { offset: 'c', hasMore: true })
  await f.monitor.poll()
  expect(f.gateway.calls).toEqual(['update:500', 'feed:', 'feed:a', 'feed:b'])
  expect(store.data.items).toHaveLength(300)
  expect(store.data.items.slice(0, 3).map(i => i.id)).toEqual(['420', '410', '400'])
  expect(f.monitor.state().unread).toBe(0)
  expect(f.notices).toEqual([])
  expect(store.data.catchUp).toBeUndefined()
  expect(store.data.repairRecent).toBeUndefined()
  store.data = parseDynamicsData({ version: 3, ...store.data })
  const g = await setup({ store })
  await g.monitor.poll()
  expect(g.gateway.calls).toEqual(['update:501'])
})

test('paging stops at the baseline or after three pages, then resumes across restart with no updates', async () => {
  const f = await setup()
  await baseline(f)
  f.gateway.count = 9
  f.gateway.pages[''] = page([item(110, 1001)], { offset: 'a', hasMore: true, baseline: '110' })
  f.gateway.pages.a = page([item(109, 1001), item(100, 1001)], { offset: 'b', hasMore: true })
  f.gateway.calls = []
  await f.monitor.poll()
  expect(f.gateway.calls).toEqual(['update:100', 'feed:', 'feed:a'])
  f.gateway.pages[''] = page([item(120, 1001)], { offset: 'c', hasMore: true, baseline: '120' })
  for (const [at, next, id] of [['c', 'd', 119], ['d', 'e', 118], ['e', 'f', 117]] as const) f.gateway.pages[at] = page([item(id, 1001)], { offset: next, hasMore: true })
  f.gateway.calls = []
  await f.monitor.poll()
  expect(f.gateway.calls).toEqual(['update:110', 'feed:', 'feed:c', 'feed:d'])
  expect(f.notices.at(-1)).toMatchObject({ count: 3 })
  expect(f.store.data.baseline).toBe('120')
  expect(f.store.data.catchUp).toEqual({ offset: 'e', until: '110' })
  expect(f.store.data.cursor).toBe('p2')
  f.monitor.dispose()
  f.store.data = parseDynamicsData({ version: 3, ...f.store.data })
  const g = await setup({ store: f.store })
  g.gateway.pages.e = page([item(118, 1001), item(117, 1001), item(110, 1001)], { offset: 'f', hasMore: true, baseline: '150' })
  await g.monitor.poll()
  expect(g.gateway.calls).toEqual(['update:120', 'feed:e'])
  expect(g.notices.flatMap(n => n.items.map(i => i.id))).toEqual(['117'])
  expect(g.store.data.catchUp).toBeUndefined()
  expect(g.store.data.baseline).toBe('120')
  expect(g.store.data.cursor).toBe('p2')
})

test('a busy head and a pending gap share three pages and keep the oldest unfinished boundary', async () => {
  const f = await setup()
  await baseline(f)
  f.gateway.count = 10
  for (const base of [120, 140]) {
    for (const [i, offset] of ['', 'a', 'b'].entries()) {
      f.gateway.pages[offset] = page([item(base - i, 1001)], { baseline: String(base), offset: ['a', 'b', 'gap' + base][i], hasMore: true })
    }
    await f.monitor.poll()
    expect(f.store.data.catchUp).toEqual({ offset: 'gap' + base, until: '100' })
  }
  f.gateway.calls = []
  f.gateway.pages[''] = page([item(141, 1002), item(140, 1001)], { baseline: '141', hasMore: true, offset: 'x' })
  f.gateway.pages.gap140 = page([item(137, 1001), item(120, 1001)], { hasMore: true, offset: 'y' })
  f.gateway.pages.y = page([item(115, 1002), item(100, 1001)])
  await f.monitor.poll()
  expect(f.gateway.calls).toEqual(['update:140', 'feed:', 'feed:gap140', 'feed:y'])
  expect(f.notices.at(-1)?.items.map(i => i.id)).toEqual(['141', '137', '115'])
  expect(f.store.data.catchUp).toBeUndefined()
  expect(f.store.data.baseline).toBe('141')
})

test('missing or repeating offsets never advance the baseline, and a retry can recover', async () => {
  const f = await setup()
  await baseline(f)
  f.gateway.count = 1
  f.gateway.pages[''] = page([item(110, 1001)], { hasMore: true, offset: 'a', baseline: '110' })
  for (const offset of [undefined, 'a']) {
    f.gateway.pages.a = page([item(108, 1002)], { hasMore: true, offset })
    await f.monitor.poll()
    expect(f.store.data.baseline).toBe('100')
    expect(f.notices).toEqual([])
  }
  f.gateway.pages.a = page([item(108, 1002)])
  await f.monitor.poll()
  expect(f.store.data.baseline).toBe('110')
  expect(f.notices[0].count).toBe(2)
})

test('an expired continuation never blocks the newest page and restarts without losing the gap', async () => {
  const store = new MemoryStore()
  store.data = { ...emptyDynamicsData({ 1: 1001, 2: 1002 }), account: 10, baseline: '140', catchUp: { offset: 'expired', until: '100' } }
  const f = await setup({ store })
  f.gateway.count = 1
  f.gateway.pages[''] = page([item(145, 1001), item(140, 9999)], { baseline: '145', hasMore: true, offset: 'new' })
  const feed = f.gateway.feed.bind(f.gateway)
  f.gateway.feed = async offset => {
    if (offset === 'expired') throw new BiliApiError(-400, 'invalid offset')
    return feed(offset)
  }
  await f.monitor.poll()
  expect(store.data.baseline).toBe('145')
  expect(store.data.catchUp).toEqual({ offset: '', until: '100' })
  expect(f.notices[0].items.map(i => i.id)).toEqual(['145'])
  f.monitor.dispose()
  store.data = parseDynamicsData({ version: 3, ...store.data })
  const g = await setup({ store })
  g.gateway.pages[''] = f.gateway.pages['']
  g.gateway.pages.new = page([item(122, 1002), item(100, 9999)])
  await g.monitor.poll()
  expect(g.gateway.calls).toEqual(['update:145', 'feed:', 'feed:new'])
  expect(g.notices[0].items.map(i => i.id)).toEqual(['122'])
  expect(store.data.catchUp).toBeUndefined()
})

test('a transient failure keeps the gap and a refusal pauses it, disabling clears it', async () => {
  const store = new MemoryStore()
  const gap = { offset: 'later', until: '100' }
  store.data = { ...emptyDynamicsData({ 1: 1001, 2: 1002 }), account: 10, baseline: '140', catchUp: gap }
  const f = await setup({ store })
  f.gateway.feed = async () => { throw new TypeError('offline') }
  await f.monitor.poll()
  expect(store.data.catchUp).toEqual(gap)
  expect(store.data.checkedAt).toBeUndefined()
  f.gateway.feed = async () => { throw new BiliApiError(429, 'limited') }
  await f.monitor.poll()
  expect(f.monitor.state().status).toBe('paused')
  expect(store.data.catchUp).toEqual(gap)
  f.monitor.configure({ ...ON, enabled: false })
  expect(store.data.catchUp).toBeUndefined()
})

test('a full cache stops a long catch-up once earlier cards can no longer fit', async () => {
  const store = new MemoryStore()
  store.data = { ...emptyDynamicsData({ 1: 1001, 2: 1002 }), account: 10, baseline: '800', catchUp: { offset: 'later', until: '100' },
    items: Array.from({ length: 300 }, (_, i) => item(700 - i, 1001)) }
  const f = await setup({ store })
  f.gateway.pages.later = page([item(450, 1002), item(399, 1001)], { offset: 'older', hasMore: true })
  await f.monitor.poll()
  expect(f.gateway.calls).toEqual(['update:800', 'feed:later'])
  expect(store.data.catchUp).toBeUndefined()
  expect(store.data.items).toHaveLength(300)
})

test('after a restart the first round sums up what arrived meanwhile, only with numbers past 20', async () => {
  const store = new MemoryStore(), first = await setup({ store })
  await baseline(first)
  first.monitor.dispose()
  const gateway = new FakeGateway()
  gateway.count = 2
  gateway.pages[''] = page([item(102, 1001), item(101, 1002), item(100, 1001)], { baseline: '102' })
  const second = await setup({ store, gateway })
  expect(second.resolved).toEqual([])
  await second.monitor.poll()
  expect(second.notices).toEqual([{ items: [expect.objectContaining({ id: '102' }), expect.objectContaining({ id: '101' })], count: 2, authors: 2, summary: true }])
  gateway.count = 1
  gateway.pages[''] = page([item(103, 1001)], { baseline: '103' })
  await second.monitor.poll()
  expect(second.notices.at(-1)!.summary).toBe(false)

  const many = new FakeGateway(), third = await setup({ store, gateway: many })
  many.count = 25
  many.pages[''] = page(Array.from({ length: 25 }, (_, i) => item(200 - i, 1001)), { baseline: '200' })
  await third.monitor.poll()
  expect(third.notices).toEqual([{ items: [], count: 25, authors: 1, summary: true }])
  expect(new Set(third.recent).size).toBe(25)
  // 101–103 from the previous run are still unread, plus these 25.
  expect(third.monitor.state().unread).toBe(28)
})

test('another account drops the baseline, unread and cache but keeps the room uids', async () => {
  const f = await setup()
  await baseline(f)
  f.store.data.authorRead = { 1001: '100' }
  f.account.uid = 11
  f.monitor.accountChanged()
  expect(f.store.data).toEqual({ ...emptyDynamicsData({ 1: 1001, 2: 1002 }) })
  expect(f.monitor.state()).toMatchObject({ items: [], unread: 0, authorRead: {} })
  // A stored file of another account is treated the same way on its first round.
  const store = new MemoryStore()
  store.data = { ...emptyDynamicsData({ 1: 1001 }), account: 99, baseline: '5', readMark: '5', items: [item(5, 1001)] }
  const g = await setup({ store })
  g.gateway.pages[''] = page([item(7, 1001)], { baseline: '7' })
  await g.monitor.poll()
  expect(g.gateway.calls).toEqual(['feed:'])
  expect(g.store.data).toMatchObject({ account: 10, baseline: '7', readMark: '7', items: [{ id: '7' }], uids: { 1: 1001, 2: 1002 } })
  expect(g.notices).toEqual([])
})

test('a response that arrives after the account changed is discarded', async () => {
  const f = await setup()
  await baseline(f)
  let release!: () => void
  f.gateway.gate = new Promise(resolve => { release = resolve })
  f.gateway.count = 1
  f.gateway.pages[''] = page([item(101, 1001)], { baseline: '101' })
  const round = f.monitor.poll()
  await settle()
  f.account.uid = 11; f.monitor.accountChanged()
  release(); await round
  expect(f.notices).toEqual([])
  expect(f.store.data.items).toEqual([])
  expect(f.store.data.baseline).toBeUndefined()
})

test('risk control pauses for 10, 20, 40 then 60 minutes; a good round resets it', async () => {
  const f = await setup()
  await baseline(f)
  for (const minutes of [10, 20, 40, 60, 60]) {
    f.gateway.error = new BiliApiError(minutes === 20 ? 412 : minutes === 40 ? 429 : -352, '风控')
    await f.monitor.poll()
    expect(f.monitor.state()).toMatchObject({ status: 'paused', pausedUntil: f.clock.now + minutes * 60_000 })
    // Nothing is requested while paused, and user actions say when it resumes.
    f.gateway.calls = []
    await f.monitor.poll(); await f.monitor.author(1001)
    await expect(f.monitor.more()).rejects.toThrow('B 站暂时限制了查询')
    expect(f.gateway.calls).toEqual([])
    f.advance(minutes * 60_000)
  }
  f.gateway.error = undefined
  await f.monitor.poll()
  expect(f.monitor.state().status).toBe('ok')
  f.gateway.error = new BiliApiError(-412, '风控')
  await f.monitor.poll()
  expect(f.monitor.state().pausedUntil).toBe(f.clock.now + 10 * 60_000)
  // Network failures change nothing.
  f.advance(10 * 60_000); f.gateway.error = new TypeError('fetch failed')
  await f.monitor.poll()
  expect(f.monitor.state().status).toBe('ok')
})

test('an expired login stops polling until the account changes', async () => {
  const f = await setup()
  await baseline(f)
  f.gateway.error = new BiliApiError(-101, '账号未登录')
  await f.monitor.poll(); await settle()
  expect(f.monitor.state().status).toBe('login-required')
  // The login itself is checked again once, so the top bar and every service hear of the expiry too.
  expect(f.account.rejections).toBe(1)
  f.gateway.error = undefined; f.gateway.calls = []
  await f.monitor.poll(); await f.monitor.refresh()
  expect(f.gateway.calls).toEqual([])
  expect(f.account.rejections).toBe(1)
  // Logged in again.
  f.account.uid = 10; f.monitor.accountChanged()
  f.gateway.pages[''] = page([item(100, 1001)], { baseline: '100' })
  await f.monitor.poll()
  expect(f.gateway.calls).toEqual(['feed:'])
  // Logged out entirely: no requests, and the tab asks for a login.
  f.account.uid = 0; f.monitor.accountChanged(); f.gateway.calls = []
  await f.monitor.poll()
  expect(f.gateway.calls).toEqual([])
  expect(f.monitor.state().status).toBe('login-required')
})

test('a "not logged in" the login check does not confirm is a failed round, and the next round asks again', async () => {
  const f = await setup()
  await baseline(f)
  f.account.nav = 'stands'
  f.gateway.error = new BiliApiError(-101, '账号未登录')
  await f.monitor.poll(); await settle()
  expect(f.account.rejections).toBe(1)
  // As the top bar says, still logged in: the tab lists what it has and says the check failed.
  expect(f.monitor.state()).toMatchObject({ status: 'ok', failedAt: f.clock.now, error: '账号未登录', items: [{ id: '100' }] })
  f.gateway.error = undefined; f.gateway.calls = []
  await f.monitor.poll()
  expect(f.gateway.calls).toEqual(['update:100'])
  expect(f.monitor.state().error).toBeUndefined()
  f.monitor.dispose()
})

test('after a "not logged in" the login check did not confirm, the next round waits five minutes rather than the interval', async () => {
  const gateway = new FakeGateway(), store = new MemoryStore()
  store.data = { ...emptyDynamicsData({ 1: 1001 }), account: 10, baseline: '100' }
  let checks = 0
  const monitor = new DynamicsMonitor({ gateway, store, uid: () => 10, resolveUid: async () => 1001, loginRejected: async () => { checks++ },
    publish: () => {}, notify: () => {}, random: () => 0.5, pause: async () => {}, publishMs: 0, log: () => {} })
  jest.useFakeTimers()
  try {
    monitor.configure(ON); monitor.setFavorites([FAVORITES[0]])
    gateway.error = new BiliApiError(-101, '账号未登录')
    await advanceToPoll(monitor, 1500)
    expect([gateway.calls, checks]).toEqual([['update:100'], 1])
    // The interval is two minutes; past it, nothing yet.
    jest.advanceTimersByTime(4 * 60_000)
    expect(monitor.state().checking).toBeUndefined()
    expect(gateway.calls).toHaveLength(1)
    await advanceToPoll(monitor, 60_000)
    expect(gateway.calls).toHaveLength(2)
    expect(checks).toBe(2)
  } finally { monitor.dispose(); jest.useRealTimers() }
})

test('a detail started before a rate limit cannot clear the pause or change its escalation', async () => {
  let release!: (item: DynamicItem) => void, contacted!: () => void
  const reply = new Promise<DynamicItem>(resolve => { release = resolve })
  const detailStarted = new Promise<void>(resolve => { contacted = resolve })
  const f = await setup({ detail: async () => { contacted(); return reply } })
  await baseline(f)
  f.monitor.refreshStats(['100'])
  await detailStarted
  f.gateway.error = new BiliApiError(429, 'fixture')
  await f.monitor.poll()
  expect(f.monitor.state()).toMatchObject({ status: 'paused', pausedUntil: f.clock.now + 600_000 })
  release(item(100, 1001, 'video', { text: 'old response' }))
  await settle()
  expect(f.monitor.state()).toMatchObject({ status: 'paused', pausedUntil: f.clock.now + 600_000 })
  expect(f.monitor.state().items[0].text).toBe('')
  const requests = f.gateway.calls.length
  await f.monitor.refresh()
  await f.monitor.author(1001)
  await expect(f.monitor.more()).rejects.toThrow('暂时限制')
  expect(f.gateway.calls).toHaveLength(requests)
  f.advance(600_000)
  await f.monitor.poll()
  expect(f.monitor.state()).toMatchObject({ status: 'paused', pausedUntil: f.clock.now + 1_200_000 })
  f.advance(1_200_000)
  f.gateway.error = undefined
  await f.monitor.poll()
  expect(f.monitor.state().status).toBe('ok')
  f.gateway.error = new BiliApiError(429, 'fixture')
  await f.monitor.poll()
  expect(f.monitor.state()).toMatchObject({ status: 'paused', pausedUntil: f.clock.now + 600_000 })
})

test('concurrent polls share one set of requests; manual refreshes wait ten seconds', async () => {
  const f = await setup()
  await baseline(f)
  f.gateway.calls = []
  await Promise.all([f.monitor.poll(), f.monitor.poll(), f.monitor.refresh()])
  expect(f.gateway.calls).toEqual(['update:100'])
  await f.monitor.refresh()
  expect(f.gateway.calls).toHaveLength(2)
  await f.monitor.refresh(); f.advance(9_999); await f.monitor.refresh()
  expect(f.gateway.calls).toHaveLength(2)
  f.advance(1); await f.monitor.refresh()
  expect(f.gateway.calls).toHaveLength(3)
})

test('favorite changes resolve new uids one at a time and drop removed authors', async () => {
  const f = await setup({ favorites: [{ roomId: 1, name: '甲' }, { roomId: 4, name: '没有' }] })
  expect(f.resolved).toEqual([1, 4])
  expect(f.monitor.state()).toMatchObject({ resolving: 1, authors: [{ uid: 1001 }] })
  await baseline(f)
  f.monitor.setFavorites([{ roomId: 2, name: '乙' }, { roomId: 4, name: '没有' }])
  await settle()
  // A failed lookup waits ten minutes before it is tried again.
  expect(f.resolved).toEqual([1, 4, 2])
  expect(f.monitor.state().authors.map(a => a.uid)).toEqual([1002])
  expect(f.monitor.state().items).toEqual([])
  f.advance(10 * 60_000); f.monitor.setFavorites([{ roomId: 2, name: '乙' }, { roomId: 4, name: '没有' }]); await settle()
  expect(f.resolved).toEqual([1, 4, 2, 4])
  expect(() => f.monitor.setFavorites([{ roomId: 0, name: '' }])).toThrow('无效的收藏列表')
  expect(() => f.monitor.setFavorites([{ roomId: 1, name: '', dynamics: 'off' }])).toThrow('无效的收藏列表')
  // Turned off, nothing is looked up.
  const off = await setup({ settings: DEFAULT_DYNAMIC_REMINDERS })
  expect(off.resolved).toEqual([])
  expect(off.monitor.state().status).toBe('off')
})

test('read() marks everything, read(uid) only that author', async () => {
  const f = await setup()
  await baseline(f)
  f.gateway.count = 3
  f.gateway.pages[''] = page([item(103, 1002), item(102, 1001), item(101, 1001)], { baseline: '103' })
  await f.monitor.poll()
  expect(f.monitor.state().unread).toBe(3)
  f.monitor.read(1001)
  expect(f.monitor.state()).toMatchObject({ unread: 1, readMark: '100', authorRead: { 1001: '102' } })
  expect(f.monitor.state().authors.map(a => a.unread)).toEqual([0, 1])
  f.monitor.read()
  expect(f.monitor.state()).toMatchObject({ unread: 0, readMark: '103' })
  expect(() => f.monitor.read(-1)).toThrow()
})

test('the cache keeps the newest 300 items', async () => {
  const f = await setup()
  await baseline(f, Array.from({ length: 290 }, (_, i) => item(1000 - i, 1001)), '1000')
  f.gateway.count = 20
  f.gateway.pages[''] = page(Array.from({ length: 20 }, (_, i) => item(2000 - i, 1001)), { baseline: '2000' })
  await f.monitor.poll()
  const ids = f.monitor.state().items.map(i => i.id)
  expect(ids).toHaveLength(300)
  expect(ids[0]).toBe('2000'); expect(ids.at(-1)).toBe('721')
})

test('loading earlier items continues from the cursor, at most five pages, stopping once something is added', async () => {
  const f = await setup()
  await baseline(f)
  for (const [at, next] of [['p2', 'p3'], ['p3', 'p4'], ['p4', 'p5'], ['p5', 'p6'], ['p6', 'p7']]) f.gateway.pages[at] = page([item(50, 9999)], { offset: next, hasMore: true })
  f.gateway.calls = []
  expect(await f.monitor.more()).toEqual({ added: 0, hasMore: true })
  expect(f.gateway.calls).toEqual(['feed:p2', 'feed:p3', 'feed:p4', 'feed:p5', 'feed:p6'])
  f.gateway.pages.p7 = page([item(40, 1002), item(39, 1001)], { offset: 'p8', hasMore: true })
  f.gateway.calls = []
  expect(await f.monitor.more()).toEqual({ added: 2, hasMore: true })
  expect(f.gateway.calls).toEqual(['feed:p7'])
  expect(f.monitor.state()).toMatchObject({ unread: 0, items: [{ id: '100' }, { id: '40' }, { id: '39' }] })
  f.gateway.pages.p8 = page([], { hasMore: false })
  expect(await f.monitor.more()).toEqual({ added: 0, hasMore: false })
  expect(f.monitor.state().hasMore).toBe(false)
  f.gateway.calls = []
  expect(await f.monitor.more()).toEqual({ added: 0, hasMore: false })
  expect(f.gateway.calls).toEqual([])
})

test('each author continues on their own source even after learning follow status, independently of the global cursor', async () => {
  const f = await setup()
  await baseline(f)
  f.gateway.followedAuthor = async (uid: number, offset?: string) => {
    f.gateway.calls.push(`followed:${uid}:${offset}`)
    return offset ? page([item(85, 1002), item(80, uid), item(90, uid)]) : page([item(90, uid)], { offset: 'a2', hasMore: true })
  }
  f.gateway.author = async (uid: number, offset?: string) => {
    f.gateway.calls.push(`space:${uid}:${offset}`)
    return offset ? page([item(70, uid)]) : page([item(95, uid)], { offset: 'b2', hasMore: true, following: [[uid, true]] })
  }
  await f.monitor.author(1001)
  await f.monitor.author(1002)
  expect(f.monitor.state().authors.map(a => [a.hasMore, a.followed])).toEqual([[true, true], [true, true]])
  f.gateway.calls = []
  expect(await f.monitor.more(1001)).toEqual({ added: 1, hasMore: false })
  expect(f.monitor.state().authors.map(a => a.hasMore)).toEqual([false, true])
  expect(f.store.data.cursor).toBe('p2')
  expect(await f.monitor.more()).toEqual({ added: 0, hasMore: false })
  expect(await f.monitor.more(1002)).toEqual({ added: 1, hasMore: false })
  expect(await f.monitor.more(1002)).toEqual({ added: 0, hasMore: false })
  expect(f.gateway.calls).toEqual(['followed:1001:a2', 'feed:p2', 'space:1002:b2'])
  expect(f.monitor.state().items.map(i => i.id)).toEqual(['100', '95', '90', '80', '70'])
  expect(f.notices).toHaveLength(0)
})

test('loading earlier skips muted or filtered additions, but keeps them for the correct view', async () => {
  const f = await setup({ favorites: [FAVORITES[0], { ...FAVORITES[1], dynamics: false }] })
  await baseline(f)
  f.gateway.pages.p2 = page([item(90, 1002, 'draw')], { hasMore: true, offset: 'p3' })
  f.gateway.pages.p3 = page([item(80, 1001, 'forward')], { hasMore: true, offset: 'p4' })
  f.gateway.pages.p4 = page([item(70, 1001, 'article'), item(65, 1001, 'video'), item(60, 1001, 'word')])
  expect(await f.monitor.more(undefined, 'draw')).toEqual({ added: 2, hasMore: false })
  expect(f.gateway.calls).toEqual(['feed:', 'feed:p2', 'feed:p3', 'feed:p4'])
  expect(f.store.data.items.map(i => i.id)).toEqual(['100', '90', '80', '70', '65', '60'])
  f.gateway.followed.set(1002, page([item(90, 1002, 'draw')], { hasMore: true, offset: 'older' }))
  await f.monitor.author(1002)
  f.gateway.followed.set(1002, page([item(51, 1002, 'video'), item(50, 1002, 'word')]))
  expect(await f.monitor.more(1002, 'draw')).toEqual({ added: 1, hasMore: false })
})

test('an author skips known pages, preserves the tail across refresh, and retries a failed page at the same cursor', async () => {
  const f = await setup()
  await baseline(f)
  const requests: (string | undefined)[] = []
  f.gateway.followedAuthor = async (uid: number, offset?: string) => {
    requests.push(offset)
    if (f.gateway.error) throw f.gateway.error
    if (!offset) return page([item(100, uid)], { offset: 'known', hasMore: true })
    if (offset === 'known') return page([item(100, uid)], { offset: 'text', hasMore: true })
    if (offset === 'text') return page([item(90, uid, 'word')], { offset: 'video', hasMore: true })
    if (offset === 'video') return page([item(80, uid)], { offset: 'end', hasMore: true })
    return page([item(70, uid)])
  }
  await f.monitor.author(1001)
  expect(await f.monitor.more(1001, 'video')).toEqual({ added: 1, hasMore: true })
  f.advance(10_000)
  await f.monitor.refresh(1001)
  f.gateway.error = Error('offline')
  await expect(f.monitor.more(1001)).rejects.toThrow('offline')
  f.gateway.error = undefined
  expect(await f.monitor.more(1001)).toEqual({ added: 1, hasMore: false })
  expect(requests).toEqual([undefined, 'known', 'text', 'video', undefined, 'end', 'end'])
})

test('earlier pages validate the filter, reject stuck cursors, share identical reads and discard removed authors', async () => {
  const f = await setup()
  await baseline(f)
  await expect(f.monitor.more('1001')).rejects.toThrow('无效的用户')
  await expect(f.monitor.more(123)).rejects.toThrow('不在收藏里')
  await expect(f.monitor.more(undefined, 'bad')).rejects.toThrow('无效的动态类型')
  f.gateway.followed.set(1001, page([item(100, 1001)], { hasMore: true, offset: 'a2' }))
  await f.monitor.author(1001)
  await expect(f.monitor.more(1001)).rejects.toThrow('动态分页没有前进')
  const gate = Promise.withResolvers<void>()
  f.gateway.calls = []
  f.gateway.gate = gate.promise
  f.gateway.followed.set(1001, page([item(88, 1001)]))
  const pending = Promise.allSettled([f.monitor.more(1001), f.monitor.more(1001)])
  await settle()
  expect(f.gateway.calls).toEqual(['followed:1001'])
  f.monitor.setFavorites([FAVORITES[1]])
  f.monitor.setFavorites(FAVORITES)
  gate.resolve()
  expect((await pending).map(r => r.status)).toEqual(['rejected', 'rejected'])
  expect(f.store.data.items.map(i => i.id)).toEqual(['100'])
  expect(f.monitor.state().authors[0].hasMore).toBe(false)
})

test('a full cache stops loading earlier items instead of fetching pages that would be trimmed again', async () => {
  const f = await setup()
  await baseline(f, Array.from({ length: 295 }, (_, i) => item(1000 - i, 1001)), '1000')
  expect(f.monitor.state()).toMatchObject({ hasMore: true, full: false })
  f.gateway.pages.p2 = page(Array.from({ length: 10 }, (_, i) => item(500 - i, 1001)), { offset: 'p3', hasMore: true })
  f.gateway.calls = []
  // Five of the ten fit; the cache is then full, so no further page is read.
  expect(await f.monitor.more()).toEqual({ added: 5, hasMore: false, full: true })
  expect(f.gateway.calls).toEqual(['feed:p2'])
  expect(f.monitor.state()).toMatchObject({ hasMore: false, full: true })
  expect(f.monitor.state().items.at(-1)!.id).toBe('496')
  f.gateway.calls = []
  expect(await f.monitor.more()).toEqual({ added: 0, hasMore: false, full: true })
  expect(f.gateway.calls).toEqual([])
})

test('an author\'s own dynamics are read at most every five minutes and tell whether the account follows them', async () => {
  const f = await setup()
  await baseline(f, [item(100, 1001)])
  expect(f.monitor.state().authors.map(a => a.followed)).toEqual([true, undefined])
  f.gateway.spaces.set(1002, page([item(90, 1002, 'draw', { pinned: true }), item(80, 1002), item(70, 5555)], { following: [[1002, false]] }))
  await f.monitor.author(1002)
  expect(f.monitor.state().authors.map(a => a.followed)).toEqual([true, false])
  expect(f.monitor.state().items.map(i => i.id)).toEqual(['100', '90', '80'])
  expect(f.monitor.state().unread).toBe(0)
  await f.monitor.author(1002)
  f.advance(5 * 60_000 - 1); await f.monitor.author(1002)
  expect(f.gateway.calls.filter(c => c.startsWith('author'))).toEqual(['author:1002'])
  f.advance(1); await f.monitor.author(1002)
  expect(f.gateway.calls.filter(c => c.startsWith('author'))).toHaveLength(2)
  await expect(f.monitor.author(9999)).rejects.toThrow('不在收藏里')
  // Seen in the follow feed later: followed after all.
  f.gateway.count = 1; f.gateway.pages[''] = page([item(101, 1002)], { baseline: '101' })
  await f.monitor.poll()
  expect(f.monitor.state().authors.map(a => a.followed)).toEqual([true, true])
  // Now known to be followed, the author is read from the follow feed filtered to them, whose 图文 carry their text;
  // that version replaces the text-less copy that came from the space feed.
  f.gateway.followed.set(1002, page([item(101, 1002), item(90, 1002, 'draw', { title: '标题', text: '正文' }), item(85, 1002, 'word', { text: '更早的' })]))
  f.advance(5 * 60_000); await f.monitor.author(1002)
  expect(f.gateway.calls.at(-1)).toBe('followed:1002')
  expect(f.monitor.state().items.find(i => i.id === '90')).toMatchObject({ title: '标题', text: '正文' })
  expect(f.monitor.state().items.map(i => i.id)).toEqual(['101', '100', '90', '85', '80'])
})

test('selected refresh bypasses the five-minute cache but shares in-flight requests and a ten-second limit', async () => {
  const f = await setup()
  await baseline(f, Array.from({ length: 31 }, (_, i) => item(100 - i, 1001)), '120')
  f.advance(2000)
  f.gateway.calls = []
  f.gateway.followed.set(1001, page([item(115, 1001, 'draw'), item(119, 1002)]))
  const gate = Promise.withResolvers<void>()
  f.gateway.gate = gate.promise
  const first = f.monitor.author(1001)
  await settle()
  let done = false
  const second = f.monitor.refresh(1001).then(() => { done = true })
  await settle()
  expect(done).toBe(false)
  expect(f.gateway.calls).toEqual(['followed:1001'])
  gate.resolve()
  await Promise.all([first, second])
  expect(f.monitor.state().authors[0].checkedAt).toBe(f.clock.now)
  expect(f.monitor.state().checkedAt).toBe(1_000_000)
  expect(f.store.data.items[0].id).toBe('115')
  expect(f.store.data.baseline).toBe('120')
  expect(f.notices).toEqual([])
  f.advance(9999)
  await f.monitor.refresh(1001)
  f.advance(1)
  await f.monitor.author(1001)
  expect(f.gateway.calls).toHaveLength(1)
  f.gateway.followed.set(1001, page([item(121, 1001)]))
  await f.monitor.refresh(1001)
  expect(f.gateway.calls).toEqual(['followed:1001', 'followed:1001'])
  expect(f.store.data.items[0].id).toBe('121')
  await expect(f.monitor.refresh('1001')).rejects.toThrow('无效的用户')
  await expect(f.monitor.refresh(9000)).rejects.toThrow('不在收藏里')
})

test('removing and re-adding a favorite while loading drops the old request and its throttle', async () => {
  const f = await setup()
  await baseline(f)
  const gate = Promise.withResolvers<void>()
  f.gateway.gate = gate.promise
  f.gateway.followed.set(1001, page([item(110, 1001)]))
  const pending = f.monitor.author(1001)
  await settle()
  f.monitor.setFavorites([FAVORITES[1]])
  f.monitor.setFavorites(FAVORITES)
  gate.resolve()
  await pending
  expect(f.store.data.items[0].id).toBe('100')
  await f.monitor.author(1001)
  expect(f.store.data.items[0].id).toBe('110')
})

test('author failures can retry, and an old account response cannot complete a new account request', async () => {
  const f = await setup()
  await baseline(f)
  f.gateway.error = new TypeError('offline')
  await expect(f.monitor.author(1001)).rejects.toThrow('offline')
  expect(f.monitor.state().authors[0].checkedAt).toBeUndefined()
  f.gateway.error = undefined
  f.advance(10000)
  const old = Promise.withResolvers<void>()
  f.gateway.gate = old.promise
  f.gateway.followed.set(1001, page([item(105, 1001)]))
  const previous = f.monitor.author(1001)
  await settle()
  f.account.uid = 11
  f.monitor.accountChanged()
  const current = Promise.withResolvers<void>()
  f.gateway.gate = current.promise
  f.gateway.spaces.set(1001, page([item(108, 1001)]))
  const next = f.monitor.refresh(1001)
  await settle()
  old.resolve()
  await previous
  expect(f.store.data.items).toEqual([])
  expect(f.monitor.state().authors[0].checkedAt).toBeUndefined()
  current.resolve()
  await next
  expect(f.gateway.calls).toEqual(['feed:', 'followed:1001', 'followed:1001', 'author:1001'])
  expect(f.store.data.items.map(i => i.id)).toEqual(['108'])
})

test('the follow feed\'s version of a cached item replaces a copy from the space feed', async () => {
  const f = await setup()
  await baseline(f, [item(100, 1001)])
  f.gateway.spaces.set(1002, page([item(60, 1002, 'draw', { images: [{ url: 'https://i0.hdslb.com/bfs/new_dyn/a.jpg' }] })], { following: [[1002, true]] }))
  await f.monitor.author(1002)
  expect(f.monitor.state().items.find(i => i.id === '60')!.text).toBe('')
  // Loading earlier follow-feed pages reaches the same id with its text.
  f.gateway.pages.p2 = page([item(60, 1002, 'draw', { text: '完整正文', images: [{ url: 'https://i0.hdslb.com/bfs/new_dyn/a.jpg' }] })], { offset: 'p3', hasMore: true })
  expect(await f.monitor.more()).toEqual({ added: 0, hasMore: false })
  expect(f.monitor.state().items.find(i => i.id === '60')!.text).toBe('完整正文')
  expect(f.store.data.items.find(i => i.id === '60')!.text).toBe('完整正文')
})

test('turning it off drops the baseline so turning it on again does not flood', async () => {
  const f = await setup()
  await baseline(f)
  f.monitor.configure({ ...ON, enabled: false })
  expect(f.monitor.state().status).toBe('off')
  expect(f.store.data.baseline).toBeUndefined()
  f.gateway.calls = []
  await f.monitor.poll()
  expect(f.gateway.calls).toEqual([])
  f.monitor.configure(ON)
  f.gateway.pages[''] = page([item(150, 1001), item(100, 1001)], { baseline: '150' })
  await f.monitor.poll()
  expect(f.gateway.calls).toEqual(['feed:'])
  expect(f.notices).toEqual([])
  // Kept items stay; what arrived while it was off counts as unread without a reminder.
  expect(f.monitor.state()).toMatchObject({ unread: 1, readMark: '100' })
})

const dirs: string[] = []
afterEach(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true }))) })

test('dynamics.json round-trips, coalesces writes and drops damaged entries one by one', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dynamics-store-')); dirs.push(dir)
  const file = join(dir, 'dynamics.json'), store = new DynamicsStore(file, 50)
  await store.load()
  expect(store.get()).toEqual(emptyDynamicsData())
  const data: DynamicsData = { ...emptyDynamicsData({ 21452505: 434334701 }), account: 12345, baseline: '1000000000000000000', cursor: 'abc_1', hasMore: true,
    readMark: '999999999999999999', authorRead: { 434334701: '999999999999999999' }, followed: { 434334701: { value: true, at: 1764000000000 } },
    items: [item('1000000000000000000', 434334701, 'forward', { publishedAt: 1764000000000, face: 'https://i0.hdslb.com/bfs/face/a.jpg', images: [{ url: 'https://i0.hdslb.com/bfs/new_dyn/b.jpg', width: 10, height: 20 }],
      origin: { ...item(5, 7, 'video', { video: { bvid: 'BV1xx4xxxxxx', cover: 'https://i0.hdslb.com/bfs/archive/c.jpg', duration: '01:00' } }) } }),
    item(4, 434334701, 'forward', { origin: null }), item(3, 434334701, 'live', { live: { roomId: 9, title: '直播', cover: 'https://i0.hdslb.com/bfs/live/d.jpg' }, pinned: true })] }
  store.save({ ...data, baseline: '1' }); store.save(data)
  await new Promise(resolve => setTimeout(resolve, 120))
  const written = JSON.parse(await readFile(file, 'utf8'))
  expect(written.version).toBe(3)
  const reopened = new DynamicsStore(file); await reopened.load()
  expect(reopened.get()).toEqual(data)
  // flush() writes what is still waiting.
  store.save({ ...data, readMark: '1000000000000000000' }); await store.flush()
  expect(JSON.parse(await readFile(file, 'utf8')).readMark).toBe('1000000000000000000')

  const damaged = { ...written, uids: { 1: 2, x: 3, 4: -1 }, account: 'me', baseline: '1e5', followed: { 5: { value: 'yes', at: 1 } },
    items: [written.items[0], { ...written.items[1], url: 'https://evil.example/4' }, { ...written.items[2], images: [{ url: 'https://evil.example/a.png' }] },
      { ...written.items[0] }, { ...written.items[2], id: '2', url: 'https://t.bilibili.com/2', extra: '<script>' }] }
  const parsed = parseDynamicsData(damaged)
  expect(parsed.uids).toEqual({ 1: 2 })
  expect(parsed.account).toBeUndefined(); expect(parsed.baseline).toBeUndefined(); expect(parsed.followed).toEqual({})
  expect(parsed.items.map(i => i.id)).toEqual(['1000000000000000000', '2'])
  expect(JSON.stringify(parsed)).not.toContain('script')
  for (const bad of [null, [], { version: 4 }, 'text']) expect(parseDynamicsData(bad)).toEqual(emptyDynamicsData())
  for (const catchUp of [{ offset: 'bad?', until: '1' }, { offset: 'abc', until: '2e3' }, { offset: 'abc', until: '101' }]) {
    expect(parseDynamicsData({ ...written, baseline: '100', catchUp }).catchUp).toBeUndefined()
  }
  await writeFile(file, '{ broken')
  const broken = new DynamicsStore(file); await broken.load()
  expect(broken.get()).toEqual(emptyDynamicsData())
})

test('stored counts, comment targets and partial copies round-trip; version 1 marks text-less 图文 for a re-read', () => {
  const stat = { like: 3, liked: true, comment: 2, forward: 0 }, reply = { oid: '123456', type: 11 }
  const full = item(10, 1001, 'draw', { text: '正文', stat, reply }), bare = item(9, 1001, 'draw', { images: [{ url: 'https://i0.hdslb.com/bfs/new_dyn/a.jpg' }] })
  const v2 = parseDynamicsData({ version: 2, ...emptyDynamicsData(), items: [full, { ...bare, partial: true }, item(8, 1001, 'draw')] })
  expect(v2.items.map(i => [i.id, i.partial, i.stat, i.reply])).toEqual([['10', undefined, stat, reply], ['9', true, undefined, undefined], ['8', undefined, undefined, undefined]])
  const v1 = parseDynamicsData({ version: 1, ...emptyDynamicsData(), items: [full, bare, item(8, 1001, 'draw', { title: '标题' }), item(7, 1001, 'forward', { origin: item(6, 5, 'draw') })] })
  expect(v1.items.map(i => [i.id, i.partial ?? false, i.origin?.partial ?? false])).toEqual([['10', false, false], ['9', true, false], ['8', false, false], ['7', false, true]])
  const withEmote = item(11, 1001, 'draw', { text: '你好[doge]', emotes: { '[doge]': { url: 'https://i0.hdslb.com/bfs/emote/a.png', large: true } } })
  expect(parseDynamicsData({ version: 2, ...emptyDynamicsData(), items: [withEmote] }).items[0].emotes).toEqual(withEmote.emotes)
  for (const bad of [{ stat: { like: -1, liked: true, comment: 0, forward: 0 } }, { stat: { like: 1 } }, { reply: { oid: 'x', type: 11 } }, { reply: { oid: '1', type: 0 } }, { partial: false },
    { emotes: { '[不在正文]': { url: 'https://i0.hdslb.com/bfs/emote/a.png' } } }, { text: '[x]', emotes: { '[x]': { url: 'https://evil.example/a.png' } } }, { text: '[x]', emotes: { '[x]': { url: 'https://i0.hdslb.com/a.png', large: 1 } } }])
    expect(parseDynamicsData({ version: 2, ...emptyDynamicsData(), items: [{ ...full, ...bad }] }).items).toEqual([])
})

test('favorites are looked up in one batch; the first round follows at once and misses fall back one by one', async () => {
  const batches: number[][] = []
  const f = await setup({ favorites: [...FAVORITES, { roomId: 3, name: '丙' }, { roomId: 4, name: '丁' }],
    batch: async rooms => { batches.push(rooms); return new Map([[1, 1001], [2, 1002], [3, 1003], [99, 5]]) } })
  expect(batches).toEqual([[1, 2, 3, 4]])
  // Room 4 was not in the answer: only it is asked for alone (and fails here).
  expect(f.resolved).toEqual([4])
  expect(f.monitor.state()).toMatchObject({ resolving: 1, authors: [{ uid: 1001 }, { uid: 1002 }, { uid: 1003 }] })
  expect(f.store.data.uids).toEqual({ 1: 1001, 2: 1002, 3: 1003 })
})

test('a failed batch lookup falls back to looking rooms up one by one', async () => {
  const f = await setup({ batch: async () => { throw new Error('网络错误') } })
  expect(f.resolved).toEqual([1, 2])
  expect(f.monitor.state().authors.map(a => a.uid)).toEqual([1001, 1002])
})

test('a partial copy never replaces a full one; a full one replaces a partial copy; partial authors are re-read once', async () => {
  const f = await setup()
  await baseline(f, [item(100, 1001, 'draw', { text: '完整正文' }), item(90, 1002, 'draw', { partial: true, images: [] })])
  // The baseline round finished: its repair read the author with a partial item, once (followed: the follow feed).
  await settle()
  expect(f.gateway.calls).toEqual(['feed:', 'followed:1002'])
  f.gateway.followed.set(1001, page([item(100, 1001, 'draw', { partial: true })]))
  f.advance(10 * 60_000)
  await f.monitor.author(1001)
  expect(f.monitor.state().items.find(i => i.id === '100')?.text).toBe('完整正文')
  f.gateway.followed.set(1002, page([item(90, 1002, 'draw', { text: '补全了' })]))
  await f.monitor.author(1002)
  const repaired = f.monitor.state().items.find(i => i.id === '90')
  expect(repaired).toMatchObject({ text: '补全了' })
  expect(repaired?.partial).toBeUndefined()
  // Later rounds do not repeat the repair.
  f.gateway.calls = []
  await f.monitor.poll()
  await settle()
  expect(f.gateway.calls).toEqual(['update:100'])
})

test('a like the user made updates the cached card and is kept; a fresh read replaces the copy', async () => {
  const f = await setup()
  const stat = { like: 5, liked: false, comment: 1, forward: 0 }
  await baseline(f, [item(100, 1001, 'draw', { text: '正文', stat })])
  f.monitor.patchLike('100', true)
  expect(f.monitor.state().items[0].stat).toEqual({ ...stat, like: 6, liked: true })
  expect(f.store.data.items[0].stat?.liked).toBe(true)
  f.monitor.patchLike('100', true)
  expect(f.monitor.state().items[0].stat?.like).toBe(6)
  f.monitor.patchLike('100', false)
  expect(f.monitor.state().items[0].stat).toEqual(stat)
  f.monitor.refreshItem(item(100, 1001, 'draw', { text: '正文', stat: { ...stat, comment: 9 } }))
  expect(f.monitor.state().items[0].stat?.comment).toBe(9)
  // Something not in the cache is not added by a fresh read.
  f.monitor.refreshItem(item(200, 1001))
  expect(f.monitor.state().items.map(i => i.id)).toEqual(['100'])
})

test('cards on screen get their counts read once each, newest request first, and not again within ten minutes', async () => {
  const reads: string[] = [], stat = (like: number) => ({ like, liked: false, comment: 1, forward: 0 })
  let fail: unknown
  const f = await setup({ detail: async id => { reads.push(id); if (fail) throw fail; return item(id, 1001, 'draw', { text: '正文', stat: stat(Number(id)) }) } })
  // 100 comes from the feed with counts (fresh); 90 and 80 were cached without.
  await baseline(f, [item(100, 1001, 'draw', { text: 'a', stat: stat(1) }), item(90, 1001, 'draw', { text: 'b' }), item(80, 1001, 'draw', { text: 'c' })])
  f.monitor.refreshStats(['100', '90', '999', 'x', '80'])
  await settle()
  expect(reads).toEqual(['90', '80'])
  expect(f.monitor.state().items.find(i => i.id === '90')?.stat?.like).toBe(90)
  f.monitor.refreshStats(['90', '80'])
  await settle()
  expect(reads).toEqual(['90', '80'])
  f.advance(10 * 60_000)
  // A newer request replaces what was still waiting.
  const gate = Promise.withResolvers<void>()
  const slow = f.monitor as unknown as { deps: { detail: (id: string) => Promise<DynamicItem> } }
  const original = slow.deps.detail
  slow.deps.detail = async id => { await gate.promise; return original(id) }
  f.monitor.refreshStats(['100', '90', '80'])
  await settle()
  // 100 is being read; 90 is dropped because the cards in view are now only 80.
  f.monitor.refreshStats(['80'])
  gate.resolve()
  await settle(); await settle()
  expect(reads.slice(2)).toEqual(['100', '80'])
  // Risk control pauses the reads like everything else.
  f.advance(10 * 60_000)
  fail = new BiliApiError(-352, '风控')
  f.monitor.refreshStats(['100', '90', '80'])
  await settle()
  expect(reads.slice(4)).toEqual(['100'])
  expect(f.monitor.state().status).toBe('paused')
  expect(() => f.monitor.refreshStats('90')).toThrow()
})
test('a count read that succeeds keeps the escalation of the follow feed\'s pause, and its counts are saved lazily', async () => {
  const stat = (like: number) => ({ like, liked: false, comment: 1, forward: 0 })
  const f = await setup({ detail: async id => item(id, 1001, 'draw', { text: '正文', stat: stat(7) }) })
  await baseline(f, [item(100, 1001, 'draw', { text: '正文', stat: stat(1) })])
  const lazy: boolean[] = []
  const save = f.store.save.bind(f.store)
  f.store.save = (data, later) => { lazy.push(!!later); save(data) }
  f.gateway.error = new BiliApiError(-352, '风控')
  await f.monitor.poll()
  expect(f.monitor.state()).toMatchObject({ status: 'paused', pausedUntil: f.clock.now + 10 * 60_000 })
  f.advance(10 * 60_000 + 1)
  f.monitor.refreshStats(['100'])
  await settle()
  expect(f.monitor.state().items[0].stat?.like).toBe(7)
  expect(lazy).toEqual([true])
  // Still limited: the second pause is the next step up, not the first one again.
  await f.monitor.poll()
  expect(f.monitor.state()).toMatchObject({ status: 'paused', pausedUntil: f.clock.now + 20 * 60_000 })
  // A like is saved at the usual pace.
  f.monitor.patchLike('100', true)
  expect(lazy).toEqual([true, false])
})

test('lazy saves wait longer, ride along with an ordinary one and are written by flush', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dynamics-store-')); dirs.push(dir)
  const file = join(dir, 'dynamics.json'), store = new DynamicsStore(file, 30, () => {}, 1500)
  const read = async () => JSON.parse(await readFile(file, 'utf8').catch(() => 'null'))
  // Polls instead of a fixed sleep (atomic writes with fsync can be slow under load), but gives up well before lazyMs.
  const written = async (readMark: string) => {
    const until = Date.now() + 800
    while (Date.now() < until) {
      if ((await read().catch(() => null))?.readMark === readMark) return readMark
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    return (await read().catch(() => null))?.readMark
  }
  const data = (readMark: string): DynamicsData => ({ ...emptyDynamicsData(), account: 1, readMark })
  store.save(data('100'), true)
  await new Promise(resolve => setTimeout(resolve, 80))
  expect(await read()).toBeNull()
  // An ordinary change brings the waiting write forward and carries both.
  store.save(data('101'))
  expect(await written('101')).toBe('101')
  // A lazy change after an ordinary one already waiting does not push it back.
  store.save(data('102')); store.save(data('103'), true)
  expect(await written('103')).toBe('103')
  store.save(data('104'), true)
  await store.flush()
  expect((await read())?.readMark).toBe('104')
})

test('a re-read that brings nothing new is neither saved nor pushed and keeps the cached object', async () => {
  const stat = { like: 5, liked: false, comment: 1, forward: 0 }
  let reply = item(100, 1001, 'draw', { text: '正文', stat })
  const f = await setup({ detail: async () => structuredClone(reply) })
  await baseline(f, [item(100, 1001, 'draw', { text: '正文', stat }), item(90, 1001, 'draw', { text: 'b', stat })])
  let saves = 0
  const save = f.store.save.bind(f.store)
  f.store.save = data => { saves++; save(data) }
  const before = f.monitor.state(), published = f.states.length
  f.advance(10 * 60_000)
  f.monitor.refreshStats(['100'])
  await settle()
  expect([f.states.length, saves]).toEqual([published, 0])
  expect(f.monitor.state().items[0]).toBe(before.items[0])
  f.monitor.refreshItem(structuredClone(reply))
  expect([f.states.length, saves]).toEqual([published, 0])
  // New counts replace only that card; the other keeps its object.
  reply = item(100, 1001, 'draw', { text: '正文', stat: { ...stat, like: 6 } })
  f.advance(10 * 60_000)
  f.monitor.refreshStats(['100'])
  await settle()
  expect([f.states.length, saves]).toEqual([published + 1, 1])
  const after = f.monitor.state()
  expect(after.items[0].stat?.like).toBe(6)
  expect(after.items[1]).toBe(before.items[1])
})

test('a failed round is on the status line until a round succeeds; a manual check that waited for it rejects', async () => {
  let offline = false
  const f = await setup({ ensureChecked: async () => { if (offline) throw new Error('获取登录状态失败：网络不通或超时') } })
  await baseline(f)
  expect(f.monitor.state()).not.toHaveProperty('failedAt')
  // The tab can grey out 立即检查 until then.
  expect(f.monitor.state().refreshAt).toBeUndefined()
  f.advance(60_000)
  f.gateway.error = new Error('网络连接失败')
  await expect(f.monitor.refresh()).rejects.toThrow('网络连接失败')
  expect(f.monitor.state()).toMatchObject({ status: 'ok', failedAt: f.clock.now, error: '网络连接失败', refreshAt: f.clock.now + 10_000, checkedAt: 1_000_000 })
  expect(f.states.at(-1)).toMatchObject({ failedAt: f.clock.now, error: '网络连接失败' })
  // Within ten seconds nothing is asked and nothing is said; afterwards it is allowed again.
  f.gateway.calls = []
  await f.monitor.refresh()
  expect(f.gateway.calls).toEqual([])
  f.advance(10_000)
  expect(f.monitor.state().refreshAt).toBeUndefined()
  // A manual check joining a background round shares its outcome.
  const background = f.monitor.poll()
  await expect(f.monitor.refresh()).rejects.toThrow('网络连接失败')
  await background
  // A Bilibili error is said without its advice to retry.
  f.advance(10_000)
  f.gateway.error = new BiliApiError(-500, 'B 站接口出错，请稍后重试', { brief: 'B 站接口出错' })
  await expect(f.monitor.refresh()).rejects.toThrow('B 站接口出错')
  expect(f.monitor.state().error).toBe('B 站接口出错')
  // The login state could not be checked: also a failed round.
  offline = true; f.advance(10_000)
  await expect(f.monitor.refresh()).rejects.toThrow('获取登录状态失败')
  expect(f.monitor.state()).toMatchObject({ failedAt: f.clock.now, error: '获取登录状态失败：网络不通或超时' })
  offline = false; f.gateway.error = undefined; f.advance(10_000)
  await f.monitor.refresh()
  expect(f.monitor.state()).not.toHaveProperty('failedAt')
  expect(f.monitor.state().checkedAt).toBe(f.clock.now)
  // Risk control and an expired login say so themselves; a failure before them is dropped.
  f.gateway.error = new Error('网络连接失败'); await f.monitor.poll()
  f.gateway.error = new BiliApiError(-352, '风控'); await f.monitor.poll()
  expect(f.monitor.state()).toMatchObject({ status: 'paused' })
  f.advance(10 * 60_000)
  expect(f.monitor.state()).toMatchObject({ status: 'ok' })
  expect(f.monitor.state()).not.toHaveProperty('failedAt')
  // Another account, and turning it off, start without one.
  f.gateway.error = new Error('网络连接失败'); await f.monitor.poll()
  expect(f.monitor.state().failedAt).toBe(f.clock.now)
  f.monitor.accountChanged()
  expect(f.monitor.state()).not.toHaveProperty('failedAt')
  await f.monitor.poll()
  expect(f.monitor.state().failedAt).toBe(f.clock.now)
  f.monitor.configure({ ...ON, enabled: false }); f.monitor.configure(ON)
  expect(f.monitor.state()).not.toHaveProperty('failedAt')
  // With every favorite muted nothing is checked, so an earlier failure is not shown.
  await f.monitor.poll()
  expect(f.monitor.state().failedAt).toBe(f.clock.now)
  f.monitor.setFavorites(FAVORITES.map(favorite => ({ ...favorite, dynamics: false })))
  await f.monitor.poll()
  expect(f.monitor.state()).not.toHaveProperty('failedAt')
})

test('a selected author\'s 立即检查 says until when it does nothing', async () => {
  const f = await setup()
  await baseline(f)
  await f.monitor.refresh(1001)
  expect(f.monitor.state().authors.map(a => [a.uid, a.refreshAt])).toEqual([[1001, f.clock.now + 10_000], [1002, undefined]])
  f.advance(10_000)
  expect(f.monitor.state().authors[0].refreshAt).toBeUndefined()
})

test('the first check of a run follows the favorites at once instead of waiting a whole interval', async () => {
  const gateway = new FakeGateway(), store = new MemoryStore()
  store.data = { ...emptyDynamicsData({ 1: 1001 }), account: 10, baseline: '100', checkedAt: 123 }
  const states: DynamicsState[] = []
  const monitor = new DynamicsMonitor({ gateway, store, uid: () => 10, resolveUid: async () => 1001, publish: state => states.push(state), notify: () => {},
    random: () => 0.5, pause: async () => {}, publishMs: 0, log: () => {} })
  jest.useFakeTimers()
  try {
    monitor.configure(ON)
    // The last check of an earlier run is shown until this run's first one ends.
    expect(monitor.state().checkedAt).toBe(123)
    // Startup: the window has not sent its favorites yet, so this round finds no one to look for.
    await monitor.poll()
    expect(gateway.calls).toEqual([])
    monitor.setFavorites([{ roomId: 1, name: '甲' }])
    jest.advanceTimersByTime(499)
    expect(monitor.state().checking).toBeUndefined()
    expect(gateway.calls).toEqual([])
    await advanceToPoll(monitor, 1)
    expect(gateway.calls).toEqual(['update:100'])
    expect(monitor.state().checkedAt).toBeGreaterThan(123)
    expect(store.data.checkedAt).toBe(monitor.state().checkedAt)
    // A running check is visible in the state.
    expect(states.some(state => state.checking)).toBe(true)
    expect(monitor.state().checking).toBeUndefined()
    // Later favorites changes leave the schedule alone.
    gateway.calls = []
    monitor.setFavorites([{ roomId: 1, name: '甲' }, { roomId: 2, name: '乙' }])
    await Promise.resolve() // resolve the new favorite's uid
    jest.advanceTimersByTime(ON.pollSeconds * 1000 - 1)
    expect(monitor.state().checking).toBeUndefined()
    expect(gateway.calls).toEqual([])
    await advanceToPoll(monitor, 1)
    expect(gateway.calls).toEqual(['update:100'])
  } finally { monitor.dispose(); jest.useRealTimers() }
})

test('notifications follow current subscriptions even during a feed read', async () => {
  for (const action of ['remove', 'mute', 'readd', 'filter', 'empty', 'keep']) {
    const f = await setup()
    await baseline(f)
    f.gateway.count = 2
    let reply!: (value: DynamicFeedPage) => void
    f.gateway.feed = () => new Promise(resolve => { reply = resolve })
    const pending = f.monitor.poll()
    await settle()
    if (action === 'mute') f.monitor.setFavorites([{ ...FAVORITES[0], dynamics: false }, FAVORITES[1]])
    if (action === 'remove' || action === 'readd') f.monitor.setFavorites([FAVORITES[1]])
    if (action === 'readd' || action === 'keep') f.monitor.setFavorites(FAVORITES)
    if (action === 'filter') f.monitor.configure({ ...ON, kinds: { ...ON.kinds, video: false } })
    if (action === 'empty') f.monitor.setFavorites([])
    reply(page([item(102, 1001), item(101, 1002, 'word')]))
    await pending
    expect(f.notices.flatMap(n => n.items.map(i => i.uid))).toEqual(action === 'empty' ? [] : action === 'keep' ? [1001, 1002] : [1002])
    f.monitor.dispose()
  }
})

test('a batch or a single room refusal stops resolution through a disable/enable cycle', async () => {
  for (const batched of [true, false]) {
    let calls = 0, now = 1_000_000, refused = true
    const resolve = async () => { calls++; if (refused) throw new BiliApiError(429, 'slow down'); return 1001 }
    const monitor = new DynamicsMonitor({ gateway: new FakeGateway(), store: new MemoryStore(), uid: () => 10,
      resolveUid: resolve, ...(batched ? { resolveUids: async () => { await resolve(); return new Map([[1, 1001]]) } } : {}),
      publish: () => {}, notify: () => {}, autoPoll: false, pause: async () => {}, now: () => now, log: () => {} })
    monitor.configure(ON)
    monitor.setFavorites(Array.from({ length: 40 }, (_, i) => ({ roomId: i + 1, name: '' })))
    await settle()
    expect(calls).toBe(1)
    monitor.configure({ ...ON, enabled: false }); monitor.configure(ON)
    monitor.setFavorites(FAVORITES)
    await monitor.poll()
    expect(calls).toBe(1)
    expect(monitor.state().status).toBe('paused')
    refused = false; now += 600_001
    await monitor.poll(); await settle()
    expect(monitor.state().resolving).toBe(0)
    monitor.dispose()
  }
})

test('unverified, expired and switched accounts expose only public room mappings', async () => {
  const store = new MemoryStore()
  store.data = { ...emptyDynamicsData({ 1: 1001 }), account: 10, items: [item(101, 1001)], baseline: '101', readMark: '100',
    followed: { 1001: { value: true, at: Date.now() } } }
  let uid = 10, verify!: () => void
  const checked = new Promise<void>(resolve => { verify = resolve })
  const gateway = new FakeGateway()
  const monitor = new DynamicsMonitor({ gateway, store, uid: () => uid, ensureChecked: () => checked, resolveUid: async () => 1001,
    publish: () => {}, notify: () => {}, autoPoll: false, log: () => {} })
  monitor.configure({ ...ON, enabled: false }); monitor.setFavorites([FAVORITES[0]])
  const hidden = () => {
    const state = monitor.state()
    expect(state).toMatchObject({ authors: [{ uid: 1001, unread: 0 }], unread: 0, items: [], authorRead: {} })
    expect(state.authors[0].followed).toBeUndefined()
    expect(state.readMark).toBeUndefined()
  }
  hidden(); verify(); await checked
  expect(monitor.state().unread).toBe(1)
  uid = 0; hidden(); uid = 11; hidden()
  uid = 10; monitor.configure(ON); gateway.error = new BiliApiError(-101, 'expired')
  await monitor.poll(); hidden()
  monitor.dispose()
})

test('statistics timestamps are bounded to the retained feed', async () => {
  const f = await setup()
  await baseline(f)
  f.gateway.count = 20
  for (let n = 0; n < 25; n++) {
    f.gateway.pages[''] = page(Array.from({ length: 20 }, (_, i) => item(120 + n * 20 - i, 1001, 'video', { stat: { like: 1, liked: false, comment: 1, forward: 1 } })))
    await f.monitor.poll()
  }
  const ids = f.monitor.state().items.map(i => i.id)
  expect(ids.length).toBe(300)
  expect(new Set(f.monitor['statAt'].keys())).toEqual(new Set(ids))
  f.monitor.dispose()
})

test('in-app-only favorites are removed before summarising a mixed notification, including large offline batches', async () => {
  const f = await setup()
  await baseline(f)
  const g = await setup({ store: f.store, settings: { ...ON, system: true },
    favorites: [{ ...FAVORITES[0], appOnly: true }, { ...FAVORITES[1], live: false }] })
  g.gateway.count = 22
  g.gateway.pages[''] = page([...Array.from({ length: 21 }, (_, i) => item(122 - i, 1001)), item(101, 1002), item(100, 1001)], { baseline: '122' })
  await g.monitor.poll()
  expect(g.notices[0]).toEqual({ count: 22, authors: 2, summary: true, items: [] })
  expect(g.systemNotices).toEqual([{ count: 1, authors: 1, summary: true, items: [expect.objectContaining({ id: '101' })] }])
  g.gateway.count = 1
  g.gateway.pages[''] = page([item(123, 1001), item(122, 1001)], { baseline: '123' })
  await g.monitor.poll()
  expect(g.notices).toHaveLength(2)
  expect(g.systemNotices).toHaveLength(1)
})

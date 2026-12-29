import { expect, test } from 'bun:test'
import { LiveMonitor } from '../src/main/live-monitor'
import { DEFAULT_LIVE_REMINDERS, normalizeLiveReminders, validLiveReminders, type LiveStartedNotice } from '../src/shared/live'
import type { RoomInfo } from '../src/shared/types'
import { SettingsStore } from '../src/main/settings'
import { mkdtemp, writeFile, rm, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const room = (roomId = 456, liveStatus: 0 | 1 | 2 = 0, title = '今天的直播'): RoomInfo =>
  ({ roomId, shortId: 0, anchorUid: roomId + 100, anchorName: `主播 ${roomId}`, title, liveStatus })
function fixture(load: (id: number) => Promise<RoomInfo> = async id => room(id)) {
  let now = 1000
  const notices: LiveStartedNotice[] = [], changes: unknown[] = []
  const monitor = new LiveMonitor({ load, notify: n => notices.push(n), publish: p => changes.push(p), now: () => now, autoPoll: false })
  return { monitor, notices, changes, advance: (ms: number) => { now += ms } }
}

test('a restored column corrects the baseline without signalling a reservation or reporting a new start', async () => {
  const published: string[] = [], notices: LiveStartedNotice[] = []
  const monitor = new LiveMonitor({ load: async id => room(id), autoPoll: false,
    notify: n => notices.push(n), publish: ([info], source) => published.push((source ?? 'normal') + ':' + info.title) })
  monitor.configure({ ...DEFAULT_LIVE_REMINDERS, enabled: true, opened: true })
  monitor.open(room(456, 0, '旧标题'))
  await monitor.refresh(456, async () => room(456, 1, '新标题'), 'resume')
  expect(published).toEqual(['normal:旧标题', 'resume:新标题'])
  expect(monitor.snapshots()[0]).toMatchObject({ title: '新标题', liveStatus: 1 })
  expect(notices).toEqual([])
  monitor.status({ roomId: 456, state: 'connected', liveStatus: 0 })
  monitor.status({ roomId: 456, state: 'connected', liveStatus: 1 })
  expect(notices).toHaveLength(1)
  monitor.dispose()
})

test('opened rooms establish a baseline; live pushes notify once and share favorite deduplication/cooldown', () => {
  const { monitor, notices, changes, advance } = fixture()
  monitor.setFavorites([{ roomId: 456, name: '晚间频道' }])
  monitor.open(room()); monitor.status({ roomId: 456, state: 'connected' })
  monitor.status({ roomId: 456, state: 'connected', liveStatus: 2 })
  expect(notices).toHaveLength(0)
  monitor.status({ roomId: 456, state: 'connected', title: '新标题' })
  monitor.status({ roomId: 456, state: 'connected', liveStatus: 1 })
  expect(notices).toHaveLength(1)
  expect(notices[0]).toMatchObject({ name: '晚间频道', title: '新标题' })
  const count = changes.length
  for (let i = 0; i < 10; i++) monitor.status({ roomId: 456, state: 'connected', liveStatus: 1 })
  monitor.status({ roomId: 456, state: 'reconnecting' })
  monitor.status({ roomId: 456, state: 'connected', liveStatus: 1 })
  expect(changes).toHaveLength(count)
  expect(notices).toHaveLength(1)
  monitor.status({ roomId: 456, state: 'connected', liveStatus: 0 })
  monitor.status({ roomId: 456, state: 'connected', liveStatus: 1 })
  expect(notices).toHaveLength(1)
  advance(300_000)
  monitor.status({ roomId: 456, state: 'connected', liveStatus: 0 })
  monitor.status({ roomId: 456, state: 'connected', liveStatus: 1 })
  expect(notices).toHaveLength(2)
  monitor.dispose()
})

test('favorites are checked with the drawer closed; initial live/replay and network failures are not starts', async () => {
  let value = room(456, 1), fail = false
  const { monitor, notices } = fixture(async () => { if (fail) throw Error('offline network'); return value })
  monitor.setFavorites([{ roomId: 456, name: '' }])
  await monitor.poll(); expect(notices).toHaveLength(0)
  fail = true; await monitor.poll(); expect(monitor.snapshots()[0].liveStatus).toBe(1)
  fail = false; await monitor.poll(); expect(notices).toHaveLength(0)
  value = room(456, 2); await monitor.poll(); expect(notices).toHaveLength(0)
  value = room(456, 1); await monitor.poll(); expect(notices).toHaveLength(1)
  monitor.dispose()
})

test('initially live opened rooms, disabled scopes, enabling on an already live room do not alert', async () => {
  const { monitor, notices } = fixture(async id => room(id, 1))
  monitor.configure({ ...DEFAULT_LIVE_REMINDERS, opened: false })
  monitor.open(room(456, 1)); monitor.status({ roomId: 456, state: 'connected', liveStatus: 1 })
  monitor.open(room(457)); monitor.status({ roomId: 457, state: 'connected', liveStatus: 1 })
  expect(notices).toHaveLength(0)
  monitor.configure({ ...DEFAULT_LIVE_REMINDERS })
  monitor.status({ roomId: 457, state: 'connected', liveStatus: 1 })
  expect(notices).toHaveLength(0)
  monitor.status({ roomId: 457, state: 'connected', liveStatus: 0 })
  monitor.status({ roomId: 457, state: 'connected', liveStatus: 1 })
  expect(notices).toHaveLength(1)
  monitor.configure({ ...DEFAULT_LIVE_REMINDERS, enabled: false })
  monitor.status({ roomId: 456, state: 'connected', liveStatus: 0 })
  monitor.status({ roomId: 456, state: 'connected', liveStatus: 1 })
  expect(notices).toHaveLength(1)
  monitor.dispose()
})

test('background favorite polling never opens extra connections or polls connected opened rooms', async () => {
  const calls: number[] = []
  const { monitor } = fixture(async id => { calls.push(id); return room(id) })
  monitor.setFavorites([{ roomId: 456, name: '' }, { roomId: 457, name: '' }])
  monitor.open(room()); monitor.status({ roomId: 456, state: 'connected' })
  await monitor.poll(); expect(calls).toEqual([457])
  monitor.close(456); await monitor.poll(); expect(calls).toEqual([457, 456, 457])
  monitor.setFavorites([]); await monitor.poll(); expect(calls).toHaveLength(3)
  expect(monitor.snapshots()).toEqual([])
  monitor.dispose()
})

test('late HTTP results cannot undo websocket title/live changes or removed and re-added favorites', async () => {
  let resolve!: (value: RoomInfo) => void
  const { monitor, notices } = fixture(() => new Promise(r => { resolve = r }))
  monitor.setFavorites([{ roomId: 456, name: '' }]); monitor.open(room())
  const pending = monitor.poll()
  monitor.status({ roomId: 456, state: 'connected', title: '实时标题', liveStatus: 1 })
  resolve(room()); await pending
  expect(monitor.snapshots()[0]).toMatchObject({ title: '实时标题', liveStatus: 1 })
  expect(notices).toHaveLength(1)
  monitor.close(456)
  const old = monitor.poll()
  monitor.setFavorites([]); monitor.setFavorites([{ roomId: 456, name: '重新收藏' }])
  resolve(room(456, 1)); await old
  expect(monitor.snapshots()).toEqual([])
  monitor.dispose()
})

test('poll rounds are coalesced, bounded to three requests, and disposed work never publishes', async () => {
  let concurrent = 0, maximum = 0, calls = 0
  const { monitor, changes } = fixture(async id => {
    calls++; maximum = Math.max(maximum, ++concurrent)
    await Bun.sleep(2); concurrent--; return room(id)
  })
  monitor.setFavorites(Array.from({ length: 12 }, (_, i) => ({ roomId: i + 1, name: '' })))
  const first = monitor.poll(); expect(monitor.poll()).toBe(first)
  await first; expect(maximum).toBe(3); expect(calls).toBe(12)
  const before = changes.length, last = monitor.poll(); monitor.dispose(); await last
  expect(changes).toHaveLength(before)
})

test('manual refresh synchronizes metadata but preserves a newer push received during the request', async () => {
  const { monitor, notices } = fixture()
  monitor.open(room())
  let resolve!: (value: RoomInfo) => void
  const pending = monitor.refresh(456, () => new Promise(r => { resolve = r }))
  monitor.status({ roomId: 456, state: 'connected', title: '较新的标题', liveStatus: 1 })
  resolve(room()); expect(await pending).toMatchObject({ title: '较新的标题', liveStatus: 1 })
  expect(notices).toHaveLength(1)
  await monitor.refresh(456, async () => room(456, 1, '手动刷新标题'))
  expect(monitor.snapshots()[0].title).toBe('手动刷新标题')
  const stale = monitor.refresh(456, () => new Promise(r => { resolve = r }))
  monitor.close(456); monitor.open(room(456, 1, '重新打开的标题'))
  resolve(room()); expect(await stale).toMatchObject({ title: '重新打开的标题', liveStatus: 1 })
  monitor.dispose()
})

test('new favorite eligibility, scope changes and master switch keep a connected room baseline usable', () => {
  const { monitor, notices } = fixture()
  monitor.configure({ ...DEFAULT_LIVE_REMINDERS, opened: false })
  monitor.open(room()); monitor.status({ roomId: 456, state: 'connected' })
  monitor.setFavorites([{ roomId: 456, name: '收藏' }])
  monitor.status({ roomId: 456, state: 'connected', liveStatus: 1 })
  expect(notices).toHaveLength(1)
  monitor.setFavorites([])
  monitor.status({ roomId: 456, state: 'connected', liveStatus: 0 })
  monitor.status({ roomId: 456, state: 'connected', liveStatus: 1 })
  expect(notices).toHaveLength(1)
  monitor.dispose()
})

test('notification settings migrate safely, persist the chosen corner and reject malformed input', async () => {
  expect(normalizeLiveReminders(undefined)).toEqual(DEFAULT_LIVE_REMINDERS)
  expect(normalizeLiveReminders({ enabled: false, pollSeconds: '30' })).toMatchObject({ enabled: false, pollSeconds: 60 })
  expect(validLiveReminders(DEFAULT_LIVE_REMINDERS)).toBe(true)
  for (const pollSeconds of [0, 29, 301, 60.1, '60']) expect(validLiveReminders({ ...DEFAULT_LIVE_REMINDERS, pollSeconds })).toBe(false)
  for (const position of ['center', '', null, 1]) {
    expect(normalizeLiveReminders({ position }).position).toBe('top-left')
    expect(validLiveReminders({ ...DEFAULT_LIVE_REMINDERS, position })).toBe(false)
  }
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-reminder-position-')), file = join(dir, 'settings.json')
  try {
    // Existing installations have no position field. Keep their reminder preferences while adding the default.
    await writeFile(file, JSON.stringify({ liveReminders: { enabled: false, favorites: true, opened: false, system: true, pollSeconds: 120 } }))
    const settings = new SettingsStore(file); await settings.load()
    expect(settings.get().liveReminders).toEqual({ enabled: false, favorites: true, opened: false, system: true, pollSeconds: 120, position: 'top-left' })
    for (const position of ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const) {
      await settings.update({ liveReminders: { ...settings.get().liveReminders, position } })
      const reopened = new SettingsStore(file); await reopened.load()
      expect(reopened.get().liveReminders.position).toBe(position)
    }
  } finally { await rm(file, { force: true }); await rmdir(dir) }
  const { monitor } = fixture()
  for (const v of [null, {}, [{ roomId: -1, name: '' }], [{ roomId: 1, name: 123 }]]) expect(() => monitor.setFavorites(v)).toThrow()
  monitor.dispose()
})

test('the production scheduler starts with a quiet poll and does not restart for unchanged favorite subscriptions', async () => {
  let calls = 0
  const monitor = new LiveMonitor({ load: async id => { calls++; return room(id) }, publish: () => {}, notify: () => { throw Error('initial poll must be quiet') } })
  monitor.setFavorites([{ roomId: 456, name: '' }])
  await Bun.sleep(20); expect(calls).toBe(1)
  monitor.setFavorites([{ roomId: 456, name: '改名' }])
  await Bun.sleep(10); expect(calls).toBe(1)
  monitor.configure({ ...DEFAULT_LIVE_REMINDERS, position: 'top-left' })
  monitor.setFavorites([{ roomId: 456, name: '改名', appOnly: true }, { roomId: 457, name: '乙', live: false }])
  await Bun.sleep(10); expect(calls).toBe(1)
  monitor.setFavorites([{ roomId: 456, name: '改名', appOnly: true }, { roomId: 457, name: '乙' }])
  await Bun.sleep(20); expect(calls).toBe(2) // only the newly enabled favorite
  monitor.setFavorites([{ roomId: 456, name: '改名' }, { roomId: 457, name: '乙', live: false }])
  await Bun.sleep(10); expect(calls).toBe(2)
  monitor.configure({ ...DEFAULT_LIVE_REMINDERS, enabled: false })
  await monitor.poll(); expect(calls).toBe(2)
  monitor.dispose()
})

test('favourites are polled twenty to a request; single lookups are rare, and a refusal pauses every request', async () => {
  const { BiliApiError } = await import('../src/main/bili/http')
  const { REFUSED_PAUSE_MS } = await import('../src/main/live-monitor')
  let now = 1000, refuse = false
  const batches: number[][] = [], singles: number[] = [], notices: LiveStartedNotice[] = []
  const live = new Set<number>()
  const monitor = new LiveMonitor({
    load: async id => { singles.push(id); return { ...room(id, live.has(id) ? 1 : 0), ...(id === 7 ? {} : { anchorFace: 'https://i0.hdslb.com/a.jpg' }) } },
    loadMany: async ids => {
      batches.push(ids)
      if (refuse) throw new BiliApiError(-352, 'risk')
      // Room 45 is not returned (a room the endpoint does not know).
      return new Map(ids.filter(id => id !== 45).map(id => [id, { roomId: id, anchorName: `主播 ${id}`, title: '标题', liveStatus: live.has(id) ? 1 as const : 0 as const }]))
    },
    notify: n => notices.push(n), publish: () => {}, now: () => now, autoPoll: false,
  })
  monitor.setFavorites(Array.from({ length: 45 }, (_, i) => ({ roomId: i + 1, name: `收藏 ${i + 1}` })))
  await monitor.poll()
  expect(batches.map(ids => ids.length)).toEqual([20, 20, 5])
  // Once each: the batch has no avatar, and room 45 was not in it.
  expect([...singles].sort((a, b) => a - b)).toEqual(Array.from({ length: 45 }, (_, i) => i + 1))
  batches.length = 0; singles.length = 0
  live.add(3); now += 60_000
  await monitor.poll()
  expect(batches).toHaveLength(3)
  // Avatars are known now. Room 7 has none and room 45 is still missing: neither is asked again within ten minutes.
  expect(singles).toEqual([])
  expect(notices.map(n => n.roomId)).toEqual([3])
  now += 10 * 60_000
  await monitor.poll()
  expect([...singles].sort((a, b) => a - b)).toEqual([7, 45])

  batches.length = 0; singles.length = 0; refuse = true; now += 60_000
  await monitor.poll()
  // The first refusal ends the round: the other two batches and every single lookup are not sent.
  expect(batches).toHaveLength(1)
  refuse = false; live.add(4); now += 60_000
  await monitor.poll()
  expect(batches).toHaveLength(1)
  now += REFUSED_PAUSE_MS
  await monitor.poll()
  expect(batches).toHaveLength(4)
  expect(notices.map(n => n.roomId)).toEqual([3, 4])
  monitor.dispose()
})

test('the batch reader keeps requested rooms with a known state and ignores the rest', async () => {
  const { parseRoomBase } = await import('../src/main/bili/room')
  const parsed = parseRoomBase({ by_room_ids: {
    1: { room_id: 1, live_status: 1, title: '直播中', uname: '甲' },
    2: { room_id: 2, live_status: 0, title: 5, uname: null },
    3: { room_id: 3, live_status: 9, title: 'x', uname: 'y' },
    4: { room_id: 44, live_status: 1, title: 'x', uname: 'y' },
    9: { room_id: 9, live_status: 1, title: 'x', uname: 'y' },
    5: null,
  } }, [1, 2, 3, 4, 5])
  expect([...parsed]).toEqual([[1, { roomId: 1, liveStatus: 1, title: '直播中', anchorName: '甲' }], [2, { roomId: 2, liveStatus: 0, title: '', titleUnavailable: true, anchorName: '' }]])
  expect(parseRoomBase(null, [1]).size).toBe(0)
  expect(parseRoomBase({ by_room_ids: [] }, [1]).size).toBe(0)
})

test('an unknown title keeps the last known value, while a confirmed empty title clears it', async () => {
  const { monitor } = fixture()
  const unknown = { ...room(456, 1, ''), titleUnavailable: true }
  monitor.open(unknown)
  expect(monitor.snapshots()[0].titleUnavailable).toBe(true)
  monitor.status({ roomId: 456, state: 'connected', title: '标题' })
  expect((await monitor.refresh(456, async () => unknown)).title).toBe('标题')
  expect(monitor.snapshots()[0].titleUnavailable).toBeFalsy()
  await monitor.refresh(456, async () => room(456, 1, ''))
  expect(monitor.snapshots()[0].title).toBe('')
  monitor.dispose()
})

test('the live, recording and UID batch readers share one cooldown for their room endpoint', async () => {
  const { roomUids } = await import('../src/main/bili/dynamics')
  const { roomsBaseInfo } = await import('../src/main/bili/room')
  const { initHttp } = await import('../src/main/bili/http')
  const { ROOM_PAUSE_MS } = await import('../src/main/bili/room-base')
  const original = fetch, clock = Date.now
  let now = 10000, calls = 0
  try {
    Date.now = () => now
    initHttp({ get: () => '', header: () => '', applySetCookie: () => false } as any)
    globalThis.fetch = (async () => {
      if (!calls++) return new Response(null, { status: 429 })
      return Response.json({ code: 0, data: { by_room_ids: { 1: { room_id: 1, uid: 22, live_status: 1, title: '' } } } })
    }) as typeof fetch
    await expect(roomUids([1])).rejects.toThrow('429')
    await expect(roomsBaseInfo([1])).rejects.toThrow('429')
    expect(calls).toBe(1)
    now += ROOM_PAUSE_MS
    expect((await roomsBaseInfo([1])).get(1)?.title).toBe('')
    expect(calls).toBe(2)
  } finally { globalThis.fetch = original; Date.now = clock }
})

test('an individual opt-out wins in both scopes, keeps live status current and never resets the cooldown', async () => {
  const calls: number[] = [], alerts: [number, boolean][] = []
  const monitor = new LiveMonitor({ autoPoll: false, load: async id => { calls.push(id); return room(id) },
    publish: () => {}, notify: (notice, system) => alerts.push([notice.roomId, system]) })
  const a = { roomId: 456, name: '甲' }, b = { roomId: 457, name: '乙', live: false }
  monitor.setFavorites([{ ...a, live: false }, b])
  monitor.open(room())
  const push = (liveStatus: 0 | 1) => monitor.status({ roomId: 456, state: 'connected', liveStatus })
  push(1)
  expect(monitor.snapshots()[0].liveStatus).toBe(1)
  await monitor.poll()
  expect(calls).toEqual([])
  monitor.setFavorites([{ ...a, appOnly: true, dynamics: false }, b])
  push(1)
  expect(alerts).toEqual([])
  push(0); push(1)
  expect(alerts).toEqual([[456, false]])
  monitor.setFavorites([{ ...a, live: false }, b])
  push(0)
  monitor.setFavorites([a, b])
  push(1)
  expect(alerts).toHaveLength(1)
  monitor.setFavorites([])
  monitor.open(room(457)); monitor.status({ roomId: 457, state: 'connected', liveStatus: 1 })
  expect(alerts.at(-1)).toEqual([457, true])
  monitor.dispose()
})

test('a pending poll cannot deliver after opt-out or convert a new subscription into a false alert', async () => {
  let release!: (value: RoomInfo) => void
  const { monitor, notices } = fixture(() => new Promise(resolve => { release = resolve }))
  const favorite = { roomId: 456, name: '甲' }
  monitor.setFavorites([favorite])
  const first = monitor.poll()
  release(room()); await first
  const stale = monitor.poll()
  monitor.setFavorites([{ ...favorite, live: false }])
  monitor.setFavorites([favorite])
  release(room(456, 1)); await stale
  const fresh = monitor.poll()
  release(room(456, 1)); await fresh
  expect(notices).toEqual([])
  expect(monitor.snapshots()[0].liveStatus).toBe(1)
  for (const bad of [{ live: 1 }, { appOnly: 'no' }, { dynamics: null }]) {
    expect(() => monitor.setFavorites([{ ...favorite, ...bad }])).toThrow('无效的收藏列表')
  }
  monitor.dispose()
})

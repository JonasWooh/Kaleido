import { expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { diskSpace, SpaceEstimates, WriteRate } from '../src/main/recorder/space'
import { MIN_RECORD_FREE_BYTES as reserve, timeLeft } from '../src/shared/recorder'
import { spaceLine } from '../src/renderer/src/recorderRoom'

test('separate directories on the same filesystem share the capacity read for just this tick', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-storage-'))
  try {
    const left = join(dir, 'one'), right = join(dir, 'two')
    expect((await diskSpace(join(left, 'nested')))?.freeBytes).toBeGreaterThan(0)
    await mkdir(left); await mkdir(right)
    const cache = new Map<bigint, Promise<number>>()
    const [a, b] = await Promise.all([diskSpace(dir, left, cache), diskSpace(dir, right, cache)])
    expect(a?.device).toBe((await stat(left, { bigint: true })).dev)
    expect(a).toEqual(b)
    expect(cache.size).toBe(1)
    await rm(right, { recursive: true })
    // Gone after a move: the parent is suitable for a new file but cannot
    // tell the remaining capacity of an open recording on that device.
    expect(await diskSpace(dir, right, cache).catch(() => undefined)).toBeUndefined()
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('only complete disk writes contribute, including the tail of a split; wall time and device changes restart sampling', () => {
  const rate = new WriteRate('a')
  const a = { written: 0, closed: false }
  rate.track(a)
  expect(rate.sample(0, 3n)).toBeUndefined()
  a.written = 100_000
  expect(rate.sample(1000, 3n)).toBeUndefined()
  a.written += 120_000
  expect(rate.sample(11000, 3n)).toBe(12000)
  const b = { written: 200_000, closed: false }
  rate.track(b)
  a.written += 40_000
  expect(rate.sample(21000, 3n)).toBe(18000)
  a.closed = true
  a.written += 10_000
  b.written += 50_000
  expect(rate.sample(31000, 3n)).toBe(14000)
  b.written += 180_000
  expect(rate.sample(41000, 3n)).toBe(15000)
  expect(rate.sample(41000, 3n)).toBe(15000)
  expect(rate.sample(101001, 3n)).toBeUndefined()
  b.written += 25_000
  expect(rate.sample(113501, 3n)).toBe(2000)
  expect(rate.sample(123501, 4n)).toBeUndefined()
  b.written += 20_000
  expect(rate.sample(133501, 4n)).toBe(2000)
  expect(rate.sample(123000, 4n)).toBeUndefined()
  expect(rate.sample(125000, undefined)).toBeUndefined()
  expect(rate.sample(135000, 4n)).toBeUndefined()
})

test('the rolling minute forgets an initial burst and cannot turn zero speed into unlimited time', () => {
  const rate = new WriteRate('a'), file = { written: 1, closed: false }
  rate.track(file)
  rate.sample(0, 1n)
  file.written += 60000
  rate.sample(10000, 1n)
  for (let i = 2; i <= 7; i++) {
    file.written += 10000
    const value = rate.sample(10000 * i, 1n)
    if (i === 7) expect(value).toBe(1000)
  }
  for (let i = 8; i < 13; i++) rate.sample(10000 * i, 1n)
  expect(rate.sample(130000, 1n)).toBeUndefined()
})

test('eight recordings, separate volumes, a missing reading and a new room that has not yet measured its rate', () => {
  const estimates = new SpaceEstimates()
  const rows = Array.from({ length: 8 }, (_, i) => ({
    roomId: i + 1, rate: (i + 1) * 1000,
    disk: { device: i < 6 ? 123456789123456789n : 123456789123456790n, freeBytes: reserve + 21_000 * 1200 }
  }))
  estimates.update(rows, 0)
  expect(estimates.current).toEqual([
    { rooms: [1, 2, 3, 4, 5, 6], rate: 21000, freeBytes: reserve + 21_000 * 1200, remainingMs: 1200000, warning: 1 },
    { rooms: [7, 8], rate: 15000, freeBytes: reserve + 21_000 * 1200, remainingMs: 1680000, warning: 2 },
  ])
  estimates.update([...rows.slice(0, 6), { ...rows[6], rate: undefined }, rows[7]], 10000)
  expect(estimates.current[1].remainingMs).toBeUndefined()
  expect(estimates.current[0].warning).toBe(1)
  estimates.update([...rows.slice(0, 6), { roomId: 7 }, { roomId: 8, disk: { freeBytes: 2 * reserve } }], 20000)
  expect(estimates.current[0]).toMatchObject({ unavailable: true, rooms: [1, 2, 3, 4, 5, 6] })
  expect(estimates.current[0].remainingMs).toBeUndefined()
  expect(estimates.current.slice(1).every(row => !row.warning && row.remainingMs === undefined)).toBe(true)
  estimates.update([...rows.slice(0, 6), { roomId: 7, disk: { device: 2n } }], 30000)
  expect(estimates.current[0].warning).toBe(1)
  expect(estimates.current[1].remainingMs).toBeUndefined()
  estimates.invalidate(1)
  expect(estimates.current.some(row => row.rooms.includes(1))).toBe(false)
})

test('one notice per threshold and disk, rearm only after a full minute clear of the warning, or after all writers end', () => {
  const estimates = new SpaceEstimates()
  const collect = (now: number, seconds: number) => {
    estimates.update([1, 2].map(roomId => ({ roomId, rate: 500, disk: { device: 6n, freeBytes: reserve + seconds * 1000 } })), now)
    return estimates.current[0]
  }
  expect(collect(0, 1801).warning).toBeUndefined()
  expect(collect(10000, 1800).warning).toBe(1)
  expect(collect(20000, 1801).warning).toBeUndefined()
  expect(collect(30000, 1799).warning).toBe(1)
  expect(collect(40000, 300).warning).toBe(2)
  estimates.invalidate(1, true)
  expect(collect(50000, 299).warning).toBe(2)
  expect(collect(60000, 5400).warning).toBeUndefined()
  expect(collect(120000, 5000).warning).toBeUndefined()
  expect(collect(130000, 1750).warning).toBe(3)
  estimates.invalidate(1, true)
  estimates.invalidate(2, true)
  expect(estimates.current).toEqual([])
  expect(collect(150000, 0)).toMatchObject({ remainingMs: 0, warning: 4 })
})

test('duration and speed labels distinguish missing data, warm-up, sub-minute warnings and recordings lasting days', () => {
  expect([0, 59999, 60000, 3600000, 3780999, 86400000, 95390900].map(timeLeft))
    .toEqual(['不足 1 分钟', '不足 1 分钟', '约 1 分钟', '约 1 小时', '约 1 小时 3 分钟', '约 1 天', '约 1 天 2 小时'])
  expect(spaceLine({ rooms: [1] }).time).toBe('无法读取磁盘空间')
  expect(spaceLine({ rooms: [1], freeBytes: 2 * reserve }).time).toBe('正在测量写入速度…')
  expect(spaceLine({ rooms: [1], freeBytes: 2 * reserve, rate: 2048, remainingMs: 1800000 }))
    .toMatchObject({ time: '约 30 分钟', detail: '剩余 2.00 GB · 2 KB/s', tone: ' is-low' })
})

test('a missing write sample cannot bring back an old warning or the previous speed', () => {
  const rate = new WriteRate('live'), file = { written: 100_000, closed: false }
  rate.track(file)
  rate.noteWrite(500)
  file.written += 15000
  rate.noteWrite(1500)
  expect(rate.sample(10500, 1n)).toBe(1500)
  expect(rate.sample(20500, undefined)).toBeUndefined()
  file.written += 50_000
  rate.noteWrite(22500)
  file.written += 16000
  expect(rate.sample(30500, 1n)).toBe(2000)
  const groups = new SpaceEstimates()
  const low = { roomId: 1, rate: 2000, disk: { device: 1n, freeBytes: reserve + 500000 } }
  groups.update([low], 0)
  expect(groups.current[0].warning).toBe(1)
  groups.update([{ ...low, disk: { device: 1n, freeBytes: 3 * reserve } }], 10000)
  groups.update([{ roomId: 1, disk: { device: 1n } }], 20000)
  expect(groups.current[0].remainingMs).toBeUndefined()
  groups.update([{ ...low, disk: { device: 1n, freeBytes: 3 * reserve } }], 80000)
  groups.update([low], 90000)
  expect(groups.current[0].warning).toBe(1)
  groups.update([{ ...low, disk: { ...low.disk, device: 2n } }], 100000)
  expect(groups.current[0].warning).toBe(2)
  groups.update([low], 110000)
  expect(groups.current[0].warning).toBe(3)
})

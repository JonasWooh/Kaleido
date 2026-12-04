import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import type { CookieJar } from '../src/main/bili/cookies'
import { biliRequest, initHttp } from '../src/main/bili/http'
import { parseSuperChat } from '../src/main/bili/parse'
import { clockSkew, noteServerDate, resetServerClock } from '../src/main/bili/serverClock'
import { superChatEndsAt, superChatRemaining } from '../src/renderer/src/superChats'

const S = 1_792_000_000_000 // Bilibili's clock, a whole second
const header = (ms: number) => new Date(ms).toUTCString()
const quiet = () => spyOn(console, 'warn').mockImplementation(() => {})

afterEach(() => resetServerClock())

describe('clock difference from the Date header of Bilibili replies', () => {
  test('unknown, or a correct clock within travel time and the header\'s whole second, is no correction', () => {
    expect(clockSkew()).toBe(0)
    noteServerDate(header(S), null, S + 900) // 0.9 s: the header lost up to a second and the reply travelled
    noteServerDate(header(S + 1000), null, S + 1150)
    expect(clockSkew()).toBe(0)
    noteServerDate('not a date', null, S + 2000)
    noteServerDate(null, null, S + 2000)
    expect(clockSkew()).toBe(0)
  })

  test('a fast clock: the smallest sample is the estimate, since none is below the real difference', () => {
    const warn = quiet()
    noteServerDate(header(S), null, S + 60_900)
    noteServerDate(header(S + 2000), null, S + 62_250)
    noteServerDate(header(S + 4000), null, S + 64_700)
    expect(clockSkew()).toBe(60_250)
    expect(warn).toHaveBeenCalledTimes(1) // once for the change, not per sample
    warn.mockRestore()
  })

  test('a slow clock gives a negative difference; a cached reply\'s Age is not counted as clock difference', () => {
    const warn = quiet()
    noteServerDate(header(S), null, S - 30_000 + 400)
    expect(clockSkew()).toBe(-29_600)
    resetServerClock()
    noteServerDate(header(S), '20', S + 20_300) // stamped 20 s ago by the origin, kept in a cache since
    expect(clockSkew()).toBe(0)
    warn.mockRestore()
  })

  test('samples from more than five minutes before a new one are dropped, so a corrected clock is followed', () => {
    const warn = quiet()
    noteServerDate(header(S), null, S + 60_300)
    expect(clockSkew()).toBe(60_300)
    // Nothing newer: the old estimate stays rather than none.
    noteServerDate(header(S + 2000), null, S + 62_500)
    expect(clockSkew()).toBe(60_300)
    // The clock was set right: Bilibili's S + 400 s arrived at local S + 400.3 s.
    noteServerDate(header(S + 400_000), null, S + 400_300)
    expect(clockSkew()).toBe(0)
    warn.mockRestore()
  })
})

describe('SC end times on this computer\'s clock', () => {
  test('a clock a minute fast moves the end a minute later; the card\'s time and the duration stay Bilibili\'s', () => {
    const item = { id: 9, price: 500, time: 482, start_time: S / 1000, end_time: S / 1000 + 1800, ts: S / 1000 + 1318 }
    const fast = parseSuperChat(1, item, undefined, 60_000)
    expect(fast).toMatchObject({ ts: S, seconds: 1800, endsAt: S + 1_860_000 })
    // At Bilibili's S + 1318 s this computer reads S + 1378 s: 482 s left, as on the web page.
    const localNow = S + 1_378_000
    expect(superChatEndsAt(fast) - localNow).toBe(482_000)
    expect(superChatRemaining(fast, localNow)).toBeCloseTo(482 / 1800, 5)
    // Without end_time, `time` counts from Bilibili's `ts`, moved the same way.
    expect(parseSuperChat(1, { ...item, end_time: undefined }, undefined, 60_000).endsAt).toBe(S + 1_860_000)
  })

  test('the parser uses the estimate from replies by default', () => {
    const warn = quiet()
    noteServerDate(header(S), null, S - 45_000 + 200)
    expect(parseSuperChat(1, { id: 1, price: 30, time: 60, start_time: S / 1000, end_time: S / 1000 + 60 }).endsAt).toBe(S + 60_000 - 44_800)
    warn.mockRestore()
  })
})

test('biliRequest reads the Date header of Bilibili replies only', async () => {
  const jar = { loginRevision: 0, get: () => undefined, header: () => '', save: async () => {}, applySetCookie: () => false } as unknown as CookieJar
  const fetchBefore = globalThis.fetch, warn = quiet()
  const stamp = header(Date.now() - 90_000) // as if this computer were a minute and a half fast
  globalThis.fetch = (async () => Response.json({ code: 0, data: {} }, { headers: { Date: stamp } })) as unknown as typeof fetch
  initHttp(jar)
  try {
    await biliRequest('https://example.com/elsewhere')
    expect(clockSkew()).toBe(0)
    await biliRequest('https://api.live.bilibili.com/anything')
    expect(clockSkew()).toBeGreaterThanOrEqual(90_000)
    expect(clockSkew()).toBeLessThan(91_500)
  } finally { globalThis.fetch = fetchBefore; warn.mockRestore() }
})

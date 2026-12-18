import { describe, expect, setSystemTime, test } from 'bun:test'
import { StyleAssetsService } from '../src/main/bili/assets'
import { loadStyleAssets } from '../src/renderer/src/styleAssetsLoader'
import { isCompleteStyleAssets, STYLE_ASSETS_ONLINE_GAP_MS, STYLE_ASSETS_RETRY_MS } from '../src/shared/styleAssets'
import type { StyleAssets } from '../src/shared/types'

const MEDAL = 'https://i0.hdslb.com/bfs/live/medal.png'
const GUARD = 'https://i0.hdslb.com/bfs/live/guard.png'
const partial = (): StyleAssets => ({ wealthMedals: {}, bubbles: {}, guardIcons: { 3: GUARD }, rankIcons: {} })
const complete = (): StyleAssets => ({ wealthMedals: { 1: MEDAL }, bubbles: {}, guardIcons: { 3: GUARD }, rankIcons: {} })
const settle = () => new Promise(resolve => setTimeout(resolve, 0))

function harness(answers: (() => Promise<StyleAssets>)[]) {
  const calls: boolean[] = [], shown: StyleAssets[] = [], timers: { run: () => void; ms: number; cleared: boolean }[] = []
  let online: (() => void) | undefined, unsubscribed = false, clock = 0
  const stop = loadStyleAssets({
    get: (retry) => { calls.push(retry); return (answers.shift() ?? (() => Promise.resolve(partial())))() },
    show: assets => shown.push(assets),
    onOnline: (listener) => { online = listener; return () => { unsubscribed = true } },
    setTimer: (run, ms) => { const timer = { run, ms, cleared: false }; timers.push(timer); return timer },
    clearTimer: (timer) => { (timer as { cleared: boolean }).cleared = true },
    now: () => clock,
  })
  const pending = () => timers.filter(timer => !timer.cleared)
  const fire = () => { const timer = pending().at(-1)!; timer.cleared = true; timer.run() }
  const pass = (ms: number) => { clock += ms }
  return { calls, shown, timers, pending, fire, stop, pass, online: () => online!(), unsubscribed: () => unsubscribed }
}

describe('style assets in the renderer', () => {
  test('a complete answer is asked for once and never again', async () => {
    const h = harness([() => Promise.resolve(complete())])
    await settle()
    expect(h.calls).toEqual([false])
    expect(h.shown.length).toBe(1)
    expect(h.pending()).toEqual([])
    h.online()
    expect(h.calls).toEqual([false])
  })

  test('a partial answer is asked for again on the timer steps, then stops', async () => {
    const h = harness([])
    await settle()
    for (const ms of STYLE_ASSETS_RETRY_MS) {
      expect(h.pending().map(timer => timer.ms)).toEqual([ms])
      h.fire()
      await settle()
    }
    expect(h.calls).toEqual([false, true, true, true, true])
    expect(h.pending()).toEqual([])
    // The same partial answer again redraws nothing.
    expect(h.shown.length).toBe(1)
  })

  test('the network coming back asks at once, and a complete answer ends the retries', async () => {
    const h = harness([() => Promise.resolve(partial()), () => Promise.resolve(complete())])
    await settle()
    expect(h.pending().length).toBe(1)
    h.online()
    await settle()
    expect(h.calls).toEqual([false, true])
    expect(h.shown.map(isCompleteStyleAssets)).toEqual([false, true])
    expect(h.pending()).toEqual([])
  })

  test('a failed request is retried like a partial one', async () => {
    const h = harness([() => Promise.reject(new Error('offline'))])
    await settle()
    expect(h.shown).toEqual([])
    expect(h.pending().map(timer => timer.ms)).toEqual([STYLE_ASSETS_RETRY_MS[0]])
  })

  test('stopping (the last room closed) before the answer shows nothing and leaves no timer', async () => {
    let resolve!: (value: StyleAssets) => void
    const h = harness([() => new Promise(done => { resolve = done })])
    h.stop()
    expect(h.unsubscribed()).toBe(true)
    resolve(partial())
    await settle()
    expect(h.shown).toEqual([])
    expect(h.pending()).toEqual([])
  })

  test('stopping while a retry waits clears it', async () => {
    const h = harness([])
    await settle()
    expect(h.pending().length).toBe(1)
    h.stop()
    expect(h.pending()).toEqual([])
  })

  test('the network coming back while a request runs does not start a second one', async () => {
    let resolve!: (value: StyleAssets) => void
    const h = harness([() => new Promise(done => { resolve = done })])
    h.online()
    expect(h.calls).toEqual([false])
    resolve(complete())
    await settle()
  })

  test('a connection that keeps dropping asks at most once a minute, and only as many times as the timer steps', async () => {
    const h = harness([])
    await settle()
    h.online()
    await settle()
    h.online()
    await settle()
    expect(h.calls).toEqual([false, true])
    for (let at = 0; at < 10; at++) {
      h.pass(STYLE_ASSETS_ONLINE_GAP_MS)
      h.online()
      await settle()
    }
    expect(h.calls.length).toBe(1 + STYLE_ASSETS_RETRY_MS.length)
  })
})

describe('style assets in the main process', () => {
  type Answer = { code: number; data: unknown }
  const wealth: Answer = { code: 0, data: { content: { wealth_level_medal: [{ id: 1, url: MEDAL }] } } }
  const medal: Answer = { code: 0, data: { medal_icon: { guard_icon: { 3: GUARD } } } }
  const refused: Answer = { code: -352, data: null }
  function service(rounds: [Answer, Answer][]) {
    let requests = 0
    const request = ((url: string) => {
      requests++
      const round = rounds[0]
      if (url.includes('key=wealth')) return Promise.resolve(round[0])
      rounds.shift()
      return Promise.resolve(round[1])
    }) as never
    return { assets: new StyleAssetsService(request), requests: () => requests }
  }

  test('a partial answer is kept briefly: a plain call gets it, a retry asks again', async () => {
    const s = service([[refused, medal], [wealth, medal]])
    expect(isCompleteStyleAssets(await s.assets.get())).toBe(false)
    expect(isCompleteStyleAssets(await s.assets.get())).toBe(false)
    expect(s.requests()).toBe(2)
    expect(isCompleteStyleAssets(await s.assets.get(true))).toBe(true)
    expect(s.requests()).toBe(4)
  })

  test('a complete answer is not asked for again, retry or not', async () => {
    const s = service([[wealth, medal]])
    await s.assets.get()
    await s.assets.get(true)
    expect(s.requests()).toBe(2)
  })

  test('a part that fails on a retry keeps what the earlier attempt got', async () => {
    const s = service([[wealth, refused], [refused, medal]])
    const first = await s.assets.get()
    expect(first.wealthMedals).toEqual({ 1: MEDAL })
    const second = await s.assets.get(true)
    expect(second.wealthMedals).toEqual({ 1: MEDAL })
    expect(second.guardIcons).toEqual({ 3: GUARD })
    expect(isCompleteStyleAssets(second)).toBe(true)
  })

  test('a result filled in from the earlier attempt is still asked for again after 5 minutes, not 6 hours', async () => {
    const s = service([[wealth, refused], [refused, medal], [wealth, medal]])
    try {
      setSystemTime(new Date('2026-12-17T08:00:00Z'))
      await s.assets.get()
      expect(isCompleteStyleAssets(await s.assets.get(true))).toBe(true)
      expect(s.requests()).toBe(4)
      setSystemTime(new Date('2026-12-17T08:06:00Z'))
      await s.assets.get()
      expect(s.requests()).toBe(6)
    } finally {
      setSystemTime()
    }
  })
})

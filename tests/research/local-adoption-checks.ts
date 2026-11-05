/** Functional comparison only: all Bilibili HTTP calls are mocked. No account or live-message access. */
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { DanmakuSender } from '../../src/main/bili/danmaku'
import { initHttp } from '../../src/main/bili/http'
import { invalidateWbiKey } from '../../src/main/bili/wbi'
import type { CookieJar } from '../../src/main/bili/cookies'
import type { AuthService } from '../../src/main/bili/auth'
import Facet, { parseNumericComparator } from '../../test-results/adoption-validation/node_modules/@laplace.live/facet/dist/index.mjs'

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const originalFetch = globalThis.fetch
let active = 0, maxActive = 0, posts: string[] = []
const fakeJar = { get: (name: string) => name === 'bili_jct' ? 'test-only-csrf' : undefined, header: () => '', applySetCookie: () => false, loginRevision: 0 } as unknown as CookieJar
initHttp(fakeJar)
globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
  const url = new URL(String(input))
  let data: object = {}
  if (url.pathname.endsWith('/nav')) data = { wbi_img: { img_url: 'https://example.invalid/abcdefghijklmnopqrstuvwxyz012345.png', sub_url: 'https://example.invalid/ABCDEFGHIJKLMNOPQRSTUVWXYZ678901.png' } }
  else if (url.pathname.endsWith('/getInfoByUser')) data = { property: { danmu: { length: 100, color: 16777215, mode: 1 } } }
  else if (url.pathname.endsWith('/msg/send')) {
    assert.equal(init?.method, 'POST')
    active++; maxActive = Math.max(maxActive, active)
    posts.push(new URLSearchParams(String(init?.body)).get('msg')!)
    await sleep(15); active--
  } else throw Error('Unexpected mocked endpoint: ' + url.pathname)
  return new Response(JSON.stringify({ code: 0, message: 'OK', data }), { headers: { 'content-type': 'application/json' } })
}) as typeof fetch

/** An application-owned candidate queue, preserving automatic items when a manual item jumps ahead. */
class CandidateQueue {
  private pending: { manual: boolean; valid: () => boolean; run: () => Promise<unknown>; resolve: (value: unknown) => void; reject: (reason: unknown) => void }[] = []
  private running = false
  add(manual: boolean, valid: () => boolean, run: () => Promise<unknown>) {
    return new Promise((resolve, reject) => { this.pending.push({ manual, valid, run, resolve, reject }); void this.pump() })
  }
  private async pump() {
    if (this.running) return
    this.running = true
    while (this.pending.length) {
      const firstManual = this.pending.findIndex(item => item.manual)
      const [item] = this.pending.splice(firstManual < 0 ? 0 : firstManual, 1)
      if (!item.valid()) { item.resolve({ cancelled: true }); continue }
      try { item.resolve(await item.run()) } catch (error) { item.reject(error) }
    }
    this.running = false
  }
}

const report: Record<string, unknown> = { generatedAt: new Date().toISOString(), network: 'all HTTP calls mocked; no sends to Bilibili' }
try {
  const sender = () => new DanmakuSender({ uid: 123, ensureChecked: async () => {} } as unknown as AuthService, fakeJar)
  const a = sender()
  await Promise.all([a.send(101, 'room A'), a.send(102, 'room B')])
  const production = { maxConcurrentPosts: maxActive, posted: [...posts] }
  assert.equal(maxActive, 2) // Different rooms send independently (user decision, 2026-11-05).
  active = 0; maxActive = 0; posts = []
  const b = sender(), queue = new CandidateQueue()
  await Promise.all([queue.add(false, () => true, () => b.send(101, 'room A')), queue.add(false, () => true, () => b.send(102, 'room B'))])
  assert.equal(maxActive, 1)
  const candidate = { maxConcurrentPosts: maxActive, posted: [...posts] }
  const order: string[] = [], ordering = new CandidateQueue()
  let unblock!: () => void
  const gate = new Promise<void>(resolve => { unblock = resolve })
  const first = ordering.add(false, () => true, async () => { order.push('auto-in-flight'); await gate })
  const second = ordering.add(false, () => true, async () => { order.push('auto-pending') })
  const manual = ordering.add(true, () => true, async () => { order.push('manual') })
  let sessionValid = true, staleRan = false
  const stale = ordering.add(false, () => sessionValid, async () => { staleRan = true })
  sessionValid = false; unblock()
  await Promise.all([first, second, manual, stale])
  assert.deepEqual(order, ['auto-in-flight', 'manual', 'auto-pending'])
  assert.equal(staleRan, false)
  report.sendQueue = { production, externalPriorityPrototype: candidate, prototypeOrder: order, prototypeObsoleteSessionCancelled: true,
    limitation: 'Production sends different rooms concurrently; this is checked with mocked HTTP. The queue and its priority remain an external prototype, not application behavior. No real account-wide rate-limit validation.' }

  const query = 'type:sc uid:123 price:>=30 "喜欢" -username:机器人'
  const parsed = Facet.parse(query)
  const conditions = parsed.getConditionArray()
  assert.ok(conditions.some(c => c.keyword === 'type' && c.value === 'sc'))
  assert.ok(conditions.some(c => c.keyword === 'username' && c.negated))
  const price = parseNumericComparator('>=30')!
  assert.equal(price(29), false); assert.equal(price(30), true); assert.equal(price(undefined), false)
  assert.equal(parseNumericComparator('nonsense'), null)
  assert.deepEqual(Facet.parse(parsed.toString()).getConditionArray(), conditions)
  report.facet = { packageVersion: '0.0.4', query, conditions, text: parsed.getTextSegments(), roundTrip: true,
    limitation: 'Parser capability check only. Does not change current SQLite search, UI or query semantics.' }
  await writeFile('test-results/adoption-validation/local-adoption-checks.json', JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
} finally { globalThis.fetch = originalFetch; invalidateWbiKey() }

import { afterEach, expect, test } from 'bun:test'
import type { CookieJar } from '../src/main/bili/cookies'
import { initHttp } from '../src/main/bili/http'
import { revenueGateway } from '../src/main/bili/revenue-api'
import { invalidateWbiKey } from '../src/main/bili/wbi'

const originalFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = originalFetch; invalidateWbiKey() })

function capture() {
  const calls: { url: URL; init?: RequestInit }[] = []
  initHttp({ get: () => undefined, header: () => '', applySetCookie: () => false } as unknown as CookieJar)
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input))
    calls.push({ url, init })
    const data = url.pathname.endsWith('/nav') ? { wbi_img: {
      img_url: 'https://example.invalid/abcdefghijklmnopqrstuvwxyz012345.png',
      sub_url: 'https://example.invalid/ABCDEFGHIJKLMNOPQRSTUVWXYZ678901.png',
    } } : { status: 5, order_id: 'mock-order' }
    return new Response(JSON.stringify({ code: 0, message: 'OK', data }), { headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  return calls
}

const room = { roomId: 456, shortId: 0, anchorUid: 789, anchorName: '测试主播', title: '', liveStatus: 0 as const }

test('gift business parameters are WBI-signed in the URL; body contains only CSRF and visit_id', async () => {
  const calls = capture()
  const form = { uid: 123, gift_id: 10, gift_num: 2, ruid: 789, receive_users: '[{"uid":789}]',
    price: 100, csrf: 'fake-csrf', csrf_token: 'fake-csrf' }
  await revenueGateway.post(room, '/xlive/revenue/v2/gift/sendGoldMultiUser', form, () => {})
  const post = calls.find((call) => call.init?.method === 'POST')!
  expect(post.url.searchParams.get('gift_id')).toBe('10')
  expect(post.url.searchParams.get('receive_users')).toBe('[{"uid":789}]')
  expect(post.url.searchParams.get('price')).toBe('100')
  expect(post.url.searchParams.get('w_rid')).toMatch(/^[a-f0-9]{32}$/)
  expect(post.url.searchParams.has('wts')).toBe(true)
  expect(post.url.searchParams.has('csrf')).toBe(false)
  expect(Object.fromEntries(new URLSearchParams(String(post.init?.body)))).toEqual({ csrf: 'fake-csrf', csrf_token: 'fake-csrf', visit_id: '' })
  expect((post.init?.headers as Record<string, string>).Referer).toBe('https://live.bilibili.com/456')
  expect(calls.filter((call) => call.init?.method === 'POST')).toHaveLength(1)
})

test('SC order parameters remain URL-encoded in the POST body', async () => {
  const calls = capture()
  await revenueGateway.post(room, '/xlive/revenue/v1/order/createOrder', {
    context_id: 456, goods_id: 12, pay_gold: 30000, biz_extra: '{"msg":"hello"}', csrf: 'fake', csrf_token: 'fake',
  }, () => {})
  const post = calls.find((call) => call.init?.method === 'POST')!
  expect(post.url.searchParams.has('pay_gold')).toBe(false)
  expect(new URLSearchParams(String(post.init?.body)).get('pay_gold')).toBe('30000')
  expect(new URLSearchParams(String(post.init?.body)).get('biz_extra')).toBe('{"msg":"hello"}')
})

test('invalidated confirmation after WBI signing cannot reach the payment endpoint', async () => {
  const calls = capture()
  await expect(revenueGateway.post(room, '/xlive/revenue/v2/gift/sendBagMultiUser', { csrf: 'fake', csrf_token: 'fake' },
    () => { throw new Error('expired') })).rejects.toThrow('expired')
  expect(calls.some((call) => call.init?.method === 'POST')).toBe(false)
})

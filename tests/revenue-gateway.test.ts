import { afterEach, expect, spyOn, test } from 'bun:test'
import type { CookieJar } from '../src/main/bili/cookies'
import { initHttp } from '../src/main/bili/http'
import { revenueGateway } from '../src/main/bili/revenue-api'
import { RevenueService } from '../src/main/bili/revenue'
import { invalidateWbiKey } from '../src/main/bili/wbi'
import { resolveRoom } from '../src/main/bili/room'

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

test('HTTP 307 and 308 never replay a payment POST and the caller receives an uncertain receipt', async () => {
  capture()
  const nav = globalThis.fetch
  const seen: string[] = []
  let status = 307
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(request) {
    const path = new URL(request.url).pathname
    seen.push(request.method + ' ' + path)
    await request.text()
    return path === '/order' ? new Response(null, { status, headers: { Location: '/again' } }) : Response.json({ code: 0 })
  } })
  try {
    globalThis.fetch = ((input, init) => init?.method === 'POST'
      ? originalFetch(new URL('/order', server.url), init)
      : nav(input, init)) as typeof fetch
    const service = new RevenueService({
      ...revenueGateway, room: async () => room, wallet: async () => ({ gold: 100_000 }),
      tiers: async () => [{ id: 40, price: 30, maxLength: 20, seconds: 60 }],
    }, async () => ({ uid: 123, csrf: 'fake' }), Date.now, undefined, () => true)
    for (status of [307, 308]) {
      seen.length = 0
      const q = await service.prepare({ roomId: 456, source: 'superchat', text: '本地测试', tierId: 40 })
      expect((await service.confirm(q.id)).state).toBe('unknown')
      expect(seen).toEqual(['POST /order'])
    }
  } finally { server.stop(true) }
})

test('gift business parameters are WBI-signed in the URL; body contains only CSRF and visit_id', async () => {
  const calls = capture()
  const form = { uid: 123, gift_id: 10, gift_num: 2, ruid: 789, receive_users: '[{"uid":789}]',
    price: 100, csrf: 'fake-csrf', csrf_token: 'fake-csrf' }
  await revenueGateway.post(room, '/xlive/revenue/v2/gift/sendGoldMultiUser', form, () => {})
  const post = calls.find((call) => call.init?.method === 'POST')!
  expect(post.url.searchParams.get('gift_id')).toBe('10')
  expect(post.init?.redirect).toBe('error')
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
  expect(post.init?.redirect).toBe('error')
  expect(new URLSearchParams(String(post.init?.body)).get('pay_gold')).toBe('30000')
  expect(new URLSearchParams(String(post.init?.body)).get('biz_extra')).toBe('{"msg":"hello"}')
})

test('invalidated confirmation after WBI signing cannot reach the payment endpoint', async () => {
  const calls = capture()
  await expect(revenueGateway.post(room, '/xlive/revenue/v2/gift/sendBagMultiUser', { csrf: 'fake', csrf_token: 'fake' },
    () => { throw new Error('expired') })).rejects.toThrow('expired')
  expect(calls.some((call) => call.init?.method === 'POST')).toBe(false)
})

test('room_init fallback and malformed details never masquerade as a confirmed empty title', async () => {
  capture()
  const nav = globalThis.fetch
  const base = { room_id: 456, short_id: 0, uid: 789, live_status: 0 }
  let failing = true, title: unknown
  const warnings = spyOn(console, 'warn').mockImplementation(() => {})
  globalThis.fetch = (async (input, init) => {
    const path = new URL(String(input)).pathname
    if (path.endsWith('/nav')) return nav(input, init)
    if (path.endsWith('/room_init')) return Response.json({ code: 0, data: base })
    return Response.json(failing ? { code: -1, message: 'fixture' } : { code: 0, data: { room_info: { ...base, title } } })
  }) as typeof fetch
  try {
    expect(await resolveRoom('456')).toMatchObject({ roomId: 456, anchorUid: 789, title: '', titleUnavailable: true })
    expect(warnings).toHaveBeenCalledTimes(1)
    failing = false
    for (title of [undefined, null, {}]) expect((await resolveRoom('456')).titleUnavailable).toBe(true)
    for (title of ['', '原标题']) {
      const info = await resolveRoom('456')
      expect(info.title).toBe(title)
      expect(info.titleUnavailable).toBeFalsy()
    }
  } finally { warnings.mockRestore() }
})

test('only explicit room permission in a non-anonymous room allows replies', async () => {
  capture()
  const nav = globalThis.fetch
  let show: unknown, anonymous = false
  globalThis.fetch = (async (input, init) => {
    if (new URL(String(input)).pathname.endsWith('/nav')) return nav(input, init)
    return Response.json({ code: 0, data: { room_info: { room_id: 456, short_id: 0, uid: 789, live_status: 1, title: '直播' },
      dm_reply: { show_reply: show }, room_anonymous: { open_anonymous: anonymous } } })
  }) as typeof fetch
  for (show of [undefined, false, 'false', true]) expect((await resolveRoom('456')).danmakuReply).toBe(show === true)
  anonymous = true
  expect((await resolveRoom('456')).danmakuReply).toBe(false)
})

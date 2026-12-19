import { afterEach, expect, spyOn, test } from 'bun:test'
import type { CookieJar } from '../src/main/bili/cookies'
import { BiliApiError, BiliNetworkError, biliData, biliRequest, initHttp } from '../src/main/bili/http'
import { loginProblem } from '../src/main/bili/auth'
import { canonicalRoomId, resolveRoom } from '../src/main/bili/room'
import { revenueGateway } from '../src/main/bili/revenue-api'
import { titleMatches } from '../src/shared/scReservation'
import { invalidateWbiKey } from '../src/main/bili/wbi'
import { RISK_CODES } from '../src/main/reconnect'

const originalFetch = globalThis.fetch
const jar = { loginRevision: 0, get: () => undefined, header: () => '', save: async () => {}, applySetCookie: () => false } as unknown as CookieJar
afterEach(() => { globalThis.fetch = originalFetch; invalidateWbiKey() })

function serve(answer: (url: URL, init?: RequestInit) => Promise<Response> | Response): void {
  initHttp(jar)
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => answer(new URL(String(input)), init)) as typeof fetch
}

const failure = async (work: Promise<unknown>): Promise<Error> => {
  try { await work } catch (error) { return error as Error }
  throw new Error('expected a failure')
}

test('network failures read as short Chinese, with the original error kept as the cause', async () => {
  const offline = new TypeError('fetch failed')
  serve(() => { throw offline })
  const lost = await failure(biliRequest('https://api.live.bilibili.com/a'))
  expect(lost).toBeInstanceOf(BiliNetworkError)
  expect(lost.message).toBe('网络连接失败')
  expect(lost.cause).toBe(offline)
  // A TypeError of this code's making (a header fetch refuses, say) is not called a network failure.
  const fault = new TypeError('Headers.append: "中" is an invalid header value.')
  serve(() => { throw fault })
  expect(await failure(biliRequest('https://api.live.bilibili.com/a2'))).toBe(fault)
  // A body cut off midway is.
  serve(() => new Response(new ReadableStream({ start: controller => controller.error(new TypeError('terminated')) })))
  expect((await failure(biliRequest('https://api.live.bilibili.com/a3'))).message).toBe('网络连接失败')

  // The real timeout: the request's own signal fires and fetch rejects with its reason.
  serve((_url, init) => new Promise((_resolve, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason))))
  // The timeout's own timer does not keep the process awake (Bun); this one does, until the request ends.
  const awake = setInterval(() => {}, 10)
  const slow = await failure(biliRequest('https://api.live.bilibili.com/b', { timeoutMs: 5 })).finally(() => clearInterval(awake))
  expect(slow.message).toBe('B 站接口超时')
  expect((slow as BiliNetworkError).kind).toBe('timeout')

  serve(() => new Response('<html>502 Bad Gateway</html>', { headers: { 'Content-Type': 'text/html' } }))
  const page = await failure(biliRequest('https://api.live.bilibili.com/c'))
  expect(page.message).toBe('B 站返回内容无法识别')
  expect((page.cause as Error).name).toBe('SyntaxError')
})

test('HTTP refusals keep their status as the code; the path is only in the cause', async () => {
  serve(() => new Response('', { status: 412, statusText: 'Precondition Failed' }))
  const refused = await failure(biliData('https://api.live.bilibili.com/xlive/web-room/v1/index/getDanmuInfo'))
  expect(refused).toBeInstanceOf(BiliApiError)
  expect((refused as BiliApiError).code).toBe(412)
  expect(RISK_CODES.has((refused as BiliApiError).code)).toBe(true)
  expect(refused.message).toBe('请求太频繁 [HTTP 412]')
  expect(String((refused.cause as Error).message)).toContain('/xlive/web-room/v1/index/getDanmuInfo')
  serve(() => new Response('', { status: 503 }))
  expect((await failure(biliRequest('https://api.live.bilibili.com/d'))).message).toBe('B 站接口出错 [HTTP 503]')
})

test('a request the caller cancels keeps its own AbortError', async () => {
  serve((_url, init) => new Promise((_resolve, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason))))
  const control = new AbortController()
  const asked = biliRequest('https://passport.bilibili.com/x', { signal: control.signal })
  control.abort()
  const cancelled = await failure(asked)
  expect(cancelled.name).toBe('AbortError')
  expect(cancelled).not.toBeInstanceOf(BiliNetworkError)
})

test('-352 advises once; the reconnect line takes the brief form, which says no retry', async () => {
  serve(() => Response.json({ code: -352, message: '-352', data: null }))
  const risk = await failure(biliData('https://api.live.bilibili.com/e')) as BiliApiError
  expect(risk.code).toBe(-352)
  expect(risk.message).toBe('触发风控 [-352]，请稍后重试或先登录')
  expect(risk.brief).toBe('触发风控 [-352]')
  serve(() => Response.json({ code: 19002005, message: '房间已加密', data: null }))
  const other = await failure(biliData('https://api.live.bilibili.com/f')) as BiliApiError
  expect(other.message).toBe('房间已加密 [19002005]')
  expect(other.brief).toBe(other.message)
})

test('a failed login check names a network failure the same way as before', () => {
  expect(loginProblem(new BiliNetworkError('offline', new TypeError('fetch failed')))).toBe('获取登录状态失败：网络不通或超时')
  expect(loginProblem(new BiliNetworkError('timeout', new DOMException('t', 'TimeoutError')))).toBe('获取登录状态失败：网络不通或超时')
  expect(loginProblem(new BiliNetworkError('unreadable', new SyntaxError('x')))).toBe('获取登录状态失败：B 站返回内容无法识别')
})

test('opening a room after the room_init fallback takes the name and title from the unsigned batch lookup, and leaves the pinned SCs absent; a payment read does not', async () => {
  const warn = spyOn(console, 'warn').mockImplementation(() => {})
  const base = { room_id: 456, short_id: 12, uid: 789, live_status: 1 }
  let batch: 'ok' | 'fails' = 'ok'
  const asked: string[] = []
  serve(url => {
    asked.push(url.pathname)
    if (url.pathname.endsWith('/nav')) return Response.json({ code: 0, data: { wbi_img: {
      img_url: 'https://example.invalid/abcdefghijklmnopqrstuvwxyz012345.png', sub_url: 'https://example.invalid/ABCDEFGHIJKLMNOPQRSTUVWXYZ678901.png' } } })
    if (url.pathname.endsWith('/getInfoByRoom')) return Response.json({ code: -352, message: '-352' })
    if (url.pathname.endsWith('/room_init')) return Response.json({ code: 0, data: base })
    if (url.pathname.endsWith('/getRoomBaseInfo')) return batch === 'ok'
      ? Response.json({ code: 0, data: { by_room_ids: { 456: { room_id: 456, live_status: 1, title: '标题', uname: '主播' } } } })
      : Response.json({ code: -1, message: 'fixture' })
    return Response.json({ code: -404 })
  })
  const batches = () => asked.filter(path => path.endsWith('/getRoomBaseInfo')).length
  try {
    const info = await resolveRoom('12', false, { base: true })
    expect(info).toMatchObject({ roomId: 456, shortId: 12, anchorUid: 789, anchorName: '主播', title: '标题', liveStatus: 1 })
    expect(info.titleUnavailable).toBeUndefined()
    expect(info.superChats).toBeUndefined()
    expect(batches()).toBe(1)

    // The payment's own read (and a reservation's) never takes a title from the batch: after the fallback the title
    // is unknown, so a title-triggered SC is refused before it is submitted, as before.
    const paying = await revenueGateway.room(456)
    expect(paying).toMatchObject({ roomId: 456, anchorName: '', title: '', titleUnavailable: true })
    expect(titleMatches(paying.titleUnavailable ? undefined : paying.title, '旧标题', [])).toBe(false)
    expect(batches()).toBe(1)

    batch = 'fails'
    expect(await resolveRoom('12', false, { base: true })).toMatchObject({ roomId: 456, anchorName: '', title: '', titleUnavailable: true })
    // A background read that is refused is not taken over by the fallback at all.
    const before = asked.length
    await expect(resolveRoom('12', true)).rejects.toBeInstanceOf(BiliApiError)
    expect(asked.slice(before).filter(path => !path.endsWith('/nav'))).toEqual(['/xlive/web-room/v1/index/getInfoByRoom'])
  } finally { warn.mockRestore() }
})

test('a room number added to a list is said not to exist only when the site says so, not when it fails or refuses', async () => {
  const warn = spyOn(console, 'warn').mockImplementation(() => {})
  let init: () => Response = () => Response.json({ code: 0, data: { room_id: 456, short_id: 12, uid: 789, live_status: 0 } })
  serve(url => {
    if (url.pathname.endsWith('/nav')) return Response.json({ code: 0, data: { wbi_img: {
      img_url: 'https://example.invalid/abcdefghijklmnopqrstuvwxyz012345.png', sub_url: 'https://example.invalid/ABCDEFGHIJKLMNOPQRSTUVWXYZ678901.png' } } })
    // The signed lookup fails as the fallback does, so the fallback's answer is the one that counts.
    if (url.pathname.endsWith('/getInfoByRoom')) return init()
    if (url.pathname.endsWith('/room_init')) return init()
    return Response.json({ code: -404 })
  })
  try {
    expect(await canonicalRoomId(12)).toBe(456)
    // The site's answer for a number it does not have (room_init, probed 2026-12-19).
    init = () => Response.json({ code: 60004, msg: '房间不存在', message: '房间不存在', data: [] })
    await expect(canonicalRoomId(2147483000)).rejects.toThrow('没有找到直播间')
    // The site failing or refusing says nothing about the room: kept as typed, looked up again later.
    for (const failing of [() => new Response('busy', { status: 503 }), () => new Response('', { status: 502 }),
      () => Response.json({ code: -500, message: '服务器错误' }), () => Response.json({ code: -509, message: '请求过于频繁' }),
      () => Response.json({ code: -352, message: '-352' }), () => new Response('', { status: 412 }),
      () => { throw new TypeError('fetch failed') }]) {
      init = failing
      expect(await canonicalRoomId(12)).toBeUndefined()
    }
  } finally { warn.mockRestore() }
})

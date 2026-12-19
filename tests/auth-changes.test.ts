// The login seen by every window and service (audit 2026-12-17, P01): a failed start-up check is retried instead of
// leaving the whole run anonymous, an expiry found on the way is announced, and every change of account resets the
// same list.
import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'
import { AUTH_RECHECK_MS, AuthService, loginProblem } from '../src/main/bili/auth'
import type { CookieJar } from '../src/main/bili/cookies'
import { initHttp } from '../src/main/bili/http'
import { accountReset, type AccountScopeParts } from '../src/main/account-scope'
import type { AuthStatus } from '../src/shared/types'

/** The parts of CookieJar the login uses, in memory (the real one loads Electron's safeStorage). */
class MemoryJar {
  loginRevision = 0
  refreshToken: string | undefined
  cookies = new Map<string, string>()
  get(name: string) { return this.cookies.get(name) }
  set(name: string, value: string) { this.cookies.set(name, value) }
  header() { return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ') }
  applySetCookie() { return false }
  async save() {}
  pendingLogin() { const pending = new MemoryJar(); for (const key of ['buvid3']) { const value = this.get(key); if (value) pending.set(key, value) } return pending }
  acceptLogin(pending: MemoryJar) { this.loginRevision++; this.cookies = new Map(pending.cookies); this.refreshToken = pending.refreshToken }
  clearLogin() { this.loginRevision++; for (const name of ['SESSDATA', 'bili_jct', 'DedeUserID']) this.cookies.delete(name); return Promise.resolve() }
}
const original = globalThis.fetch
let quiet: { mockRestore(): void } | undefined
// The start-up check's own warning, printed on every failed check here.
beforeEach(() => { quiet = spyOn(console, 'warn').mockImplementation(() => {}) })
afterEach(() => { globalThis.fetch = original; quiet?.mockRestore() })
const until = async (done: () => boolean, ms = 3000): Promise<void> => {
  const end = Date.now() + ms
  while (!done()) { if (Date.now() > end) throw new Error('timed out'); await Bun.sleep(5) }
}

/** An in-memory jar holding a stored login, and `nav` answering however the test says. */
function setup(nav: () => Response | Promise<Response>, options: { retryMs?: number[] } = {}) {
  const jar = new MemoryJar() as unknown as CookieJar
  jar.set('SESSDATA', 'stored'); jar.set('bili_jct', 'csrf'); jar.set('buvid3', 'device')
  initHttp(jar)
  let navCalls = 0
  globalThis.fetch = (async (url: string) => {
    if (String(url).includes('/nav')) { navCalls++; return nav() }
    return Response.json({ code: 0, data: {} })
  }) as typeof fetch
  const auth = new AuthService(jar, options)
  const heard: [AuthStatus, boolean][] = [], requested: boolean[] = []
  auth.listen((status, changed, byUser) => { heard.push([status, changed]); requested.push(byUser) })
  return { jar, auth, heard, requested, navCalls: () => navCalls }
}
const loggedIn = (mid = 123) => Response.json({ code: 0, data: { isLogin: true, mid, uname: '测试账号', face: 'http://i0.hdslb.com/a.png' } })
const offline = () => { throw new TypeError('fetch failed') }

test('a failed start-up check leaves the stored login unconfirmed, is retried, and the late success is an account change', async () => {
  let answer: () => Response = offline
  const { auth, heard, requested, navCalls } = setup(() => answer(), { retryMs: [30] })
  await auth.ensureChecked() // resolves: the rooms connect anonymously meanwhile
  expect(auth.uid).toBe(0)
  expect(auth.current()).toEqual({ loggedIn: false, unconfirmed: true })
  expect(heard).toEqual([[{ loggedIn: false, unconfirmed: true }, false]])
  await until(() => navCalls() >= 2) // the first retry fails as well and waits the next step
  expect(heard.length).toBe(1)
  answer = loggedIn
  await until(() => heard.length === 2)
  expect(auth.uid).toBe(123)
  // The services connected as uid 0 meanwhile: the confirmation resets them, so the rooms reconnect with the account.
  expect(heard[1]).toEqual([{ loggedIn: true, user: { uid: 123, uname: '测试账号', face: 'https://i0.hdslb.com/a.png' } }, true])
  expect(requested[1]).toBe(false) // found by a check: the pictures keep playing
  const checks = navCalls()
  await Bun.sleep(100)
  expect(navCalls()).toBe(checks) // confirmed: no more checks
  auth.dispose()
})

test('the first answer of a run is not an account change; a failed check while confirmed changes nothing', async () => {
  let answer: () => Response = loggedIn
  const { auth, heard } = setup(() => answer(), { retryMs: [10] })
  await auth.ensureChecked()
  expect(heard).toEqual([[{ loggedIn: true, user: { uid: 123, uname: '测试账号', face: 'https://i0.hdslb.com/a.png' } }, false]])
  answer = offline
  await expect(auth.status(true)).rejects.toThrow()
  expect(auth.uid).toBe(123)
  expect(auth.current().loggedIn).toBe(true)
  await Bun.sleep(30)
  expect(heard.length).toBe(1)
})

test('an expiry found by any check clears the login and is announced as an account change in the same turn', async () => {
  let answer: () => Response = loggedIn
  const { auth, jar, heard } = setup(() => answer())
  await auth.status()
  answer = () => Response.json({ code: -101, message: '账号未登录', data: { isLogin: false } })
  let cookieAtChange: string | undefined = 'unset'
  auth.listen((status, changed) => { cookieAtChange = jar.get('SESSDATA'); heard.push([status, changed]) })
  expect(await auth.status(true)).toEqual({ loggedIn: false })
  expect(heard.at(-1)).toEqual([{ loggedIn: false }, true])
  expect(cookieAtChange).toBeUndefined() // the services restart without the old cookies
  expect(auth.uid).toBe(0)
})

test('logout and a QR login are always account changes; a logout stops the retries of an unconfirmed login', async () => {
  const { auth, heard, requested, navCalls } = setup(offline, { retryMs: [20] })
  await auth.ensureChecked()
  expect(navCalls()).toBe(1)
  await auth.logout()
  expect(heard.at(-1)).toEqual([{ loggedIn: false }, true])
  expect(requested.at(-1)).toBe(true)
  await Bun.sleep(40)
  expect(navCalls()).toBe(1)
})

test('a QR login refused just before it commits keeps the current account', async () => {
  const { auth, jar, heard } = setup(loggedIn)
  await auth.status()
  globalThis.fetch = (async (url: string) => {
    if (url.endsWith('/generate')) return Response.json({ code: 0, data: { qrcode_key: 'k', url: 'https://example.invalid/qr' } })
    if (url.includes('/poll?')) return Response.json({ code: 0, data: { code: 0, url: 'https://example.invalid/?SESSDATA=new&bili_jct=new-csrf&DedeUserID=456', refresh_token: 'r' } })
    return Response.json({ code: 0, data: { isLogin: true, mid: 456, uname: '新账号' } })
  }) as typeof fetch
  const refused = await auth.startQr()
  await expect(auth.pollQr(refused.key, () => { throw new Error('付款正在处理，请等待结果后再扫码登录') })).rejects.toThrow('付款正在处理')
  expect(auth.uid).toBe(123); expect(jar.get('SESSDATA')).toBe('stored')
  expect(heard.length).toBe(1)
  const ticket = await auth.startQr()
  expect(await auth.pollQr(ticket.key, () => {})).toMatchObject({ state: 'success', user: { uid: 456 } })
  expect(heard.at(-1)).toEqual([{ loggedIn: true, user: { uid: 456, uname: '新账号', face: '' } }, true])
  // The identity was just read: the rooms that reconnect do not wait on another check.
  let navAfter = 0
  globalThis.fetch = (async () => { navAfter++; return loggedIn(456) }) as typeof fetch
  await auth.ensureChecked()
  expect(navAfter).toBe(0)
})

test('a QR poll that gets no answer keeps the code for the next poll; a refusal still ends it', async () => {
  const { auth } = setup(loggedIn)
  await auth.status()
  let poll: () => Response | Promise<Response> = offline
  globalThis.fetch = (async (url: string) => {
    if (url.endsWith('/generate')) return Response.json({ code: 0, data: { qrcode_key: 'k', url: 'https://example.invalid/qr' } })
    if (url.includes('/poll?')) return poll()
    return Response.json({ code: 0, data: { isLogin: true, mid: 456, uname: '新账号' } })
  }) as typeof fetch
  const ticket = await auth.startQr()
  expect(await auth.pollQr(ticket.key)).toEqual({ state: 'unreachable', message: '网络连接失败' })
  poll = () => new Response('busy', { status: 503 })
  expect(await auth.pollQr(ticket.key)).toMatchObject({ state: 'unreachable' })
  // Polled again with the same code: the phone that scanned it is still asked to confirm.
  poll = () => Response.json({ code: 0, data: { code: 86090, message: '' } })
  expect(await auth.pollQr(ticket.key)).toEqual({ state: 'scanned' })
  poll = () => Response.json({ code: 0, data: { code: 86000, message: '其他错误' } })
  await expect(auth.pollQr(ticket.key)).rejects.toThrow('扫码登录失败')
  expect(auth.uid).toBe(123)
})

test('a disposed service stops retrying and tells nobody', async () => {
  const { auth, heard, navCalls } = setup(offline, { retryMs: [10] })
  await auth.ensureChecked()
  auth.dispose()
  await Bun.sleep(30)
  expect(navCalls()).toBe(1)
  await auth.logout()
  expect(heard.length).toBe(1)
})

test('a "not logged in" seen elsewhere asks nav again at most once per interval, and not at all once logged out', async () => {
  let answer: () => Response = loggedIn
  const { auth, heard, requested, navCalls } = setup(() => answer())
  await auth.status()
  expect(navCalls()).toBe(1)
  auth.recheck(); auth.recheck() // nav answered just now: a fast 独轮车 refused on every send adds no requests
  expect(navCalls()).toBe(1)
  const now = Date.now()
  const clock = spyOn(Date, 'now').mockImplementation(() => now + AUTH_RECHECK_MS + 1)
  try {
    answer = () => Response.json({ code: -101, message: '账号未登录', data: { isLogin: false } })
    const checked = auth.recheck(); auth.recheck() // the second joins the check on its way
    // Settled only once the expiry has been announced: the dynamics poll that asked can tell the two answers apart.
    await checked
    expect(heard.length).toBe(2)
    expect(navCalls()).toBe(2)
    expect(heard[1]).toEqual([{ loggedIn: false }, true])
    expect(requested[1]).toBe(false)
    clock.mockImplementation(() => now + 10 * AUTH_RECHECK_MS)
    auth.recheck() // no login left to check
    expect(navCalls()).toBe(2)
  } finally { clock.mockRestore() }
})

test('a failed check is said once, with the network put in words', () => {
  expect(loginProblem(new Error('获取登录状态失败：请求过于频繁 [-412]'))).toBe('获取登录状态失败：请求过于频繁 [-412]')
  expect(loginProblem(new TypeError('fetch failed'))).toBe('获取登录状态失败：网络不通或超时')
  expect(loginProblem(new DOMException('The operation was aborted due to timeout', 'TimeoutError'))).toBe('获取登录状态失败：网络不通或超时')
  expect(loginProblem(new Error('HTTP 500 Internal Server Error (/x/web-interface/nav)'))).toBe('获取登录状态失败：HTTP 500 Internal Server Error (/x/web-interface/nav)')
})

test('the account reset reaches every part, the rooms last, even when one part throws', () => {
  const calls: string[] = []
  const part = (name: string, method = 'reset') => ({ [method]: () => { calls.push(name); if (name === 'revenue') throw new Error('boom') } })
  const parts = {
    lottery: part('lottery', 'sessionChanged'), playerView: part('playerView'), playback: part('playback'), streams: part('streams'),
    autoSend: part('autoSend'), reservations: part('reservations'), revenue: part('revenue'), community: part('community'),
    discovery: part('discovery'), dynamics: part('dynamics', 'accountChanged'), interactions: part('interactions', 'accountChanged'),
    sender: part('sender'), rooms: part('rooms', 'restartAll'),
  } as unknown as AccountScopeParts
  const errors: string[] = []
  const reset = accountReset(parts, message => errors.push(message))
  reset()
  expect(calls).toEqual(['lottery', 'playerView', 'playback', 'streams', 'autoSend', 'reservations', 'revenue', 'community',
    'discovery', 'dynamics', 'interactions', 'sender', 'rooms'])
  expect(errors).toEqual(['[account] revenue reset failed'])
  // A change nobody asked for (confirmed late, found expired) leaves the pictures and their stream addresses alone.
  calls.length = 0
  reset({ keepPictures: true })
  expect(calls).toEqual(['lottery', 'autoSend', 'reservations', 'revenue', 'community', 'discovery', 'dynamics', 'interactions', 'sender', 'rooms'])
})

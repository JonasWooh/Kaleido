import { afterEach, expect, test } from 'bun:test'
import { DanmakuSender, unconfirmedAsResult } from '../src/main/bili/danmaku'
import { UnconfirmedSendError } from '../src/shared/danmaku'
import { initHttp } from '../src/main/bili/http'
import { invalidateWbiKey } from '../src/main/bili/wbi'
import type { AuthService } from '../src/main/bili/auth'
import type { CookieJar } from '../src/main/bili/cookies'

const originalFetch = globalThis.fetch
const originalNow = Date.now
afterEach(() => { globalThis.fetch = originalFetch; Date.now = originalNow; invalidateWbiKey() })
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}
type Reply = { code: number; message: string }
function setup() {
  const auth = { uid: 123, ensureChecked: async () => {} }
  const cookies = new Map([['bili_jct', 'mock-csrf']])
  const jar = { get: (name: string) => cookies.get(name), header: () => '', applySetCookie: () => false, loginRevision: 0 }
  initHttp(jar as unknown as CookieJar)
  invalidateWbiKey()
  let active = 0, peak = 0
  const posts: { room: number; text: string; at: number }[] = []
  const catalogReads: number[] = []
  const forms: URLSearchParams[] = []
  /** A `Response` is returned as it is (an HTTP refusal); a reply becomes B 站's JSON. */
  let submit = async (_text: string): Promise<Reply | Response> => ({ code: 0, message: 'OK' })
  let loadCatalog = async () => {}
  let loadKey = async () => {}
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = new URL(String(input))
    if (url.pathname.endsWith('/nav')) {
      await loadKey()
      return Response.json({ code: 0, data: { wbi_img: {
        img_url: 'https://example.invalid/abcdefghijklmnopqrstuvwxyz012345.png', sub_url: 'https://example.invalid/ABCDEFGHIJKLMNOPQRSTUVWXYZ678901.png',
      } } })
    }
    if (url.pathname.endsWith('/getInfoByUser')) return Response.json({ code: 0, data: { property: { danmu: { length: 100 } } } })
    if (url.pathname.endsWith('/GetEmoticons')) {
      catalogReads.push(Number(url.searchParams.get('room_id')))
      await loadCatalog()
      return Response.json({ code: 0, data: { data: [{ pkg_id: 1, pkg_type: 4, emoticons: [
        { emoticon_unique: 'sticker', emoji: '表情', perm: 1, url: 'https://i0.hdslb.com/bfs/live/sticker.png' },
      ] }] } })
    }
    if (!url.pathname.endsWith('/msg/send')) throw new Error('Unexpected mocked endpoint: ' + url.pathname)
    expect(init?.method).toBe('POST')
    expect(init?.redirect).toBe('error')
    const form = new URLSearchParams(String(init?.body))
    forms.push(form)
    posts.push({ room: Number(form.get('roomid')), text: form.get('msg')!, at: Date.now() })
    active++; peak = Math.max(peak, active)
    try {
      const reply = await submit(form.get('msg')!)
      return reply instanceof Response ? reply : Response.json({ ...reply, data: {} })
    } finally { active-- }
  }) as typeof fetch
  return { sender: new DanmakuSender(auth as unknown as AuthService, jar as unknown as CookieJar), auth, cookies, posts, forms, catalogReads,
    onKey: (handler: typeof loadKey) => { loadKey = handler },
    peak: () => peak, onSubmit: (handler: typeof submit) => { submit = handler }, onCatalog: (handler: typeof loadCatalog) => { loadCatalog = handler } }
}

test('different rooms send at the same time: a slow POST holds up no other room, and each room keeps its own cooldown', async () => {
  let now = 10_000
  Date.now = () => now
  const s = setup(), started = deferred<void>(), unblock = deferred<Reply>()
  s.onSubmit(async text => { if (text !== 'slow') return { code: 0, message: 'OK' }; started.resolve(); return unblock.promise })
  const slow = s.sender.send(101, 'slow')
  await started.promise
  now += 5000
  await s.sender.send(102, 'fast') // Finishes while the first room's request is still open.
  expect(s.peak()).toBe(2)
  expect(s.posts.map(post => [post.text, post.at])).toEqual([['slow', 10_000], ['fast', 15_000]])
  expect(s.sender.availableIn(102)).toBe(1500)
  await expect(s.sender.send(102, 'too soon')).rejects.toThrow('发送太快')
  await s.sender.send(103, 'third room is unaffected')
  unblock.resolve({ code: 0, message: 'OK' }); await slow
  expect(s.posts).toHaveLength(3)
})

test('same-room concurrent sends still fail immediately rather than becoming duplicate sends', async () => {
  const s = setup(), started = deferred<void>(), unblock = deferred<Reply>()
  s.onSubmit(async () => { started.resolve(); return unblock.promise })
  const first = s.sender.send(101, 'first')
  await started.promise
  await expect(s.sender.send(101, 'duplicate')).rejects.toThrow('正在发送')
  unblock.resolve({ code: 0, message: 'OK' }); await first
  expect(s.posts).toHaveLength(1)
})

test('account changes stop a send that has not submitted yet, without repeating one already in flight', async () => {
  const s = setup(), started = deferred<void>(), unblock = deferred<Reply>()
  s.onSubmit(async () => { started.resolve(); return unblock.promise })
  const first = s.sender.send(101, 'in-flight')
  await started.promise
  const second = s.sender.send(102, 'stale')
  s.auth.uid = 456; s.cookies.set('bili_jct', 'new-csrf'); s.sender.reset()
  const results = Promise.allSettled([first, second])
  unblock.resolve({ code: 0, message: 'OK' })
  const settled = await results
  expect(settled[0].status).toBe('fulfilled')
  expect(settled[1].status).toBe('rejected')
  expect((settled[1] as PromiseRejectedResult).reason.message).toContain('账号已变化')
  expect(s.posts.map(post => post.text)).toEqual(['in-flight'])
  await s.sender.send(103, 'new account')
  expect(s.posts.map(post => post.text)).toEqual(['in-flight', 'new account'])
})

test('a paused task or closed room is rejected before it submits, even if that happens while signing; other rooms still send', async () => {
  const s = setup()
  // Prime settings so that only signing the POST has to wait for a key.
  await Promise.all([102, 103, 104].map(id => s.sender.getConfig(id)))
  invalidateWbiKey()
  let stopped = false, checks = 0
  s.onKey(async () => { stopped = true })
  const afterSigning = s.sender.send(104, 'cancelled while signing', () => { checks++; if (stopped) throw new Error('task stopped') })
  const beforeSigning = s.sender.send(102, 'cancelled early', () => { throw new Error('task stopped') })
  const following = s.sender.send(103, 'following')
  const settled = await Promise.allSettled([beforeSigning, afterSigning, following])
  expect(settled.map(item => item.status)).toEqual(['rejected', 'rejected', 'fulfilled'])
  expect(checks).toBe(1)
  expect(s.posts.map(post => post.text)).toEqual(['following'])
  // Nothing was submitted, so neither room is left waiting out a cooldown.
  expect(s.sender.availableIn(102)).toBe(0)
  expect(s.sender.availableIn(104)).toBe(0)
})

test('a signing failure or stale session never signals submission, a successful send signals it exactly once', async () => {
  const s = setup()
  await s.sender.getConfig(101)
  let submissions = 0
  const beforePost = () => { submissions++ }
  invalidateWbiKey()
  s.onKey(async () => { throw Error('签名失败') })
  await expect(s.sender.send(101, 'signing error', beforePost)).rejects.toThrow('签名失败')
  s.onKey(async () => { s.cookies.set('bili_jct', 'new-csrf') })
  await expect(s.sender.send(101, 'stale', beforePost)).rejects.toThrow('账号已变化')
  expect([submissions, s.posts.length]).toEqual([0, 0])
  await s.sender.send(101, 'current', beforePost)
  expect([submissions, s.posts.length]).toEqual([1, 1])
})

test('an uncertain HTTP result keeps the room cooldown and is never retried automatically', async () => {
  const s = setup()
  s.onSubmit(async text => { if (text === 'failed') throw new Error('network failed'); return { code: 0, message: 'OK' } })
  const results = await Promise.allSettled([s.sender.send(101, 'failed'), s.sender.send(102, 'following')])
  expect(results.map(item => item.status)).toEqual(['rejected', 'fulfilled'])
  expect(s.posts.map(post => post.text).sort()).toEqual(['failed', 'following'])
  expect(s.sender.availableIn(101)).toBeGreaterThan(0)
})

test('API failures release room cooldown; accepted filtered sends keep their warning', async () => {
  const s = setup()
  s.onSubmit(async () => ({ code: -1, message: 'rejected' }))
  await expect(s.sender.send(101, 'rejected')).rejects.toThrow('rejected')
  expect(s.sender.availableIn(101)).toBe(0)
  s.onSubmit(async () => ({ code: 0, message: 'f' }))
  expect(await s.sender.send(101, 'filtered')).toEqual({ warning: '弹幕可能含屏蔽词，仅自己可见' })
  expect(s.sender.availableIn(101)).toBeGreaterThan(0)
})

test('sticker sends reuse the room catalog, while manual refresh, expiry and a rejected send fetch it again', async () => {
  let now = 10_000
  Date.now = () => now
  const s = setup()
  await Promise.all([s.sender.getEmoticons(101), s.sender.getEmoticons(101)])
  for (let i = 0; i < 5; i++) {
    await s.sender.sendEmoticon(101, 'sticker')
    now += 1500
  }
  expect(s.catalogReads).toEqual([101])
  await s.sender.getEmoticons(102)
  await s.sender.getEmoticons(101, true)
  now += 60_000
  s.onSubmit(async () => ({ code: -1, message: '表情不可用' }))
  await expect(s.sender.sendEmoticon(101, 'sticker')).rejects.toThrow('表情不可用')
  await s.sender.getEmoticons(101)
  expect(s.catalogReads).toEqual([101, 102, 101, 101, 101])
  expect(s.posts).toHaveLength(6)
})

test('a stale catalog response cannot be cached or served after switching accounts', async () => {
  const s = setup(), started = deferred<void>(), unblock = deferred<void>()
  s.onCatalog(async () => { started.resolve(); await unblock.promise })
  const old = s.sender.getEmoticons(101).catch((error: Error) => error)
  await started.promise
  s.auth.uid = 456
  s.sender.reset()
  s.onCatalog(async () => {})
  const current = await s.sender.getEmoticons(101)
  unblock.resolve()
  const stale = await old
  expect(stale).toBeInstanceOf(Error)
  expect((stale as Error).message).toContain('登录账号已变化')
  expect(current.uid).toBe(456)
  expect(await s.sender.getEmoticons(101)).toBe(current)
  expect(s.catalogReads).toEqual([101, 101])
})

test('losing the reply to a submitted POST keeps the cooldown but cancelling before it does not', async () => {
  const s = setup()
  await expect(s.sender.send(101, 'cancel', () => { throw Error('cancel') })).rejects.toThrow('cancel')
  expect(s.posts).toHaveLength(0)
  s.onSubmit(async () => { throw Error('lost') })
  await expect(s.sender.send(101, 'once')).rejects.toThrow('可能已送达')
  await expect(s.sender.send(101, 'once')).rejects.toThrow('发送太快')
  expect(s.posts).toHaveLength(1)
})

test('only a submitted send with no answer is unconfirmed; a page send gets it as a result, a refusal stays an error', async () => {
  const s = setup()
  s.onSubmit(async () => { throw Error('lost') })
  const lost = await s.sender.send(101, 'lost').catch((error: unknown) => error)
  expect(lost).toBeInstanceOf(UnconfirmedSendError)
  expect(await unconfirmedAsResult(s.sender.send(102, 'lost too'))).toEqual({ unconfirmed: true })
  expect(await unconfirmedAsResult(s.sender.sendEmoticon(103, 'sticker'))).toEqual({ unconfirmed: true })
  // B 站 answered no, or nothing was posted: not "may have gone out".
  s.onSubmit(async () => ({ code: 10030, message: '发送太快' }))
  const refused = await s.sender.send(104, 'refused').catch((error: unknown) => error)
  expect(refused).toBeInstanceOf(Error)
  expect(refused).not.toBeInstanceOf(UnconfirmedSendError)
  await expect(unconfirmedAsResult(s.sender.send(105, 'refused'))).rejects.toThrow('10030')
  await expect(unconfirmedAsResult(s.sender.send(106, 'cancelled', () => { throw Error('cancel') }))).rejects.toThrow('cancel')
  s.onSubmit(async () => ({ code: 0, message: 'OK' }))
  expect(await unconfirmedAsResult(s.sender.send(107, 'fine'))).toEqual({})
})

test('a risk-control refusal after the POST is a definite failure that keeps the interval; a gateway error stays unconfirmed', async () => {
  const s = setup()
  for (const status of [412, 429]) {
    s.onSubmit(async () => new Response('', { status }))
    const refused = await unconfirmedAsResult(s.sender.send(110 + status, 'refused')).catch((error: unknown) => error)
    expect(refused).toBeInstanceOf(Error)
    expect(refused).not.toBeInstanceOf(UnconfirmedSendError)
    expect((refused as Error).message).toBe(`请求太频繁 [HTTP ${status}]`)
    expect(s.sender.availableIn(110 + status)).toBeGreaterThan(0)
  }
  s.onSubmit(async () => new Response('', { status: 502 }))
  expect(await unconfirmedAsResult(s.sender.send(120, 'gateway'))).toEqual({ unconfirmed: true })
})

test('a 307 or 308 never forwards a form or JSON write to the redirect target', async () => {
  const { biliRequest } = await import('../src/main/bili/http')
  initHttp({ header: () => '', get: () => '', applySetCookie: () => false } as any)
  let redirected = 0, submitted = 0
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch(req) {
    if (new URL(req.url).pathname === '/next') { redirected++; return Response.json({ code: 0 }) }
    submitted++
    return new Response(null, { status: submitted === 1 ? 307 : 308, headers: { location: '/next' } })
  } })
  try {
    for (const options of [{ form: { test: 1 } }, { json: { test: 1 } }]) {
      await expect(biliRequest(server.url.href, options)).rejects.toThrow()
    }
    expect(submitted).toBe(2)
    expect(redirected).toBe(0)
  } finally { server.stop(true) }
})

test('a send refused as not logged in asks for a login check, so an expired session reaches the whole app', async () => {
  const s = setup(), checks: boolean[] = []
  Object.assign(s.auth, { recheck: () => { checks.push(true) } })
  s.onSubmit(async () => ({ code: -101, message: '账号未登录' }))
  await expect(s.sender.send(101, 'expired')).rejects.toThrow('-101')
  expect(checks).toEqual([true])
  s.onSubmit(async () => ({ code: 10030, message: '发送太快' }))
  await expect(s.sender.send(102, 'other refusal')).rejects.toThrow('10030')
  expect(checks).toEqual([true])
})

const target = { roomId: 101, accountUid: 123, uid: 456, id: 'dm-98765432109876543210' }

test('live reply sends only the body, public uid and lossless id via the ordinary live send path', async () => {
  const s = setup()
  let checks = 0
  await s.sender.reply(101, '  说得好  ', target, () => { checks++ })
  expect(checks).toBe(2)
  expect(Object.fromEntries(s.forms[0])).toMatchObject({ roomid: '101', msg: '说得好', reply_mid: '456',
    replay_dmid: '98765432109876543210', reply_type: '0', reply_attr: '0', reply_uname: '', dm_type: '0' })
  await expect(s.sender.send(101, '继续')).rejects.toThrow('发送太快')
  await s.sender.send(102, '说得好')
  await s.sender.sendEmoticon(103, 'sticker')
  for (const form of s.forms.slice(1)) expect(Object.fromEntries(form)).toMatchObject({ reply_mid: '0', replay_dmid: '' })
})

test('no underlying send for a wrong room, anonymous or self target, missing server id, stale login or revoked permission', async () => {
  const s = setup()
  for (const patch of [{ roomId: 102 }, { accountUid: 456 }, { uid: 0 }, { uid: 123 }, { uid: 1.5 }, { id: 'dm-short' }, { id: 'x-abcdefghijkl' }]) {
    await expect(s.sender.reply(101, '你好', { ...target, ...patch }, () => {})).rejects.toThrow('未发送')
  }
  let valid = true
  s.onKey(async () => { valid = false })
  await expect(s.sender.reply(101, '你好', target, () => { if (!valid) throw new Error('撤销') })).rejects.toThrow('撤销')
  invalidateWbiKey()
  s.onKey(async () => { s.auth.uid = 999 })
  await expect(s.sender.reply(101, '你好', target, () => {})).rejects.toThrow('登录账号')
  expect(s.posts).toEqual([])
})

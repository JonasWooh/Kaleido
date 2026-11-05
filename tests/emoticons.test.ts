import { afterEach, expect, test } from 'bun:test'
import { parseEmoticonPacks } from '../src/main/bili/emoticons'
import { DanmakuSender } from '../src/main/bili/danmaku'
import { initHttp } from '../src/main/bili/http'
import { invalidateWbiKey } from '../src/main/bili/wbi'
import type { AuthService } from '../src/main/bili/auth'
import type { CookieJar } from '../src/main/bili/cookies'

const originalFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = originalFetch; invalidateWbiKey() })
const asset = 'http://i0.hdslb.com/bfs/live/test.png'
const unique = 'decoration_123456789012345678901234567890_owned'
const payload = () => ({ data: [
  { pkg_id: 1, pkg_type: 3, pkg_name: '通用表情', current_cover: asset, emoticons: [{ emoji: '笑', descript: '[笑]', url: asset, perm: 0 }] },
  { pkg_id: 2, pkg_type: 4, pkg_name: '我的装扮', current_cover: asset, emoticons: [
    { emoticon_unique: unique, emoji: '装扮表情', perm: 1, url: asset },
    { emoticon_unique: 'locked', emoji: '舰长表情', identity: 3, perm: 0, url: asset },
  ] },
] })

function backend() {
  let uid = 123
  let catalog = payload()
  let errorCode = 0
  let onCatalog = () => {}
  const posts: URLSearchParams[] = []
  const urls: URL[] = []
  const jar = { get: () => 'fake-csrf', header: () => 'test-cookie=fake', applySetCookie: () => false } as unknown as CookieJar
  initHttp(jar)
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input)); urls.push(url)
    let data: unknown = {}
    let code = 0
    if (url.pathname.endsWith('/nav')) data = { wbi_img: { img_url: 'https://example.invalid/abcdefghijklmnopqrstuvwxyz012345.png', sub_url: 'https://example.invalid/ABCDEFGHIJKLMNOPQRSTUVWXYZ678901.png' } }
    else if (url.pathname.endsWith('/GetEmoticons')) { onCatalog(); data = catalog; code = errorCode }
    else if (url.pathname.endsWith('/getInfoByUser')) data = { property: { danmu: { length: 20, color: 16777215, mode: 1 } } }
    else if (url.pathname === '/msg/send') posts.push(new URLSearchParams(String(init?.body)))
    else throw new Error(`Unexpected request: ${url.pathname}`)
    return new Response(JSON.stringify({ code, message: code ? '账号未登录' : 'OK', data }))
  }) as typeof fetch
  const auth = { ensureChecked: async () => {}, get uid() { return uid } } as AuthService
  const sender = new DanmakuSender(auth, jar)
  return { sender, posts, urls, setUid: (value: number) => { uid = value }, setCatalog: (value: ReturnType<typeof payload>) => { catalog = value },
    fail: () => { errorCode = -101 }, onCatalog: (callback: () => void) => { onCatalog = callback } }
}

test('pack parsing keeps decoration packs, inline tokens, server recent items and authoritative locks', () => {
  const raw = payload()
  Object.assign(raw.data[1], { recently_used_emoticons: [{ emoticon_unique: unique, emoji: '装扮表情', perm: 1, url: asset }] })
  const packs = parseEmoticonPacks(raw)
  expect(packs.map((p) => p.name)).toEqual(['通用表情', '我的装扮'])
  expect(packs[0].emoticons[0]).toMatchObject({ kind: 'inline', allowed: true, text: '[笑]', image: 'https://i0.hdslb.com/bfs/live/test.png' })
  expect(packs[1].emoticons[1]).toMatchObject({ allowed: false, unlockText: '需要舰长资格' })
  expect(packs[1].recentIds).toEqual([unique])
  expect(() => parseEmoticonPacks({ unexpected: [] })).toThrow()
  expect(parseEmoticonPacks({ data: [{ pkg_type: 4, emoticons: [{ url: 'https://evilhdslb.com/a.png', emoticon_unique: 'x', perm: 1 }] }] })[0].emoticons).toEqual([])
})

test('catalog requires login and uses the room-specific signed API with existing cookies', async () => {
  const b = backend()
  expect((await b.sender.getEmoticons(456)).uid).toBe(123)
  const url = b.urls.find((u) => u.pathname.endsWith('/GetEmoticons'))!
  expect(url.searchParams.get('room_id')).toBe('456')
  expect(url.searchParams.get('platform')).toBe('pc')
  expect(url.searchParams.get('w_rid')).toMatch(/^[a-f0-9]{32}$/)
  b.setUid(0)
  await expect(b.sender.getEmoticons(456)).rejects.toThrow('登录')
})

test('scheduled text cancellation is checked after signing and shares manual send availability', async () => {
  const b = backend()
  await expect(b.sender.send(456, 'cancel', () => { throw new Error('task stopped') })).rejects.toThrow('task stopped')
  expect(b.posts).toHaveLength(0)
  expect(b.sender.availableIn(456)).toBe(0)
  await b.sender.send(456, 'hello')
  expect(b.posts).toHaveLength(1)
  expect(b.sender.availableIn(456)).toBeGreaterThan(0)
  await expect(b.sender.sendEmoticon(456, unique)).rejects.toThrow('发送太快')
  expect(b.posts).toHaveLength(1)
})

test('an explicit auto-send length overrides a stale detected limit without changing manual sends', async () => {
  const b = backend(), text = '一'.repeat(25)
  await expect(b.sender.send(456, text)).rejects.toThrow('25/20')
  expect(b.posts).toHaveLength(0)
  await b.sender.send(456, text, undefined, 30)
  expect(b.posts[0].get('msg')).toBe(text)
  expect(b.sender.availableIn(456)).toBeGreaterThan(0)
  await expect(b.sender.send(457, text)).rejects.toThrow('25/20')
  await expect(b.sender.send(457, text, undefined, 24)).rejects.toThrow('25/24')
  for (const limit of [0, 101, 1.5, NaN]) await expect(b.sender.send(457, 'test', undefined, limit)).rejects.toThrow('字数')
  expect(b.posts).toHaveLength(1)
})

test('standalone emotes send unique ids with dm_type=1, bypass text length and share the text cooldown', async () => {
  const b = backend()
  await b.sender.sendEmoticon(456, unique)
  expect(b.posts).toHaveLength(1)
  expect(Object.fromEntries(b.posts[0])).toMatchObject({ dm_type: '1', msg: unique, roomid: '456', csrf: 'fake-csrf', csrf_token: 'fake-csrf' })
  await expect(b.sender.send(456, 'hello')).rejects.toThrow('发送太快')
  expect(b.posts).toHaveLength(1)
})

test('inline tokens remain normal text; locked, unknown, expired permissions and malformed ids never send', async () => {
  const b = backend()
  await b.sender.send(457, '[笑]')
  expect(b.posts[0].get('dm_type')).toBe('0')
  expect(b.posts[0].get('msg')).toBe('[笑]')
  await expect(b.sender.sendEmoticon(456, 'locked')).rejects.toThrow('舰长')
  await expect(b.sender.sendEmoticon(456, 'unknown')).rejects.toThrow('不可用')
  const changed = payload(); changed.data[1].emoticons[0].perm = 0
  b.setCatalog(changed)
  await expect(b.sender.sendEmoticon(456, unique)).rejects.toThrow('未解锁')
  b.fail()
  await expect(b.sender.getEmoticons(456)).rejects.toThrow('-101')
  await expect(b.sender.sendEmoticon(456, '')).rejects.toThrow('无效')
  expect(b.posts).toHaveLength(1)
})

test('an account switch during lookup invalidates the request before any send', async () => {
  const b = backend()
  b.onCatalog(() => { b.setUid(999); b.sender.reset() })
  await expect(b.sender.sendEmoticon(456, unique)).rejects.toThrow('登录账号已变化')
  expect(b.posts).toHaveLength(0)
})


test('scheduled sticker cancellation is checked after catalog and signing, before POST', async () => {
  const b = backend()
  await expect(b.sender.sendEmoticon(456, unique, () => { throw new Error('task stopped') })).rejects.toThrow('task stopped')
  expect(b.posts).toHaveLength(0)
  expect(b.sender.availableIn(456)).toBe(0)
})

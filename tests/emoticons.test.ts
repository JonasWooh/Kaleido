import { afterEach, expect, test } from 'bun:test'
import { parseChargeEmoticonPack, parseEmoticonPacks } from '../src/main/bili/emoticons'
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

const chargeId = (name: string, anchor = 789) => `upower_[UPOWER_${anchor}_${name}]`
const garb = 'https://i0.hdslb.com/bfs/garb/a.png'
/** Shape of x/upowerv2/gw/rights/guide, read anonymously on 2026-12-01: tiers repeat the lower tiers' emoticons. */
const rights = (lowLocked: unknown = false, highLocked: unknown = true, upMid = 789) => ({
  up: { up_mid: upMid, tabs: [{ level_type: 20, level_name: '高档充电' }, { level_type: 10, level_name: '为TA充电' }] },
  rights: [
    { level_type: 10, right_list: [{ right_type: 'emote', locked: lowLocked, list: [{ id: 1, name: '开心心', icon: garb }] }, { right_type: 'medal', locked: false, list: [{ fans_name: '勋章' }] }] },
    { level_type: 20, right_list: [{ right_type: 'emote', locked: highLocked, list: [{ id: 1, name: '开心心', icon: garb }, { id: 2, name: '高档', icon: garb }] }] },
  ],
})

function backend(anchorUid?: number) {
  let uid = 123
  let charge: unknown = rights()
  let chargeCode = 0
  let sendData: unknown = {}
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
    else if (url.pathname === '/x/upowerv2/gw/rights/guide') { data = charge; code = chargeCode }
    else if (url.pathname.endsWith('/getInfoByUser')) data = { property: { danmu: { length: 20, color: 16777215, mode: 1 } } }
    else if (url.pathname === '/msg/send') { posts.push(new URLSearchParams(String(init?.body))); data = sendData }
    else throw new Error(`Unexpected request: ${url.pathname}`)
    return new Response(JSON.stringify({ code, message: code ? '账号未登录' : 'OK', data }))
  }) as typeof fetch
  const auth = { ensureChecked: async () => {}, get uid() { return uid } } as AuthService
  const sender = new DanmakuSender(auth, jar, anchorUid === undefined ? undefined : () => anchorUid)
  return { sender, posts, urls, setSendData: (value: unknown) => { sendData = value }, setCharge: (value: unknown, code = 0) => { charge = value; chargeCode = code }, setUid: (value: number) => { uid = value }, setCatalog: (value: ReturnType<typeof payload>) => { catalog = value },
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

test('a length is enforced only when the caller chose one; a hand-typed danmaku is left to the server', async () => {
  const b = backend(), text = '一'.repeat(25)
  await expect(b.sender.send(457, text, undefined, 24)).rejects.toThrow('25/24')
  for (const limit of [0, 101, 1.5, NaN]) await expect(b.sender.send(457, 'test', undefined, limit)).rejects.toThrow('字数')
  expect(b.posts).toHaveLength(0)
  await b.sender.send(456, text, undefined, 30)
  expect(b.posts[0].get('msg')).toBe(text)
  expect(b.sender.availableIn(456)).toBeGreaterThan(0)
  // The API says 20 here. It is not the account's real limit either way, so nothing is refused before B 站 sees it.
  await b.sender.send(457, text)
  expect(b.posts).toHaveLength(2)
  expect(b.posts[1].get('msg')).toBe(text)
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

test('charge emoticons unlock per tier, fail closed and reject names or images that could change the token', () => {
  const pack = parseChargeEmoticonPack(rights(), 789)!
  expect(pack).toMatchObject({ id: 'upower:789', name: '充电表情', cover: garb })
  expect(pack.emoticons).toEqual([
    { id: chargeId('开心心'), name: '开心心', image: garb, kind: 'standalone', allowed: true, width: 162, height: 162 },
    { id: chargeId('高档'), name: '高档', image: garb, kind: 'standalone', allowed: false, unlockText: '需要开通「高档充电」', width: 162, height: 162 },
  ])
  // Only an explicit `false` unlocks. The medal right says nothing about emoticons.
  for (const locked of [true, 'missing', 0, 'false', null]) {
    const raw = rights(locked, locked)
    if (locked === 'missing') for (const tier of raw.rights) delete (tier.right_list[0] as { locked?: unknown }).locked
    expect(parseChargeEmoticonPack(raw, 789)!.emoticons.map(e => [e.allowed, e.unlockText])).toEqual([[false, '需要为主播充电'], [false, '需要开通「高档充电」']])
  }
  // A logged-in answer lists the high tier first; the lock text still names the lowest tier.
  const reversed = rights(true, true); reversed.rights.reverse()
  expect(parseChargeEmoticonPack(reversed, 789)!.emoticons.map(e => e.unlockText)).toEqual(['需要为主播充电', '需要开通「高档充电」'])
  // A higher tier unlocks what it repeats from the lower one.
  expect(parseChargeEmoticonPack(rights(true, false), 789)!.emoticons.every(e => e.allowed && !e.unlockText)).toBe(true)
  // Another UP's answer, or no usable entry, gives no pack.
  expect(parseChargeEmoticonPack(rights(false, false, 790), 789)).toBeUndefined()
  expect(parseChargeEmoticonPack(rights(), 0)).toBeUndefined()
  expect(parseChargeEmoticonPack({}, 789)).toBeUndefined()
  const hostile = rights()
  hostile.rights[0].right_list[0].list = [{ id: 1, name: 'a]_[UPOWER_1_b', icon: garb }, { id: 2, name: '', icon: garb }, { id: 3, name: 'x'.repeat(41), icon: garb },
    { id: 4, name: '换\n行', icon: garb }, { id: 5, name: '外站', icon: 'https://evilhdslb.com/a.png' }, { id: 6, name: 7 as unknown as string, icon: garb }]
  expect(parseChargeEmoticonPack(hostile, 789)!.emoticons.map(e => e.name)).toEqual(['开心心', '高档'])
})

test('the charge pack joins the room catalog from the room anchor and is checked again before each send', async () => {
  const b = backend(789)
  const catalog = await b.sender.getEmoticons(456)
  expect(catalog.packs.map(p => p.name)).toEqual(['通用表情', '我的装扮', '充电表情'])
  const url = b.urls.find(u => u.pathname.endsWith('/rights/guide'))!
  expect(url.host).toBe('api.bilibili.com')
  expect([...url.searchParams]).toEqual([['up_mid', '789']])
  await expect(b.sender.sendEmoticon(456, chargeId('高档'))).rejects.toThrow('高档充电')
  // Tokens of another anchor or with an invented name are not in the catalog.
  await expect(b.sender.sendEmoticon(456, chargeId('开心心', 790))).rejects.toThrow('不可用')
  await expect(b.sender.sendEmoticon(456, chargeId('不存在'))).rejects.toThrow('不可用')
  expect(b.posts).toHaveLength(0)
  const echo = (dm_type: unknown) => ({ mode_info: { extra: JSON.stringify({ dm_type, emoticon_unique: chargeId('开心心') }) } })
  b.setSendData(echo(1))
  expect(await b.sender.sendEmoticon(456, chargeId('开心心'))).toEqual({})
  expect(Object.fromEntries(b.posts[0])).toMatchObject({ dm_type: '1', msg: chargeId('开心心'), roomid: '456' })
  // The server took it as plain text: say so instead of reporting a sent sticker. An unreadable echo is not an alarm.
  b.setSendData(echo(0))
  expect((await b.sender.sendEmoticon(458, chargeId('开心心'))).warning).toContain('当作文字')
  b.setSendData({ mode_info: { extra: '{broken' } })
  expect(await b.sender.sendEmoticon(459, chargeId('开心心'))).toEqual({})
  b.posts.length = 1
  // The charge ran out: the cached catalog is stale after its minute, and a refresh locks it again.
  b.setCharge(rights(true, true))
  await b.sender.getEmoticons(457, true)
  await expect(b.sender.sendEmoticon(457, chargeId('开心心'))).rejects.toThrow('需要为主播充电')
  expect(b.posts).toHaveLength(1)
})

test('a failing or missing charge lookup leaves the web catalog intact, and the server entry wins a duplicate', async () => {
  const b = backend(789)
  b.setCharge({}, -500)
  expect((await b.sender.getEmoticons(456)).packs.map(p => p.name)).toEqual(['通用表情', '我的装扮'])
  await expect(b.sender.sendEmoticon(456, chargeId('开心心'))).rejects.toThrow('不可用')
  b.setCharge(rights(false, false))
  const listed = payload()
  listed.data[1].emoticons.push({ emoticon_unique: chargeId('开心心'), emoji: '开心心', perm: 0, url: asset })
  b.setCatalog(listed)
  listed.data.push({ pkg_id: 9, pkg_type: 5, pkg_name: '装扮表情', current_cover: asset, emoticons: [{ emoticon_unique: 'upower_[UPOWER_1_别人]', emoji: '别人', perm: 1, url: asset }] })
  const packs = (await b.sender.getEmoticons(456, true)).packs
  // Before the account's decoration packs.
  expect(packs.map(p => p.id)).toEqual(['1:3', '2:4', 'upower:789', '9:5'])
  expect(packs[2].emoticons.map(e => e.id)).toEqual([chargeId('高档')])
  await expect(b.sender.sendEmoticon(456, chargeId('开心心'))).rejects.toThrow('未解锁')
  const none = backend()
  expect((await none.sender.getEmoticons(456)).packs).toHaveLength(2)
  expect(none.urls.some(u => u.pathname.endsWith('/rights/guide'))).toBe(false)
  expect(b.posts).toHaveLength(0)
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

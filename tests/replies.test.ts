import { expect, test } from 'bun:test'
import { parseChargeEmotePack, parseChildPage, parseEmotePackages, parseReply, parseReplyPage, type ReplyGateway } from '../src/main/bili/replies'
import { DynamicInteractions } from '../src/main/dynamic-interactions'
import { CHARGE_EMOTE_CODE, type DynamicItem, type ReplyItem, type ReplyTarget } from '../src/shared/dynamics'

/** Shaped like the anonymous probe's entries (2026-11-26): field names and types only, values made up. */
const raw = (rpid: number, extra: Record<string, unknown> = {}) => ({
  rpid, rpid_str: String(rpid), mid: 1000 + rpid, root: 0, root_str: '0', parent: 0, rcount: 0, like: 3, action: 0, ctime: 1795677358,
  member: { mid: String(1000 + rpid), uname: `用户${rpid}`, avatar: 'https://i2.hdslb.com/bfs/face/a.jpg', level_info: { current_level: 5 } },
  content: { message: '好看[doge]', emote: { '[doge]': { url: 'https://i0.hdslb.com/bfs/emote/doge.png' }, '[笑]': { url: 'https://i0.hdslb.com/bfs/emote/x.png' } }, pictures: [] },
  replies: null, ...extra,
})

test('a comment keeps plain text, its own emotes, pictures on hdslb and the account\'s like', () => {
  const reply = parseReply(raw(7, { action: 1, rcount: 2, content: { message: '看图[doge]', emote: { '[doge]': { url: 'https://i0.hdslb.com/bfs/emote/doge.png' }, '[坏]': { url: 'https://evil.example/x.png' } },
    pictures: [{ img_src: 'https://i0.hdslb.com/bfs/new_dyn/p.jpg' }, { img_src: 'https://evil.example/p.jpg' }] } }))!
  expect(reply).toMatchObject({ id: '7', uid: 1007, name: '用户7', face: 'https://i2.hdslb.com/bfs/face/a.jpg', level: 5, text: '看图[doge]', likes: 3, liked: true, replies: 2, at: 1795677358000, preview: [] })
  expect(reply.emotes).toEqual({ '[doge]': { url: 'https://i0.hdslb.com/bfs/emote/doge.png' } })
  // A creator's own pack (`meta.size` 2) is drawn larger.
  expect(parseReply(raw(14, { content: { message: '[大]', emote: { '[大]': { url: 'https://i0.hdslb.com/bfs/emote/big.png', meta: { size: 2 } } } } }))!.emotes).toEqual({ '[大]': { url: 'https://i0.hdslb.com/bfs/emote/big.png', large: true } })
  expect(reply.pictures).toEqual(['https://i0.hdslb.com/bfs/new_dyn/p.jpg'])
  expect(reply.root).toBeUndefined()
  // A reply under a comment knows its root; previews never nest further.
  const nested = parseReply(raw(8, { replies: [raw(9, { root: 8, root_str: '8', replies: [raw(10)] })] }))!
  expect(nested.preview.map(child => [child.id, child.root, child.preview.length])).toEqual([['9', '8', 0]])
  for (const bad of [null, {}, raw(0, { rpid_str: 'x', rpid: 0 }), raw(11, { mid: 0, member: {} }), raw(12, { content: {} })]) expect(parseReply(bad)).toBeUndefined()
  expect(parseReply(raw(13, { member: { uname: '' } }))!.name).toBe('用户 1013')
})

test('a page lists pinned comments once, counts all comments and knows when more remain', () => {
  const full = { page: { num: 1, size: 20, count: 45 }, upper: { top: raw(1) }, replies: [raw(1), ...Array.from({ length: 19 }, (_, i) => raw(i + 2))] }
  const first = parseReplyPage(full, 1)
  expect(first.pinned.map(item => [item.id, item.pinned])).toEqual([['1', true]])
  expect(first.items).toHaveLength(19)
  expect(first).toMatchObject({ total: 45, page: 1, hasMore: true })
  // Pinned only on the first page; the last page has fewer than a page's worth.
  expect(parseReplyPage({ ...full, replies: [raw(40)] }, 3)).toMatchObject({ pinned: [], items: [{ id: '40' }], hasMore: false })
  // Logged out, Bilibili sends three of 225: no more pages to ask for.
  expect(parseReplyPage({ page: { count: 225 }, replies: [raw(1), raw(2), raw(3)] }, 1)).toMatchObject({ total: 225, hasMore: false })
  expect(parseReplyPage({ page: { count: 0 }, replies: null }, 1)).toMatchObject({ items: [], total: 0, hasMore: false })
  expect(() => parseReplyPage({ replies: 'x' }, 1)).toThrow()
  expect(parseChildPage({ page: { count: 15 }, replies: Array.from({ length: 10 }, (_, i) => raw(i + 50, { root: 8, root_str: '8' })) }, 1)).toMatchObject({ total: 15, hasMore: true })
})

test('a middle page short of a few comments, or with entries that do not parse, does not end the list', () => {
  // 19 of 20 (one folded), and 20 sent of which two have no text: more remain per the total.
  const short = parseReplyPage({ page: { count: 300 }, replies: Array.from({ length: 19 }, (_, i) => raw(i + 100)) }, 2)
  expect(short).toMatchObject({ pinned: [], hasMore: true })
  const broken = parseReplyPage({ page: { count: 300 }, replies: [...Array.from({ length: 18 }, (_, i) => raw(i + 200)), raw(300, { content: {} }), raw(301, { content: {} })] }, 3)
  expect(broken.items).toHaveLength(18)
  expect(broken.hasMore).toBe(true)
  // An empty page and the total still end it.
  expect(parseReplyPage({ page: { count: 300 }, replies: [] }, 4).hasMore).toBe(false)
  expect(parseReplyPage({ page: { count: 40 }, replies: Array.from({ length: 20 }, (_, i) => raw(i + 400)) }, 2).hasMore).toBe(false)
  const children = Array.from({ length: 9 }, (_, i) => raw(i + 500, { root: 8, root_str: '8' }))
  expect(parseChildPage({ page: { count: 30 }, replies: children }, 1).hasMore).toBe(true)
  expect(parseChildPage({ page: { count: 30 }, replies: children.slice(0, 3) }, 1).hasMore).toBe(false)
})

test('emote packages keep codes, pictures on hdslb, 颜文字 as text and mark locked emotes', () => {
  // Shaped like x/emote/package (anonymous probe 2026-11-26).
  const emote = (text: string, extra: Record<string, unknown> = {}) => ({ id: 1, package_id: 1, text, url: 'https://i0.hdslb.com/bfs/emote/a.png', meta: { size: 1, alias: text.slice(1, -1) }, flags: { no_access: false }, ...extra })
  const packs = parseEmotePackages({ packages: [
    { id: 1, text: '小黄脸', url: 'https://i0.hdslb.com/bfs/emote/icon.png', meta: { size: 1 }, emote: [emote('[doge]'), emote('[doge]'), emote('[笑哭]', { flags: { no_access: true } }), emote('[坏]', { url: 'https://evil.example/x.png' }), emote('')] },
    { id: 4, text: '颜文字', url: 'https://i0.hdslb.com/bfs/emote/kao.png', meta: { size: 1 }, emote: [{ text: '_(:з」∠)_', url: '', meta: { size: 1 } }] },
    { id: 5, text: '小电视', url: 'https://i0.hdslb.com/bfs/emote/tv.png', meta: { size: 2 }, emote: [emote('[小电视_笑]')] },
    { id: 1, text: '重复', emote: [emote('[x]')] }, { id: 6, text: '空的', emote: [] }, { id: 0, emote: [emote('[y]')] },
  ] })
  // The repeated code and the empty one are dropped; a picture off hdslb is dropped but the code stays usable as text.
  expect(packs.map(pack => [pack.id, pack.name, pack.large, pack.emotes.length])).toEqual([[1, '小黄脸', false, 3], [4, '颜文字', false, 1], [5, '小电视', true, 1]])
  expect(packs[0].emotes).toEqual([
    { code: '[doge]', url: 'https://i0.hdslb.com/bfs/emote/a.png', name: 'doge' },
    { code: '[笑哭]', url: 'https://i0.hdslb.com/bfs/emote/a.png', name: '笑哭', locked: true },
    { code: '[坏]', name: '坏' },
  ])
  expect(packs[1].emotes).toEqual([{ code: '_(:з」∠)_' }])
  expect(parseEmotePackages({ packages: null })).toEqual([])
  expect(parseEmotePackages(null)).toEqual([])
})

test('an UP\'s 充电表情 become a comment pack of codes, locked ones saying what unlocks them', () => {
  const icon = 'https://i0.hdslb.com/bfs/garb/a.png'
  // Shape of x/upowerv2/gw/rights/guide (see emoticons.test.ts): tiers repeat the lower tiers' emotes.
  const rights = (lowLocked: boolean, highLocked: boolean, upMid = 789) => ({
    up: { up_mid: upMid, tabs: [{ level_type: 20, level_name: '高档充电' }, { level_type: 10, level_name: '为TA充电' }] },
    rights: [
      { level_type: 10, right_list: [{ right_type: 'emote', locked: lowLocked, list: [{ name: '开心心', icon }] }] },
      { level_type: 20, right_list: [{ right_type: 'emote', locked: highLocked, list: [{ name: '开心心', icon }, { name: '高档', icon }] }] },
    ],
  })
  expect(parseChargeEmotePack(rights(false, true), 789)).toEqual({ id: -789, name: '充电表情', icon, large: true, emotes: [
    { code: '[UPOWER_789_开心心]', url: icon, name: '开心心' },
    { code: '[UPOWER_789_高档]', url: icon, name: '高档', locked: true, unlock: '需要开通「高档充电」' },
  ] })
  expect(parseChargeEmotePack(rights(true, true), 789)!.emotes[0]).toMatchObject({ locked: true, unlock: '需要为 UP 充电' })
  expect(parseChargeEmotePack(rights(true, true), 789)!.emotes.every(emote => CHARGE_EMOTE_CODE.exec(emote.code)?.[1] === '789')).toBe(true)
  // Another UP's answer, or an UP without any, gives no pack.
  expect(parseChargeEmotePack(rights(false, false, 790), 789)).toBeUndefined()
  expect(parseChargeEmotePack({ up: { up_mid: 789 }, rights: [] }, 789)).toBeUndefined()
  // A comment carrying one shows it: the code is longer than an ordinary emote's.
  const code = `[UPOWER_1234567890123456_${'字'.repeat(40)}]`
  expect(parseReply(raw(20, { content: { message: `好${code}`, emote: { [code]: { url: icon } } } }))!.emotes).toEqual({ [code]: { url: icon, large: true } })
})

const TARGET: ReplyTarget = { oid: '123456', type: 11 }
const item: DynamicItem = { id: '1000', kind: 'draw', uid: 1, name: '甲', publishedAt: 0, text: '', images: [], url: 'https://t.bilibili.com/1000', reply: TARGET }

function setup(ensureChecked = async (): Promise<void> => {}) {
  const calls: unknown[][] = [], account = { uid: 10, csrf: 'token' as string | undefined }, clock = { now: 0 }
  let gate: Promise<void> | undefined
  const gateway: ReplyGateway = {
    list: async (...args) => { calls.push(['list', ...args]); await gate; return { items: [], pinned: [], total: 0, page: args[2], hasMore: false } },
    children: async (...args) => { calls.push(['children', ...args]); return { items: [], total: 0, page: args[2], hasMore: false } },
    likeDynamic: async (...args) => { calls.push(['likeDynamic', ...args]); await gate },
    likeReply: async (...args) => { calls.push(['likeReply', ...args]) },
    post: async (...args) => { calls.push(['post', ...args]); await gate; return { id: '99' } as ReplyItem },
    emotes: async () => { calls.push(['emotes']); await gate; return { packs: [{ id: 1, name: '小黄脸', large: false, emotes: [{ code: '[doge]' }] }] } },
    chargeEmotes: async up => {
      calls.push(['charge', up]); await gate
      if (up === 500) throw new Error('读不到')
      return up === 404 ? undefined : { id: -up, name: '充电表情', large: true, emotes: [{ code: `[UPOWER_${up}_好]` }] }
    },
  }
  const liked: [string, boolean][] = [], refreshed: string[] = []
  const service = new DynamicInteractions({ uid: () => account.uid, csrf: () => account.csrf, ensureChecked, gateway,
    detail: async id => ({ ...item, id }), liked: (id, value) => liked.push([id, value]), refreshed: next => refreshed.push(next.id), now: () => clock.now })
  return { service, calls, account, clock, liked, refreshed, hold: () => { let open!: () => void; gate = new Promise(resolve => { open = resolve }); return () => { gate = undefined; open() } } }
}

test('reading comments needs no login; every write needs it and sends the csrf token', async () => {
  const f = setup()
  f.account.uid = 0; f.account.csrf = undefined
  await f.service.replies(TARGET, 'hot')
  await f.service.children(TARGET, '8', 2)
  expect(f.calls).toEqual([['list', TARGET, 'hot', 1], ['children', TARGET, '8', 2]])
  await expect(f.service.like('1000', true)).rejects.toThrow('请先登录')
  await expect(f.service.post(TARGET, '你好')).rejects.toThrow('请先登录')
  await expect(f.service.likeReply(TARGET, '8', true)).rejects.toThrow('请先登录')
  f.account.uid = 10; f.account.csrf = 'token'
  await f.service.like('1000', true)
  await f.service.likeReply(TARGET, '8', false)
  expect(await f.service.post(TARGET, '  你好  ', { root: '8', parent: '9' })).toEqual({ id: '99' } as ReplyItem)
  expect(f.calls.slice(2)).toEqual([['likeDynamic', '1000', true, 'token'], ['likeReply', TARGET, '8', false, 'token'], ['post', TARGET, '你好', 'token', { root: '8', parent: '9' }]])
  expect(f.liked).toEqual([['1000', true]])
  expect((await f.service.detail('1000')).id).toBe('1000')
  expect(f.refreshed).toEqual(['1000'])
})

test('bad input is refused before anything is sent', async () => {
  const f = setup()
  for (const target of [null, { oid: 'x', type: 11 }, { oid: '1', type: 0 }, { oid: '1', type: 1.5 }]) await expect(f.service.replies(target, 'hot')).rejects.toThrow()
  await expect(f.service.replies(TARGET, 'top')).rejects.toThrow('无效的排序')
  await expect(f.service.replies(TARGET, 'hot', 0)).rejects.toThrow('无效的页码')
  await expect(f.service.children(TARGET, '0')).rejects.toThrow()
  await expect(f.service.post(TARGET, '   ')).rejects.toThrow('评论不能为空')
  await expect(f.service.post(TARGET, 'x'.repeat(1001))).rejects.toThrow('评论最多 1000 字')
  await expect(f.service.post(TARGET, '好', { root: 'x', parent: '1' })).rejects.toThrow()
  await expect(f.service.like('abc', true)).rejects.toThrow()
  await expect(f.service.like('1000', 'yes')).rejects.toThrow()
  await expect(f.service.detail('../1')).rejects.toThrow()
  expect(f.calls).toEqual([])
})

test('a double press never sends twice, and a quick second comment waits', async () => {
  const f = setup()
  const release = f.hold()
  const first = f.service.like('1000', true)
  await expect(f.service.like('1000', true)).rejects.toThrow('正在处理上一次点赞')
  const posting = f.service.post(TARGET, '第一条')
  await expect(f.service.post(TARGET, '第二条')).rejects.toThrow('正在发布上一条评论')
  release()
  await first; await posting
  await expect(f.service.post(TARGET, '太快了')).rejects.toThrow('发得太快了')
  f.clock.now += 3000
  await f.service.post(TARGET, '可以了')
  expect(f.calls.filter(call => call[0] === 'post').map(call => call[2])).toEqual(['第一条', '可以了'])
  expect(f.calls.filter(call => call[0] === 'likeDynamic')).toHaveLength(1)
})

test('the emote panel is read once per account and half hour, also when asked twice at once', async () => {
  const f = setup()
  const [first, second] = await Promise.all([f.service.emotes(), f.service.emotes()])
  expect(first).toBe(second)
  await f.service.emotes()
  expect(f.calls.filter(call => call[0] === 'emotes')).toHaveLength(1)
  f.clock.now += 30 * 60_000
  await f.service.emotes()
  f.service.accountChanged()
  await f.service.emotes()
  expect(f.calls.filter(call => call[0] === 'emotes')).toHaveLength(3)
})

test('充电表情 are read per UP and account, kept five minutes, and a failed read is asked again', async () => {
  const f = setup()
  const [first, second] = await Promise.all([f.service.chargeEmotes(789), f.service.chargeEmotes(789)])
  expect(first).toBe(second)
  expect(first!.emotes[0].code).toBe('[UPOWER_789_好]')
  expect(await f.service.chargeEmotes(404)).toBeNull()
  await f.service.chargeEmotes(404); await f.service.chargeEmotes(789)
  expect(f.calls).toEqual([['charge', 789], ['charge', 404]])
  // Logged out it is still read: every emote then comes back locked.
  f.clock.now += 5 * 60_000
  await f.service.chargeEmotes(789)
  f.service.accountChanged()
  await f.service.chargeEmotes(789)
  expect(f.calls.filter(call => call[1] === 789)).toHaveLength(3)
  await expect(f.service.chargeEmotes(500)).rejects.toThrow('读不到')
  await expect(f.service.chargeEmotes(500)).rejects.toThrow('读不到')
  expect(f.calls.filter(call => call[1] === 500)).toHaveLength(2)
  const before = f.calls.length
  for (const bad of [0, -1, 1.5, '789', null, undefined, Number.MAX_SAFE_INTEGER + 1]) await expect(f.service.chargeEmotes(bad)).rejects.toThrow('无效的 UP')
  expect(f.calls).toHaveLength(before)
})

test('the panel\'s 刷新 reads past both caches, joins a read already out and refuses anything but a boolean', async () => {
  const f = setup()
  await f.service.emotes(); await f.service.chargeEmotes(789)
  // Opening the panel again keeps the caches; 刷新 asks Bilibili and the cache takes the new answer.
  await f.service.emotes(false); await f.service.chargeEmotes(789, false)
  await f.service.emotes(true); await f.service.chargeEmotes(789, true)
  expect(f.calls).toEqual([['emotes'], ['charge', 789], ['emotes'], ['charge', 789]])
  await f.service.emotes(); await f.service.chargeEmotes(789)
  expect(f.calls).toHaveLength(4)
  // Still one read per key at a time: 刷新 during an opening's read waits for it.
  f.clock.now += 30 * 60_000
  const release = f.hold()
  const reads = [f.service.emotes(), f.service.emotes(true), f.service.chargeEmotes(789), f.service.chargeEmotes(789, true)]
  await Promise.resolve(); await Promise.resolve()
  release()
  await Promise.all(reads)
  expect(f.calls).toEqual([['emotes'], ['charge', 789], ['emotes'], ['charge', 789], ['emotes'], ['charge', 789]])
  for (const bad of [1, 'true', null, {}]) {
    await expect(f.service.emotes(bad)).rejects.toThrow('无效的刷新请求')
    await expect(f.service.chargeEmotes(789, bad)).rejects.toThrow('无效的刷新请求')
  }
  expect(f.calls).toHaveLength(6)
})

test('an account change while a request is out discards its result', async () => {
  const f = setup()
  const release = f.hold()
  const like = f.service.like('1000', true).then(() => undefined, (error: Error) => error.message)
  const list = f.service.replies(TARGET, 'new').then(() => undefined, (error: Error) => error.message)
  await Promise.resolve()
  f.service.accountChanged()
  release()
  expect(await like).toContain('登录账号已变化')
  expect(await list).toContain('登录账号已变化')
  expect(f.liked).toEqual([])
})

test('a write already sent when the account changes is still a success; only the new account\'s cache is left alone', async () => {
  const f = setup()
  const release = f.hold()
  const like = f.service.like('1000', true)
  const reply = f.service.likeReply(TARGET, '8', true)
  const post = f.service.post(TARGET, '你好')
  while (f.calls.filter(call => call[0] === 'likeDynamic' || call[0] === 'post').length < 2) await Promise.resolve()
  f.account.uid++; f.account.csrf = 'new'; f.service.accountChanged()
  release()
  expect(await like).toEqual({ liked: true })
  await expect(reply).resolves.toBeUndefined()
  expect(await post).toEqual({ id: '99' } as ReplyItem)
  expect(f.liked).toEqual([])
})

test('switching account during verification prevents each write at the gateway', async () => {
  for (const write of [(s: DynamicInteractions) => s.like('1000', true), (s: DynamicInteractions) => s.likeReply(TARGET, '8', true),
    (s: DynamicInteractions) => s.post(TARGET, '你好'), (s: DynamicInteractions) => s.post(TARGET, '你好', { root: '8', parent: '9' })]) {
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const f = setup(() => gate)
    const pending = write(f.service)
    f.account.uid++; f.account.csrf = 'new'
    release()
    await expect(pending).rejects.toThrow('登录账号已变化')
    expect(f.calls).toEqual([])
  }
})

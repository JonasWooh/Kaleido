import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { dynamicKind, dynamicsGateway, parseDynamicItem, parseFeed, parseRoomUids, parseUpdateCount } from '../src/main/bili/dynamics'
import { initHttp } from '../src/main/bili/http'
import { invalidateWbiKey } from '../src/main/bili/wbi'
import {
  DEFAULT_DYNAMIC_REMINDERS, compareDynamicIds, noticeBody, noticeTitle, normalizeDynamicReminders, pollInterval, validDynamicReminders,
  type DynamicItem,
} from '../src/shared/dynamics'

/** Sanitized B0 samples (2026-11-26): names, text and titles are same-length placeholders, ids and image paths are fake. */
const fixture = (name: string): any => JSON.parse(readFileSync(join(import.meta.dir, 'fixtures/dynamics', `${name}.json`), 'utf8'))
const clone = <T>(value: T): T => structuredClone(value)

test('author continuations keep host_mid on the follow feed and include the offset in the signed space request', async () => {
  const original = globalThis.fetch, requests: URL[] = []
  initHttp({ get: () => undefined, header: () => '', applySetCookie: () => false } as never)
  invalidateWbiKey()
  try {
    globalThis.fetch = (async (input: unknown) => {
      const url = new URL(String(input))
      if (url.pathname.endsWith('/nav')) return Response.json({ code: -101, data: { wbi_img: {
        img_url: 'https://test.invalid/abcdefghijklmnopqrstuvwxyz012345.png', sub_url: 'https://test.invalid/ABCDEFGHIJKLMNOPQRSTUVWXYZ678901.png',
      } } })
      requests.push(url)
      return Response.json({ code: 0, data: { items: [], has_more: true, offset: 'next' } })
    }) as typeof fetch
    await dynamicsGateway.followedAuthor(789, '1900000000000000123')
    await dynamicsGateway.author(790, 'other-2')
    expect(requests[0].pathname.endsWith('/feed/all')).toBe(true)
    expect(Object.fromEntries(requests[0].searchParams)).toMatchObject({ host_mid: '789', offset: '1900000000000000123', type: 'all' })
    expect(requests[1].pathname.endsWith('/feed/space')).toBe(true)
    expect(Object.fromEntries(requests[1].searchParams)).toMatchObject({ host_mid: '790', offset: 'other-2', features: 'itemOpusStyle' })
    expect(requests[1].searchParams.has('w_rid')).toBe(true)
    await expect(dynamicsGateway.followedAuthor(789, 'bad offset')).rejects.toThrow('无效的动态分页')
    await expect(dynamicsGateway.author(790, 'bad offset')).rejects.toThrow('无效的动态分页')
    expect(requests).toHaveLength(2)
  } finally { globalThis.fetch = original; invalidateWbiKey() }
})

test('every B0 sample parses into the item the card shows', () => {
  const av = parseDynamicItem(fixture('av'))!
  expect(av).toMatchObject({ id: '123456', kind: 'video', uid: 123456, name: '字字字字字字', face: 'https://i2.hdslb.com/bfs/face/',
    publishedAt: 1795677358000, text: '', images: [], url: 'https://t.bilibili.com/123456',
    video: { bvid: 'BV1xx4xxxxxx', cover: 'https://i0.hdslb.com/bfs/archive/', duration: '08:55' } })
  expect(av.title).toHaveLength(21)
  expect(av.origin).toBeUndefined()

  // 图文 and 专栏 both use major.opus: the title, the summary as text, and its pictures.
  const draw = parseDynamicItem(fixture('draw'))!
  expect(draw).toMatchObject({ kind: 'draw', publishedAt: 1795676622000, images: [{ url: 'https://i0.hdslb.com/bfs/new_dyn/', width: 1080, height: 1440 }] })
  expect(draw.title).toHaveLength(20)
  expect(draw.text).toBe(fixture('draw').modules.module_dynamic.major.opus.summary.text)
  const article = parseDynamicItem(fixture('article'))!
  expect(article).toMatchObject({ kind: 'article', images: [{ width: 1448, height: 814 }] })
  expect(article.title).toHaveLength(11)
  expect(article.text.startsWith('字字字字\n')).toBe(true)

  // A forward has no major of its own; its rich-text desc becomes plain text and the original is parsed alongside.
  const forward = parseDynamicItem(fixture('forward'))!
  expect(forward).toMatchObject({ kind: 'forward', text: '字字字字字字字字', images: [], publishedAt: 1795676976000 })
  expect(forward.origin).toMatchObject({ kind: 'draw', name: '字字字字字字字字字字字', publishedAt: 1795086018000,
    images: [{ url: 'https://i0.hdslb.com/bfs/new_dyn/', width: 1080, height: 7153 }], url: 'https://t.bilibili.com/123456' })
  expect(forward.origin!.text).toContain('字字字字字字字字 字')
  expect(Object.keys(forward.origin!)).not.toContain('origin')

  // 直播推荐 keeps the room, title and cover from its JSON string, nothing else.
  const live = parseDynamicItem(fixture('live_rcmd'))!
  expect(live).toMatchObject({ kind: 'live', title: '字字字字字字字字字字字',
    live: { roomId: 123456, title: '字字字字字字字字字字字', cover: 'https://i0.hdslb.com/bfs/live/new_room_cover/' } })
  for (const item of [av, draw, article, forward, live]) expect(Object.keys(item)).not.toContain('following')
})

test('space-feed samples (2026-11-26 follow-up probe): 图文 as major.draw with string sizes and no text', () => {
  // Requested without itemOpusStyle, the space feed gives 图文 only pictures; sizes arrive as strings.
  const draw = parseDynamicItem(fixture('space-draw'))!
  expect(draw).toMatchObject({ kind: 'draw', text: '', publishedAt: 1786339879000 })
  expect(draw.title).toBeUndefined()
  expect(draw.images).toHaveLength(5)
  expect(draw.images[0]).toEqual({ url: 'https://i0.hdslb.com/bfs/new_dyn/', width: 1080, height: 1636 })
  // The probe saw module_tag.text '置顶' on this item before redaction; the sample keeps a same-length placeholder.
  expect(draw.pinned).toBeUndefined()
  const pinned = clone(fixture('space-draw')); pinned.modules.module_tag.text = '置顶'
  expect(parseDynamicItem(pinned)!.pinned).toBe(true)
  // The same post as the forward sample's original: its own space says the account does not follow the author.
  const unfollowed = parseFeed({ items: [fixture('space-unfollowed-draw')], has_more: false, offset: '' })
  expect([...unfollowed.following]).toEqual([[123456, false]])
  expect(unfollowed.items[0]).toMatchObject({ kind: 'draw', publishedAt: fixture('forward').orig.modules.module_author.pub_ts * 1000, images: [{ width: 1080, height: 7153 }] })
  expect(unfollowed).toMatchObject({ hasMore: false })
  expect(unfollowed.offset).toBeUndefined()
  // Videos also carry their text in a rich-text desc (4 of 9 on the probe's first page).
  const video = clone(fixture('av')); video.modules.module_dynamic.desc = { text: '视频附言', rich_text_nodes: [] }
  expect(parseDynamicItem(video)!.text).toBe('视频附言')
  // Without text the copy is partial, so a full one can replace it; with a desc it is not.
  expect(draw.partial).toBe(true)
  const described = clone(fixture('space-draw')); described.modules.module_dynamic.desc = { text: '有正文', rich_text_nodes: [] }
  expect(parseDynamicItem(described)!.partial).toBeUndefined()
  expect(parseDynamicItem(fixture('draw'))!.partial).toBeUndefined()
})

test('counts and the comment target come from module_stat and basic; an original has neither', () => {
  const draw = parseDynamicItem(fixture('draw'))!
  expect(draw.stat).toEqual({ like: 28, liked: false, comment: 10, forward: 1 })
  expect(draw.reply).toEqual({ oid: '123456', type: 11 })
  expect(parseDynamicItem(fixture('av'))!.reply?.type).toBe(1)
  expect(parseDynamicItem(fixture('article'))!.reply?.type).toBe(12)
  const forward = parseDynamicItem(fixture('forward'))!
  expect(forward.reply?.type).toBe(17)
  // The forwarded original reports comment_type 0 and has no module_stat.
  expect(forward.origin && forward.origin.reply).toBeUndefined()
  expect(forward.origin && forward.origin.stat).toBeUndefined()
  const liked = clone(fixture('draw')); liked.modules.module_stat.like.status = true
  expect(parseDynamicItem(liked)!.stat?.liked).toBe(true)
  const broken = clone(fixture('draw')); broken.basic.comment_id_str = 'abc'; broken.modules.module_stat = { like: { count: -1 } }
  const parsed = parseDynamicItem(broken)!
  expect(parsed.reply).toBeUndefined(); expect(parsed.stat).toBeUndefined()
})

test('emotes in a dynamic\'s text keep their code in the text and their picture beside it', () => {
  // Node shape from the anonymous probe (2026-11-26): text is the code and equals emoji.text; size 2 is large.
  const node = (code: string, size: number, url = 'https://i0.hdslb.com/bfs/emote/a.png') => ({ text: code, orig_text: code, type: 'RICH_TEXT_NODE_TYPE_EMOJI', emoji: { type: '3', size, text: code, icon_url: url, gif_url: '', webp_url: '' } })
  const raw = clone(fixture('draw'))
  raw.modules.module_dynamic.major.opus.summary = { text: '早[doge]晚[UPOWER_1_下饭][坏]', rich_text_nodes: [
    { type: 'RICH_TEXT_NODE_TYPE_TEXT', text: '早' }, node('[doge]', 1), { type: 'RICH_TEXT_NODE_TYPE_TEXT', text: '晚' }, node('[UPOWER_1_下饭]', 2), node('[坏]', 1, 'https://evil.example/x.png')] }
  const parsed = parseDynamicItem(raw)!
  expect(parsed.text).toBe('早[doge]晚[UPOWER_1_下饭][坏]')
  expect(parsed.emotes).toEqual({ '[doge]': { url: 'https://i0.hdslb.com/bfs/emote/a.png' }, '[UPOWER_1_下饭]': { url: 'https://i0.hdslb.com/bfs/emote/a.png', large: true } })
  expect(parseDynamicItem(fixture('draw'))!.emotes).toBeUndefined()
})

test('the batch room lookup keeps only entries whose room id matches a requested key', () => {
  const raw = { by_room_ids: { 21452505: { room_id: 21452505, uid: 434334701 }, 1: { room_id: 5440, uid: 9 }, 77: { room_id: 77, uid: 0 }, 88: { room_id: 88, uid: 88 } } }
  expect([...parseRoomUids(raw, [21452505, 1, 77])]).toEqual([[21452505, 434334701]])
  expect(parseRoomUids(null, [1]).size).toBe(0)
})

test('the feed page keeps order, reads the paging fields and the authors\' follow flags', () => {
  const page = parseFeed({ items: [fixture('av'), { ...fixture('draw'), id_str: '123457' }, fixture('forward')], offset: '999', has_more: true, update_baseline: '123457', update_num: 0 })
  // Duplicate ids keep the first one.
  expect(page.items.map(item => [item.id, item.kind])).toEqual([['123456', 'video'], ['123457', 'draw']])
  expect(page).toMatchObject({ offset: '999', hasMore: true, baseline: '123457' })
  expect([...page.following]).toEqual([[123456, true]])
  const original = fixture('forward'), page2 = parseFeed({ items: [{ ...original, modules: { ...original.modules, module_author: { ...original.modules.module_author, mid: 7 } } }] })
  // The forwarded original's author (following=false in the sample) is not one of the page's own authors.
  expect([...page2.following]).toEqual([[7, true]])
  expect(parseFeed({ items: [], offset: 1234, update_baseline: 99 })).toMatchObject({ offset: '1234', baseline: '99', hasMore: false })
  expect(parseFeed({ items: [], offset: 'a b', update_baseline: 'x1' })).toEqual({ items: [], hasMore: false, following: new Map() })
  for (const bad of [null, {}, { items: {} }, []]) expect(() => parseFeed(bad)).toThrow('动态列表格式变化')
})

test('malformed items are dropped one by one; unknown kinds still link to the dynamic', () => {
  const badId = { ...fixture('draw'), id_str: '12a' }, longId = { ...fixture('draw'), id_str: '1'.repeat(21) }, numericId = { ...fixture('draw'), id_str: 5 }
  const badBvid = clone(fixture('av')); badBvid.modules.module_dynamic.major.archive.bvid = 'BV1short'
  const noAuthor = clone(fixture('draw')); noAuthor.modules.module_author.mid = -1
  const unsafeAuthor = clone(fixture('draw')); unsafeAuthor.modules.module_author.mid = 2 ** 60
  const page = parseFeed({ items: [badId, longId, numericId, badBvid, noAuthor, unsafeAuthor, 'text', null, { ...fixture('live_rcmd'), id_str: '42' }] })
  expect(page.items.map(item => item.id)).toEqual(['42'])

  const unknown = clone(fixture('draw')); unknown.type = 'DYNAMIC_TYPE_COURSES_SEASON'; unknown.modules.module_dynamic.major = { type: 'MAJOR_TYPE_COURSES', courses: { title: 'x' } }
  expect(parseDynamicItem(unknown)).toMatchObject({ kind: 'other', url: 'https://t.bilibili.com/123456', images: [], text: '' })
  const noModules = parseDynamicItem({ id_str: '77', type: 'DYNAMIC_TYPE_WORD', modules: { module_author: { mid: '9', name: '' } } })
  expect(noModules).toMatchObject({ kind: 'word', uid: 9, name: '用户 9', publishedAt: 0, text: '', url: 'https://t.bilibili.com/77' })
  expect(dynamicKind('constructor')).toBe('other'); expect(dynamicKind(undefined)).toBe('other')
})

test('only https images on hdslb.com survive; text and pictures are capped', () => {
  const item = clone(fixture('draw'))
  item.modules.module_author.face = 'https://evil.example.com/face.jpg'
  item.modules.module_dynamic.major.opus.pics = [
    { url: 'http://i0.hdslb.com/bfs/new_dyn/a.jpg', width: 10, height: 20 },
    { url: 'https://i0.hdslb.com.evil.example/bfs/new_dyn/b.jpg' },
    { url: 'javascript:alert(1)' }, { url: '//i1.hdslb.com/bfs/new_dyn/c.png', width: -1, height: 1.5 },
    ...Array.from({ length: 12 }, (_, i) => ({ url: `https://i2.hdslb.com/bfs/new_dyn/${i}.jpg` })),
  ]
  item.modules.module_dynamic.major.opus.summary.text = '长'.repeat(5000)
  const parsed = parseDynamicItem(item)!
  expect(parsed.face).toBeUndefined()
  expect(parsed.images).toHaveLength(9)
  expect(parsed.images[0]).toEqual({ url: 'https://i0.hdslb.com/bfs/new_dyn/a.jpg', width: 10, height: 20 })
  expect(parsed.images[1]).toEqual({ url: 'https://i1.hdslb.com/bfs/new_dyn/c.png' })
  expect(parsed.text).toHaveLength(2000)
  const video = clone(fixture('av')); video.modules.module_dynamic.major.archive.cover = 'https://example.com/cover.jpg'
  expect(parseDynamicItem(video)!.video).toEqual({ bvid: 'BV1xx4xxxxxx', duration: '08:55' })
})

test('desc is plain text whether it is a string, a rich-text object or missing', () => {
  const item = clone(fixture('draw'))
  item.modules.module_dynamic.desc = '直接的正文'
  expect(parseDynamicItem(item)!.text).toBe('直接的正文')
  item.modules.module_dynamic.desc = { rich_text_nodes: [{ type: 'RICH_TEXT_NODE_TYPE_TEXT', text: '<b>甲</b>' }, { type: 'RICH_TEXT_NODE_TYPE_AT', orig_text: '@乙' }] }
  expect(parseDynamicItem(item)!.text).toBe('<b>甲</b>@乙')
  // An empty desc falls back to the opus summary.
  item.modules.module_dynamic.desc = { text: '  ' }
  expect(parseDynamicItem(item)!.text).toBe(fixture('draw').modules.module_dynamic.major.opus.summary.text)
})

test('forwards: present, deleted and unreadable originals', () => {
  const deleted = clone(fixture('forward')); deleted.orig = { id_str: '0', type: 'DYNAMIC_TYPE_NONE', modules: { module_dynamic: { major: { type: 'MAJOR_TYPE_NONE', none: { tips: '源动态已被作者删除' } } } } }
  expect(parseDynamicItem(deleted)!.origin).toBeNull()
  const missing = clone(fixture('forward')); missing.orig = null
  expect(parseDynamicItem(missing)!.origin).toBeNull()
  const unreadable = clone(fixture('forward')); unreadable.orig.id_str = 'bad'
  const parsed = parseDynamicItem(unreadable)!
  expect(parsed.kind).toBe('forward'); expect(parsed.origin).toBeUndefined()
  // A non-forward never grows an origin.
  expect('origin' in parseDynamicItem({ ...fixture('draw'), orig: fixture('av') })!).toBe(false)
})

test('the update count must be a non-negative integer', () => {
  expect(parseUpdateCount({ update_num: 0 })).toBe(0)
  expect(parseUpdateCount({ update_num: 3 })).toBe(3)
  for (const bad of [{}, { update_num: -1 }, { update_num: '3' }, { update_num: 1.5 }, null]) expect(() => parseUpdateCount(bad)).toThrow()
})

test('64-bit ids compare as numbers without going through a float', () => {
  expect(compareDynamicIds('9', '10')).toBe(-1)
  expect(compareDynamicIds('1146431553003175937', '1146431553003175936')).toBe(1)
  expect(compareDynamicIds('1146431553003175937', '1146431553003175937')).toBe(0)
  expect(compareDynamicIds('0012', '12')).toBe(0)
  expect(compareDynamicIds('99999999999999999999', '100000000000000000')).toBe(1)
})

test('reminder settings normalize missing fields and validate the exact shape', () => {
  expect(normalizeDynamicReminders(undefined)).toEqual(DEFAULT_DYNAMIC_REMINDERS)
  expect(DEFAULT_DYNAMIC_REMINDERS).toMatchObject({ enabled: false, pollSeconds: 120, kinds: { forward: false, video: true } })
  expect(normalizeDynamicReminders({ enabled: true, pollSeconds: 59, kinds: { video: false, extra: true } }))
    .toEqual({ ...DEFAULT_DYNAMIC_REMINDERS, enabled: true, kinds: { ...DEFAULT_DYNAMIC_REMINDERS.kinds, video: false } })
  expect(normalizeDynamicReminders({ pollSeconds: 600, kinds: [] }).pollSeconds).toBe(600)
  expect(validDynamicReminders(DEFAULT_DYNAMIC_REMINDERS)).toBe(true)
  expect(validDynamicReminders({ ...DEFAULT_DYNAMIC_REMINDERS, pollSeconds: 60 })).toBe(true)
  for (const bad of [null, [], {}, { ...DEFAULT_DYNAMIC_REMINDERS, pollSeconds: 59 }, { ...DEFAULT_DYNAMIC_REMINDERS, pollSeconds: 601 },
    { ...DEFAULT_DYNAMIC_REMINDERS, pollSeconds: 120.5 }, { ...DEFAULT_DYNAMIC_REMINDERS, enabled: 'true' },
    { ...DEFAULT_DYNAMIC_REMINDERS, extra: true }, { enabled: false, system: false, pollSeconds: 120 },
    { ...DEFAULT_DYNAMIC_REMINDERS, kinds: { video: true, draw: true, word: true, article: true } },
    { ...DEFAULT_DYNAMIC_REMINDERS, kinds: { ...DEFAULT_DYNAMIC_REMINDERS.kinds, live: true } },
    { ...DEFAULT_DYNAMIC_REMINDERS, kinds: { ...DEFAULT_DYNAMIC_REMINDERS.kinds, video: 1 } }]) expect(validDynamicReminders(bad)).toBe(false)
})

test('notices word one item, several items and the restart summary', () => {
  const item = (over: Partial<DynamicItem>): DynamicItem => ({ id: '1', kind: 'video', uid: 1, name: '主播甲', publishedAt: 0, text: '', images: [], url: 'https://t.bilibili.com/1', ...over })
  expect(noticeTitle({ items: [item({ title: '新视频' })], count: 1, authors: 1, summary: false })).toBe('主播甲 发布了视频：新视频')
  expect(noticeTitle({ items: [item({ kind: 'word', text: '今天\n  去吃饭' })], count: 1, authors: 1, summary: false })).toBe('主播甲 发布了动态：今天 去吃饭')
  expect(noticeTitle({ items: [item({ kind: 'forward', text: '' })], count: 1, authors: 1, summary: false })).toBe('主播甲 转发了动态')
  expect(noticeTitle({ items: [item({}), item({ name: '乙' })], count: 5, authors: 3, summary: false })).toBe('3 位主播发布了 5 条新动态')
  expect(noticeTitle({ items: [item({})], count: 2, authors: 1, summary: true })).toBe('离线期间，1 位主播发布了 2 条新动态')
  expect(noticeTitle({ items: [], count: 25, authors: 4, summary: true })).toBe('离线期间有 25 条新动态')
  expect(noticeBody({ items: [item({ title: '新视频', text: '简介' })], count: 1, authors: 1, summary: false })).toBe('简介')
  expect(noticeBody({ items: ['甲', '乙', '丙', '丁', '甲'].map(name => item({ name })), count: 5, authors: 4, summary: false })).toBe('甲、乙、丙 等，点击查看动态')
  expect(noticeBody({ items: [], count: 25, authors: 4, summary: true })).toBe('点击查看动态')
})

test('the check interval reads in minutes when whole, otherwise in seconds', () => {
  expect(pollInterval(DEFAULT_DYNAMIC_REMINDERS.pollSeconds)).toBe('2 分钟')
  expect(pollInterval(300)).toBe('5 分钟')
  expect(pollInterval(90)).toBe('90 秒')
  expect(pollInterval(600)).toBe('10 分钟')
})

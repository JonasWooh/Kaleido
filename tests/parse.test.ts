import { describe, expect, test } from 'bun:test'
import { parseGuardIcons, parseWealthConfig } from '../src/main/bili/assets'
import { cssColor, parseCommand, parseRecentDanmaku, RECENT_MAX_AGE_MS } from '../src/main/bili/parse'
import { createIdentityTrace } from '../src/main/bili/identity-trace'

// Shapes below mirror DANMU_MSG / SEND_GIFT / SUPER_CHAT_MESSAGE payloads captured from live rooms.
function danmaku(overrides: { meta?: Record<number, unknown>; info?: Record<number, unknown> } = {}) {
  const meta: unknown[] = Array(18).fill(0)
  meta[4] = 1_792_000_000_000
  meta[11] = ''
  meta[13] = '{}'
  meta[15] = { user: { base: { name: '测试用户' }, medal: null } }
  for (const [i, v] of Object.entries(overrides.meta ?? {})) meta[Number(i)] = v
  const info: unknown[] = [meta, '你好', [123, '测试用户', 0, 0, 0, 10000, 1, ''], [], [10, 0, 5805790, '>50000', 0], ['', ''],
    0, 0, null, { ts: 1, ct: 'x' }, 0, 0, null, null, 0, 70, [0], null]
  for (const [i, v] of Object.entries(overrides.info ?? {})) info[Number(i)] = v
  return { cmd: 'DANMU_MSG', info }
}

test('ROOM_CHANGE only communicates real titles, including a deliberately empty one', () => {
  for (const title of [undefined, null, 0, {}]) expect(parseCommand(1, { cmd: 'ROOM_CHANGE', data: { title } })).toEqual({})
  for (const title of ['', '新标题']) expect(parseCommand(1, { cmd: 'ROOM_CHANGE', data: { title } })).toEqual({ status: { title } })
})

describe('cssColor', () => {
  test('accepts #RRGGBB(AA) and integer colors only', () => {
    expect(cssColor('#4C7DFF99')).toBe('#4C7DFF99')
    expect(cssColor('#58A1F8')).toBe('#58A1F8')
    expect(cssColor(398668)).toBe('#06154c')
    for (const bad of ['red', '#fff', 'url(x)', '#12345g', 0, -1, 0x1000000, 1.5, null]) expect(cssColor(bad)).toBeUndefined()
  })
})

test('live lottery filtering follows the legacy scene and gives dm_v2 precedence', () => {
  const base64 = (...bytes: number[]) => Buffer.from(bytes).toString('base64')
  const legacy = (scene: unknown) => danmaku({ meta: { 9: scene } })
  const modern = (dm_v2: unknown, legacyScene: unknown) => ({ ...legacy(legacyScene), dm_v2 })

  for (const scene of [1, 2]) {
    expect(parseCommand(1, legacy(scene), true)).toEqual({})
    expect(parseCommand(1, { ...modern(base64(88, scene), 0), cmd: 'DANMU_MSG:4:0:2:2:2:0' }, true)).toEqual({})
    expect(parseCommand(1, legacy(scene), false).event).toMatchObject({ kind: 'danmaku', text: '你好' })
  }

  expect(parseCommand(1, modern('', 2), true)).toEqual({})
  expect(parseCommand(1, modern(base64(88, 2).replace(/=+$/, ''), 0), true)).toEqual({})
  for (const raw of [
    legacy(0), legacy(5), legacy('1'),
    modern(base64(88, 0), 1), modern(base64(88, 5), 2),
    modern(base64(10, 2, 88, 1), 1), // The same bytes may appear inside an unrelated field.
    modern(base64(90, 1, 2), 1), // Field 11 with the wrong wire type.
    modern(base64(88), 1), modern(base64(88, 1, 10, 3, 9), 1),
    modern('!WAE=', 1), modern('WAE==', 1), modern('A'.repeat(65_537), 1), modern({ biz_scene: 1 }, 1),
  ]) {
    expect(parseCommand(1, raw, true).event).toMatchObject({ kind: 'danmaku', text: '你好' })
  }
})

describe('DANMU_MSG styling fields', () => {
  test('identity diagnostics are opt-in, self-only, bounded and omit unknown packet fields', () => {
    const records: any[] = []
    const write = (record: unknown) => records.push(record)
    const raw = danmaku({ meta: { 15: { user: { base: { name: '' } }, secret: 'not-logged' } } })
    const event = parseCommand(1, raw).event
    createIdentityTrace(false, write)(1, raw, 123, event)
    expect(records).toHaveLength(0)
    const trace = createIdentityTrace(true, write)
    trace(1, raw, 456, event)
    trace(1, raw, 0, event)
    expect(records).toHaveLength(0)
    for (let i = 0; i < 50; i++) trace(1, raw, 123, event)
    expect(records).toHaveLength(40)
    expect(records[0]).toMatchObject({ legacy: { uid: 123, name: '测试用户' },
      modern: { name: '' }, parsed: { uid: 123, name: '测试用户' } })
    expect(JSON.stringify(records)).not.toContain('not-logged')
    expect(raw.info[0][15]).toEqual({ user: { base: { name: '' } }, secret: 'not-logged' })
  })

  test('empty modern names fall back to legacy names without exposing masked identities', () => {
    for (const name of ['', '   ', null, 0]) {
      expect(parseCommand(1, danmaku({ meta: { 15: { user: { base: { name } } } } })).event)
        .toMatchObject({ uid: 123, uname: '测试用户' })
    }
    expect(parseCommand(1, danmaku({ meta: { 15: { user: { base: { name: '新版昵称' } } } } })).event)
      .toMatchObject({ uid: 123, uname: '新版昵称' })
    expect(parseCommand(1, danmaku({ meta: { 15: { user: { base: { name: '' }, anon: { masked: true } } } } })).event)
      .toMatchObject({ uid: 0, uname: '' })
    expect(parseCommand(1, danmaku({ meta: { 15: { user: { base: { name: '神秘观众' }, is_mystery: true } } } })).event)
      .toMatchObject({ uid: 0, uname: '神秘观众' })
    expect(parseCommand(1, danmaku({ meta: { 15: { user: { base: { name: '' } } } }, info: { 2: [123, ''] } })).event)
      .toMatchObject({ uid: 123, uname: '' })
  })

  test('guard danmaku carries v2 medal colors, guard icon, bubble, wealth level and name color', () => {
    const raw = danmaku({
      meta: {
        10: 43, 11: '#1453BAFF,#3353BAFF,#3353BAFF', 17: 43,
        15: { user: { base: { name: '是某人' }, medal: { name: '大母鹅', level: 33, guard_level: 3, is_light: 1,
          v2_medal_color_start: '#4C7DFF99', v2_medal_color_end: '#4C7DFF99', v2_medal_color_border: '#58A1F8',
          v2_medal_color_level: '#4C7DFFE6', v2_medal_color_text: '#FFFFFF',
          guard_icon: 'http://i0.hdslb.com/bfs/live/48360c8f3b7de8031e86ff1ef4a2dfc0ec2a61c2.png' } } },
      },
      info: { 7: 3, 16: [29], 2: [9, '是某人', 1, 0, 0, 10000, 1, '#00D1F1'] },
    })
    const { event } = parseCommand(1, raw)
    expect(event).toMatchObject({
      kind: 'danmaku', uname: '是某人', guardLevel: 3, wealthLevel: 29, isAdmin: true, nameColor: '#00D1F1',
      bubble: { id: 43, color: '#1453BAFF' },
      medal: { name: '大母鹅', level: 33, lighted: true, guardLevel: 3,
        guardIcon: 'https://i0.hdslb.com/bfs/live/48360c8f3b7de8031e86ff1ef4a2dfc0ec2a61c2.png',
        colors: { start: '#4C7DFF99', end: '#4C7DFF99', border: '#58A1F8', level: '#4C7DFFE6', text: '#FFFFFF' } },
    })
    expect(event && 'onlineRank' in event).toBe(false)
  })

  test('falls back to the legacy medal array with integer colors and keeps unlit medals', () => {
    const { event } = parseCommand(1, danmaku({ info: { 3: [28, '大母鹅', '主播', 5050, 398668, '', 0, 12632256, 12632256, 12632256, 0, 0, 1] } }))
    expect(event).toMatchObject({ medal: { name: '大母鹅', level: 28, lighted: false, guardLevel: 0,
      colors: { start: '#c0c0c0', end: '#c0c0c0', border: '#c0c0c0' } } })
  })

  test('online rank 1–3 becomes a badge; other values (e.g. ">50000") do not', () => {
    expect(parseCommand(1, danmaku({ info: { 4: [10, 0, 0, 2, 0] } })).event).toMatchObject({ onlineRank: 2 })
    for (const rank of ['>50000', 0, 4, '1']) {
      const { event } = parseCommand(1, danmaku({ info: { 4: [10, 0, 0, rank, 0] } }))
      expect(event && 'onlineRank' in event).toBe(false)
    }
  })

  test('inline emoticons from extra.emots map tokens present in the text to https images', () => {
    const extra = JSON.stringify({ emots: {
      '[委屈]': { emoji: '[委屈]', url: 'http://i0.hdslb.com/bfs/live/69312e99.png', width: 20, height: 20 },
      '[不在文中]': { url: 'http://i0.hdslb.com/bfs/live/x.png', width: 20, height: 20 },
      '[坏链接]': { url: 'javascript:alert(1)' },
    } })
    const raw = danmaku({ meta: { 15: { user: { base: { name: 'A' } }, extra } } })
    ;(raw.info as unknown[])[1] = '好[委屈][委屈][坏链接]'
    expect(parseCommand(1, raw).event).toMatchObject({ text: '好[委屈][委屈][坏链接]',
      emots: { '[委屈]': { url: 'https://i0.hdslb.com/bfs/live/69312e99.png', width: 20, height: 20 } } })
    expect(Object.keys((parseCommand(1, raw).event as { emots: object }).emots)).toEqual(['[委屈]'])
    ;(raw.info[0] as unknown[])[15] = { user: { base: { name: 'A' } }, extra: '{not json' }
    const broken = parseCommand(1, raw).event
    expect(broken && 'emots' in broken).toBe(false)
  })

  test('sticker danmaku keep their emoticon_unique so +1 can resend the sticker', () => {
    const sticker = { emoticon_unique: 'upower_[dog]', url: 'http://i0.hdslb.com/bfs/live/dog.png', width: 162, height: 162 }
    const raw = danmaku({ meta: { 13: sticker } })
    ;(raw.info as unknown[])[1] = '[dog]'
    expect(parseCommand(1, raw).event).toMatchObject({ text: '[dog]', emoteUrl: 'https://i0.hdslb.com/bfs/live/dog.png', emoteId: 'upower_[dog]' })
    const unnamed = parseCommand(1, danmaku({ meta: { 13: { url: sticker.url } } })).event
    expect(unnamed && 'emoteId' in unnamed).toBe(false)
  })

  test('malformed colors never reach the UI', () => {
    const { event } = parseCommand(1, danmaku({ meta: { 11: 'red;background:url(x)', 15: { user: { medal: {
      name: 'x', level: 1, v2_medal_color_start: 'url(javascript:x)', color_start: 'nope' } } } } }))
    expect(event).toMatchObject({ medal: { name: 'x', level: 1 } })
    expect(event && 'bubble' in event).toBe(false)
    expect(event && event.kind === 'danmaku' && event.medal?.colors).toBeUndefined()
  })
})

describe('gift and SC styling fields', () => {
  test('SEND_GIFT exposes gift image, face and medal; zeroed medal_info means no medal', () => {
    const data = { uid: 1, uname: 'A', action: '投喂', giftName: '小花花', num: 2, coin_type: 'gold', total_coin: 200,
      face: 'https://i0.hdslb.com/bfs/face/a.jpg', guard_level: 3,
      gift_info: { webp: 'https://i0.hdslb.com/bfs/live/g.webp', img_basic: 'https://s1.hdslb.com/bfs/live/g.png' },
      medal_info: { medal_name: '大母鹅', medal_level: 21, medal_color_start: 1725515, medal_color_end: 5414290,
        medal_color_border: 6809855, guard_level: 3, is_lighted: 1 } }
    expect(parseCommand(1, { cmd: 'SEND_GIFT', data }).event).toMatchObject({
      giftImage: 'https://i0.hdslb.com/bfs/live/g.webp', face: 'https://i0.hdslb.com/bfs/face/a.jpg', guardLevel: 3,
      medal: { name: '大母鹅', level: 21, lighted: true, guardLevel: 3 } })
    expect(parseCommand(1, { cmd: 'SEND_GIFT', data }).event).not.toHaveProperty('giftImageStill')
    for (const webp of [undefined, data.gift_info.img_basic]) {
      expect(parseCommand(1, { cmd: 'SEND_GIFT', data: { ...data, gift_info: { ...data.gift_info, webp } } }).event)
        .toMatchObject({ giftImage: data.gift_info.img_basic, giftImageStill: true })
    }
    const zeroed = parseCommand(1, { cmd: 'SEND_GIFT', data: { ...data, medal_info: { medal_name: '', medal_level: 0 } } }).event
    expect(zeroed && zeroed.kind === 'gift' && zeroed.medal).toBeUndefined()
  })

  test('SUPER_CHAT_MESSAGE keeps the official card colors', () => {
    const data = { id: 9, uid: 1, price: 30, message: '加油', time: 60, background_color: '#EDF5FF',
      background_bottom_color: '#2A60B2', background_price_color: '#7497CD', message_font_color: '#A3F6FF',
      user_info: { uname: 'B', face: 'http://i0.hdslb.com/bfs/face/b.jpg', guard_level: 0 }, medal_info: null }
    expect(parseCommand(1, { cmd: 'SUPER_CHAT_MESSAGE', data }).event).toMatchObject({
      kind: 'superchat', id: 'sc-9', price: 30, seconds: 60, face: 'https://i0.hdslb.com/bfs/face/b.jpg',
      colors: { header: '#EDF5FF', body: '#2A60B2', price: '#7497CD', text: '#A3F6FF' } })
  })
})

describe('style asset configs', () => {
  test('wealth config maps level badges and bubbles, skipping layered bubbles and foreign hosts', () => {
    const content = JSON.stringify({
      wealth_level_medal: [{ id: 1, url: 'https://i0.hdslb.com/bfs/live/1.png' }, { id: 2, url: 'https://evil.example/2.png' }],
      danmu_bubble_bg: [
        { id: 43, title: '舰长专属气泡框', business_type: 6,
          web: { url: 'http://i0.hdslb.com/bfs/live/l.png', width: 114, height: 84 },
          pc_dark: { url: 'https://i0.hdslb.com/bfs/live/d.png', width: 114, height: 108 } },
        { id: 37, business_type: 8, web: { url: 'https://i0.hdslb.com/bfs/live/c.png', width: 1, height: 1 } },
      ],
    })
    const { wealthMedals, bubbles } = parseWealthConfig(content)
    expect(wealthMedals).toEqual({ 1: 'https://i0.hdslb.com/bfs/live/1.png' })
    expect(bubbles).toEqual({ 43: { title: '舰长专属气泡框',
      light: { url: 'https://i0.hdslb.com/bfs/live/l.png', width: 114, height: 84 },
      dark: { url: 'https://i0.hdslb.com/bfs/live/d.png', width: 114, height: 108 } } })
  })

  test('guard icons come from query_resource medal_icon.guard_icon', () => {
    expect(parseGuardIcons({ medal_icon: { guard_icon: { 1: 'https://i0.hdslb.com/bfs/live/1.png', 3: 'http://i0.hdslb.com/bfs/live/3.png' } } }))
      .toEqual({ 1: 'https://i0.hdslb.com/bfs/live/1.png', 3: 'https://i0.hdslb.com/bfs/live/3.png' })
  })
})

test('ONLINE_RANK_COUNT carries the audience count of the web tab; the cumulative WATCHED_CHANGE is no longer read', () => {
  expect(parseCommand(1, { cmd: 'ONLINE_RANK_COUNT', data: { count: 736, count_text: '736', online_count: 735, online_count_text: '735' } })).toEqual({ status: { audience: 735 } })
  for (const data of [{}, { online_count: -1 }, { online_count: 'x' }, undefined]) expect(parseCommand(1, { cmd: 'ONLINE_RANK_COUNT', data })).toEqual({})
  expect(parseCommand(1, { cmd: 'WATCHED_CHANGE', data: { num: 1884 } })).toEqual({})
})

describe('danmaku ids from the server', () => {
  const withId = (id: unknown) => danmaku({ meta: { 15: { extra: JSON.stringify({ send_from_me: false, content: '你好', id_str: id }), user: { base: { name: '测试用户' }, medal: null } } } })

  test('a pushed danmaku takes the id the server gave it, so the same one read from the recent list is recognised', () => {
    expect(parseCommand(1, withId('5f3a9c0de1b24a7788c1d2e3f4a5b6c7d8'), false).event?.id).toBe('dm-5f3a9c0de1b24a7788c1d2e3f4a5b6c7d8')
    // Twice the same push gives the same id; the connection drops the second.
    expect(parseCommand(1, withId('abcdef0123'), false).event?.id).toBe(parseCommand(1, withId('abcdef0123'), false).event?.id)
  })

  test('without a usable id the local numbering is kept', () => {
    const local = [danmaku(), withId(''), withId('short'), withId(12345678901), withId('has space in it'), withId('x'.repeat(65)), danmaku({ meta: { 15: { extra: 'not json', user: { base: { name: '测试用户' } } } } })]
      .map(command => parseCommand(1, command, false).event!.id)
    for (const id of local) expect(id.startsWith('dm-')).toBe(false)
    expect(new Set(local).size).toBe(local.length)
  })
})

describe('parseRecentDanmaku', () => {
  const now = 1_792_000_600_000
  const item = (overrides: Record<string, unknown> = {}) => ({
    text: '晚上好', uid: 123, nickname: '测试用户', uname_color: '#58A1F8', isadmin: 0, guard_level: 3, bubble: 0, bubble_color: '', bubble_id_v2: 0,
    medal: [], emots: null, emoticon: { url: '' }, id_str: '5f3a9c0de1b24a7788c1d2e3f4a5b6c7d8', wealth_level: 12,
    check_info: { ts: now / 1000 - 30, ct: 'x' }, user: { base: { name: '测试用户' }, medal: null }, ...overrides,
  })

  test('maps the list to danmaku marked as recent, oldest first', () => {
    const events = parseRecentDanmaku(7, [
      item({ id_str: 'bbbbbbbbbb', check_info: { ts: now / 1000 - 10 }, text: '第二条' }),
      item({ id_str: 'aaaaaaaaaa', check_info: { ts: now / 1000 - 40 }, isadmin: 1 }),
    ], now)
    expect(events.map(event => event.id)).toEqual(['dm-aaaaaaaaaa', 'dm-bbbbbbbbbb'])
    expect(events[0]).toMatchObject({ kind: 'danmaku', roomId: 7, recent: true, uid: 123, uname: '测试用户', text: '晚上好', guardLevel: 3, isAdmin: true, wealthLevel: 12, nameColor: '#58A1F8', ts: now - 40_000 })
    expect(events[1]).toMatchObject({ text: '第二条', isAdmin: false })
    expect(events[0].kind === 'danmaku' && events[0].emoteUrl).toBeUndefined()
  })

  test('a big emote keeps its picture, and only https pictures are taken', () => {
    const [emote] = parseRecentDanmaku(7, [item({ emoticon: { url: 'https://i0.hdslb.com/bfs/live/a.png', emoticon_unique: 'room_1_2' } })], now)
    expect(emote).toMatchObject({ emoteUrl: 'https://i0.hdslb.com/bfs/live/a.png' })
    const [plain] = parseRecentDanmaku(7, [item({ emoticon: { url: 'javascript:alert(1)' } })], now)
    expect(plain.kind === 'danmaku' && plain.emoteUrl).toBeUndefined()
  })

  test('leaves out what cannot be matched to a push, what has no time and what is too old', () => {
    expect(parseRecentDanmaku(7, [
      item({ id_str: undefined }), item({ id_str: 'short' }), item({ id_str: 42 }),
      item({ id_str: 'cccccccccc', check_info: null }), item({ id_str: 'dddddddddd', check_info: { ts: 'x' } }),
      item({ id_str: 'eeeeeeeeee', check_info: { ts: (now - RECENT_MAX_AGE_MS - 1000) / 1000 } }),
      item({ id_str: 'ffffffffff', check_info: { ts: (now - RECENT_MAX_AGE_MS + 1000) / 1000 } }),
      null, 'text', 5,
    ], now).map(event => event.id)).toEqual(['dm-ffffffffff'])
  })

  test('anything that is not a list gives nothing, and a long list is cut to its newest part', () => {
    for (const bad of [undefined, null, {}, 'x', 3]) expect(parseRecentDanmaku(7, bad, now)).toEqual([])
    const many = Array.from({ length: 50 }, (_, index) => item({ id_str: `id${String(index).padStart(8, '0')}`, check_info: { ts: now / 1000 - 100 + index } }))
    const events = parseRecentDanmaku(7, many, now)
    expect(events).toHaveLength(20)
    expect(events.at(-1)!.id).toBe('dm-id00000049')
  })
})

test('only the original room’s public live and recent messages explicitly open for replies can be targets', () => {
  const raw = { show_reply: true, id_str: '98765432109876543210', reply_mid: 9, reply_uname: '小白' }
  const pushed = (patch = {}, source = 0, masked = false) => parseCommand(456, danmaku({
    meta: { 15: { extra: JSON.stringify({ ...raw, ...patch }), user: { is_mystery: masked } } },
    info: { 2: Object.assign([123, '用户'], { 11: source }) }
  })).event
  expect(pushed()).toMatchObject({ canReply: true, id: 'dm-' + raw.id_str, uid: 123, text: '你好', replyTo: { uid: 9, name: '小白' } })
  for (const line of [pushed({}, 100), pushed({}, 0, true), ...[{ id_str: 10 }, { show_reply: false }, { show_reply: 'true' },
    { is_mirror: true }, { is_team_member: true }, { origin_room_info: 'a' }].map(p => pushed(p))]) expect(line).not.toHaveProperty('canReply')
  expect(pushed({ reply_is_mystery: true })).not.toHaveProperty('replyTo')
  const item = { uid: 123, nickname: '用户', id_str: raw.id_str, check_info: { ts: 100 }, reply: raw }
  const recent = parseRecentDanmaku(456, [item, { ...item, source_room_id: 2 }, { ...item, user: { anon: { masked: true } } }], 101_000)
  expect(recent[0]).toMatchObject({ canReply: true, id: 'dm-' + raw.id_str, replyTo: { uid: 9, name: '小白' } })
  for (const line of recent.slice(1)) expect(line).not.toHaveProperty('canReply')
})

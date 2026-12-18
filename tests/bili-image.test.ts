import { expect, test } from 'bun:test'
import { biliImage } from '../src/shared/biliImage'
import { parseCommand, parseRecentDanmaku } from '../src/main/bili/parse'
import { parseGuardIcons, parseWealthConfig } from '../src/main/bili/assets'
import { parseAnchorLottery } from '../src/main/bili/lottery'
import { parseBag } from '../src/main/bili/revenue-api'

test('only https addresses on the image CDN the window may load are kept', () => {
  expect(biliImage('https://i0.hdslb.com/bfs/face/a.jpg')).toBe('https://i0.hdslb.com/bfs/face/a.jpg')
  expect(biliImage('http://i0.hdslb.com/bfs/face/a.jpg@100w_100h.webp')).toBe('https://i0.hdslb.com/bfs/face/a.jpg@100w_100h.webp')
  expect(biliImage('//s1.hdslb.com/bfs/live/a.png')).toBe('https://s1.hdslb.com/bfs/live/a.png')
  expect(biliImage('https://I0.HDSLB.COM/a.png')).toBe('https://i0.hdslb.com/a.png')
  for (const value of [
    'https://example.com/a.png', 'https://hdslb.com.example.com/a.png', 'https://lookalike.hdslb.com.invalid/a',
    'https://xhdslb.com/a.png', 'https://hdslb.com/a.png', 'javascript:alert(1)', 'data:image/png;base64,AAAA',
    'ftp://i0.hdslb.com/a.png', '/bfs/face/a.jpg', 'i0.hdslb.com/a.png', 'https://user:pass@i0.hdslb.com/a.png',
    'https://i0.hdslb.com:8443/a.png', `https://i0.hdslb.com/${'a'.repeat(2048)}`, '', 42, undefined, null, {},
  ]) expect(biliImage(value)).toBeUndefined()
})

test('every parser that keeps a picture uses the same check', () => {
  const foreign = 'https://cdn.example.com/a.png', own = 'https://i0.hdslb.com/bfs/live/a.png'
  // A pushed gift with a picture elsewhere keeps no picture (the window draws its plain style), and a face from the CDN stays.
  const gift = parseCommand(1, { cmd: 'SEND_GIFT', data: { uid: 1, uname: 'A', giftName: '花', num: 1, face: own, gift_info: { webp: foreign, img_basic: foreign } } }).event as any
  expect(gift.giftImage).toBeUndefined()
  expect(gift.face).toBe(own)
  const sc = parseCommand(1, { cmd: 'SUPER_CHAT_MESSAGE', data: { id: 9, uid: 1, price: 30, message: 'hi', time: 60, user_info: { uname: 'A', face: 'javascript:alert(1)' } } }).event as any
  expect(sc.face).toBeUndefined()
  // An emoticon whose picture cannot load is read as text.
  const now = 1_792_000_600_000
  const recent = (url: string) => parseRecentDanmaku(1, [{ text: '[笑]', uid: 1, nickname: 'A', id_str: 'aaaaaaaaaa', check_info: { ts: now / 1000 - 10 },
    user: { base: { name: 'A' } }, emoticon: { url, emoticon_unique: 'u' } }], now)[0] as any
  expect(recent(own)).toMatchObject({ kind: 'danmaku', emoteUrl: own, emoteId: 'u' })
  expect(recent(foreign)).toMatchObject({ kind: 'danmaku', text: '[笑]' })
  expect(recent(foreign).emoteUrl).toBeUndefined()
  expect(parseGuardIcons({ medal_icon: { guard_icon: { 1: own, 2: foreign, 3: '//i0.hdslb.com/3.png' } } })).toEqual({ 1: own, 3: 'https://i0.hdslb.com/3.png' })
  expect(parseWealthConfig({ wealth_level_medal: [{ id: 1, url: foreign }, { id: 2, url: own }] }).wealthMedals).toEqual({ 2: own })
  expect(parseAnchorLottery(1, { id: 5, time: 60, asset_icon_webp: foreign, asset_icon: own })?.icon).toBe(own)
  // The gift panel's backpack: a picture elsewhere is left out, the gift itself stays.
  const base = { type: 1, gift_id: 10, gift_name: '背包礼物', gift_num: 9, max_send_limit: 2, bag_id: 1, expire_at: 0 }
  const bag = (img_basic: string) => parseBag({ gift_config: [{ id: 10, coin_type: 'gold', price: 200, img_basic }], list: [base] }, 456, 2000)
  expect(bag('http://i0.hdslb.com/bfs/live/g.png')).toEqual([expect.objectContaining({ id: 10, image: 'https://i0.hdslb.com/bfs/live/g.png' })])
  expect(bag(foreign)).toEqual([expect.objectContaining({ id: 10, image: undefined })])
})

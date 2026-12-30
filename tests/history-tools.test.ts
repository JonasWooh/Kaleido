import { expect, test } from 'bun:test'
import { exportHeader, exportLine, ftsQuery, indexedFields, indexText, findMoments, MAX_MOMENTS, MAX_SESSION_MS, MAX_SESSION_POINTS, MAX_SESSIONS, SESSION_GAP_MS, SessionBuilder, validExportOptions } from '../src/shared/history'
import { HISTORY_HIT_LIMIT, joinHistoryPage, type HistoryWindow } from '../src/renderer/src/historyWindow'
import type { ChatEvent } from '../src/shared/types'

const danmaku = (ts: number, text = '你好', uid = 1): ChatEvent => ({ kind: 'danmaku', id: `d${ts}`, roomId: 1, ts, uid, uname: `u${uid}`, text, guardLevel: 0, isAdmin: false })

test('CJK text is indexed per character so any word length can be found', () => {
  expect(indexText('主播好厉害！Hello, World 123')).toBe('主 播 好 厉 害 hello world 123')
  expect(indexText('ＡＢＣ')).toBe('abc')
  expect(indexText('!!!')).toBe('')
  expect(indexedFields(danmaku(0, '草'))).toEqual({ text: '草', name: 'u1' })
  expect(indexedFields({ kind: 'system', id: 's', roomId: 1, ts: 0, text: 'x' })).toBeUndefined()
})

test('search input can only ever form quoted phrases', () => {
  expect(ftsQuery('草')).toBe('"草"')
  expect(ftsQuery('什么时候 唱歌')).toBe('"什 么 时 候" "唱 歌"')
  expect(ftsQuery('hel')).toBe('"hel"*')
  expect(ftsQuery('唱歌abc')).toBe('"唱 歌 abc"*')
  expect(ftsQuery('a" OR NEAR(b')).toBe('"a"* "or"* "near b"*')
  expect(() => ftsQuery('   ')).toThrow('请输入')
  expect(() => ftsQuery('!!! ???')).toThrow('请输入')
})

test('exports neutralize spreadsheet formulas and can leave out uids', () => {
  const csv = { format: 'csv', includeUid: true } as const
  expect(exportHeader(csv)).toBe('﻿时间,类型,UID,昵称,内容,金额（元）\r\n')
  expect(exportHeader({ format: 'csv', includeUid: false })).not.toContain('UID')
  expect(exportHeader({ format: 'txt', includeUid: true })).toBe('')
  const line = exportLine(danmaku(0, '=1+1, "x"'), csv)!
  expect(line).toContain(`"'=1+1, ""x"""`)
  expect(line.endsWith('\r\n')).toBe(true)
  const hidden = exportLine(danmaku(0, 'hi', 77), { format: 'jsonl', includeUid: false })!
  expect(JSON.parse(hidden)).toMatchObject({ kind: 'danmaku', name: 'u77', text: 'hi' })
  expect(JSON.parse(hidden).uid).toBeUndefined()
  expect(exportLine(danmaku(0, 'hi', 77), { format: 'txt', includeUid: true })).toContain('u77(77)：hi')
  const gift: ChatEvent = { kind: 'gift', id: 'g', roomId: 1, ts: 0, uid: 1, uname: 'a', action: '投喂', giftName: '花', num: 2, coinType: 'gold', totalCoin: 2000, paidGold: 1000 }
  expect(exportLine(gift, { format: 'jsonl', includeUid: true })).toContain('"cny":1')
  expect(exportLine({ kind: 'system', id: 's', roomId: 1, ts: 0, text: 'x' }, csv)).toBeUndefined()
})

test('export options are validated before anything is written', () => {
  const good = { roomId: 1, format: 'csv', kinds: ['danmaku'], includeUid: true }
  expect(validExportOptions(good)).toBe(true)
  for (const bad of [null, { ...good, roomId: 0 }, { ...good, format: 'exe' }, { ...good, kinds: [] }, { ...good, kinds: ['system'] }, { ...good, includeUid: 'yes' }, { ...good, from: 'x' }, { ...good, from: 2, to: 1 }, { ...good, to: 1e100 }]) expect(validExportOptions(bad)).toBe(false)
})

test('sessions split on the live marker and on long silence, and add up money by what was paid', () => {
  const builder = new SessionBuilder()
  const start = 1_000_000_000_000
  builder.add({ kind: 'system', id: 'a', roomId: 1, ts: start, text: '直播开始了' })
  builder.add(danmaku(start + 1000, '主播好厉害', 1))
  builder.add(danmaku(start + 2000, '主播好厉害', 2))
  builder.add({ kind: 'gift', id: 'g', roomId: 1, ts: start + 3000, uid: 3, uname: '甲', action: '投喂', giftName: '花', num: 1, coinType: 'gold', totalCoin: 500, paidGold: 100 })
  builder.add({ kind: 'gift', id: 'old', roomId: 1, ts: start + 3000, uid: 3, uname: '甲', action: '投喂', giftName: '花', num: 1, coinType: 'gold', totalCoin: 500 })
  builder.add({ kind: 'gift', id: 'bag', roomId: 1, ts: start + 3000, uid: 3, uname: '甲', action: '投喂', giftName: '花', num: 1, coinType: 'gold', totalCoin: 500, bag: true, paidGold: 0 })
  builder.add({ kind: 'superchat', id: 's', roomId: 1, ts: start + 4000, uid: 4, uname: '乙', text: 'x', price: 30 })
  builder.add({ kind: 'guard', id: 'c', roomId: 1, ts: start + 5000, uid: 5, uname: '丙', guardLevel: 3, num: 1, unit: '月', price: 198000 })
  builder.add(danmaku(start + SESSION_GAP_MS + 10_000, '新的一场', 9))
  builder.add({ kind: 'system', id: 'b', roomId: 1, ts: start + SESSION_GAP_MS + 11_000, text: '直播开始了' })
  builder.add(danmaku(start + SESSION_GAP_MS + 12_000, '第三场', 10))
  const sessions = builder.finish()
  expect(sessions).toHaveLength(3)
  const first = sessions[2]
  expect(first).toMatchObject({ danmaku: 2, gifts: 3, superChats: 1, guards: 1, giftGold: 600, superChatGold: 30000, guardGold: 198000, senders: 5 })
  expect(first.payers.map(payer => [payer.name, payer.gold])).toEqual([['丙', 198000], ['乙', 30000], ['甲', 600]])
  // Exact word boundaries depend on the runtime's ICU data; repeats must still add up.
  expect(first.words.length).toBeGreaterThan(0)
  expect(first.words[0].count).toBe(2)
  expect(first.curve.reduce((sum, value) => sum + value, 0)).toBe(2)
})

test('sessions stay bounded and a very long one keeps a short curve', () => {
  const builder = new SessionBuilder()
  for (let i = 0; i < MAX_SESSIONS + 5; i++) builder.add(danmaku(i * (SESSION_GAP_MS + 1000)))
  expect(builder.finish()).toHaveLength(MAX_SESSIONS)
  const long = new SessionBuilder()
  for (let minute = 0; minute < 1000; minute += 10) long.add(danmaku(minute * 60_000))
  const [session] = long.finish()
  expect(session.curve.length).toBeLessThanOrEqual(MAX_SESSION_POINTS)
  expect(session.curve.reduce((sum, value) => sum + value, 0)).toBe(100)
  expect(new SessionBuilder().finish()).toEqual([])
})

test('a room that never goes quiet (24/7) is cut into sessions of a day, so what a session keeps stays bounded', () => {
  const builder = new SessionBuilder()
  // One message every 10 minutes for three days: never a 30-minute gap.
  for (let minute = 0; minute < 3 * 24 * 60; minute += 10) builder.add(danmaku(minute * 60_000, '你好', minute))
  const sessions = builder.finish()
  expect(sessions).toHaveLength(3)
  for (const session of sessions) {
    expect(session.endedAt - session.startedAt).toBeLessThan(MAX_SESSION_MS)
    expect(session.danmaku).toBe(144)
  }
  // The day counts from the first record that arrived, so one with a clock far behind does not cut the session short.
  const skewed = new SessionBuilder()
  skewed.add(danmaku(MAX_SESSION_MS * 10))
  skewed.add(danmaku(1000))
  skewed.add(danmaku(MAX_SESSION_MS * 10 + 60_000))
  expect(skewed.finish()).toMatchObject([{ danmaku: 3 }])
})

test('a late message with an earlier timestamp stays in the curve and moves the start time', () => {
  const builder = new SessionBuilder()
  builder.add(danmaku(120_000))
  builder.add(danmaku(60_000))
  expect(builder.finish()).toMatchObject([{ startedAt: 60_000, endedAt: 120_000, danmaku: 2, curve: [1, 1] }])
})

test('the highest payer and distinct senders are accurate past 20,000 identities', () => {
  const builder = new SessionBuilder()
  for (let uid = 1; uid <= 20_001; uid++) {
    builder.add({ kind: 'superchat', id: String(uid), roomId: 1, ts: 1000, uid, uname: String(uid), text: 'x', price: uid === 20_001 ? 50 : 1 })
  }
  const [session] = builder.finish()
  expect(session.senders).toBe(20_001)
  expect(session.superChatGold).toBe(20_050_000)
  expect(session.payers).toHaveLength(10)
  expect(session.payers.map(payer => payer.uid)).toEqual([20_001, 1, 2, 3, 4, 5, 6, 7, 8, 9])
})

test('account UIDs stay separate from identical anonymous names; renamed accounts still count once', () => {
  const builder = new SessionBuilder()
  const events = [
    { uid: 7, uname: '旧昵称', price: 10 },
    { uid: 0, uname: '7', price: 12 },
    { uid: 7, uname: '新昵称', price: 5 },
    { uid: 0, uname: '7', price: 3 },
  ]
  events.forEach((identity, i) => builder.add({ kind: 'superchat', id: String(i), roomId: 1, ts: i, text: 'x', ...identity }))
  expect(builder.finish()).toMatchObject([{
    senders: 2, superChats: 4, superChatGold: 30_000,
    payers: [{ uid: 7, name: '旧昵称', gold: 15_000 }, { uid: 0, name: '7', gold: 15_000 }],
  }])
})

test('moments are the minutes far busier than the rest of the session', () => {
  const quiet = (length: number, value = 4) => new Array<number>(length).fill(value)
  // Too short to have a usual pace; nothing busy enough; a flat busy session has nothing that stands out.
  expect(findMoments([...quiet(8), 500])).toEqual([])
  expect(findMoments([...quiet(30), 19, ...quiet(30)])).toEqual([])
  expect(findMoments(quiet(60, 300))).toEqual([])
  // Neighbouring minutes are one moment; the peak is its busiest minute.
  expect(findMoments([...quiet(20), 40, 90, 60, ...quiet(20), 25, ...quiet(5)])).toEqual([{ start: 20, length: 3, peak: 90 }, { start: 43, length: 1, peak: 25 }])
  // In a lively session the bar is 2.5 times the median, not 20.
  expect(findMoments([...quiet(30, 100), 240, 250, ...quiet(30, 100)])).toEqual([{ start: 31, length: 1, peak: 250 }])
  // Only the busiest few, in time order.
  const many = Array.from({ length: 200 }, (_, i) => i % 10 === 5 ? 50 + i : 2)
  const found = findMoments(many)
  expect(found).toHaveLength(MAX_MOMENTS)
  expect(found.map(run => run.start)).toEqual([145, 155, 165, 175, 185, 195])
  // A span of years (one record with a wrong clock) is not tabulated minute by minute.
  expect(findMoments(new Array<number>(3 * 24 * 60 + 1).fill(0))).toEqual([])
})

test('a session lists its moments with the record to show, and leaves them out when it cannot say where they are', () => {
  const start = 1_700_000_040_000 - 1_700_000_040_000 % 60_000
  const fill = (builder: SessionBuilder, withSeq: boolean) => {
    let seq = 100
    for (let minute = 0; minute < 40; minute++) {
      const count = minute === 25 || minute === 26 ? 60 : 3
      for (let i = 0; i < count; i++) { seq++; builder.add(danmaku(start + minute * 60_000 + i * 500, `m${minute}-${i}`, i), withSeq ? seq : undefined) }
    }
  }
  const builder = new SessionBuilder()
  fill(builder, true)
  // 25 quiet minutes of 3 records each come first: the moment's first record is number 100 + 75 + 1.
  expect(builder.finish()[0].moments).toEqual([{ at: start + 25 * 60_000, seq: 176, minutes: 2, peak: 60 }])
  const bare = new SessionBuilder()
  fill(bare, false)
  expect(bare.finish()[0].moments).toEqual([])
  // Paid messages and gifts do not make a moment: only danmaku are counted.
  const paid = new SessionBuilder()
  for (let minute = 0; minute < 20; minute++) paid.add(danmaku(start + minute * 60_000, 'x', 1), minute + 1)
  for (let i = 0; i < 80; i++) paid.add({ kind: 'superchat', id: `s${i}`, roomId: 1, ts: start + 10 * 60_000 + i, uid: 4, uname: '乙', text: 'x', price: 30 }, 100 + i)
  expect(paid.finish()[0].moments).toEqual([])
})

test('search keeps a bounded contiguous window and the original ceiling through partial pages in both directions', () => {
  const query = { text: '你好' }
  const page = (first: number, length: number) => Array.from({ length }, (_, n) => {
    const seq = first - n
    return { seq, roomId: 1, roomName: '房间', event: danmaku(seq) }
  })
  let result: HistoryWindow | undefined
  let top = 10_000
  for (let i = 0; i < 80; i++) {
    const length = (i * 7) % 50 + 1
    result = joinHistoryPage(query, { hits: page(top, length), before: top - length + 1, hasMore: true, indexing: false }, result)
    top -= length
    expect(result.hits.length).toBeLessThanOrEqual(HISTORY_HIT_LIMIT)
    expect(result.older?.cursor).toBe(top + 1)
    expect(result.newest).toBe(10_000)
  }
  expect(result!.hits).toEqual(page(top + HISTORY_HIT_LIMIT, HISTORY_HIT_LIMIT))
  const held = result!
  const exhausted = joinHistoryPage(query, { hits: [], hasMore: false, indexing: false }, held)
  expect(exhausted.older).toBeUndefined()
  const continued = joinHistoryPage(query, { hits: [], after: held.newer!.cursor + 90, hasMore: true, indexing: false }, exhausted, true)
  expect(continued.newer?.idle).toBeTrue()
  expect(continued.hits).toEqual(held.hits)
  const newer = joinHistoryPage(query, { hits: page(held.newer!.cursor + 18, 18), after: held.newer!.cursor + 18, hasMore: true, indexing: false }, exhausted, true)
  expect(newer.older?.cursor).toBe(newer.hits.at(-1)?.seq)
  expect(newer.hits).toEqual(page(top + HISTORY_HIT_LIMIT + 18, HISTORY_HIT_LIMIT))
  expect(newer.newest).toBe(10_000)
})

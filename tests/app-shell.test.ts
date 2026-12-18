import { afterEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describeActiveWork } from '../src/main/exit-guard'
import { readWindowState, restoredBounds } from '../src/main/window-state'
import { isEcho, rememberSent, sentHistory, watchForEcho } from '../src/renderer/src/sendEcho'
import { configureSentHistory } from '../src/renderer/src/sentHistory'
import { errorMessage } from '../src/renderer/src/errorText'
import { anchoredPosition, besidePosition } from '../src/renderer/src/panelPosition'
import { MAX_QUICK_PHRASES, parseQuickPhrases, toggleQuickPhrase } from '../src/renderer/src/quickPhrases'
import { normalizeLayouts } from '../src/renderer/src/layouts'
import { ALERT_COOLDOWN_MS, ALERT_FRESH_MS, createHighlightAlerter } from '../src/renderer/src/highlightAlerts'
import { normalizeDisplay } from '../src/renderer/src/displayPreferences'
import type { ScReservation } from '../src/shared/scReservation'
import type { ChatEvent, RoomEventBatch } from '../src/shared/types'

const reservation = (action: string, phase: string) => ({ action, phase }) as ScReservation

test('leaving is only questioned when something would really be lost, and says what', () => {
  expect(describeActiveWork({ reservations: [], paying: false })).toEqual([])
  // Recordings end with the app: said before quitting, since nothing brings a stopped one back.
  expect(describeActiveWork({ reservations: [], paying: false, recordings: 0 })).toEqual([])
  expect(describeActiveWork({ reservations: [], paying: false, recordings: 2 })).toEqual(['2 个直播间正在录像，将被停止'])
  expect(describeActiveWork({ reservations: [reservation('superchat', 'sent'), reservation('danmaku', 'cancelled')], paying: false })).toEqual([])
  expect(describeActiveWork({ reservations: [reservation('superchat', 'countdown'), reservation('danmaku', 'waiting'), reservation('danmaku', 'waiting')], paying: true }))
    .toEqual(['有一笔付款已提交，无法撤回，中断后可能看不到结果', '1 个预约 SC 会被取消', '2 个预约弹幕会被取消'])
  const sending = reservation('superchat', 'sending')
  expect(describeActiveWork({ reservations: [sending], paying: true })).toEqual(['有一笔付款已提交，无法撤回，中断后可能看不到结果'])
  expect(describeActiveWork({ reservations: [sending, reservation('superchat', 'countdown')], paying: true }))
    .toEqual(['有一笔付款已提交，无法撤回，中断后可能看不到结果', '1 个预约 SC 会被取消'])
})

test('a panel opens next to the button that opened it, growing away from it', () => {
  // A composer button at the bottom of a column: above the button, keeping that edge fixed while content loads.
  expect(anchoredPosition({ left: 700, right: 800, top: 900, bottom: 930 }, 460, 1000)).toEqual({ x: 520, bottom: 108 })
  // A button near the top has more room below.
  expect(anchoredPosition({ left: 100, right: 200, top: 40, bottom: 70 }, 460, 1000)).toEqual({ x: -80, y: 78 })
})

test('the window returns to where it was, unless that place no longer exists', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1080 }, min = { width: 720, height: 480 }
  expect(restoredBounds({ bounds: { x: 100, y: 50, width: 1000, height: 700 } }, [area], area, min)).toEqual({ x: 100, y: 50, width: 1000, height: 700 })
  expect(restoredBounds({ bounds: { x: 100, y: 50, width: 300, height: 200 } }, [area], area, min)).toEqual({ x: 100, y: 50, width: 720, height: 480 })
  // A monitor that was unplugged: open normally instead of off screen.
  expect(restoredBounds({ bounds: { x: 4000, y: 50, width: 1000, height: 700 } }, [area], area, min)).toBeUndefined()
  expect(restoredBounds({}, [area], area, min)).toBeUndefined()
  expect(restoredBounds({ bounds: { x: 1.5, y: 50, width: 1000, height: 700 } }, [area], area, min)).toBeUndefined()
  const dir = mkdtempSync(join(tmpdir(), 'kaleido-window-'))
  try {
    expect(readWindowState(join(dir, 'missing.json'))).toEqual({})
    writeFileSync(join(dir, 'bad.json'), 'not json')
    expect(readWindowState(join(dir, 'bad.json'))).toEqual({})
    writeFileSync(join(dir, 'ok.json'), JSON.stringify({ bounds: { x: 1, y: 2, width: 3, height: 4 }, maximized: true }))
    expect(readWindowState(join(dir, 'ok.json')).maximized).toBe(true)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

const said = (uid: number, text: string, extra: Partial<Extract<ChatEvent, { kind: 'danmaku' }>> = {}): ChatEvent => ({ kind: 'danmaku', id: 'x', roomId: 1, ts: 0, uid, uname: 'u', text, guardLevel: 0, isAdmin: false, ...extra })

test('an echo is the account\'s own copy of what was sent', () => {
  expect(isEcho(said(5, ' 你好 '), 5, { text: '你好' })).toBe('own')
  // A hidden identity echoes with uid 0, as does anyone else hidden: the same words from one are only 'same'.
  expect(isEcho(said(0, '你好'), 5, { text: '你好' })).toBe('same')
  expect(isEcho(said(0, '你好', { uname: '神秘观众' }), 5, { text: '你好' }, '本账号')).toBe('same')
  expect(isEcho(said(0, '你好', { uname: '本账号' }), 5, { text: '你好' }, '本账号')).toBe('own')
  expect(isEcho(said(0, '你好', { uname: '' }), 5, { text: '你好' }, '')).toBe('same')
  expect(isEcho(said(6, '你好'), 5, { text: '你好' })).toBe(false)
  expect(isEcho(said(5, '别的'), 5, { text: '你好' })).toBe(false)
  expect(isEcho(said(0, '别的'), 5, { text: '你好' })).toBe(false)
  expect(isEcho(said(5, '笑', { emoteId: 'a' }), 5, { emoteId: 'a' })).toBe('own')
  expect(isEcho(said(0, '笑', { emoteId: 'a' }), 5, { emoteId: 'a' })).toBe('same')
  expect(isEcho(said(5, '笑', { emoteId: 'b' }), 5, { emoteId: 'a' })).toBe(false)
  expect(isEcho({ kind: 'system', id: 's', roomId: 1, ts: 0, text: '你好' }, 5, { text: '你好' })).toBe(false)
})

test('a hidden sender\'s same words count only when the account\'s own copy does not follow', async () => {
  let listener: ((batches: RoomEventBatch[]) => void) | undefined
  ;(globalThis as { window?: unknown }).window = { api: { rooms: { onEvents: (fn: typeof listener) => { listener = fn; return () => { listener = undefined } } } } }
  // Someone hidden repeats the line first; the account's own copy comes a moment later: that is the answer.
  const followed = watchForEcho(1, 5, { text: '+1 内容' })
  followed.answered(2000)
  listener!([{ roomId: 1, events: [said(0, '+1 内容')] }])
  listener!([{ roomId: 1, events: [said(5, '+1 内容')] }])
  expect(await followed.seen).toBe('own')
  // Only the hidden copy: the watch ends soon after it, not at the end of the whole wait, and says 'same'.
  const hidden = watchForEcho(1, 5, { text: '只有隐身的' })
  listener!([{ roomId: 1, events: [said(0, '只有隐身的')] }])
  const started = performance.now()
  hidden.answered(5000)
  expect(await hidden.seen).toBe('same')
  expect(performance.now() - started).toBeLessThan(3000)
  expect(listener).toBeUndefined()
  // Nothing at all is still false.
  const none = watchForEcho(1, 5, { text: '没有' })
  none.answered(5)
  expect(await none.seen).toBe(false)
})

const realWindow = (globalThis as { window?: unknown }).window
afterEach(() => { (globalThis as { window?: unknown }).window = realWindow })

test('waiting for an echo ends when it arrives or when time runs out, and leaves no listener behind', async () => {
  let listener: ((batches: RoomEventBatch[]) => void) | undefined, subscribed = 0
  ;(globalThis as { window?: unknown }).window = { api: { rooms: { onEvents: (fn: typeof listener) => { listener = fn; subscribed++; return () => { listener = undefined } } } } }
  const arrived = watchForEcho(1, 5, { text: '你好' })
  listener!([{ roomId: 2, events: [said(5, '你好')] }])
  listener!([{ roomId: 1, events: [said(6, '你好')] }])
  listener!([{ roomId: 1, events: [said(5, '你好')] }])
  arrived.answered(1000)
  expect(await arrived.seen).toBe('own')
  expect(listener).toBeUndefined()
  const missing = watchForEcho(1, 5, { text: '没人回' })
  missing.answered(5)
  expect(await missing.seen).toBe(false)
  expect(listener).toBeUndefined()
  const failed = watchForEcho(1, 5, { text: '发送失败' })
  failed.stop()
  expect(await failed.seen).toBe(false)
  expect(listener).toBeUndefined()
  expect(subscribed).toBe(3)
})

test('the wait for an echo runs from the answer, so a copy that arrives while a slow answer is still on its way counts', async () => {
  let listener: ((batches: RoomEventBatch[]) => void) | undefined
  ;(globalThis as { window?: unknown }).window = { api: { rooms: { onEvents: (fn: typeof listener) => { listener = fn; return () => { listener = undefined } } } } }
  const slow = watchForEcho(1, 5, { text: '慢' })
  // Longer than the whole wait passes before the answer: still listening.
  await Bun.sleep(30)
  expect(listener).toBeDefined()
  listener!([{ roomId: 1, events: [said(5, '慢')] }])
  slow.answered(5)
  expect(await slow.seen).toBe('own')
  const late = watchForEcho(1, 5, { text: '晚' })
  late.answered(50)
  await Bun.sleep(10)
  listener!([{ roomId: 1, events: [said(5, '晚')] }])
  expect(await late.seen).toBe('own')
  expect(listener).toBeUndefined()
})

test('sent history keeps recent messages per room, without repeats', () => {
  configureSentHistory(30)
  for (let i = 0; i < 35; i++) rememberSent(5, 77, `第${i}条`)
  rememberSent(5, 77, '第34条')
  expect(sentHistory(5, 77)).toHaveLength(30)
  expect(sentHistory(5, 77).at(-1)).toBe('第34条')
  rememberSent(5, 77, '第10条')
  expect(sentHistory(5, 77).filter(item => item === '第10条')).toHaveLength(1)
  expect(sentHistory(5, 78)).toEqual([])
  configureSentHistory(100)
})

test('sent history is the account\'s own: another account in the same room does not get it', () => {
  rememberSent(5, 79, '主号说的')
  expect(sentHistory(6, 79)).toEqual([])
  rememberSent(6, 79, '小号说的')
  expect(sentHistory(5, 79)).toEqual(['主号说的'])
  expect(sentHistory(6, 79)).toEqual(['小号说的'])
})

test('sent history can grow beyond 30, trims every room immediately, and validates the saved limit', () => {
  configureSentHistory(150)
  for (let i = 0; i < 160; i++) rememberSent(5, 177, `内容${i}`)
  rememberSent(5, 178, '独立房间')
  expect(sentHistory(5, 177)).toHaveLength(150)
  expect(sentHistory(5, 177)[0]).toBe('内容10')
  configureSentHistory(3)
  expect(sentHistory(5, 177)).toEqual(['内容157', '内容158', '内容159'])
  expect(sentHistory(5, 178)).toEqual(['独立房间'])
  expect(normalizeDisplay({}).sentHistoryLimit).toBe(100)
  expect(normalizeDisplay({ sentHistoryLimit: 1000 }).sentHistoryLimit).toBe(1000)
  for (const sentHistoryLimit of [0, 1001, 1.5, NaN]) expect(normalizeDisplay({ sentHistoryLimit }).sentHistoryLimit).toBe(100)
  configureSentHistory(100)
})

test('error text is meant for people', () => {
  expect(errorMessage(new Error('登录已过期'))).toBe('登录已过期')
  expect(errorMessage('Error: 网络错误')).toBe('网络错误')
  expect(errorMessage(new Error("Error invoking remote method 'room:join': Error: 房间不存在"))).toBe('房间不存在')
  expect(errorMessage(new Error('TypeError: x'))).toBe('x')
  expect(errorMessage('')).toBe('发生了未知错误')
})

test('layouts remember open pictures only for their own rooms; older layouts stay as they were', () => {
  const base = { id: 'a', name: 'A', rooms: [{ roomId: 1, label: '一' }, { roomId: 2, label: '二' }], widths: {}, updatedAt: 1 }
  expect(normalizeLayouts([{ ...base, players: [2, 9] }], () => true)[0].players).toEqual([2])
  expect('players' in normalizeLayouts([base], () => true)[0]).toBe(false)
})

test('reading preferences have safe defaults and stay in range', () => {
  expect(normalizeDisplay({})).toMatchObject({ chatFontSize: 14, chatCompact: false, showMessageTime: true, restorePlayers: false })
  expect(normalizeDisplay({ chatFontSize: 11 }).chatFontSize).toBe(14)
  expect(normalizeDisplay({ chatFontSize: 19 }).chatFontSize).toBe(14)
  expect(normalizeDisplay({ chatFontSize: 18, showMessageTime: false }).showMessageTime).toBe(false)
})

test('messages that mention the signed-in account are tinted, unless switched off or the name is a single character', async () => {
  const { highlightMatcher, normalizeDisplay } = await import('../src/shared/display')
  const said = (text: string, uid = 9) => ({ kind: 'danmaku', id: text, roomId: 1, ts: 1, uid, uname: '别人', text }) as any
  const on = normalizeDisplay({ highlightKeywords: ['晚安'] })
  expect(on.highlightMentions).toBe(true)
  const matcher = highlightMatcher(on, ' Kaleido观众 ')
  expect(matcher.event(said('@kaleido观众 在吗'))).toBe(true)
  expect(matcher.event(said('大家晚安'))).toBe(true)
  expect(matcher.event(said('今天播什么'))).toBe(false)
  // The name is marked inside the text like any other word, once even if it is also a keyword.
  expect(matcher.words).toEqual(['晚安', 'Kaleido观众'])
  expect(highlightMatcher(normalizeDisplay({ highlightKeywords: ['kaleido观众'] }), 'Kaleido观众').words).toEqual(['kaleido观众'])
  // Not signed in, a one-character name, or the switch off: only the user's own rules apply.
  for (const other of [highlightMatcher(on), highlightMatcher(on, '猫'), highlightMatcher(normalizeDisplay({ highlightMentions: false }), 'Kaleido观众')]) {
    expect(other.event(said('@Kaleido观众 猫'))).toBe(false)
  }
})

test('a panel over the column it sent the user to steps beside it', () => {
  // Not over it: left where it is.
  expect(besidePosition({ x: 600, width: 300 }, { left: 0, right: 500 }, 1600)).toBeUndefined()
  // Room on both sides: the shorter move.
  expect(besidePosition({ x: 700, width: 300 }, { left: 500, right: 900 }, 1600)).toBe(908)
  expect(besidePosition({ x: 400, width: 300 }, { left: 500, right: 900 }, 1600)).toBe(192)
  // Only one side fits.
  expect(besidePosition({ x: 100, width: 560 }, { left: 8, right: 520 }, 1600)).toBe(528)
  // Neither fits: the window edge away from the column, which covers the least of it.
  expect(besidePosition({ x: 250, width: 560 }, { left: 520, right: 1040 }, 1050)).toBe(8)
  expect(besidePosition({ x: 250, width: 560 }, { left: 8, right: 520 }, 1050)).toBe(482)
})

test('quick phrases: what is stored is cleaned, and the list is bounded', () => {
  expect(parseQuickPhrases(null)).toEqual([])
  expect(parseQuickPhrases('not json')).toEqual([])
  expect(parseQuickPhrases('{"a":1}')).toEqual([])
  expect(parseQuickPhrases(JSON.stringify([' 晚上好 ', '晚上好', 7, '', '   ', 'x'.repeat(201), '辛苦了']))).toEqual(['晚上好', '辛苦了'])
  expect(parseQuickPhrases(JSON.stringify(Array.from({ length: 80 }, (_, i) => `第${i}条`)))).toHaveLength(MAX_QUICK_PHRASES)
  expect(toggleQuickPhrase(['a'], ' b ')).toEqual(['a', 'b'])
  expect(toggleQuickPhrase(['a', 'b'], 'a')).toEqual(['b'])
  expect(toggleQuickPhrase([], '  ')).toBeUndefined()
  expect(toggleQuickPhrase([], 'x'.repeat(201))).toBeUndefined()
  const full = Array.from({ length: MAX_QUICK_PHRASES }, (_, i) => `第${i}条`)
  expect(toggleQuickPhrase(full, '再来一条')).toBeUndefined()
  // A full list can still give one up.
  expect(toggleQuickPhrase(full, '第0条')).toHaveLength(MAX_QUICK_PHRASES - 1)
})

test('highlight alerts: new, matching, not mine, not hidden, not watched, and one a room per half minute', () => {
  let now = 1_000_000
  const preferences = normalizeDisplay({ highlightKeywords: ['抽奖'], highlightUsers: [{ uid: 77, name: '关注的人' }], blockedUsers: [{ uid: 66, name: '屏蔽的人' }], highlightAlerts: true })
  const say = (text: string, uid = 5, ts = now) => ({ kind: 'danmaku', id: `${uid}-${text}-${ts}`, roomId: 1, ts, uid, uname: `u${uid}`, text, guardLevel: 0, isAdmin: false }) as ChatEvent
  const alerter = createHighlightAlerter(preferences, { uid: 9, name: '小明' }, () => now)
  const away = () => false
  let watchedCalls = 0
  expect(alerter({ roomId: 1, events: [say('普通弹幕')] }, () => { watchedCalls++; return false })).toBeUndefined()
  expect(watchedCalls).toBe(0)
  // My own line, a blocked sender, an old message replayed on joining: none is news.
  expect(alerter({ roomId: 1, events: [say('我自己说抽奖', 9), say('抽奖', 66), say('抽奖', 5, now - ALERT_FRESH_MS)] }, away)).toBeUndefined()
  // Read from the server's recent list on joining, however few seconds old.
  expect(alerter({ roomId: 1, events: [{ ...say('抽奖'), recent: true } as ChatEvent] }, away)).toBeUndefined()
  // In view: no notice, and the room is not silenced for it.
  expect(alerter({ roomId: 1, events: [say('小明在吗')] }, () => true)).toBeUndefined()
  expect(alerter({ roomId: 1, events: [say('小明在吗')] }, away)?.text).toBe('小明在吗')
  // Half a minute of quiet for that room only.
  expect(alerter({ roomId: 1, events: [say('抽奖了')] }, away)).toBeUndefined()
  expect(alerter({ roomId: 2, events: [say('随便说说', 77)] }, away)?.uid).toBe(77)
  now += ALERT_COOLDOWN_MS
  expect(alerter({ roomId: 1, events: [say('别的'), { kind: 'superchat', id: 's', roomId: 1, ts: now, uid: 5, uname: 'u5', text: '抽奖吗', price: 30 } as ChatEvent] }, away)?.kind).toBe('superchat')
  // Nothing to match at all: batches are not even looked through.
  const idle = createHighlightAlerter(normalizeDisplay({ highlightMentions: false }), { uid: 9, name: '小明' }, () => now)
  expect(idle({ roomId: 1, events: [say('小明')] }, away)).toBeUndefined()
  expect(normalizeDisplay({}).highlightAlerts).toBe(false)
})

test('highlight alerts: a change of display settings makes a new alerter but keeps each room quiet', () => {
  let now = 1_000_000
  const say = (text: string) => ({ kind: 'danmaku', id: `${text}-${now}`, roomId: 1, ts: now, uid: 5, uname: 'u5', text, guardLevel: 0, isAdmin: false }) as ChatEvent
  const away = () => false
  const quiet = new Map<number, number>()
  const first = createHighlightAlerter(normalizeDisplay({ highlightKeywords: ['抽奖'], highlightAlerts: true }), { uid: 9, name: '小明' }, () => now, quiet)
  expect(first({ roomId: 1, events: [say('抽奖')] }, away)?.text).toBe('抽奖')
  // Another room's gift switch, a blocked user, the font size: all make the App build the alerter again.
  const next = createHighlightAlerter(normalizeDisplay({ highlightKeywords: ['抽奖'], highlightAlerts: true, giftHiddenRooms: [3] }), { uid: 9, name: '小明' }, () => now, quiet)
  now += 1000
  expect(next({ roomId: 1, events: [say('抽奖二')] }, away)).toBeUndefined()
  now += ALERT_COOLDOWN_MS
  expect(next({ roomId: 1, events: [say('抽奖三')] }, away)?.text).toBe('抽奖三')
})

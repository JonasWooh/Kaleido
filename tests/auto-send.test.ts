import { DEFAULT_RISK_DICTIONARY, type RiskDictionary, type TextPlanner } from '../src/shared/textPlan'
import { expect, test } from 'bun:test'
import { AutoSendService } from '../src/main/auto-send'
import { autoSendChunks, autoSendDelay, normalizeAutoSendRequest, splitDanmakuText, type AutoSendRequest, type AutoSendState } from '../src/shared/autoSend'
import { bubbleTextColor, normalizeDisplay, readDisplay, saveDisplay } from '../src/renderer/src/displayPreferences'
import { BASIC_DANMAKU_LENGTH, rememberedDanmakuLength } from '../src/renderer/src/danmakuLength'
import type { LiveEmoticon, SendDanmakuResult } from '../src/shared/types'
import { UnconfirmedSendError } from '../src/shared/danmaku'

const request = (patch: Partial<AutoSendRequest> = {}): AutoSendRequest => ({ roomId: 456, mode: 'repeat', text: '你好',
  intervalMode: 'fixed', minSeconds: 5, maxSeconds: 10, repeatCount: 3, ...patch })
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
function fixture(planner?: TextPlanner, titleUnavailable = false) {
  let now = 10000, uid = 123, opened = true, availableAt = 0, seq = 0, maxLength = 5
  let sending: (text: string, check: () => void) => Promise<SendDanmakuResult> = async () => ({})
  let dictionary: RiskDictionary = { ...DEFAULT_RISK_DICTIONARY, sources: [] }
  let configGate: (() => Promise<void>) | undefined
  let catalogGate: (() => Promise<void>) | undefined
  let emoticons: LiveEmoticon[] = [{ id: 'owned-sticker', name: '房间表情', image: 'https://i0.hdslb.com/sticker.png', kind: 'standalone', allowed: true, width: 60, height: 60 },
    { id: 'inline:[笑]', name: '笑', image: 'https://i0.hdslb.com/smile.png', kind: 'inline', text: '[笑]', allowed: true, width: 20, height: 20 }]
  const stickers: string[] = []
  const timers = new Map<number, { at: number; run: () => void }>(), sends: string[] = [], overrides: (number | undefined)[] = [], updates: AutoSendState[] = []
  const service = new AutoSendService({ planner, room: () => ({ roomId: 456, shortId: 0, anchorUid: 789, title: titleUnavailable ? '' : '原标题', titleUnavailable, anchorName: '主播', liveStatus: 0 }), dictionary: () => dictionary, uid: () => uid, hasRoom: () => opened,
    config: async () => { await configGate?.(); return { canSend: uid > 0, maxLength } },
    availableIn: () => Math.max(0, availableAt - now),
    send: async (_id, text, check, customMaxLength) => { check(); const result = await sending(text, check); sends.push(text); overrides.push(customMaxLength); availableAt = now + 1500; return result },
    emoticons: async () => { await catalogGate?.(); return { roomId: 456, uid, packs: [{ id: 'pack', name: '表情', emoticons, recentIds: [] }] } },
    sendEmoticon: async (_id, id, check) => { await catalogGate?.(); check(); if (!emoticons.some(e => e.id === id && e.allowed)) throw new Error('表情已过期'); const result = await sending(id, check); stickers.push(id); availableAt = now + 1500; return result },
    publish: state => updates.push(state), now: () => now, random: () => 0.5,
    setTimer: (run, ms) => { const id = ++seq; timers.set(id, { at: now + ms, run }); return id as unknown as ReturnType<typeof setTimeout> },
    clearTimer: timer => { timers.delete(timer as unknown as number) },
  })
  return { dictionary: (value: RiskDictionary) => { dictionary = value; service.dictionaryUpdated() }, service, sends, stickers, overrides, updates, timers, now: () => now,
    emoticons: (value: LiveEmoticon[]) => { emoticons = value }, catalogGate: (value?: typeof catalogGate) => { catalogGate = value },
    uid: (value: number) => { uid = value }, opened: (value: boolean) => { opened = value },
    block: (ms: number) => { availableAt = now + ms }, length: (n: number) => { maxLength = n },
    sending: (fn: typeof sending) => { sending = fn }, gate: (fn?: typeof configGate) => { configGate = fn },
    advance: async (ms: number) => {
      const target = now + ms
      while (true) {
        const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0]
        if (!next || next[1].at > target) break
        timers.delete(next[0]); now = next[1].at; next[1].run(); await settle()
      }
      now = target; await settle()
    },
  }
}

test('long text splits in order without truncating Unicode, paragraphs, combining marks or emoji', () => {
  const text = '甲乙丙丁，戊己庚辛。\n你好👨‍👩‍👧‍👦世界e\u0301结束'
  const chunks = splitDanmakuText(text, 10)
  expect(chunks.every(s => [...s].length <= 10)).toBe(true)
  expect(chunks.join('')).toBe(text.replace('\n', ''))
  expect(chunks.some(s => s.includes('👨‍👩‍👧‍👦'))).toBe(true)
  expect(chunks.some(s => s.includes('e\u0301'))).toBe(true)
  expect(splitDanmakuText('一二三四五六七八九十', 3).join('')).toBe('一二三四五六七八九十')
  expect(splitDanmakuText(' \r\n第一行\r第二行\n ', 5)).toEqual(['第一行', '第二行'])
  expect(() => splitDanmakuText('👨‍👩‍👧‍👦', 2)).toThrow('单个表情或字符超出字数上限')
  expect(() => autoSendChunks(request({ text: '六个汉字太多' }), 5)).toThrow('拆分')
})

test('interval validation enforces the shared minimum and random samples stay in the selected range', () => {
  for (const minSeconds of [0, 1.49, Infinity, NaN, 3601]) expect(() => normalizeAutoSendRequest(request({ minSeconds }))).toThrow('间隔')
  expect(() => normalizeAutoSendRequest(request({ intervalMode: 'random', minSeconds: 6, maxSeconds: 5 }))).toThrow('最长')
  expect(() => normalizeAutoSendRequest(request({ repeatCount: -1 }))).toThrow('次数')
  expect(() => normalizeAutoSendRequest(request({ text: ' ' }))).toThrow('内容')
  expect(autoSendDelay(normalizeAutoSendRequest(request({ minSeconds: 1.5 })))).toBe(1500)
  const random = request({ intervalMode: 'random', minSeconds: 2, maxSeconds: 8 })
  expect([0, 0.5, 1].map(n => autoSendDelay(random, () => n))).toEqual([2000, 5000, 8000])
})

test('custom lengths validate independently of the detected limit and preserve complete text', () => {
  for (const customMaxLength of [0, -1, 1.5, 101, NaN, Infinity, null, '20']) {
    expect(() => normalizeAutoSendRequest(request({ customMaxLength: customMaxLength as number }))).toThrow('字数')
  }
  expect(normalizeAutoSendRequest(request()).customMaxLength).toBeUndefined()
  expect(autoSendChunks(request({ mode: 'split', text: '一二三四五六七八九十', customMaxLength: 3 }), 5))
    .toEqual(splitDanmakuText('一二三四五六七八九十', 3))
  expect(autoSendChunks(request({ text: '一二三四五六七', customMaxLength: 8 }), 5)).toEqual(['一二三四五六七'])
  expect(() => autoSendChunks(request({ text: '一二三四', customMaxLength: 3 }), 20)).toThrow('拆分')
  const text = '你好👨‍👩‍👧‍👦世界e\u0301结束'
  const chunks = autoSendChunks(request({ mode: 'split', text, customMaxLength: 10 }), 5)
  expect(chunks.join('')).toBe(text)
  expect(chunks.every(chunk => [...chunk].length <= 10)).toBe(true)
})

test('the remembered 每条字数 (shared by 独轮车 and 预约弹幕) falls back to the basic limit when missing or invalid', () => {
  expect(rememberedDanmakuLength(() => '35')).toBe(35)
  for (const saved of [null, '', '0', '101', '12.5', 'abc']) expect(rememberedDanmakuLength(() => saved)).toBe(BASIC_DANMAKU_LENGTH)
  expect(rememberedDanmakuLength(() => { throw new Error('storage unavailable') })).toBe(BASIC_DANMAKU_LENGTH)
})

test('custom task limit reaches the sender and survives pause/resume when the detected limit is lower', async () => {
  const f = fixture()
  await f.service.start(request({ mode: 'split', text: '一二三四五六七八九十末尾', customMaxLength: 8, minSeconds: 1.5 }))
  expect(f.service.state(456)?.maxLength).toBe(8)
  await f.advance(0)
  await f.service.control(456, 'pause')
  f.length(2)
  await f.service.control(456, 'resume'); await f.advance(1500)
  expect(f.sends.join('')).toBe('一二三四五六七八九十末尾'); expect(f.sends.every(s => [...s].length <= 8)).toBe(true)
  expect(f.overrides).toEqual([8, 8])
  expect(f.service.state(456)?.phase).toBe('completed')
})

test('repeat tasks finish at the selected count, split tasks send every remaining chunk exactly once', async () => {
  const f = fixture()
  await f.service.start(request()); await f.advance(0)
  expect(f.sends).toEqual(['你好'])
  await f.advance(9999); expect(f.sends).toHaveLength(2)
  await f.advance(1); expect(f.service.state(456)).toMatchObject({ phase: 'completed', sentCount: 3, totalCount: 3 })
  expect(f.timers.size).toBe(0)
  await f.service.start(request({ mode: 'split', text: '一二三四五六七八九十末尾', minSeconds: 1.5 }))
  await f.advance(1500); await f.advance(3000)
  expect(f.sends.slice(3).join('')).toBe('一二三四五六七八九十末尾'); expect(f.sends.slice(3).every(s => [...s].length <= 5)).toBe(true)
  expect(f.service.state(456)?.phase).toBe('completed')
})

test('infinite repeat, pause/resume and stop preserve progress without starting hidden timers', async () => {
  const f = fixture()
  await f.service.start(request({ repeatCount: 0 })); await f.advance(0)
  await f.service.control(456, 'pause'); await f.advance(60000)
  expect(f.sends).toHaveLength(1)
  await f.service.control(456, 'resume'); await f.advance(5000)
  expect(f.service.state(456)).toMatchObject({ totalCount: null, sentCount: 2 })
  await f.service.control(456, 'stop'); await f.advance(60000)
  expect(f.sends).toHaveLength(2); expect(f.timers.size).toBe(0)
})

test('each next random interval is sampled after completion; manual cooldown is checked again before sending', async () => {
  const f = fixture()
  await f.service.start(request({ intervalMode: 'random', minSeconds: 2, maxSeconds: 8 })); await f.advance(0)
  expect(f.service.state(456)?.nextAt).toBe(f.now() + 5000)
  await f.advance(4000); f.block(2000); await f.advance(1000)
  expect(f.sends).toHaveLength(1)
  expect(f.service.state(456)?.nextAt).toBe(f.now() + 1000)
  await f.advance(1000); expect(f.sends).toHaveLength(2)
  f.service.dispose()
})

test('failed or filtered sends pause without retry; a filtered accepted chunk is not repeated on resume', async () => {
  const f = fixture()
  f.sending(async () => { throw Error('network timeout') })
  await f.service.start(request()); await f.advance(30000)
  expect(f.service.state(456)).toMatchObject({ phase: 'paused', sentCount: 0, retryCurrent: true })
  expect(f.timers.size).toBe(0)
  f.sending(async () => ({ warning: '可能被屏蔽' }))
  await f.service.control(456, 'resume'); await f.advance(5000)
  expect(f.service.state(456)).toMatchObject({ phase: 'paused', sentCount: 1, retryCurrent: false })
  f.sending(async () => ({}))
  await f.service.control(456, 'resume'); await f.advance(10000)
  expect(f.service.state(456)).toMatchObject({ phase: 'completed', sentCount: 3 })
})

test('a pause says "may have gone out" only for a send with no answer; a refusal says it was not sent, each once', async () => {
  const refused = fixture()
  refused.sending(async () => { throw Error('弹幕太长了（30/20）') })
  await refused.service.start(request()); await refused.advance(0)
  expect(refused.service.state(456)).toMatchObject({ phase: 'paused', sentCount: 0, retryCurrent: true, error: '未发送：弹幕太长了（30/20），任务已暂停' })

  const lost = fixture()
  lost.sending(async () => { throw new UnconfirmedSendError() })
  await lost.service.start(request()); await lost.advance(0)
  expect(lost.service.state(456)).toMatchObject({ phase: 'paused', sentCount: 0, retryCurrent: true, error: '本条可能已送达，任务已暂停（继续会重发）' })
  expect(lost.service.state(456)?.error?.match(/可能已送达/g)).toHaveLength(1)

  // Cancelled in the last check before the POST: nothing left, nothing claimed.
  const closed = fixture()
  await closed.service.start(request())
  closed.opened(false); await closed.advance(0)
  expect(closed.service.state(456)?.error).toBe('未发送：直播间已关闭或登录账号已变化，任务已暂停')
  expect(closed.sends).toEqual([])

  // The sender's own "未发送弹幕" is not said a second time.
  const switched = fixture()
  switched.sending(async () => { throw Error('登录账号已变化，未发送弹幕') })
  await switched.service.start(request()); await switched.advance(0)
  expect(switched.service.state(456)?.error).toBe('未发送：登录账号已变化，任务已暂停')

  // A triggered reply with no answer is not called a failure.
  const reply = fixture()
  await reply.service.start(request({ repeatCount: 0, rules: [{ when: 'title', action: 'pause', reply: '收到' }] })); await reply.advance(0)
  reply.sending(async () => { throw new UnconfirmedSendError() })
  reply.service.observeStatus(456, 0, '新标题'); await reply.advance(1500)
  expect(reply.service.state(456)?.reaction).toBe('回复可能已送达，未重试')
})

test('with skipBlocked a filtered sentence is passed over; other failures and repeat tasks still pause', async () => {
  const split = fixture(); split.length(4)
  const long = '一二三。四五六。七八九。'
  split.sending(async text => text.startsWith('四') ? { warning: '弹幕可能含屏蔽词' } : {})
  await split.service.start(request({ mode: 'split', text: long, skipBlocked: true })); await split.advance(30000)
  expect(split.sends).toEqual(['一二三。', '四五六。', '七八九。'])
  expect(split.service.state(456)).toMatchObject({ phase: 'completed', sentCount: 3, blockedCount: 1, blocked: ['四五六。'] })

  // Off by default: the same response still stops the task for a look.
  const off = fixture(); off.length(4)
  off.sending(async text => text.startsWith('四') ? { warning: '弹幕可能含屏蔽词' } : {})
  await off.service.start(request({ mode: 'split', text: long })); await off.advance(30000)
  expect(off.service.state(456)).toMatchObject({ phase: 'paused', sentCount: 2 })
  expect(off.service.state(456)?.blockedCount).toBeUndefined()

  // A rejected request is not "filtered": nothing says skipping it is right.
  const rejected = fixture(); rejected.length(4)
  rejected.sending(async () => { throw Error('账号被禁言') })
  await rejected.service.start(request({ mode: 'split', text: long, skipBlocked: true })); await rejected.advance(30000)
  expect(rejected.service.state(456)).toMatchObject({ phase: 'paused', sentCount: 0, retryCurrent: true })

  // Repeating one blocked sentence forever would only ever send that sentence, so the option does not apply.
  expect(normalizeAutoSendRequest(request({ skipBlocked: true })).skipBlocked).toBeUndefined()
  expect(normalizeAutoSendRequest(request({ mode: 'split', text: long, skipBlocked: true })).skipBlocked).toBe(true)
})

test('five blocked sentences in a row pause the task; one that gets through resets the count', async () => {
  const f = fixture(); f.length(2)
  const text = '甲。乙。丙。丁。戊。己。庚。'
  const passed = new Set(['丙。'])
  f.sending(async sentence => passed.has(sentence) ? {} : { warning: '弹幕可能含屏蔽词' })
  await f.service.start(request({ mode: 'split', text, skipBlocked: true }))
  // 甲乙 blocked, 丙 passes, 丁戊己庚 blocked: never five in a row.
  await f.advance(60000)
  expect(f.service.state(456)).toMatchObject({ phase: 'completed', blockedCount: 6, sentCount: 7 })

  const stuck = fixture(); stuck.length(2)
  stuck.sending(async () => ({ warning: '弹幕可能含屏蔽词' }))
  await stuck.service.start(request({ mode: 'split', text, skipBlocked: true })); await stuck.advance(60000)
  expect(stuck.service.state(456)).toMatchObject({ phase: 'paused', blockedCount: 5, sentCount: 5, retryCurrent: false })
  expect(stuck.service.state(456)?.error).toContain('连续 5 句')
  expect(stuck.timers.size).toBe(0)
  // Continuing is the user's call, and starts counting again.
  await stuck.service.control(456, 'resume'); await stuck.advance(60000)
  expect(stuck.service.state(456)).toMatchObject({ phase: 'completed', sentCount: 7, blockedCount: 7 })
})

test('stopping while signing cancels before POST; a POST already in flight is counted without scheduling another', async () => {
  const f = fixture()
  let release!: () => void
  f.sending(async (_text, check) => { await new Promise<void>(r => { release = r }); check(); return {} })
  await f.service.start(request()); await f.advance(0)
  await f.service.control(456, 'stop'); release(); await settle()
  expect(f.sends).toHaveLength(0); expect(f.service.state(456)?.phase).toBe('stopped')
  f.sending(async () => { await new Promise<void>(r => { release = r }); return {} })
  await f.service.start(request()); await f.advance(0)
  await f.service.control(456, 'pause')
  await expect(f.service.control(456, 'resume')).rejects.toThrow('等待')
  release(); await settle()
  expect(f.service.state(456)).toMatchObject({ phase: 'paused', sentCount: 1, sending: false })
  expect(f.timers.size).toBe(0)
  f.service.dispose()
})

test('room closure, account changes and disposal invalidate queued or signing requests', async () => {
  for (const invalidate of ['leave', 'reset', 'dispose'] as const) {
    const f = fixture(); let release!: () => void
    f.sending(async (_text, check) => { await new Promise<void>(r => { release = r }); check(); return {} })
    await f.service.start(request()); await f.advance(0)
    if (invalidate === 'leave') f.service.leave(456); else f.service[invalidate]()
    release(); await settle(); await f.advance(60000)
    expect(f.sends).toHaveLength(0); expect(f.timers.size).toBe(0)
  }
  const f = fixture(); await f.service.start(request()); f.uid(124); await f.advance(0)
  expect(f.sends).toHaveLength(0)
  expect(f.service.state(456)?.phase).toBe('paused')
})

test('concurrent starts and stale start/resume requests cannot create duplicate schedules', async () => {
  const f = fixture(); let release!: () => void
  f.gate(() => new Promise<void>(r => { release = r }))
  const start = f.service.start(request())
  await expect(f.service.start(request())).rejects.toThrow('已有任务')
  f.service.leave(456); release(); await expect(start).rejects.toThrow('已变化')
  expect(f.timers.size).toBe(0)
  f.gate(); await f.service.start(request()); await f.service.control(456, 'pause')
  f.gate(() => new Promise<void>(r => { release = r }))
  const resume = f.service.control(456, 'resume')
  await f.service.control(456, 'stop'); release(); await expect(resume).rejects.toThrow('任务已变化')
  expect(f.timers.size).toBe(0)
})

test('local bubble color validates persisted values and chooses readable foregrounds', () => {
  expect(normalizeDisplay({ selfBubbleColor: '#12ABef' }).selfBubbleColor).toBe('#12abef')
  for (const value of ['red', '#fff', '#00000000', 'url(https://example.invalid)', '']) {
    expect(normalizeDisplay({ selfBubbleColor: value }).selfBubbleColor).toBeNull()
  }
  expect(bubbleTextColor('#ffffff')).toBe('#17181c'); expect(bubbleTextColor('#000000')).toBe('#ffffff')
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'localStorage'), values = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => values.get(k), setItem: (k: string, v: string) => values.set(k, v) } })
  try { saveDisplay(normalizeDisplay({ selfBubbleColor: '#123456' })); expect(readDisplay().selfBubbleColor).toBe('#123456') }
  finally { if (prior) Object.defineProperty(globalThis, 'localStorage', prior); else delete (globalThis as any).localStorage }
})

const anchorEvent = (ts: number, uid = 789) => ({ kind: 'danmaku' as const, roomId: 456, ts, uid, uname: '主播', text: '来了', id: 'anchor-event' })
test('conditions match host UID and live/title edges, pause before a queued POST, reply once and cancel pending replies', async () => {
  const f = fixture()
  await f.service.start(request({ rules: [{ when: 'anchor', action: 'pause', reply: '👀' }] }))
  f.service.observeEvent(anchorEvent(f.now(), 999)); expect(f.service.state(456)?.phase).toBe('running')
  f.service.observeEvent(anchorEvent(f.now())); f.service.observeEvent(anchorEvent(f.now()))
  await f.advance(0)
  expect(f.sends).toEqual(['👀']); expect(f.service.state(456)).toMatchObject({ phase: 'paused', sentCount: 0, reaction: '已回复一次' })
  await f.service.control(456, 'resume'); f.block(5000); f.service.observeEvent(anchorEvent(f.now()))
  await f.service.control(456, 'stop'); await f.advance(6000); expect(f.sends).toEqual(['👀'])
  await f.service.start(request({ rules: [{ when: 'live', action: 'pause' }, { when: 'title', action: 'stop' }] }))
  f.service.observeStatus(456, 0, '原标题'); expect(f.service.state(456)?.phase).toBe('running')
  f.service.observeStatus(456, 1); expect(f.service.state(456)?.phase).toBe('paused')
  await f.service.control(456, 'resume'); f.service.observeStatus(456, undefined, '新标题'); await f.advance(10000)
  expect(f.service.state(456)?.phase).toBe('stopped'); expect(f.sends).toEqual(['👀'])
})

test('dictionary changes pause running sends, recheck unsent chunks and never replay accepted chunks', async () => {
  const f = fixture()
  await f.service.start(request({ mode: 'split', text: '第一句。\n风险词。', customMaxLength: 8 }))
  await f.advance(0); expect(f.sends).toEqual(['第一句。'])
  f.dictionary({ ...DEFAULT_RISK_DICTIONARY, sources: [], words: ['风险词'] })
  await f.advance(10000); expect(f.sends).toHaveLength(1)
  await f.service.control(456, 'resume'); await f.advance(5000)
  expect(f.sends).toEqual(['第一句。', '***。']); expect(f.service.state(456)?.phase).toBe('completed')
})

test('late worker results cannot start or send after dictionary changes, leaving or stopping', async () => {
  let release!: () => void
  let gate = false
  const planner: TextPlanner = {
    plan: async text => { if (gate) await new Promise<void>(r => { release = r }); return { chunks: [text], replacements: 0, skippedCount: 0, skipped: [] } },
    mask: async text => { if (gate) await new Promise<void>(r => { release = r }); return { text, count: 0 } },
  }
  const f = fixture(planner)
  gate = true
  const start = f.service.start(request({ mode: 'split' }))
  await settle(); f.dictionary({ ...DEFAULT_RISK_DICTIONARY, sources: [] }); release()
  await expect(start).rejects.toThrow('已变化')
  expect(f.timers.size).toBe(0)
  gate = false; await f.service.start(request())
  gate = true; await f.advance(0)
  await f.service.control(456, 'stop'); release(); await settle()
  expect(f.sends).toEqual([])
  expect(f.service.state(456)?.phase).toBe('stopped')
  gate = false; await f.service.start(request())
  gate = true; await f.advance(0)
  f.service.leave(456); release(); await settle()
  expect(f.sends).toEqual([])
  f.service.dispose()
})


test('scheduled stickers use the sticker sender, ignore text limits and complete without filtering ids', async () => {
  const f = fixture()
  const state = await f.service.start(request({ mode: 'emoticon', text: '', emoticonId: 'owned-sticker', repeatCount: 2, minSeconds: 1.5 }))
  expect(state.emoticon?.id).toBe('owned-sticker')
  expect(state.nextText).toBe('房间表情')
  await f.advance(0)
  expect(f.stickers).toEqual(['owned-sticker']); expect(f.sends).toEqual([])
  f.dictionary({ ...DEFAULT_RISK_DICTIONARY, sources: [], words: ['owned-sticker'] })
  expect(f.service.state(456)?.phase).toBe('running')
  await f.advance(1500)
  expect(f.stickers).toEqual(['owned-sticker', 'owned-sticker'])
  expect(f.service.state(456)).toMatchObject({ phase: 'completed', sentCount: 2 })
  expect(f.timers.size).toBe(0)
})

test('scheduled inline emoticons recheck catalog availability and use normal text sends', async () => {
  const f = fixture()
  await f.service.start(request({ mode: 'emoticon', text: '', emoticonId: 'inline:[笑]', minSeconds: 1.5 }))
  await f.advance(0); expect(f.sends).toEqual(['[笑]']); expect(f.stickers).toEqual([])
  f.emoticons([])
  await f.advance(1500)
  expect(f.service.state(456)).toMatchObject({ phase: 'paused', sentCount: 1, retryCurrent: true })
  expect(f.sends).toHaveLength(1); expect(f.timers.size).toBe(0)
  await expect(f.service.control(456, 'resume')).rejects.toThrow('表情')
})

test('sticker schedules share cooldowns, pause on expired permissions, and cancel a pending lookup before posting', async () => {
  const f = fixture()
  f.block(2000)
  await f.service.start(request({ mode: 'emoticon', text: '', emoticonId: 'owned-sticker', minSeconds: 1.5 }))
  await f.advance(1999); expect(f.stickers).toHaveLength(0)
  await f.advance(1); expect(f.stickers).toHaveLength(1)
  let release!: () => void
  f.catalogGate(() => new Promise<void>(resolve => { release = resolve }))
  await f.advance(1500)
  await f.service.control(456, 'stop'); release(); await settle()
  expect(f.stickers).toHaveLength(1); expect(f.timers.size).toBe(0)
  f.catalogGate(); await f.service.start(request({ mode: 'emoticon', text: '', emoticonId: 'owned-sticker', minSeconds: 1.5 }))
  f.emoticons([]); await f.advance(0)
  expect(f.service.state(456)).toMatchObject({ phase: 'paused', sentCount: 0 })
})

test('emoticon requests require a usable id; account switches during catalog loading cannot start a task', async () => {
  expect(() => normalizeAutoSendRequest(request({ mode: 'emoticon', text: '' }))).toThrow('表情')
  expect(() => normalizeAutoSendRequest(request({ mode: 'emoticon', emoticonId: 'x'.repeat(257) }))).toThrow('表情')
  const f = fixture()
  await expect(f.service.start(request({ mode: 'emoticon', text: '', emoticonId: 'unknown' }))).rejects.toThrow('表情')
  f.catalogGate(async () => { f.uid(999) })
  await expect(f.service.start(request({ mode: 'emoticon', text: '', emoticonId: 'owned-sticker' }))).rejects.toThrow('变化')
  expect(f.stickers).toEqual([]); expect(f.service.state(456)).toBeNull()
})

test('missing titles, status repairs and pushes received before arming cannot send a reply', async () => {
  const f = fixture(undefined, true)
  await f.advance(800)
  await f.service.start(request({ rules: [{ when: 'anchor', action: 'pause' }, { when: 'live', action: 'pause' }, { when: 'title', action: 'pause', reply: '标题' }] }))
  f.service.observeEvent(anchorEvent(10000), 10100)
  f.service.observeStatus(456, 0, '首次读到')
  f.service.observeStatus(456, 1, '补查', false)
  f.service.observeStatus(456, 1, '补查')
  expect(f.service.state(456)?.phase).toBe('running')
  f.service.observeStatus(456, 1, '')
  f.service.observeStatus(456, 1, '')
  await f.advance(0)
  expect(f.sends).toEqual(['标题'])
  expect(f.service.state(456)?.phase).toBe('paused')
  await f.service.control(456, 'resume')
  f.service.observeStatus(456, 0, '')
  expect(f.service.state(456)?.phase).toBe('running')
  f.service.observeEvent(anchorEvent(10000), f.now())
  expect(f.service.state(456)?.phase).toBe('paused')
})

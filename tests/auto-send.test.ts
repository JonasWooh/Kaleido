import { expect, test } from 'bun:test'
import { AutoSendService } from '../src/main/auto-send'
import { autoSendChunks, autoSendDelay, normalizeAutoSendRequest, splitDanmakuText, type AutoSendRequest, type AutoSendState } from '../src/shared/autoSend'
import { bubbleTextColor, normalizeDisplay, readDisplay, saveDisplay } from '../src/renderer/src/displayPreferences'
import type { SendDanmakuResult } from '../src/shared/types'

const request = (patch: Partial<AutoSendRequest> = {}): AutoSendRequest => ({ roomId: 456, mode: 'repeat', text: '你好',
  intervalMode: 'fixed', minSeconds: 5, maxSeconds: 10, repeatCount: 3, ...patch })
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
function fixture() {
  let now = 10000, uid = 123, opened = true, availableAt = 0, seq = 0, maxLength = 5
  let sending: (text: string, check: () => void) => Promise<SendDanmakuResult> = async () => ({})
  let configGate: (() => Promise<void>) | undefined
  const timers = new Map<number, { at: number; run: () => void }>(), sends: string[] = [], updates: AutoSendState[] = []
  const service = new AutoSendService({ uid: () => uid, hasRoom: () => opened,
    config: async () => { await configGate?.(); return { canSend: uid > 0, maxLength } },
    availableIn: () => Math.max(0, availableAt - now),
    send: async (_id, text, check) => { check(); const result = await sending(text, check); sends.push(text); availableAt = now + 1500; return result },
    publish: state => updates.push(state), now: () => now, random: () => 0.5,
    setTimer: (run, ms) => { const id = ++seq; timers.set(id, { at: now + ms, run }); return id as unknown as ReturnType<typeof setTimeout> },
    clearTimer: timer => { timers.delete(timer as unknown as number) },
  })
  return { service, sends, updates, timers, now: () => now,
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
  expect(splitDanmakuText('一二三四五六七八九十', 3)).toEqual(['一二三', '四五六', '七八九', '十'])
  expect(splitDanmakuText(' \r\n第一行\r第二行\n ', 5)).toEqual(['第一行', '第二行'])
  expect(() => splitDanmakuText('👨‍👩‍👧‍👦', 2)).toThrow('完整表情')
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

test('repeat tasks finish at the selected count, split tasks send every remaining chunk exactly once', async () => {
  const f = fixture()
  await f.service.start(request()); await f.advance(0)
  expect(f.sends).toEqual(['你好'])
  await f.advance(9999); expect(f.sends).toHaveLength(2)
  await f.advance(1); expect(f.service.state(456)).toMatchObject({ phase: 'completed', sentCount: 3, totalCount: 3 })
  expect(f.timers.size).toBe(0)
  await f.service.start(request({ mode: 'split', text: '一二三四五六七八九十末尾', minSeconds: 1.5 }))
  await f.advance(1500); await f.advance(3000)
  expect(f.sends.slice(3)).toEqual(['一二三四五', '六七八九十', '末尾'])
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

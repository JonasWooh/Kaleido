import { expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { onlineRetryDelay, planFailure, QUICK_RETRY_MS, retryStep, SLOW_RETRIES, SLOW_RETRY_MS, starved, STARVED_MS, StreamRetries } from '../src/renderer/src/streamRetry'
import { LogFile } from '../src/main/diagnostics'

import { reconnectDelay, samePage } from '../src/main/reconnect'

test('a picture retries quickly three times, then slowly for about ten minutes, then waits for a click', () => {
  expect(QUICK_RETRY_MS.map((_, n) => retryStep(n))).toEqual(QUICK_RETRY_MS.map(wait => ({ wait, gaveUp: false })))
  // The error and its button show from the first slow try on; the slow tries are spread, never earlier than the base.
  expect(retryStep(3, 0)).toEqual({ wait: SLOW_RETRY_MS, gaveUp: true })
  expect(retryStep(3, 1)).toEqual({ wait: SLOW_RETRY_MS + 10_000, gaveUp: true })
  expect(retryStep(QUICK_RETRY_MS.length + SLOW_RETRIES - 1, 0).wait).toBe(SLOW_RETRY_MS)
  expect(retryStep(QUICK_RETRY_MS.length + SLOW_RETRIES)).toEqual({ gaveUp: true })
  // Pictures released by the network coming back do not all ask in the same instant.
  expect(onlineRetryDelay(0)).toBe(500)
  expect(onlineRetryDelay(1)).toBe(2500)
})

test('expiry can advance just the first ordinary try, including with a codec chosen by hand', () => {
  const retries = new StreamRetries()
  expect(planFailure(retries, '播放地址已过期', 'expired', 'avc')).toMatchObject({ kind: 'retry', wait: 0, online: 'none' })
  for (let n = 1; n <= QUICK_RETRY_MS.length + SLOW_RETRIES; n++) {
    expect(retries.next('expired', 0.5)).toEqual(retryStep(n, 0.5))
  }
  retries.reset()
  expect(retries.next('media').wait).toBe(QUICK_RETRY_MS[0])
  expect(retries.next('expired').wait).toBe(QUICK_RETRY_MS[1])
  retries.reset()
  expect(retries.next('expired').wait).toBe(0)
  expect(retries.next('media').wait).toBe(QUICK_RETRY_MS[1])
})

test('an empty live list gets 18 spread-out waits, then the limited slow retries and a manual restart', () => {
  const retries = new StreamRetries()
  expect(retries.next('empty-live')).toEqual({ wait: 1000, gaveUp: false })
  expect(retries.next('empty-live')).toEqual({ wait: 3000, gaveUp: false })
  for (let n = 0; n < 18; n++) {
    expect(retries.next('empty-live', n % 2)).toEqual({ wait: n % 2 ? 8000 : 5000, gaveUp: n > 0 })
  }
  for (let n = 0; n < SLOW_RETRIES; n++) expect(retries.next('empty-live', 0)).toEqual({ wait: SLOW_RETRY_MS, gaveUp: true })
  expect(retries.next('empty-live')).toEqual({ gaveUp: true })
  expect(retries.next('media')).toEqual({ gaveUp: true })
  retries.reset()
  expect(retries.next('media').wait).toBe(1000)
  expect(retries.next('media').wait).toBe(3000)
  expect(retries.next('empty-live', 0.5).wait).toBe(6500)
})

test('alternating empty lists and ordinary errors never restarts either allowance', () => {
  const retries = new StreamRetries()
  for (const wait of QUICK_RETRY_MS) expect(retries.next('media')).toEqual({ wait, gaveUp: false })
  for (let n = 0; n < 18; n++) {
    expect(retries.next('empty-live', 0)).toEqual({ wait: 5000, gaveUp: true })
    expect(retries.next('media', 0)).toEqual({ wait: SLOW_RETRY_MS, gaveUp: true })
  }
  expect(retries.next('empty-live', 0).wait).toBe(SLOW_RETRY_MS)
  expect(retries.next('media', 0).wait).toBe(SLOW_RETRY_MS)
  expect(retries.next('empty-live')).toEqual({ gaveUp: true })
})

test('a failed connection says what it does next, and what the network coming back does', () => {
  const retries = new StreamRetries()
  // A codec chosen by hand goes back to 自动 at once and counts nothing; an empty list is no codec failure.
  expect(planFailure(retries, '直播流中断', 'media', 'hevc')).toEqual({ kind: 'codec', message: '所选编码起播失败，正在恢复自动选择' })
  expect(planFailure(retries, '暂未收到直播流', 'empty-live', 'hevc')).toMatchObject({ kind: 'retry', wait: 1000 })
  retries.reset()
  for (const wait of QUICK_RETRY_MS) expect(planFailure(retries, '直播流中断', 'media', 'auto')).toEqual({ kind: 'retry', phase: 'loading', message: '直播流中断', wait, online: 'none' })
  // The quick tries spent: 重试 shows, the slow try is on its way, and the network coming back brings it forward.
  expect(planFailure(retries, '直播流中断', 'media', 'auto', 0)).toEqual({ kind: 'retry', phase: 'error', message: '直播流中断，稍后自动重试', wait: SLOW_RETRY_MS, online: 'sooner' })
  for (let n = 1; n < SLOW_RETRIES; n++) planFailure(retries, '直播流中断', 'media', 'auto', 0)
  // Every try spent: no timer, but the network coming back still starts a new round (2026-12-17; before, only 重试 did).
  expect(planFailure(retries, '直播流中断', 'media', 'auto')).toEqual({ kind: 'retry', phase: 'error', message: '直播流中断', wait: undefined, online: 'restart' })
  expect(planFailure(retries, '暂未收到直播流', 'empty-live', 'hevc')).toMatchObject({ kind: 'retry', online: 'restart' })
})

test('a silent stream counts as dead only when playing, out of buffer and without new data for a while', () => {
  expect(starved(STARVED_MS, 0, true)).toBe(true)
  expect(starved(STARVED_MS - 1, 0, true)).toBe(false)
  // Still playing from what is buffered: an HLS player whose buffer is full stops loading by design.
  expect(starved(STARVED_MS * 4, 3, true)).toBe(false)
  // Paused by the user: the buffer fills and stops.
  expect(starved(STARVED_MS * 4, 0, false)).toBe(false)
})

test('room reconnects are spread, capped, and wait minutes after a refusal for asking too often', () => {
  expect(reconnectDelay(0, false, 0.5)).toBe(1000)
  expect(reconnectDelay(0, false, 0)).toBe(700)
  expect(reconnectDelay(0, false, 1)).toBe(1300)
  expect(reconnectDelay(3, false, 0.5)).toBe(8000)
  expect(reconnectDelay(20, false, 0.5)).toBe(30_000)
  expect(reconnectDelay(0, true, 0.5)).toBe(120_000)
  expect(reconnectDelay(1, true, 0.5)).toBe(240_000)
  expect(reconnectDelay(9, true, 0.5)).toBe(480_000)
})

test('the main window accepts a reload of its own page and nothing else', () => {
  const page = 'file:///C:/Program%20Files/Kaleido/resources/app.asar/out/renderer/index.html'
  expect(samePage(page, page)).toBe(true)
  expect(samePage(`${page}#overlay`, page)).toBe(true)
  expect(samePage('http://localhost:5173/', 'http://localhost:5173/')).toBe(true)
  // A file dropped on the window, a link, another page of the dev server.
  expect(samePage(page, 'file:///C:/Users/someone/Desktop/page.html')).toBe(false)
  expect(samePage(page, 'https://live.bilibili.com/1')).toBe(false)
  expect(samePage('http://localhost:5173/', 'http://localhost:5173/other.html')).toBe(false)
  expect(samePage('', page)).toBe(false)
  expect(samePage('about:blank', 'about:blank')).toBe(false)
  expect(samePage(page, 'not a url')).toBe(false)
})

test('the log is written in batches, keeps errors readable, and starts a new file at the size limit', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'kaleido-log-'))
  try {
    let tick = 0
    const log = new LogFile(join(dir, 'logs'), 300, () => new Date(Date.UTC(2026, 11, 4, 0, 0, tick++)))
    log.write('warn', ['[room 1] socket error'])
    log.write('error', ['[ipc x]', new Error('boom'), { code: -352 }])
    expect(existsSync(log.file)).toBe(false)
    await log.flush()
    const first = readFileSync(log.file, 'utf8')
    expect(first).toContain('2026-12-04T00:00:00.000Z warn [room 1] socket error\n')
    expect(first).toContain('error [ipc x] Error: boom')
    expect(first).toContain('{ code: -352 }')
    // A stack spans lines; continuation lines are indented so one entry stays one block.
    expect(first.split('\n').filter(line => line && !line.startsWith('  ') && !/^\d{4}-/.test(line))).toEqual([])
    log.write('warn', ['x'.repeat(5000)])
    await log.flush()
    // Over the limit: the earlier file is kept once as main.1.log, and the long line was cut.
    expect(readFileSync(join(dir, 'logs', 'main.1.log'), 'utf8')).toBe(first)
    expect(readFileSync(log.file, 'utf8').length).toBeLessThan(2100)
    for (let i = 0; i < 700; i++) log.write('warn', [`line ${i}`])
    log.flushSync()
    const flood = readFileSync(log.file, 'utf8')
    expect(flood).toContain('line 499')
    expect(flood).not.toContain('line 500\n')
    expect(flood).toContain('200 more lines were not kept')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

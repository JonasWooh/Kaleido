import { expect, test } from 'bun:test'
import { createContext, runInContext } from 'node:vm'
const { page, until } = require('./support/ui.cjs')
const { options } = require('./support/suites.cjs')

function renderer(element?: object) {
  if (element && !('getClientRects' in element)) Object.assign(element, { getClientRects: () => [{}] })
  const context = createContext({ document: { querySelector: () => element }, getComputedStyle: () => ({ visibility: 'visible' }), requestAnimationFrame: (fn: () => void) => queueMicrotask(fn), setTimeout, clearTimeout })
  runInContext('window=globalThis', context)
  return { context, contents: { executeJavaScript: async (code: string) => await runInContext(code, context) } }
}

test('a click waits for readiness and is performed exactly once', async () => {
  let clicks = 0, disabled = true
  const button = { matches: () => disabled, closest: () => null, click: () => { clicks++ } }
  const { contents } = renderer(button)
  const pending = page(contents).click('button')
  expect(clicks).toBe(0)
  disabled = false; await pending
  expect(clicks).toBe(1)
})

test('a failed action is not blindly repeated', async () => {
  let clicks = 0
  const { contents } = renderer({ matches: () => false, closest: () => null, click: () => { clicks++; throw Error('action failed') } })
  await expect(page(contents).click('button')).rejects.toThrow('Renderer evaluation failed')
  expect(clicks).toBe(1)
})

test('a control hidden by layout is not clicked before it is shown', async () => {
  let visible = false, clicks = 0
  const { contents } = renderer({ matches: () => false, closest: () => null, getClientRects: () => visible ? [{}] : [], click: () => { clicks++ } })
  const pending = page(contents).click('button'); expect(clicks).toBe(0)
  visible = true; await pending; expect(clicks).toBe(1)
})

test('only the transient compositor error gets bounded screenshot retries', async () => {
  const { contents } = renderer()
  let calls = 0
  const picture = { isEmpty: () => false }
  const ui = page({ ...contents, capturePage: async () => { if (++calls === 1) throw Error('UnknownVizError'); return picture } })
  expect(await ui.capture()).toBe(picture); expect(calls).toBe(2)
  calls = 0
  const failing = page({ ...contents, capturePage: async () => { calls++; throw Error('UnknownVizError') } })
  await expect(failing.capture()).rejects.toThrow('UnknownVizError'); expect(calls).toBe(5)
  calls = 0
  await expect(page({ ...contents, capturePage: async () => { calls++; throw Error('renderer gone') } }).capture()).rejects.toThrow('renderer gone')
  expect(calls).toBe(1)
  await expect(page({ ...contents, capturePage: async () => ({ isEmpty: () => true }) }).capture()).rejects.toThrow('empty image')
})

test('waiting fails at its deadline instead of turning an unavailable control into a pass', async () => {
  await expect(until(() => false, 'disabled control', 1)).rejects.toThrow('Timeout: disabled control')
})

test('UI clock advances long expiry timers and respects cancellation without changing animation timers', async () => {
  const { contents, context } = renderer()
  const ui = page(contents), clock = await require('./support/clock.cjs')(ui)
  await ui.evaluate('hits=[];setTimeout(()=>hits.push("confirmation"),2400);setTimeout(()=>hits.push("problem"),8000);const cancelled=setTimeout(()=>hits.push("cancelled"),1500);clearTimeout(cancelled)')
  await clock.advance(3000); expect([...context.hits]).toEqual(['confirmation'])
  await clock.advance(5000); expect([...context.hits]).toEqual(['confirmation', 'problem'])
  await clock.restore(); expect(await ui.evaluate('typeof window.__testClock')).toBe('undefined')
})

test('suite options reject typos, duplicate suites and accidental desktop checks', () => {
  expect(options(['--suite=chat,player', '--repeat=20'], 'integration')).toEqual({ suites: ['chat', 'player'], repeat: 20 })
  for (const args of [['--suite=desktop'], ['--suite=chat,chat'], ['--repeat=0'], ['--repeat=101'], ['--repeet=20']]) expect(() => options(args, 'integration')).toThrow()
})

test('a temporary profile still held by a stopped child is handed off instead of throwing over the real error', () => {
  const { removeNow } = require('./support/temp-dir.cjs')
  const { existsSync, mkdtempSync } = require('node:fs')
  const { tmpdir } = require('node:os')
  const { join } = require('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'kaleido-temp-dir-'))
  expect(removeNow(dir)).toBe(true)
  expect(existsSync(dir)).toBe(false)
  const later: string[] = [], tries: object[] = []
  const busy = (_: string, options: object) => { tries.push(options); throw Object.assign(Error('EBUSY: resource busy or locked'), { code: 'EBUSY' }) }
  expect(removeNow('held', { rm: busy, later: (path: string) => later.push(path) })).toBe(false)
  expect(later).toEqual(['held'])
  expect(tries[0]).toMatchObject({ recursive: true, force: true, maxRetries: 3, retryDelay: 250 })
})
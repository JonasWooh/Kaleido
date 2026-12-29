import { beforeAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createContext, runInContext } from 'node:vm'
const { page, until, trapErrors } = require('./support/ui.cjs')
const { options } = require('./support/suites.cjs')
const cover = require('./support/cover.cjs')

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

/** Runs page expressions on small pages in a hidden offscreen Electron window (tests/support/page-probe.cjs), one per case. */
function inPages(cases: { html: string; code: string; width?: number; height?: number; hover?: string }[]): any[] {
  const { removeNow } = require('./support/temp-dir.cjs')
  const dir = mkdtempSync(join(tmpdir(), 'kaleido-page-probe-'))
  try {
    writeFileSync(join(dir, 'cases.json'), JSON.stringify(cases))
    const run = spawnSync('node', [join(import.meta.dir, 'support/page-probe.cjs'), join(dir, 'cases.json'), join(dir, 'results.json')],
      { windowsHide: true, timeout: 100000, encoding: 'utf8' })
    if (!existsSync(join(dir, 'results.json'))) {
      const log = join(dir, 'results.json.log')
      throw Error(`the page probe did not finish (${run.status ?? run.signal}): ${run.error ?? run.stderr} ${existsSync(log) ? readFileSync(log, 'utf8') : ''}`)
    }
    return JSON.parse(readFileSync(join(dir, 'results.json'), 'utf8')).map((result: { ok: boolean; value?: unknown; error?: string }) => {
      if (!result.ok) throw Error(result.error)
      return result.value
    })
  } finally { removeNow(dir) }
}
const sheet = (body: string, style = '') => `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;font:14px sans-serif} button{width:80px;height:30px;margin:0;padding:0} ${style}</style></head><body>${body}</body></html>`
interface Finding { kind: string; control: string; controlBox: string; by: string; byBox: string; note: string }
const kinds = (result: { found: Finding[] }) => result.found.map(item => `${item.kind}: ${item.control} / ${item.by}`)

describe('the check for controls that cannot be pressed where they are drawn (tests/support/cover.cjs)', () => {
  const look = cover.code(), seeing = cover.code({ see: true })
  const cases: Record<string, { html: string; code?: string }> = {
    covered: { html: sheet('<button>A</button><div style="position:absolute;left:40px;top:0;width:100px;height:40px;background:#c00">over</div>') },
    clear: { html: sheet('<button>A</button><button style="position:absolute;left:100px;top:0">B</button>') },
    // A native modal: the page behind it is out of reach on purpose.
    modal: { html: sheet('<button>A</button><dialog id=d><button>in</button></dialog><script>document.getElementById("d").showModal()</script>') },
    // A drawer marked modal, and a notice over its corner (the star under a toast, 2026-12-19): the drawer's own button
    // is named, the page's button behind the drawer is not.
    drawer: { html: sheet(`<button>behind</button><div role=dialog aria-modal=true style="position:fixed;left:0;top:0;width:300px;height:200px;background:#eee">
      <button style="position:absolute;right:0;bottom:0">star</button></div><div role=status style="position:fixed;left:250px;top:180px;width:200px;height:40px;background:#333;color:#fff;z-index:5">notice</div>`) },
    popover: { html: sheet('<button>A</button><div popover id=p style="position:fixed;inset:0 auto auto 0;margin:0;width:100px;height:40px">menu</div><script>document.getElementById("p").showPopover()</script>') },
    // A note that lets presses through, drawn over a button: found only by `see`.
    note: { html: sheet('<button>A</button><div class=tip style="position:absolute;left:0;top:0;width:100px;height:40px;background:#c00">note</div>', '.tip{pointer-events:none}'), code: `[${look},${seeing}]` },
    // The same through an inherited value, as the lottery note under .lottery-badges.
    inherited: { html: sheet('<button>A</button><div class=badges style="position:absolute;left:0;top:0"><span style="display:block;width:100px;height:40px;background:#c00">note</span></div>', '.badges{pointer-events:none}'), code: seeing },
    // Which one is on top comes from the stacking order, not the hit test: under the button, or in a lower layer, a note
    // hides nothing.
    order: { html: sheet(`<div style="position:relative;height:60px"><button style="position:relative;z-index:2">A</button></div>
      <div style="position:relative;height:60px"><button>B</button></div><div style="position:relative;height:60px"><button style="position:relative;z-index:2">C</button></div>
      <div class=tip style="position:absolute;left:0;top:0;width:100px;height:40px;background:#c00;z-index:1">under A</div>
      <div class=tip style="position:absolute;left:0;top:60px;width:100px;height:40px;background:#c00;z-index:-1">behind B</div>
      <div class=tip style="position:absolute;left:0;top:120px;width:100px;height:40px;background:#c00;z-index:3">over C</div>`, '.tip{pointer-events:none}'), code: seeing },
    invisible: { html: sheet('<button>A</button><div style="position:absolute;left:0;top:0;width:100px;height:40px"></div>') },
    text: { html: sheet('<button>A</button><span style="position:absolute;left:10px;top:5px">words</span>') },
    cut: { html: sheet('<div class=row style="width:50px;overflow:hidden"><button>cut</button></div><div style="height:40px;overflow:auto;margin-top:20px"><div style="height:25px"></div><button>scrolled</button><div style="height:200px"></div></div>') },
    edge: { html: sheet('<button style="position:absolute;left:760px;top:0">edge</button>') },
    // Corners of a round button fall outside its curve, on what it sits in.
    round: { html: sheet('<div style="background:#eee;padding:10px"><button style="width:26px;height:26px;border-radius:50%;border:0;background:#888"></button></div>') },
    label: { html: sheet('<label style="position:relative;display:inline-block"><input type=checkbox style="width:20px;height:20px;margin:0"><span style="position:absolute;inset:0">x</span></label>') },
    nested: { html: sheet('<div style="position:relative;width:200px"><button style="width:200px;height:80px">card</button><button style="position:absolute;right:4px;top:4px;width:24px;height:24px">★</button></div>') },
    sticky: { html: sheet(`<div id=list style="height:100px;overflow:auto"><div style="position:sticky;top:0;height:30px;background:#eee;z-index:1">header</div>
      ${'<div style="height:40px"><button>row</button></div>'.repeat(6)}</div><script>document.getElementById('list').scrollTop=20</script>`) },
    moving: { html: sheet('<button>A</button><div style="position:absolute;left:0;top:0;width:100px;height:40px;background:#c00;animation:in 1.4s linear both">over</div>', '@keyframes in{from{translate:4px 0}to{translate:0 0}}') },
    wall: { html: sheet('<button>A</button><section style="position:fixed;inset:0;background:#111"><button>in the view</button></section>') },
    catcher: { html: sheet('<button>A</button><div style="position:fixed;inset:0"></div>') },
    ignored: { html: sheet('<button disabled>off</button><div inert><button>inert</button></div><button style="opacity:0">clear</button><button style="pointer-events:none">through</button><div style="position:absolute;left:0;top:0;width:400px;height:40px;background:#c00"></div>') },
    // Before an action only the element it presses is looked at, every time.
    target: { html: sheet('<button>A</button><button id=b style="position:absolute;left:0;top:100px">B</button><div style="position:absolute;left:0;top:0;width:100px;height:140px;background:#c00">over</div>'),
      code: `[${cover.code({}, "document.getElementById('b')")},${cover.code({}, "document.getElementById('b')")}]` },
    unchanged: { html: sheet('<button>A</button><div id=over style="position:absolute;left:0;top:0;width:100px;height:40px;background:#c00">over</div>'),
      code: `(async()=>{const first=${look},second=${look};document.getElementById('over').textContent='changed';await new Promise(r=>setTimeout(r));return [first,second,${look}]})()` },
  }
  const names = Object.keys(cases)
  let results: Record<string, any> = {}
  beforeAll(() => {
    const values = inPages(names.map(name => ({ html: cases[name].html, code: cases[name].code ?? look })))
    results = Object.fromEntries(names.map((name, index) => [name, values[index]]))
  }, 120000)

  test('a button under another element is named with both boxes', () => {
    expect(results.covered.found).toHaveLength(1)
    expect(results.covered.found[0]).toMatchObject({ kind: 'covered', control: 'button 「A」', controlBox: '[0,0 80×30]', by: 'div 「over」', byBox: '[40,0 100×40]', note: 'its fill is there' })
    expect(results.covered.controls).toBe(1)
    expect(kinds(results.clear)).toEqual([])
  })
  test('what lies under a modal or an open popover is left alone, what covers the modal itself is not', () => {
    expect(kinds(results.modal)).toEqual([])
    expect(kinds(results.popover)).toEqual([])
    expect(kinds(results.drawer)).toEqual(['covered: button 「star」 / div 「notice」'])
  })
  test('something drawn over a button that lets the press through is found by `see` alone', () => {
    const [plain, seen] = results.note
    expect(kinds(plain)).toEqual([])
    expect(kinds(seen)).toEqual(['hidden: button 「A」 / div.tip 「note」'])
    expect(kinds(results.inherited)).toEqual(['hidden: button 「A」 / div.badges span 「note」'])
    expect(kinds(results.order)).toEqual(['hidden: button 「C」 / div.tip 「over C」'])
  })
  test('an element that draws nothing but takes the press, and words laid over a button', () => {
    expect(kinds(results.invisible)).toEqual(['invisible: button 「A」 / div'])
    expect(results.text.found[0]).toMatchObject({ kind: 'covered', note: 'text is there' })
    // A transparent layer over the whole window is no view of its own: it takes every press.
    expect(kinds(results.catcher)).toEqual(['invisible: button 「A」 / div'])
  })
  test('a cut is named where the container cannot scroll, and at the window edge', () => {
    expect(kinds(results.cut)).toEqual(['cut: div.row button 「cut」 / div.row 「cut」'])
    expect(results.cut.found[0].note).toBe('30×0 px of it cut by a container that does not scroll')
    // The hidden window's width is the 800 px asked for, give or take a pixel of the frame.
    expect(results.edge.found[0]).toMatchObject({ kind: 'cut', by: '', control: 'button 「edge」' })
    expect(Number(results.edge.found[0].note.match(/^(\d+)×0 px of it cut by the window edge$/)?.[1])).toBeWithin(38, 43)
  })
  test('designs that only look like a cover pass: a round button, a label, a card’s own star, rows under a sticky header', () => {
    for (const name of ['round', 'label', 'nested', 'sticky']) expect(kinds(results[name]), name).toEqual([])
    expect(results.sticky.controls).toBeGreaterThan(1)
  })
  test('a box on its way in, a view that fills the window, and controls nobody can press are left alone', () => {
    expect(kinds(results.moving)).toEqual([])
    expect(kinds(results.wall)).toEqual([])
    expect(kinds(results.ignored)).toEqual([])
    expect(results.ignored.controls).toBe(0)
  })
  test('a look at a page that has not changed is not repeated, and one after a change is', () => {
    const [first, second, third] = results.unchanged
    expect(kinds(first)).toEqual(['covered: button 「A」 / div 「over」'])
    expect(second.parts).toEqual({ skipped: 1 })
    expect(kinds(third)).toEqual(['covered: button 「A」 / div 「changed」'])
    for (const look of results.target) expect(kinds(look)).toEqual(['covered: button 「B」 / div 「over」'])
  })
})

describe('the hover walk measures labels as they are seen (tests/support/hover.cjs)', () => {
  const hover = require('./support/hover.cjs')
  const tokens = (bg: string) => `:root{--bg:${bg};--surface-1:#ffffff;--surface-2:#f2f7e6;--surface-3:#ffffff;--control:rgb(56 84 20 / 6%);--control-hover:rgb(56 84 20 / 10%)} button{border:0}`
  const cases: Record<string, { html: string; code: string; hover?: string }> = {
    pills: { html: sheet('<button>进入直播间</button><button style="padding:0 6px">进入直播间</button><button style="background:transparent">链接</button>',
      tokens('#ffffff') + 'button{width:auto;border-radius:999px;background:transparent}button:hover{background:#eee}'), hover: 'button',
      code: `(()=>{${hover.measure('body', 'mark')};return ${hover.measure('body', 'read')}})()` },
    // Black words on a white button inside a box at half opacity are grey to the eye (until 2026-12-19: 21:1).
    faded: { html: sheet('<div style="opacity:.5"><button style="background:#fff;color:#000">AAA</button></div><button style="background:#fff;color:#000">BBB</button>', tokens('#ffffff')), code: hover.measure('body', 'mark') },
    // White words over a gradient that runs to white: the worst stop counts.
    gradient: { html: sheet('<div style="background-image:linear-gradient(#ffffff,#000000)"><button style="background:transparent;color:#fff">CCC</button></div>', tokens('#000000')), code: hover.measure('body', 'mark') },
    disabled: { html: sheet('<button disabled style="background:#fff;color:#e8e8e8">DDD</button>', tokens('#ffffff')), code: hover.measure('body', 'mark') },
    // Shown only with the pointer on its row: found, and the row tagged for :hover.
    revealed: { html: sheet('<div class=row><button class=go>进入</button></div>', `${tokens('#ffffff')} .row .go{opacity:0} .row:hover .go{opacity:1}`),
      code: `(()=>{const count=${hover.measure('body', 'hidden')};return [count,document.querySelector('.go').hasAttribute('data-hover-reveal-target'),document.querySelector('.row').hasAttribute('data-hover-reveal')]})()` },
  }
  const names = Object.keys(cases)
  let results: Record<string, any> = {}
  beforeAll(() => {
    const values = inPages(names.map(name => cases[name]))
    results = Object.fromEntries(names.map((name, index) => [name, values[index]]))
  }, 120000)

  test('a rounded hover fill needs room at both ends, a text-only hover does not', () => {
    const findings = results.pills.map((button: object) => hover.judge(button, button).problems)
    expect(findings[0]).toEqual([expect.stringContaining('rounded hover edge')])
    expect(findings.slice(1)).toEqual([[], []])
  })
  test('opacity on the way fades the label with its ground', () => {
    const [faded, solid] = results.faded
    expect(faded.ink).toBeWithin(3.8, 4.1)
    expect(solid.ink).toBeGreaterThan(20)
  })
  test('a gradient under the label counts at its worst stop, and a disabled control is measured', () => {
    expect(results.gradient[0].ink).toBeLessThan(1.1)
    expect(results.disabled[0]).toMatchObject({ disabled: true })
    expect(results.disabled[0].ink).toBeLessThan(2)
  })
  test('a plain control’s own fills are what “chosen” is told apart from, in a tinted scheme too', () => {
    // A white button on the page's white, against a plain control (6% of a dark green over it): 13 apart at most.
    const [, plain] = results.faded
    expect(plain.restDistance).toBeWithin(12, 15)
  })
  test('controls shown only with the pointer on what holds them are found', () => {
    expect(results.revealed).toEqual([1, true, true])
  })
  test('judgement: a disabled label under 1.5:1, a tint that turns into the scheme’s own grey, the 收听 exemption kept to the bar', () => {
    const control = { name: 'x', inkName: 'x', ink: 7, faint: false, disabled: false, shows: 1.2, chroma: 30, restDistance: 20, hoverDistance: 20, edge: 1, own: 1, look: 'a' }
    // Dimmed twice (a bar's own 35% under the app's 0.45) is caught, with what faded it; dimmed once (1.7–2.0:1) is not.
    expect(hover.judge({ ...control, disabled: true, ink: 1.4, inkWhy: 'button.icon-btn at opacity 0.45' }, control).problems).toEqual(['x: 「x」 is 1.4:1 while it cannot be pressed (button.icon-btn at opacity 0.45)'])
    expect(hover.judge({ ...control, disabled: true, ink: 1.7 }, control).problems).toEqual([])
    expect(hover.judge({ ...control, ink: 2.2, inkWhy: 'li.rank-row at opacity 0.34' }, control).problems).toEqual(['x: 「x」 is 2.2:1 at rest (li.rank-row at opacity 0.34)'])
    // Under the pointer it takes a plain control's pointer-over fill, whatever its chroma (18 in a green scheme, where
    // a fixed bar of 8 never saw it).
    expect(hover.judge(control, { ...control, chroma: 18, hoverDistance: 2, look: 'b' }).problems).toEqual(['x: its tint goes away on hover, so it stops looking chosen'])
    expect(hover.judge(control, { ...control, chroma: 18, hoverDistance: 9, look: 'b' }).problems).toEqual([])
    expect(hover.judge({ ...control, restDistance: 5 }, { ...control, hoverDistance: 2, look: 'b' }).problems).toEqual([])
    expect(hover.judge(control, control).quiet).toBe(true)
    expect(hover.FAINT_AT_REST.join()).toContain(".live-player-bar .listen-toggle.is-labeled[aria-pressed='true']")
  })
})

describe('what the check found is kept to the end of the scenario and fails it there', () => {
  const item = (by: string, more = {}) => ({ kind: 'covered', control: 'button.lottery-pill 「天选」 in room 456', controlBox: '[10,20 74×26]', by, byPath: 'div.toast', byBox: '[0,0 300×44]', x: 15, y: 25, note: 'its fill is there', ...more })
  test('one line per control and cover, with the first state and how often it was seen', () => {
    const contents = {}
    cover.record(contents, { ms: 2, controls: 3, found: [item('div.toast 「已保存」')] }, 'after waiting for A')
    cover.record(contents, { ms: 2, controls: 3, found: [item('div.toast 「已切换」')] }, 'before clicking B')
    cover.record(contents, null, 'a page with no document')
    const { list, scans, ms, controls } = cover.take(contents)
    expect([scans, ms, controls]).toEqual([2, 4, 6])
    expect(cover.format(list)).toEqual(['[covered] button.lottery-pill 「天选」 in room 456 [10,20 74×26] is under div.toast 「已保存」 [0,0 300×44] at (15,25): its fill is there; first after waiting for A, seen 2 times'])
    expect(cover.take(contents).list).toEqual([])
    expect(cover.format([{ ...item(''), kind: 'cut', by: '', byPath: '', byBox: '', note: '4×0 px of it cut by the window edge', state: 's', count: 1 }]))
      .toEqual(['[cut] button.lottery-pill 「天选」 in room 456 [10,20 74×26] is cut off by the window edge at (15,25): 4×0 px of it cut by the window edge; first s'])
  })
  test('a wait and an action record what the page found; the page’s check fails the scenario at its end', async () => {
    const was = process.env.KALEIDO_COVER
    process.env.KALEIDO_COVER = 'on'
    try {
      const listeners: Record<string, () => void> = {}
      const contents = { on: (name: string, fn: () => void) => { listeners[name] = fn }, executeJavaScript: async (code: string) => code.includes('"see":true') ? { cover: { ms: 1, controls: 1, found: [item('div.toast 「x」')] } } : null }
      const check = trapErrors(contents)
      await page(contents).wait('document.body')
      expect(() => check()).toThrow(/cannot press where they are drawn.*\n.*button\.lottery-pill 「天选」.*first after waiting for document\.body/)
      // Taken once: the next scenario's page starts clean.
      expect(() => check()).not.toThrow()
      process.env.KALEIDO_COVER = 'report'
      await page(contents).click('button')
      const logged: string[] = [], log = console.log
      console.log = (line: string) => { logged.push(line) }
      try { expect(() => check()).not.toThrow() } finally { console.log = log }
      expect(logged.some(line => line.startsWith('cover report:') && line.includes('first before clicking button'))).toBe(true)
    } finally { if (was === undefined) delete process.env.KALEIDO_COVER; else process.env.KALEIDO_COVER = was }
  })
})

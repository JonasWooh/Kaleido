// Compare sizes in one production-mode test build, alternating order to reduce host-load drift.
const { spawnSync } = require('node:child_process')
const { dirname, join, resolve } = require('node:path')
const root = resolve(__dirname, '../..')
const built = join(root, 'test-results/integration')
const output = join(root, 'test-results/live-window')

if (!process.versions.electron) {
  const services = ['settings', 'preferences-files', 'risk-planner', 'risk-worker', 'auto-send', 'ledger', 'ledger-db',
    'bili/revenue', 'bili/revenue-api', 'sc-reservations', 'overlay', 'overlay-window', 'layered-window', 'startup']
  const commands = [
    ['bun', ['tests/build-integration.ts', 'src/preload/index.ts', ...services.map(name => `src/main/${name}.ts`)]],
    [process.env.KALEIDO_TEST_ELECTRON || require('electron'), ['--mute-audio', __filename]],
  ]
  for (const [command, args] of commands) {
    const result = spawnSync(command, args, { cwd: root, stdio: 'inherit' })
    if (result.error) throw result.error
    if (result.status !== 0) process.exit(result.status ?? 1)
  }
  return
}

const assert = require('node:assert/strict')
const { app, session } = require('electron')
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { setTimeout: delay } = require('node:timers/promises')
const tempRoot = resolve(tmpdir())
const profile = require('../support/temp-dir.cjs').removeAfterExit(mkdtempSync(join(tempRoot, 'kaleido-live-window-')))
assert.equal(dirname(profile), tempRoot)
const rooms = [456, 457, 458]
const trials = [1000, 500, 300, 300, 500, 1000]
const batchCount = 24, batchInterval = 100, rowsPerRoom = 8
const slot = id => `.room-slot[data-room-id="${id}"]`
const rowSelector = id => `${slot(id)} .event-list [data-event-id]`
const eventId = (id, index) => `ab-${id}-${index}`
const round = n => Math.round(n * 10) / 10
const percentile = (values, p) => [...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1]
const since = (before, after, key) => round((after[key] - before[key]) * 1000)

app.setPath('userData', profile)
app.setPath('sessionData', profile)
app.disableHardwareAcceleration()
app.on('window-all-closed', () => {})
const deadline = setTimeout(() => { console.error('Live window comparison timed out'); app.exit(1) }, 180_000)

async function trial(fixture, limit) {
  const { ui, win, join, send } = fixture
  win.setSize(1280, 820)
  await ui.evaluate(`Object.defineProperty(document, 'hidden', { value: false }); void 0`)
  for (const id of rooms) await join(id)
  await ui.settled()
  const cdp = win.webContents.debugger
  cdp.attach()
  await cdp.sendCommand('Performance.enable')
  const metrics = async () => Object.fromEntries((await cdp.sendCommand('Performance.getMetrics')).metrics.map(({ name, value }) => [name, value]))
  const batch = (ids, first, count) => send('room:events', ids.map(roomId => ({
    roomId, events: Array.from({ length: count }, (_, offset) => {
      const index = first + offset
      return { roomId, id: eventId(roomId, index), ts: 1_790_000_000_000 + index * 70, kind: 'danmaku', uid: 19 + index % 35, uname: '观众',
        text: `弹幕 ${index}` + (index % 5 === 0 ? ' · 更长的内容用来覆盖变高消息行和自动换行' : ''), guardLevel: 0, isAdmin: false }
    }),
  })))
  const waitFor = (ids, last) => ui.evaluate(`new Promise((resolve,reject)=>{
    const ready=()=>${JSON.stringify(ids.map(id => eventId(id, last)))}.every(id=>document.querySelector('[data-event-id="'+id+'"]'))
    const observer=new MutationObserver(()=>{if(ready()) finish()})
    const timeout=setTimeout(()=>{observer.disconnect();reject(Error('missing rows after batch'))},8000)
    const finish=()=>{clearTimeout(timeout);observer.disconnect();resolve(true)}
    if(ready()) finish()
    else observer.observe(document.querySelector('.rooms'),{childList:true,subtree:true})
  })`)
  const counts = () => ui.evaluate(`[${rooms.map(id => `document.querySelectorAll(${JSON.stringify(rowSelector(id))}).length`).join(',')}]`)

  batch(rooms, 0, 1100)
  await waitFor(rooms, 1099)
  await ui.wait(`${rooms.map(id => `document.querySelectorAll(${JSON.stringify(rowSelector(id))}).length===${limit}`).join('&&')}`)
  await ui.settled()
  await cdp.sendCommand('HeapProfiler.collectGarbage')
  const before = await metrics()
  const arrivals = []
  for (let step = 0; step < batchCount; step++) {
    const started = performance.now(), first = 1100 + step * rowsPerRoom
    batch(rooms, first, rowsPerRoom)
    await waitFor(rooms, first + rowsPerRoom - 1)
    const elapsed = performance.now() - started
    arrivals.push(elapsed)
    await delay(Math.max(0, batchInterval - elapsed))
  }
  const after = await metrics()
  assert.deepEqual(await counts(), rooms.map(() => limit))
  await ui.click(`${slot(rooms[0])} .focus-toggle`)
  await ui.wait('document.querySelector(".app.is-focus .focus-exit")')
  await ui.settled()
  const asleep = rooms.slice(1), last = 2291
  batch(asleep, last - 999, 1000)
  await ui.frames()
  assert.equal(await ui.evaluate(`!!document.querySelector('[data-event-id="${eventId(asleep[0], last)}"]')`), false)
  const wakeBefore = await metrics()
  const wakeMs = await ui.evaluate(`new Promise((resolve,reject)=>{
    const lists=${JSON.stringify(asleep.map(rowSelector))}
    const ids=${JSON.stringify(asleep.map(id => eventId(id, last)))}
    const observer=new MutationObserver(()=>{
      if (!document.querySelector('.app.is-focus') && lists.every((selector,i)=>{
        const rows=document.querySelectorAll(selector);return rows.length===${limit} && rows[rows.length-1].dataset.eventId===ids[i]
      })) { clearTimeout(timeout);observer.disconnect();resolve(performance.now()-start) }
    })
    const timeout=setTimeout(()=>{observer.disconnect();reject(Error('columns did not catch up'))},8000)
    observer.observe(document.querySelector('.app'),{attributes:true,childList:true,subtree:true})
    const start=performance.now();document.querySelector('.focus-exit').click()
  })`)
  await ui.frames()
  const wakeAfter = await metrics()
  const atBottom = await ui.evaluate(`[...document.querySelectorAll('.room-slot .event-list')].every(el=>el.scrollHeight-el.clientHeight-el.scrollTop<2)`)
  assert(atBottom, 'columns keep following after leaving focus')
  fixture.assertClean()
  return { limit, rows: await counts(), nodes: before.Nodes, heapMiB: round(before.JSHeapUsedSize / 2 ** 20),
    flowScriptMs: since(before, after, 'ScriptDuration'), flowLayoutMs: since(before, after, 'LayoutDuration'),
    flowStyleMs: since(before, after, 'RecalcStyleDuration'), batchP50Ms: round(percentile(arrivals, 0.5)),
    batchP95Ms: round(percentile(arrivals, 0.95)), wakeMs: round(wakeMs), wakeTaskMs: since(wakeBefore, wakeAfter, 'TaskDuration') }
}

app.whenReady().then(async () => {
  let server
  try {
    server = await require('./renderer-server.cjs')(root, { liveWindowAb: true })
    const base = server.resolvedUrls.local[0]
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (request, done) => done({ cancel: !request.url.startsWith(base) }))
    const samples = []
    for (const [index, limit] of trials.entries()) {
      const dir = join(profile, String(index)); mkdirSync(dir)
      await session.defaultSession.clearStorageData({ storages: ['localstorage'] })
      const fixture = await require('../support/app.cjs')({ dir, built, url: `${base}?liveRows=${limit}` })
      try {
        const sample = await trial(fixture, limit)
        samples.push(sample)
        console.log(JSON.stringify(sample))
      } finally { await fixture.dispose() }
    }
    const file = join(output, 'report.json')
    writeFileSync(file, JSON.stringify({ rooms, trials, batchCount, batchInterval, rowsPerRoom, samples }, null, 2))
    console.log(`Report: ${file}`)
  } finally {
    clearTimeout(deadline)
    await server?.close()
    try { rmSync(profile, { recursive: true, force: true }) } catch { /* Chromium may still hold temporary files on Windows. */ }
  }
}).then(() => app.exit(0), error => { console.error(error); app.exit(1) })

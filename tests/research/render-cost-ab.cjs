// Real production React in hidden Electron windows. All messages, payments and history use local fixtures.
const { execFileSync, spawnSync } = require('node:child_process')
const { dirname, join, resolve } = require('node:path')
const root = resolve(__dirname, '../..')
const built = join(root, 'test-results/integration')
const output = join(root, 'test-results/performance-followup')
const baseline = '91cfc9e'

if (!process.versions.electron) {
  const services = ['settings', 'preferences-files', 'risk-planner', 'risk-worker', 'auto-send', 'ledger', 'ledger-db',
    'bili/revenue', 'bili/revenue-api', 'sc-reservations', 'overlay', 'overlay-window', 'layered-window', 'startup']
  for (const [command, args] of [
    ['bun', ['tests/build-integration.ts', 'src/preload/index.ts', ...services.map(name => `src/main/${name}.ts`)]],
    [process.env.KALEIDO_TEST_ELECTRON || require('electron'), ['--mute-audio', __filename]],
  ]) {
    const result = spawnSync(command, args, { cwd: root, stdio: 'inherit' })
    if (result.error) throw result.error
    if (result.status !== 0) process.exit(result.status ?? 1)
  }
  return
}

const assert = require('node:assert/strict')
const { app, ipcMain, session } = require('electron')
const { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { setTimeout: delay } = require('node:timers/promises')
const tempRoot = resolve(tmpdir())
const profile = require('../support/temp-dir.cjs').removeAfterExit(mkdtempSync(join(tempRoot, 'kaleido-render-cost-')))
assert.equal(dirname(profile), tempRoot)
app.setPath('userData', profile); app.setPath('sessionData', profile)
app.disableHardwareAcceleration()
app.on('window-all-closed', () => {})
const deadline = setTimeout(() => { console.error('Render comparison timed out'); app.exit(1) }, 180_000)
const now = Date.now()
const said = (roomId, i) => ({ roomId, id: `m-${roomId}-${i}`, kind: 'danmaku', uid: 3 + i % 31, uname: '测试观众',
  ts: now + i * 100, text: `消息 ${i}，用于测量多栏消息的首次挂载成本。`, guardLevel: 0, isAdmin: false })
const sc = (i, active) => ({ ...said(456, i), kind: 'superchat', ts: now - (active ? 0 : 180_000) + i, seconds: 120, price: 30 })

const cases = {
  async composer({ join, send, ui }, sample) {
    const rooms = [456, 457, 458]
    for (const id of rooms) await join(id)
    const batch = (first, count) => send('room:events', rooms.map(roomId => ({
      roomId, events: Array.from({ length: count }, (_, i) => said(roomId, first + i)),
    })))
    batch(0, 500)
    await ui.wait('document.querySelectorAll(".event-list [data-event-id]").length === 1500')
    await ui.settled()
    await ui.evaluate('window.__composerRenders=0;void 0')
    const measured = await sample(async () => {
      for (let i = 0; i < 24; i++) {
        batch(500 + i * 8, 8)
        await delay(100)
      }
      await ui.wait('document.querySelector("[data-event-id=m-458-691]")')
    })
    return { ...measured, composerRenders: await ui.evaluate('window.__composerRenders') }
  },
  async countdown({ join, send, ui }, sample) {
    await join()
    send('room:events', [{ roomId: 456, events: [...Array.from({ length: 499 }, (_, i) => sc(i, false)), sc(499, true)] }])
    await ui.click('.sc-history-toggle')
    await ui.wait('document.querySelectorAll(".sc-history-list > [data-event-id]").length === 499')
    await ui.click('.sc-chip')
    await ui.wait('document.querySelector(".sc-remaining")')
    await ui.settled('.sc-detail, .sc-history-panel')
    const remaining = await ui.evaluate('document.querySelector(".sc-remaining").textContent')
    const measured = await sample(() => delay(3100))
    assert.notEqual(await ui.evaluate('document.querySelector(".sc-remaining").textContent'), remaining)
    return measured
  },
  async search({ data, ui }, sample) {
    data.archivedRooms = [{ roomId: 456, name: '记录房间', count: 500, contentBytes: 0, lastTs: now }]
    ipcMain.removeHandler('history:search')
    ipcMain.handle('history:search', () => ({ ok: true, data: { hits: Array.from({ length: 500 }, (_, i) => ({
      seq: i + 1, roomId: 456, roomName: '记录房间', event: said(456, i),
    })), hasMore: false, before: 1, indexing: false } }))
    await ui.click('.tools-trigger')
    await ui.click('.pop-menu:popover-open [aria-label=打开本地记录工具]')
    await ui.fill('[aria-label=搜索内容]', '消息', 'HTMLInputElement')
    await ui.evaluate('document.querySelector(".history-search").requestSubmit()')
    await ui.wait('document.querySelectorAll(".history-hit").length === 500')
    await ui.settled('.history-hits')
    return sample(async () => {
      for (let i = 1; i <= 4; i++) {
        const selector = `.history-hits > li:nth-child(${i}) .history-hit`
        await ui.click(selector)
        await ui.wait('document.querySelector(".history-context")')
        await ui.click(selector)
        await ui.wait('!document.querySelector(".history-context")')
        await ui.frames()
      }
    })
  },
  async directory({ ui }, sample) {
    const rooms = Array.from({ length: 500 }, (_, i) => ({ roomId: 456 + i, uid: 1000 + i, name: `测试直播主播 ${i}`,
      title: `直播内容 ${i}`, area: '测试', liveStatus: i % 2 }))
    const favorites = rooms.slice(0, 100).map(({ roomId, name }) => ({ roomId, name }))
    await ui.evaluate(`localStorage.setItem('favoriteRooms.v1', ${JSON.stringify(JSON.stringify(favorites))}); window.dispatchEvent(new Event('favorite-rooms-changed'))`)
    let refresh = false
    ipcMain.removeHandler('community:room')
    ipcMain.handle('community:room', async (_event, value) => {
      const roomId = Number(value)
      await delay(5 + roomId % 7)
      const room = rooms[roomId - 456]
      return { ok: true, data: { ...room, anchorName: room.name, title: refresh ? '刷新后 · ' + room.title : room.title } }
    })
    // The favorites page reads states twenty rooms at a time, as the 开播提醒 does (community.md).
    ipcMain.removeHandler('community:room-states')
    ipcMain.handle('community:room-states', async (_event, ids) => {
      await delay(5 + ids.length % 7)
      const fetchedAt = Date.now()
      return { ok: true, data: { rooms: ids.map(roomId => {
        const room = rooms[roomId - 456]
        return { roomId, anchorName: room.name, title: refresh ? '刷新后 · ' + room.title : room.title, liveStatus: room.liveStatus, fetchedAt }
      }), failed: [] } }
    })
    await ui.click('.follow-trigger')
    const loaded = 'document.querySelectorAll(".following-card[data-live-status]").length === 100 && !document.querySelector(".directory-modes [aria-label=刷新直播列表]").disabled'
    await ui.wait(loaded)
    await ui.settled('.community-panel')
    return sample(async () => {
      refresh = true
      await ui.click('[aria-label=刷新直播列表]')
      await ui.wait(`${loaded} && [...document.querySelectorAll(".following-card")].every(card => card.textContent.includes("刷新后"))`)
      await ui.frames()
    })
  },
  async playerStyles({ ui, url, win }) {
    await win.loadURL(`${url}?probe=player#player`)
    await ui.wait('document.documentElement.classList.contains("player-page") && [...document.styleSheets].some(sheet => sheet.href)')
    await ui.frames()
    return ui.evaluate(`({ cssBytes: performance.getEntriesByType('resource')
      .filter(entry => new URL(entry.name).pathname.endsWith('.css'))
      .reduce((total, entry) => total + entry.decodedBodySize, 0) })`)
  },
}

app.whenReady().then(async () => {
  const createServer = require('./renderer-server.cjs')
  const paths = ['ChatItem.tsx', 'SuperChatBoard.tsx', 'HistoryToolsPanel.tsx', 'LiveDirectory.tsx',
    'mount.tsx', 'App.tsx', 'OverlayApp.tsx', 'PopoutApp.tsx', 'PlayerHostApp.tsx', 'RoomColumn.tsx', 'RoomComposer.tsx']
    .map(file => 'src/renderer/src/' + file)
  const sources = paths.map(file => [file, execFileSync('git', ['show', `${baseline}:${file}`], { cwd: root, encoding: 'utf8' })])
  const composer = 'src/renderer/src/RoomComposer.tsx'
  const instrument = source => source.replace('  const key =', '  window.__composerRenders = (window.__composerRenders ?? 0) + 1\n  const key =')
  const oldComposer = sources.find(([file]) => file === composer)
  oldComposer[1] = instrument(oldComposer[1])
  const servers = []
  try {
    servers.push(await createServer(root, { outputDir: join(output, 'renderer-before'), sources }))
    servers.push(await createServer(root, { outputDir: join(output, 'renderer-after'), sources: [[composer, instrument(readFileSync(join(root, composer), 'utf8'))]] }))
    const urls = servers.map(server => server.resolvedUrls.local[0])
    const samples = []
    for (const [name, run] of Object.entries(cases)) {
      for (const [iteration, variant] of [0, 1, 1, 0].entries()) {
        const dir = join(profile, `${name}-${iteration}`)
        mkdirSync(dir)
        await session.defaultSession.clearStorageData({ storages: ['localstorage'] })
        const url = urls[variant]
        session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (request, done) => done({ cancel: !request.url.startsWith(url) }))
        const fixture = await require('../support/app.cjs')({ dir, built, url })
        try {
          fixture.win.setSize(1280, 820)
          await fixture.ui.evaluate("Object.defineProperty(document,'hidden',{value:false});void 0")
          const cdp = fixture.win.webContents.debugger
          cdp.attach()
          await cdp.sendCommand('Performance.enable')
          const metrics = async () => Object.fromEntries((await cdp.sendCommand('Performance.getMetrics')).metrics.map(metric => [metric.name, metric.value]))
          const durations = await run(fixture, async work => {
            const before = await metrics()
            await work()
            const after = await metrics()
            const ms = name => +((after[name] - before[name]) * 1000).toFixed(1)
            return { scriptMs: ms('ScriptDuration'), styleMs: ms('RecalcStyleDuration'), taskMs: ms('TaskDuration') }
          })
          fixture.assertClean()
          const sample = { name, variant: variant ? 'after' : 'before', ...durations }
          samples.push(sample); console.log(JSON.stringify(sample))
        } finally { await fixture.dispose() }
      }
    }
    const file = join(output, 'render-cost.json')
    writeFileSync(file, JSON.stringify({ baseline, samples }, null, 2))
    console.log(`Report: ${file}`)
  } finally {
    clearTimeout(deadline)
    for (const server of servers) await server.close()
    try { rmSync(profile, { recursive: true, force: true }) } catch { /* Chromium may still hold temporary files. */ }
  }
}).then(() => app.exit(0), error => { console.error(error); app.exit(1) })

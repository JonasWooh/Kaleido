// On-demand stress run. Not part of `bun run test` or `test:all`; nothing here asserts, it observes and flags.
//
//   bun tests/research/stress.cjs                      about 21 minutes: 15 s burst, 5 min sustained, 15 min soak
//   bun tests/research/stress.cjs --quick              about 1.5 minutes, to see that the script itself works
//   bun tests/research/stress.cjs --rooms=8 --rate=150 --sustain=600 --soak=3600
//   bun tests/research/stress.cjs --plain              default display preferences, to tell their cost apart
//   bun tests/research/stress.cjs --dev                development React from the dev server instead of a production build
//
// Rates are messages per second and room. Results go to test-results/stress/<time>/report.json (not committed).
// The renderer is built in production mode into test-results/stress/renderer: a test build, not an application package.
//
// What is real: the React UI, preload, the buffered archive with its SQLite worker, the overlay
// window and its forwarding, the session rank. What is not: Bilibili (local fixtures), the WebSocket and packet parsing
// (events enter where RoomManager would hand them over), video decoding, GPU compositing (hidden offscreen window).
// It uses a throwaway profile and never reads a real account, sends or pays.
const { spawnSync } = require('node:child_process')
const path = require('node:path')
const root = path.resolve(__dirname, '../..')
const args = Object.fromEntries(process.argv.slice(2).filter(arg => arg.startsWith('--')).map(arg => { const [key, value = 'true'] = arg.slice(2).split('='); return [key, value] }))
const quick = args.quick === 'true'
const number = (key, normal, short = normal) => Number.isFinite(Number(args[key])) && args[key] !== undefined ? Number(args[key]) : quick ? short : normal
const options = {
  rooms: number('rooms', 5), seed: number('seed', 20261120), saveSeconds: number('save', 30, 5),
  burstSeconds: number('burst', 15, 5), burstRate: number('burst-rate', 500),
  sustainSeconds: number('sustain', 300, 30), rate: number('rate', 80),
  soakSeconds: number('soak', 900, 30), soakRate: number('soak-rate', 20),
  // Super chats per room and second, whatever the message rate: each stays pinned for one to five minutes.
  superChatRate: number('sc-rate', 0.1), burstSuperChatRate: number('burst-sc-rate', 0.4),
  // --plain keeps the default display preferences (no merging, entry hints, block or highlight rules).
  plain: args.plain === 'true',
  // --dev serves the UI from the Vite dev server (development React, two to three times slower) instead of a
  // production-mode test build of the renderer.
  dev: args.dev === 'true',
  // --gpu leaves hardware acceleration on. The window is still hidden and offscreen, so this is closer to, but not the
  // same as, a visible window on a real desktop.
  gpu: args.gpu === 'true',
}

if (!process.versions.electron) {
  const modules = ['archive', 'archive-client', 'archive-worker', 'buffered-archive', 'settings', 'bili/cookies', 'ledger', 'ledger-db', 'risk-planner', 'risk-worker',
    'auto-send', 'sc-reservations', 'preferences-files', 'bili/revenue', 'bili/revenue-api', 'overlay', 'overlay-window', 'layered-window', 'startup', 'session-rank']
  for (const [command, list] of [['bun', ['tests/build-integration.ts', 'src/preload/index.ts', ...modules.map(name => `src/main/${name}.ts`)]],
    [process.env.LAPCHAT_TEST_ELECTRON || require('electron'), ['--mute-audio', __filename, ...process.argv.slice(2)]]]) {
    const result = spawnSync(command, list, { cwd: root, stdio: 'inherit' })
    if (result.error) throw result.error
    if (result.status !== 0) process.exit(result.status ?? 1)
  }
  return
}

const { app, BaseWindow, BrowserWindow, ipcMain, protocol, session } = require('electron')
const { join } = require('node:path')
const { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { setTimeout: delay } = require('node:timers/promises')
const built = join(root, 'test-results/integration'), load = name => require(join(built, `main/${name}.js`))
const { devServer, until } = require(join(root, 'tests/support/ui.cjs'))
const dir = mkdtempSync(join(tmpdir(), 'lapchat-stress-'))
app.setPath('userData', dir); app.setPath('sessionData', dir)
if (!options.gpu) app.disableHardwareAcceleration()
app.commandLine.appendSwitch('mute-audio'); app.on('window-all-closed', () => {})
process.env.NODE_ENV = 'development'
protocol.registerSchemesAsPrivileged([{ scheme: 'laplace-stream', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }])
for (const Window of [BaseWindow, BrowserWindow]) for (const name of ['show', 'showInactive', 'focus', 'minimize', 'restore', 'setFullScreen']) Window.prototype[name] = () => {}

// ---- Deterministic mixed traffic -------------------------------------------------------------------------------
let seed = options.seed >>> 0
const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32
const pick = list => list[Math.floor(rand() * list.length)]
const PHRASES = ['草', '哈哈哈哈哈哈', '？？？', '好听', '来了来了', '晚上好', '主播今天状态真好', '这也太强了吧', '前方高能预警', 'awsl', 'hello from the other side',
  '这是一条比较长的弹幕，用来让消息换行，看看一栏里同时出现很多行高度不一样的内容时排版是否稳定', '8888888888', '高亮 这条带有高亮关键词', '屏蔽词 这条应当被过滤掉',
  '😀🎉🔥', '[笑]今天也要开心[笑]', '第一次来，关注了', '歌单求一份', '上舰了上舰了', 'www', '啊这', '666', '泪目', '我超，这也行']
const REPEATED = ['666', '哈哈哈哈哈哈', '草', '？？？']
const GIFTS = [['辣条', 'silver', 100], ['小花花', 'gold', 100], ['牛哇牛哇', 'gold', 100], ['干杯', 'gold', 6600], ['告白气球', 'gold', 2000]]
const image = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="60" height="60"><rect width="60" height="60" fill="pink"/></svg>').toString('base64')
const medal = () => ({ name: pick(['压测', '粉丝', '单推']), level: 1 + Math.floor(rand() * 40), lighted: rand() > 0.2, guardLevel: pick([0, 0, 0, 3, 2]),
  colors: { start: '#5c968e', end: '#5c968e', border: '#5c968e', level: '#5c968e', text: '#ffffff' } })
const rooms = Array.from({ length: options.rooms }, (_, i) => ({ id: 456 + i, seq: 0, owed: 0, open: false, sent: 0, listed: 0, kinds: {}, inject: [], superChats: [] }))
const roomOf = id => rooms.find(room => room.id === id)

function nextEvent(room, force) {
  const roomId = room.id, id = `s${roomId}-${++room.seq}`, ts = Date.now(), uid = 1000 + Math.floor(rand() * 3000), uname = `观众${uid}`
  const said = (text, extra) => ({ kind: 'danmaku', roomId, id, ts, uid, uname, text, guardLevel: 0, isAdmin: false, ...extra })
  if (force === 'superchat') { room.superChats.push(id); const seconds = pick([60, 120, 300]); return { kind: 'superchat', roomId, id, ts, uid, uname, text: pick(PHRASES), price: pick([30, 50, 100, 500, 1000]), seconds, endsAt: ts + seconds * 1000 } }
  if (force) return said(force)
  const r = rand()
  if (r < 0.0005 && room.superChats.length) return { kind: 'superchat-delete', roomId, id, ts, ids: [room.superChats.splice(Math.floor(rand() * room.superChats.length), 1)[0]] }
  if (r < 0.006) return { kind: 'guard', roomId, id, ts, uid, uname, guardLevel: pick([3, 3, 3, 2, 1]), num: 1, unit: '月', price: 198000 }
  if (r < 0.008) return { kind: 'system', roomId, id, ts, text: '系统提示：直播间公告更新' }
  if (r < 0.08) {
    const [giftName, coinType, unit] = pick(GIFTS), num = pick([1, 1, 1, 5, 10, 99])
    return { kind: 'gift', roomId, id, ts, uid, uname, action: '投喂', giftName, giftId: unit, comboId: rand() < 0.6 ? `combo-${roomId}-${uid}-${giftName}` : undefined,
      num, coinType, totalCoin: unit * num, paidGold: coinType === 'gold' ? unit * num : 0, tid: id, medal: rand() < 0.3 ? medal() : undefined }
  }
  if (r < 0.11) return said('', { emoteUrl: image, emoteId: 'room-sticker' })
  if (r < 0.2) return said(pick(REPEATED))
  return said(pick(PHRASES), { medal: rand() < 0.35 ? medal() : undefined, guardLevel: rand() < 0.05 ? 3 : 0, isAdmin: rand() < 0.01, wealthLevel: rand() < 0.2 ? 1 + Math.floor(rand() * 30) : 0,
    emots: rand() < 0.05 ? { '[笑]': { url: image, width: 20, height: 20 } } : undefined })
}
const listedInColumn = event => event.kind !== 'gift' && event.kind !== 'superchat-delete' && !(event.kind === 'danmaku' && event.text.includes('屏蔽词'))
const count = (room, event) => { room.sent++; room.kinds[event.kind] = (room.kinds[event.kind] || 0) + 1; if (listedInColumn(event)) room.listed++ }

// ---- Run -------------------------------------------------------------------------------------------------------
const stamp = new Date().toISOString().replace(/[:.]/g, '-'), output = join(root, 'test-results/stress', stamp)
const report = { options, startedAt: new Date().toISOString(), note: `${options.dev ? 'development' : 'production'} React build, ${options.gpu ? 'hardware acceleration on' : 'software rendering'}, hidden offscreen window: frame times and "busy" are not those of a visible window on a real desktop`,
  phases: [], samples: [], gcSamples: [], profiles: [], actions: [], probes: [], invariants: [], console: {}, problems: [], findings: [] }
const problem = (kind, detail) => { report.problems.push({ at: Math.round(performance.now() - started), phase, kind, detail: String(detail).slice(0, 600) }); console.log(`  ! ${kind}: ${String(detail).split('\n')[0].slice(0, 200)}`) }
const percentile = (values, p) => { const sorted = values.slice().sort((a, b) => a - b); return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] : null }
const summary = values => ({ n: values.length, p50: percentile(values, 0.5), p95: percentile(values, 0.95), max: values.length ? Math.max(...values) : null })
let started = performance.now(), phase = 'setup'
/** A renderer that has stopped answering must not stop the run: the phases go on, and the silence is the finding. */
const within = (promise, ms, label) => Promise.race([promise, delay(ms, undefined, { ref: false }).then(() => { throw Error(`no answer within ${ms / 1000} s: ${label}`) })])
async function rendererServer() {
  if (options.dev) return devServer(root)
  const { build, preview } = await import('vite'), { default: react } = await import('@vitejs/plugin-react')
  const config = { configFile: false, root: join(root, 'src/renderer'), logLevel: 'warn', plugins: [react()],
    resolve: { alias: { '@shared': join(root, 'src/shared'), '@icons': join(root, 'src/renderer/src/icons.ts') } },
    build: { outDir: join(root, 'test-results/stress/renderer'), emptyOutDir: true, minify: true }, preview: { host: '127.0.0.1', port: 0 } }
  // Decided at build time; the services loaded below still run as they do in the other checks.
  process.env.NODE_ENV = 'production'
  try { await build(config) } finally { process.env.NODE_ENV = 'development' }
  return preview(config)
}

app.whenReady().then(async () => {
  let server, f, archive, code = 0
  const guard = setTimeout(() => { console.error('stress run exceeded its time limit'); app.exit(2) }, (options.burstSeconds + options.sustainSeconds + options.soakSeconds + 420) * 1000)
  try {
    server = await rendererServer(); const url = server.resolvedUrls.local[0]
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (request, done) => done({ cancel: !request.url.startsWith(url) }))
    mkdirSync(join(dir, 'app'))
    f = await require(join(root, 'tests/support/app.cjs'))({ dir: join(dir, 'app'), built, url })
    const { ui, win } = f, cdp = (method, params) => win.webContents.debugger.sendCommand(method, params)
    try { win.webContents.debugger.attach('1.3') } catch { /* already attached */ }
    await cdp('Performance.enable')
    const note = (contents, name) => {
      contents.on('console-message', event => { if (event.level === 'error' || event.level === 'warning') { const key = `${name} ${event.level}: ${event.message.slice(0, 160)}`; report.console[key] = (report.console[key] || 0) + 1 } })
      contents.on('render-process-gone', (_event, details) => problem('renderer exited', `${name}: ${details.reason}`))
      contents.on('unresponsive', () => problem('renderer unresponsive', name))
    }
    note(win.webContents, 'main-window')

    // The services RoomManager's callbacks feed in the real main process.
    const archiveFile = join(dir, 'history.sqlite')
    archive = new (load('buffered-archive').BufferedArchive)(new (load('archive-client').ArchiveClient)(archiveFile, join(built, 'main/archive-worker.js')), error => problem('archive error', error?.stack || error))
    archive.configure(options.saveSeconds)
    const sessionRank = new (load('session-rank').SessionRankService)()
    const handle = (channel, fn) => { ipcMain.removeHandler(channel); ipcMain.handle(channel, async (_event, ...list) => { try { return { ok: true, data: await fn(...list) } } catch (error) { return { ok: false, error: error.message } } }) }
    handle('room:join', async input => {
      const id = Number(input); f.data.rooms.add(id); sessionRank.open(id, 1); await archive.remember(id, `主播${id}`)
      return { ...f.room, roomId: id, anchorName: `主播${id}`, title: `压力测试 ${id}`, liveStatus: 1, historyBefore: await archive.boundary(id) }
    })
    handle('room:leave', id => { f.data.rooms.delete(id); f.scheduler.leave(id); f.overlay.roomClosed(id); sessionRank.leave(id) })
    handle('session-rank:get', id => sessionRank.state(id))
    f.data.historyRead = (roomId, query) => archive.page(roomId, query)
    const deliver = batches => {
      for (const batch of batches) for (const event of batch.events) { count(roomOf(batch.roomId), event); sessionRank.observe(event) }
      archive.enqueue(batches); f.send('room:events', batches); f.overlay.forward(batches)
    }

    // Preferences that switch on the optional per-message work: entry hints, merging, block and highlight rules.
    if (!options.plain) {
      await ui.evaluate(`localStorage.setItem('displayPreferences.v2', JSON.stringify({entryHints:true,mergeRepeated:true,giftTicker:true,giftTickerFree:true,blockedKeywords:['屏蔽词'],highlightKeywords:['高亮']}));void 0`)
      await f.reload(); await ui.evaluate('document.startViewTransition=undefined;void 0')
    }
    // Frame gaps are read through requestAnimationFrame, which itself asks for a frame every 16 ms: with pinned super
    // chats animating that alone kept the UI thread busy in a software-rendered window. So it runs for one second of
    // every sample, and "busy" is taken from the rest.
    await ui.evaluate(`(()=>{window.__st={gaps:[],long:[],on:false,start(){if(this.on)return;this.on=true;let last=performance.now();const tick=t=>{if(!this.on)return;this.gaps.push(t-last);last=t;requestAnimationFrame(tick)};requestAnimationFrame(tick)},stop(){this.on=false}};
      new PerformanceObserver(list=>{for(const e of list.getEntries())window.__st.long.push(e.duration)}).observe({type:'longtask'})})()`)
    for (const room of rooms) { await f.join(room.id); room.open = true }
    await ui.evaluate(`window.api.overlay.open(${rooms[0].id}).then(()=>true)`)
    await until(() => f.picture() && !f.picture().webContents.isLoading(), 'overlay window loaded', 15000)
    note(f.picture().webContents, 'overlay')

    // ---- The pump: what the 100 ms batching in the main process would send -------------------------------------
    let rate = 0, superChatRate = options.superChatRate, pumpLateMax = 0, lastPump = performance.now(), statusTick = 0
    const pump = setInterval(() => {
      const now = performance.now(), elapsed = now - lastPump; lastPump = now
      pumpLateMax = Math.max(pumpLateMax, elapsed - 100)
      const batches = []
      for (const room of rooms) {
        if (!room.open) { room.owed = 0; room.inject.length = 0; continue }
        room.owed += rate * Math.min(elapsed, 1000) / 1000
        const events = room.inject.splice(0)
        for (; room.owed >= 1; room.owed--) events.push(nextEvent(room))
        if (rate && rand() < superChatRate * Math.min(elapsed, 1000) / 1000) events.push(nextEvent(room, 'superchat'))
        const entering = rate && rand() < 0.5 ? 1 + Math.floor(rand() * 3) : 0
        const interactions = Array.from({ length: entering }, () => { const uid = 1000 + Math.floor(rand() * 3000); return { id: `i${room.id}-${++room.seq}`, roomId: room.id, ts: Date.now(), uid, name: `观众${uid}`, action: rand() < 0.9 ? 'enter' : 'follow', guardLevel: rand() < 0.05 ? 3 : 0 } })
        if (events.length || interactions.length) batches.push({ roomId: room.id, events, ...(interactions.length ? { interactions } : {}) })
      }
      if (batches.length) deliver(batches)
      if (++statusTick % 50 === 0) for (const room of rooms) if (room.open) f.send('room:status', { roomId: room.id, state: 'connected', liveStatus: 1, watched: 5000 + room.sent, online: 300 + room.sent % 1000 })
    }, 100)
    let lagMax = 0, lastBeat = performance.now()
    const beat = setInterval(() => { const now = performance.now(); lagMax = Math.max(lagMax, now - lastBeat - 50); lastBeat = now }, 50)

    // ---- Sampling ----------------------------------------------------------------------------------------------
    const metrics = async () => Object.fromEntries((await cdp('Performance.getMetrics')).metrics.map(m => [m.name, m.value]))
    let previous = await metrics(), previousAt = performance.now(), previousSent = 0, sampling = false
    const sample = async () => {
      if (sampling) return
      sampling = true
      try {
        // How long the UI thread takes to answer anything at all: the plainest measure of "is it still usable".
        const asked = performance.now(); await within(ui.evaluate('1'), 20000, 'the UI thread'); const answerMs = Math.round(performance.now() - asked)
        const now = performance.now(), m = await within(metrics(), 20000, 'metrics'), seconds = (now - previousAt) / 1000, sent = rooms.reduce((sum, room) => sum + room.sent, 0)
        await within(ui.evaluate('window.__st.start();void 0'), 20000, 'frame recorder'); await delay(1000)
        const frames = await within(ui.evaluate(`(()=>{window.__st.stop();const g=window.__st.gaps.splice(0).slice(1).sort((a,b)=>a-b),l=window.__st.long.splice(0),at=p=>g.length?+g[Math.min(g.length-1,Math.floor(g.length*p))].toFixed(1):null;
          return{frames:g.length,p50:at(.5),p95:at(.95),p99:at(.99),max:at(1),long:l.length,longMs:Math.round(l.reduce((a,b)=>a+b,0)),longMax:Math.round(Math.max(0,...l)),
            rows:[...document.querySelectorAll('.room-slot')].map(s=>s.querySelector('.event-list')?.childElementCount??0),chips:document.querySelectorAll('.sc-chip').length}})()`), 20000, 'frame statistics')
        const processes = {}
        for (const item of app.getAppMetrics()) { const entry = processes[item.type] ??= { count: 0, cpu: 0, memoryMB: 0 }; entry.count++; entry.cpu += item.cpu.percentCPUUsage; entry.memoryMB += item.memory.workingSetSize / 1024 }
        for (const entry of Object.values(processes)) { entry.cpu = +entry.cpu.toFixed(1); entry.memoryMB = Math.round(entry.memoryMB) }
        report.samples.push({ t: Math.round((now - started) / 1000), phase, answerMs, perSecond: Math.round((sent - previousSent) / seconds), nodes: m.Nodes, listeners: m.JSEventListeners, heapMB: +(m.JSHeapUsedSize / 2 ** 20).toFixed(1),
          busy: +((m.TaskDuration - previous.TaskDuration) / seconds).toFixed(2), script: +((m.ScriptDuration - previous.ScriptDuration) / seconds).toFixed(2),
          // Shares of the same second. What is left of "busy" after these three is painting and handing frames over.
          layout: +((m.LayoutDuration - previous.LayoutDuration) / seconds).toFixed(2), style: +((m.RecalcStyleDuration - previous.RecalcStyleDuration) / seconds).toFixed(2), layouts: Math.round((m.LayoutCount - previous.LayoutCount) / seconds),
          ...frames, loopLagMax: Math.round(lagMax), pumpLateMax: Math.round(pumpLateMax), mainHeapMB: Math.round(process.memoryUsage().heapUsed / 2 ** 20), processes })
        // The next quiet window starts after this sample's own second of frame recording.
        previous = await within(metrics(), 20000, 'metrics'); previousAt = performance.now(); previousSent = rooms.reduce((sum, room) => sum + room.sent, 0); lagMax = 0; pumpLateMax = 0
      } catch (error) { problem('UI thread silent', error.message) } finally { sampling = false }
    }
    const sampler = setInterval(() => void sample(), 5000)
    const collected = async label => {
      try {
        await within(cdp('HeapProfiler.collectGarbage'), 30000, 'garbage collection'); const heap = await within(cdp('Runtime.getHeapUsage'), 20000, 'heap usage'), m = await within(metrics(), 20000, 'metrics')
        const overlay = await f.picture().webContents.executeJavaScript('({nodes:document.querySelectorAll("*").length,textLength:document.body.innerText.length,heapMB:+((performance.memory?.usedJSHeapSize??0)/2**20).toFixed(1)})').catch(() => null)
        report.gcSamples.push({ t: Math.round((performance.now() - started) / 1000), phase, label, heapMB: +(heap.usedSize / 2 ** 20).toFixed(1), nodes: m.Nodes, listeners: m.JSEventListeners, documents: m.Documents,
          mainHeapMB: Math.round(process.memoryUsage().heapUsed / 2 ** 20), mainRssMB: Math.round(process.memoryUsage().rss / 2 ** 20), archiveMB: +(sizeOf(archiveFile) / 2 ** 20).toFixed(1), overlay })
      } catch (error) { problem('gc sample failed', error.message) }
    }
    const sizeOf = file => { try { return statSync(file).size } catch { return 0 } }
    // Where the UI thread's time goes: self time per function over a few seconds of the phase.
    const profile = async (label, ms = 4000) => {
      try {
        await within(cdp('Profiler.enable'), 20000, 'profiler'); await cdp('Profiler.setSamplingInterval', { interval: 1000 }); await within(cdp('Profiler.start'), 20000, 'profiler start'); await delay(ms)
        const { profile: taken } = await within(cdp('Profiler.stop'), 30000, 'profiler stop'), byId = new Map(taken.nodes.map(node => [node.id, node])), self = new Map(), files = new Map()
        taken.samples.forEach((id, index) => {
          const frame = byId.get(id).callFrame, file = frame.url.split('/').pop().split('?')[0] || '(native)', spent = (taken.timeDeltas[index] || 0) / 1000
          const name = `${frame.functionName || '(anonymous)'} ${file}:${frame.lineNumber + 1}`
          self.set(name, (self.get(name) || 0) + spent); files.set(file, (files.get(file) || 0) + spent)
        })
        const top = (map, size) => [...map].sort((a, b) => b[1] - a[1]).slice(0, size).map(([name, spent]) => ({ name, ms: Math.round(spent) }))
        report.profiles.push({ t: Math.round((performance.now() - started) / 1000), phase, label, windowMs: ms, functions: top(self, 30), files: top(files, 15) })
      } catch (error) { problem('profile failed', error.message) }
    }

    // ---- Checks that should hold at any moment -------------------------------------------------------------------
    const invariants = async label => {
      const columns = await ui.evaluate(`[...document.querySelectorAll('.room-slot')].map(slot=>{const ids=[...slot.querySelectorAll('.event-list > [data-event-id]')].map(el=>el.dataset.eventId);
        let outOfOrder=0,duplicates=0,prev=-1;const seen=new Set();for(const id of ids){if(seen.has(id))duplicates++;seen.add(id);const m=/^s\\d+-(\\d+)$/.exec(id);if(!m)continue;const n=+m[1];if(n<prev)outOfOrder++;prev=n}
        return{room:+slot.dataset.roomId,rows:ids.length,outOfOrder,duplicates,last:prev,reading:!!slot.querySelector('.jump-latest:not(.is-leaving)')}})`)
      report.invariants.push({ t: Math.round((performance.now() - started) / 1000), phase, label, columns })
      for (const column of columns) {
        if (column.outOfOrder) problem('rows out of order', `room ${column.room}: ${column.outOfOrder} rows older than the row above (${label})`)
        if (column.duplicates) problem('duplicate rows', `room ${column.room}: ${column.duplicates} repeated ids (${label})`)
      }
      return columns
    }

    // ---- Latency probe and user actions --------------------------------------------------------------------------
    const slot = id => `.room-slot[data-room-id="${id}"]`
    const visibleRooms = () => ui.evaluate(`[...document.querySelectorAll('.room-slot:not(.is-leaving)')].filter(el=>{const r=el.getBoundingClientRect();return r.width>0&&r.left>=-1&&r.right<=innerWidth+1&&!el.querySelector('.jump-latest:not(.is-leaving)')}).map(el=>+el.dataset.roomId)`)
    const lastRow = id => ui.evaluate(`[...document.querySelectorAll('${slot(id)} .event-list > [data-event-id]')].at(-1)?.dataset.eventId`)
    let probeNumber = 0
    const probe = async (id, label = 'flow') => {
      const room = roomOf(id); if (!room?.open) return -1
      const event = nextEvent(room, `延迟探针 ${++probeNumber}`), begun = performance.now()
      const seen = ui.evaluate(`new Promise(resolve=>{const end=performance.now()+5000;(function check(){if(document.querySelector('${slot(id)} [data-event-id="${event.id}"]'))resolve(true);else if(performance.now()>end)resolve(false);else requestAnimationFrame(check)})()})`)
      deliver([{ roomId: id, events: [event] }])
      const ms = await within(seen, 15000, 'probe').catch(() => false) ? Math.round(performance.now() - begun) : -1
      report.probes.push({ t: Math.round((performance.now() - started) / 1000), phase, room: id, label, ms })
      if (ms < 0) problem('message not shown within 5 s', `room ${id} (${label})`)
      return ms
    }
    /** An action that does not apply to this run (one room cannot be reordered); not a failure. */
    const skip = reason => Object.assign(Error(reason), { skip: true })
    const key = (code, extra = {}) => ui.evaluate(`window.dispatchEvent(new KeyboardEvent('keydown',{code:'${code}',bubbles:true,cancelable:true,...${JSON.stringify(extra)}}));void 0`)
    const nativeEscape = () => { for (const type of ['keyDown', 'keyUp']) win.webContents.sendInputEvent({ type, keyCode: 'Escape' }) }
    const order = () => ui.evaluate(`[...document.querySelectorAll('.room-slot')].map(el=>el.dataset.roomId).join()`)
    let sends = 0
    const actions = {
      async focus(id) {
        await ui.click(`${slot(id)} .focus-toggle`); await ui.wait('document.querySelector(".app.is-focus")'); await delay(700)
        await ui.evaluate(`document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',bubbles:true,cancelable:true}));void 0`); await ui.wait('!document.querySelector(".app.is-focus")')
      },
      async menu(id) {
        await ui.evaluate(`(()=>{const row=[...document.querySelectorAll('${slot(id)} .event-list > [data-event-id]')].at(-3),r=row.getBoundingClientRect();row.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.x+30,clientY:r.y+8}))})()`)
        await ui.wait('document.querySelector(".message-menu:popover-open")'); await delay(500)
        if (!await ui.evaluate('!!document.querySelector(".message-menu:popover-open")')) throw Error('the menu closed by itself while messages kept arriving')
        await ui.evaluate(`document.querySelector('${slot(id)} .event-list').dispatchEvent(new WheelEvent('wheel',{bubbles:true,deltaY:-40}));void 0`); await ui.wait('!document.querySelector(".message-menu")')
      },
      async send(id) {
        const text = `压测发送${++sends}`, before = await ui.evaluate(`document.querySelector('${slot(id)} .event-list').clientHeight`)
        await ui.fill(`${slot(id)} .danmaku-input textarea`, text, 'HTMLTextAreaElement')
        await ui.wait(`!document.querySelector('${slot(id)} [aria-label=发送弹幕]').disabled`)
        await ui.evaluate(`document.querySelector('${slot(id)} .danmaku-input').requestSubmit();void 0`)
        await ui.wait(`document.querySelector('${slot(id)} .send-row > .send-status')`)
        roomOf(id).inject.push({ kind: 'danmaku', roomId: id, id: `echo-${id}-${sends}`, ts: Date.now(), uid: 123, uname: '测试账号', text, guardLevel: 0, isAdmin: false })
        await ui.wait(`document.querySelector('${slot(id)} .send-row > .send-status.ok')`)
        const after = await ui.evaluate(`document.querySelector('${slot(id)} .event-list').clientHeight`)
        if (after !== before) throw Error(`the chat list changed height during a send: ${before} -> ${after}`)
      },
      async plusOne(id) {
        if (!await ui.evaluate(`(()=>{const b=[...document.querySelectorAll('${slot(id)} .event-list > li [aria-label=加一发送相同弹幕]')].at(-1);if(!b)return false;b.click();return true})()`)) throw Error('no row offers +1')
        await ui.wait(`document.querySelector('${slot(id)} .send-feedback')`)
      },
      async read(id) {
        const point = await ui.evaluate(`(()=>{const r=document.querySelector('${slot(id)} .event-list').getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()`)
        for (let i = 0; i < 4; i++) { win.webContents.sendInputEvent({ type: 'mouseWheel', ...point, deltaX: 0, deltaY: 700, canScroll: true }); await delay(120) }
        await ui.wait(`document.querySelector('${slot(id)} .jump-latest:not(.is-leaving)')`)
        const frozen = await lastRow(id); await delay(900)
        const still = await lastRow(id)
        await ui.click(`${slot(id)} .jump-latest:not(.is-leaving)`); await ui.wait(`!document.querySelector('${slot(id)} .jump-latest:not(.is-leaving)')`)
        if (frozen !== still) throw Error(`the reading window moved while reading: ${frozen} -> ${still}`)
      },
      async fold(id) {
        await ui.click(`${slot(id)} .room-fold-toggle`); await ui.wait(`document.querySelector('${slot(id)} .room-fold-toggle').getAttribute('aria-expanded')==='true'`); await delay(500)
        await ui.click(`${slot(id)} .room-fold-toggle`); await ui.wait(`document.querySelector('${slot(id)} .room-fold-toggle').getAttribute('aria-expanded')==='false'`)
      },
      async rank(id) {
        const toggle = `document.querySelectorAll('${slot(id)} .room-fold-toggle')[1]`
        await ui.evaluate(`${toggle}.click()`); await ui.wait(`${toggle}.getAttribute('aria-expanded')==='true' && document.querySelector('${slot(id)} .room-fold-panel')`); await delay(700)
        await ui.evaluate(`${toggle}.click()`); await ui.wait(`${toggle}.getAttribute('aria-expanded')==='false'`)
      },
      async resize(id) {
        const width = () => ui.evaluate(`Math.round(document.querySelector('${slot(id)}').getBoundingClientRect().width)`), before = await width()
        await ui.evaluate(`(()=>{const h=document.querySelector('${slot(id)} .col-resizer');for(let i=0;i<4;i++)h.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true,cancelable:true}))})()`)
        await until(async () => await width() !== before, 'column width changed'); await delay(200)
        await ui.evaluate(`document.querySelector('${slot(id)} .col-resizer').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));void 0`); await delay(200)
      },
      async settings() {
        await key('Comma', { ctrlKey: true }); await ui.wait('document.querySelector("dialog[open] .settings-modal")'); await delay(600)
        nativeEscape(); await ui.wait('!document.querySelector(".settings-modal")')
      },
      async ticker(id) {
        const pressed = () => ui.evaluate(`document.querySelector('${slot(id)} .gift-ticker-toggle').getAttribute('aria-pressed')`), before = await pressed()
        await ui.click(`${slot(id)} .gift-ticker-toggle`); await ui.wait(`document.querySelector('${slot(id)} .gift-ticker-toggle').getAttribute('aria-pressed')!=='${before}'`); await delay(300)
        await ui.click(`${slot(id)} .gift-ticker-toggle`); await ui.wait(`document.querySelector('${slot(id)} .gift-ticker-toggle').getAttribute('aria-pressed')==='${before}'`)
      },
      async reorder(id) {
        if (!await ui.evaluate(`!!document.querySelector('${slot(id)} .drag-grip')`)) throw skip('a single room has no order to change')
        const before = await order(), move = arrow => ui.evaluate(`document.querySelector('${slot(id)} .drag-grip').dispatchEvent(new KeyboardEvent('keydown',{key:'${arrow}',bubbles:true,cancelable:true}));void 0`)
        const first = before.split(',')[0] === String(id)
        await move(first ? 'ArrowRight' : 'ArrowLeft'); await until(async () => await order() !== before, 'column order changed'); await delay(400)
        await move(first ? 'ArrowLeft' : 'ArrowRight'); await until(async () => await order() === before, 'column order restored')
      },
      async picker(id) {
        await ui.click(`${slot(id)} .emoticon-toggle`); await ui.wait(`document.querySelector('${slot(id)} .emoticon-picker:not([hidden])')`); await delay(400)
        await ui.click(`${slot(id)} .emoticon-toggle`); await ui.wait(`document.querySelector('${slot(id)} .emoticon-toggle').getAttribute('aria-expanded')==='false'`)
      },
      // A column that was scrolled out of view slept; bring it back and see that it catches up.
      async wake() {
        const name = await ui.evaluate(`(()=>{const chip=document.querySelector('.room-chip:not(.is-visible)');if(!chip)return null;chip.click();return chip.querySelector('.room-chip-name').textContent})()`)
        if (!name) throw skip('no room is scrolled out of view')
        const id = Number(name.replace('主播', ''))
        await until(async () => (await visibleRooms()).includes(id), `room ${id} scrolled into view`)
        if (await probe(id, 'after waking') < 0) throw Error(`room ${id} did not show a new message after waking`)
      },
      async reopen(id) {
        const room = roomOf(id)
        await ui.click(`${slot(id)} .room-actions .icon-btn.danger`); await ui.wait(`!document.querySelector('${slot(id)}')`); room.open = false; await delay(300)
        await f.join(id); room.open = true
        if (await probe(id, 'after reopening') < 0) throw Error(`room ${id} did not show a new message after reopening`)
      },
      async theme() { for (let i = 0; i < 3; i++) { await ui.click('.theme-toggle'); await delay(250) } },
    }
    const recover = async () => {
      try {
        nativeEscape(); await delay(100)
        if (await ui.evaluate('!!document.querySelector(".app.is-focus")')) await ui.evaluate('document.querySelector(".room-slot.is-focused .focus-toggle")?.click()')
        await ui.evaluate(`document.querySelectorAll('.jump-latest:not(.is-leaving)').forEach(b=>b.click());document.querySelector('.message-menu')?.hidePopover?.();void 0`); await delay(400)
      } catch (error) { problem('recovery failed', error.message) }
    }
    const act = async name => {
      const visible = await within(visibleRooms(), 20000, 'visible rooms').catch(() => []), id = visible.length ? pick(visible) : undefined
      if (id === undefined && !['settings', 'theme', 'wake'].includes(name)) { await within(recover(), 20000, 'recovery').catch(() => {}); return }
      const begun = performance.now()
      try { await within(actions[name](id), 30000, name); report.actions.push({ t: Math.round((begun - started) / 1000), phase, name, room: id, ms: Math.round(performance.now() - begun), ok: true }) }
      catch (error) {
        if (error.skip) return
        report.actions.push({ t: Math.round((begun - started) / 1000), phase, name, room: id, ms: Math.round(performance.now() - begun), ok: false, error: error.message.slice(0, 300) })
        problem(`action failed: ${name}`, error.message); await within(recover(), 20000, 'recovery').catch(() => {})
      }
    }
    const runPhase = async (name, seconds, perSecond, gap, list) => {
      phase = name; rate = perSecond; superChatRate = name === 'burst' ? options.burstSuperChatRate : options.superChatRate
      const begun = performance.now(), end = begun + seconds * 1000, sentBefore = rooms.reduce((sum, room) => sum + room.sent, 0)
      console.log(`\n== ${name}: ${seconds} s, ${options.rooms} rooms x ${perSecond}/s`)
      let turn = 0, lastGc = performance.now(), lastCheck = performance.now(), profiled = false
      while (performance.now() < end) {
        // With nothing else going on, so the profile shows the message flow and not one of the actions.
        if (!profiled && performance.now() - begun > seconds * 400) { profiled = true; await profile('message flow only') }
        if (list.length && performance.now() < end) await act(list[turn++ % list.length])
        const visible = await within(visibleRooms(), 20000, 'visible rooms').catch(() => []); if (visible.length) await probe(pick(visible))
        if (performance.now() - lastCheck > 15000) { lastCheck = performance.now(); await within(invariants('during'), 20000, 'row check').catch(error => problem('UI thread silent', error.message)) }
        if (performance.now() - lastGc > 30000) { lastGc = performance.now(); await collected('during') }
        await delay(Math.max(0, Math.min(gap, end - performance.now())))
      }
      await within(invariants('end of phase'), 20000, 'row check').catch(error => problem('UI thread silent', error.message)); await collected('end of phase')
      const inPhase = report.samples.filter(item => item.phase === name), probes = report.probes.filter(item => item.phase === name && item.ms >= 0).map(item => item.ms)
      const line = { name, seconds: Math.round((performance.now() - begun) / 1000), events: rooms.reduce((sum, room) => sum + room.sent, 0) - sentBefore,
        frameP95: summary(inPhase.map(item => item.p95).filter(value => value !== null)), frameMax: summary(inPhase.map(item => item.max).filter(value => value !== null)),
        busy: summary(inPhase.map(item => item.busy)), answerMs: summary(inPhase.map(item => item.answerMs)), longTaskMax: Math.max(0, ...inPhase.map(item => item.longMax)), loopLagMax: Math.max(0, ...inPhase.map(item => item.loopLagMax)),
        shownAfterMs: summary(probes), notShown: report.probes.filter(item => item.phase === name && item.ms < 0).length,
        actions: report.actions.filter(item => item.phase === name).length, actionsFailed: report.actions.filter(item => item.phase === name && !item.ok).length }
      report.phases.push(line)
      console.log(`   ${line.events} events; frame gap p95 median ${line.frameP95.p50} ms, worst ${line.frameMax.max} ms; UI thread busy ${line.busy.p50} (max ${line.busy.max}), answers after ${line.answerMs.p50} ms (max ${line.answerMs.max}); message shown after p50 ${line.shownAfterMs.p50} / p95 ${line.shownAfterMs.p95} / max ${line.shownAfterMs.max} ms; ${line.actions} actions, ${line.actionsFailed} failed`)
    }

    // ---- Phases --------------------------------------------------------------------------------------------------
    started = performance.now()
    // Rooms open, nothing arriving: what the hidden software-rendered window costs by itself.
    phase = 'idle'; await delay(11000)
    phase = 'warm-up'; rate = 200; await delay(6000); rate = 0; await delay(1500); await collected('after warm-up (about 1000 rows a room)')
    const everything = ['focus', 'menu', 'send', 'read', 'fold', 'wake', 'plusOne', 'resize', 'settings', 'rank', 'ticker', 'reorder', 'picker', 'theme', 'reopen']
    await runPhase('burst', options.burstSeconds, options.burstRate, 500, ['focus', 'read', 'menu', 'wake'])
    await runPhase('sustained', options.sustainSeconds, options.rate, 1200, everything)
    await runPhase('soak', options.soakSeconds, options.soakRate, 15000, everything)

    // ---- Afterwards: everything caught up, nothing lost, nothing left growing --------------------------------------
    phase = 'after'; rate = 0; clearInterval(sampler); await delay(2500); await recover()
    for (const room of rooms) {
      if (!(await visibleRooms()).includes(room.id)) await ui.evaluate(`(()=>{const chip=[...document.querySelectorAll('.room-chip')].find(c=>c.querySelector('.room-chip-name').textContent==='主播${room.id}');chip?.click()})()`)
      await delay(700); await probe(room.id, 'final')
    }
    await invariants('final'); await sample(); await delay(3000); await collected('final, 3 s after the last message')
    clearInterval(pump); clearInterval(beat)
    const syncBegun = performance.now(); await archive.sync()
    const stored = Object.fromEntries((await archive.rooms()).map(item => [item.roomId, item.count]))
    report.archive = { finalSyncMs: Math.round(performance.now() - syncBegun), fileMB: +(sizeOf(archiveFile) / 2 ** 20).toFixed(1),
      rooms: rooms.map(room => ({ room: room.id, sent: room.sent, stored: stored[room.id] ?? 0, kinds: room.kinds })) }
    for (const item of report.archive.rooms) if (item.sent !== item.stored && item.sent - (item.kinds['superchat-delete'] || 0) !== item.stored) problem('archive count differs', `room ${item.room}: sent ${item.sent}, stored ${item.stored}`)
    try { f.assertClean() } catch (error) { report.consoleErrors = error.actual; for (const message of error.actual ?? [error.message]) problem('console error', message) }

    // ---- What deserves a look ------------------------------------------------------------------------------------
    const flag = (text) => report.findings.push(text)
    const soak = report.gcSamples.filter(item => item.phase === 'soak'), third = Math.max(1, Math.floor(soak.length / 3))
    const mean = (list, field) => list.reduce((sum, item) => sum + item[field], 0) / list.length
    if (soak.length >= 6) for (const [field, unit, floor] of [['heapMB', ' MB', 10], ['nodes', '', 2000], ['listeners', '', 200], ['mainHeapMB', ' MB', 20]]) {
      const early = mean(soak.slice(0, third), field), late = mean(soak.slice(-third), field)
      if (late - early > floor && late > early * 1.15) flag(`${field} kept growing during the soak: ${early.toFixed(0)}${unit} -> ${late.toFixed(0)}${unit} (after garbage collection)`)
    }
    for (const line of report.phases) {
      if (line.notShown) flag(`${line.name}: ${line.notShown} probe messages were not on screen within 5 s`)
      if (line.shownAfterMs.p95 > 1000) flag(`${line.name}: a new message took ${line.shownAfterMs.p95} ms (p95) to appear`)
      if (line.answerMs.max > 2000) flag(`${line.name}: the UI thread took up to ${line.answerMs.max} ms to answer`)
      if (line.longTaskMax > 500) flag(`${line.name}: the UI thread was blocked for ${line.longTaskMax} ms at a time`)
      if (line.loopLagMax > 250) flag(`${line.name}: the main process stalled for ${line.loopLagMax} ms`)
      if (line.actionsFailed) flag(`${line.name}: ${line.actionsFailed} of ${line.actions} user actions failed`)
    }
    const kinds = {}; for (const item of report.problems) kinds[item.kind] = (kinds[item.kind] || 0) + 1
    for (const [kind, times] of Object.entries(kinds)) if (!kind.startsWith('action failed')) flag(`${kind}: ${times} time(s)`)
    report.actionTimes = Object.fromEntries([...new Set(report.actions.map(item => item.name))].map(name => [name, { ...summary(report.actions.filter(item => item.name === name && item.ok).map(item => item.ms)), failed: report.actions.filter(item => item.name === name && !item.ok).length }]))
  } catch (error) { console.error(error); problem('run aborted', error.stack || error); code = 1 }
  finally {
    clearTimeout(guard)
    report.finishedAt = new Date().toISOString()
    mkdirSync(output, { recursive: true }); writeFileSync(join(output, 'report.json'), JSON.stringify(report, null, 2))
    console.log('\n== summary')
    console.log(JSON.stringify({ phases: report.phases.map(({ name, events, frameP95, busy, answerMs, shownAfterMs, actions, actionsFailed }) => ({ name, events, frameP95: frameP95.p50, busy: busy.p50, answerMs, shownAfterMs, actions, actionsFailed })),
      whereTheTimeWent: report.profiles.map(({ phase, windowMs, functions, files }) => ({ phase, windowMs, files: files.slice(0, 8), functions: functions.slice(0, 12) })),
      memoryAfterGc: report.gcSamples.map(({ t, phase, heapMB, nodes, listeners, mainHeapMB, archiveMB }) => ({ t, phase, heapMB, nodes, listeners, mainHeapMB, archiveMB })), archive: report.archive, actionTimes: report.actionTimes, console: report.console }, null, 1))
    console.log(report.findings.length ? `\n== worth a look\n- ${report.findings.join('\n- ')}` : '\n== nothing unexpected was flagged')
    console.log(`\nReport: ${join(output, 'report.json')}`)
    // A renderer that is still choking can hold up an orderly close; the report is already written.
    setTimeout(() => app.exit(code), 15000).unref()
    try { await archive?.close() } catch (error) { console.error(error) }
    try { await f?.dispose() } catch { /* shutting down */ }
    for (const item of BaseWindow.getAllWindows()) item.destroy()
    await server?.close(); try { rmSync(dir, { recursive: true, force: true }) } catch { /* temp */ }
    app.exit(code)
  }
})

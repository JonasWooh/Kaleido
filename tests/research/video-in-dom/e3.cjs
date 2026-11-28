// E3 真实多路负载: with every decoder in the page's process, do the page and the pictures both stay smooth?
// N rooms play in their columns of a visible window while deterministic chat traffic (stress.cjs's
// generator) arrives: 80 messages per second and room throughout, 500 for 15 s near the end. After 30 s to settle,
// 3 minutes are sampled. One run is one mode and one count (`--mode=a|b --streams=4|6`); the runner does A-B-B-A for
// 4 and for 6, and summary.cjs compares them.
const assert = require('node:assert/strict')
const { screen } = require('electron')
const createTraffic = require('../stress-traffic.cjs')

//
// Profiling (2026-11-27, where the page's time goes under this load):
//   `--trace=S` records a Chromium trace of S seconds in the sustained traffic and S seconds in the burst instead of
//   sampling, with the JS sampling profiler (trace-summary.cjs reads it). The build then keeps function names.
//   `--throttle=N` slows the page's main thread N times (DevTools CPU throttling), as a slower computer would; in the
//   native mode every player page as well.
//   `--variant=a,b` switches page features off with injected CSS, to see what each costs: `no-cv` (message rows
//   without content-visibility), `no-anim` (no arrival animation).
//   Each sample also records the rows each column renders, how far its newest row is behind the newest message sent
//   (`lists`), and the seconds since the last keyboard or mouse input (`userIdle`). Findings: docs/ui-frame-rate-2026-11-27.md.
const { join } = require('node:path')
const { writeFileSync } = require('node:fs')
const TRACE_CATEGORIES = ['toplevel', 'devtools.timeline', 'disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.timeline.frame',
  'v8.execute', 'v8', 'blink.user_timing', 'disabled-by-default-v8.cpu_profiler', 'media', 'ipc', 'mojom']

module.exports = async ({ harness, report, save, option, roomIds, real, realSource, output }) => {
  const mode = option('mode', 'b'), streams = Number(option('streams', 4)), seed = Number(option('seed', 20261127))
  const traceSeconds = Number(option('trace', 0)), throttle = Number(option('throttle', 1))
  const variants = (option('variant', '') || '').split(',').filter(Boolean)
  const VARIANT_CSS = { 'no-cv': '.event-list > [data-event-id],.event-chunk{content-visibility:visible!important}', 'no-anim': '.ev-new{animation:none!important}' }
  for (const name of variants) if (!VARIANT_CSS[name]) throw new Error(`Unknown --variant ${name}; known: ${Object.keys(VARIANT_CSS).join(', ')}`)
  const settleSeconds = Number(option('settle', 30)), sampleSeconds = Number(option('seconds', 180)), burstSeconds = Math.min(15, Math.floor(sampleSeconds / 4))
  const sustainedRate = Number(option('rate', 80)), burstRate = Number(option('burst', 500))
  const ids = real ? roomIds.slice(0, streams) : [201, 202, 203, 204, 205, 206].slice(0, streams)
  report.setup = { mode, streams, rooms: ids, real, seed, settleSeconds, sampleSeconds, burstSeconds, sustainedRate, burstRate, sampleEveryMs: 2000, hardwareAcceleration: true,
    note: real ? '真实直播，只读拉流' : '本地流演练：流程与真实直播相同，结果不计入验收' }
  await harness({ inDom: mode === 'b', roomIds: real ? roomIds : undefined, sourceFactory: real ? realSource : undefined, fixture: { width: 1280, height: 720, bitrate: 2500000 }, research: async context => {
    const ab = require('./ab.cjs')(context, mode), { ui, views, win, broadcast } = context
    const workArea = process.platform === 'darwin' ? screen.getDisplayMatching(win.getBounds()).workArea : undefined
    if (workArea) {
      const width = Math.min(1600, workArea.width), height = Math.min(1200, workArea.height)
      win.setBounds({ x: workArea.x + Math.floor((workArea.width - width) / 2), y: workArea.y + Math.floor((workArea.height - height) / 2), width, height })
    } else {
      win.setSize(1600, 1200); win.center()
    }
    await ab.delay(300)
    await ui.evaluate('(async()=>{await window.api.player.setLimit(null);await window.api.player.setMode("multi-single")})()')
    for (const roomId of ids) await ab.join(roomId)
    // Every column in view, each with its picture above its chat. The same rule in both modes.
    await ui.evaluate(`(()=>{const rooms=document.querySelector('.rooms'),s=getComputedStyle(rooms),inner=rooms.clientWidth-parseFloat(s.paddingLeft)-parseFloat(s.paddingRight),gap=parseFloat(s.columnGap)||0
      const width=Math.floor((inner-gap*(${streams}-1))/${streams})-2,style=document.createElement('style')
      style.textContent='.rooms{overflow:hidden!important}.room-slot{flex:0 0 '+width+'px!important;width:'+width+'px!important;min-width:0!important}.room-slot .room-column{width:100%!important;min-width:0!important}.room-slot .col-resizer{display:none!important}';document.head.append(style)})()`)
    if (variants.length) {
      await ui.evaluate(`(()=>{const style=document.createElement('style');style.textContent=${JSON.stringify(variants.map(name => VARIANT_CSS[name]).join('\n'))};document.head.append(style)})()`)
      report.setup.variants = variants
    }
    await ab.delay(400)
    for (const roomId of ids) await ab.playing(roomId)
    await ab.installUiRecorder()
    const bounds = win.getBounds()
    if (workArea) assert.ok(bounds.x >= workArea.x && bounds.y >= workArea.y && bounds.x + bounds.width <= workArea.x + workArea.width && bounds.y + bounds.height <= workArea.y + workArea.height, 'experiment window fits the macOS work area')
    report.setup.window = { bounds, content: win.getContentSize(), devicePixelRatio: await ui.evaluate('devicePixelRatio'), workArea }
    report.setup.declaredMode = context.domHost?.host === win.webContents ? 'b' : 'a'
    assert.equal(report.setup.declaredMode, mode, 'the page runs the mode this run is for')
    report.setup.layout = await ui.evaluate(`[...document.querySelectorAll('.room-slot[data-room-id]')].map(slot=>{const stage=slot.querySelector('.live-player-stage')?.getBoundingClientRect(),list=slot.querySelector('.event-list')?.getBoundingClientRect();return {roomId:Number(slot.dataset.roomId),stage:stage&&{x:Math.round(stage.x),width:Math.round(stage.width),height:Math.round(stage.height)},chatHeight:list&&Math.round(list.height),inView:Boolean(stage&&stage.left>=0&&stage.right<=innerWidth)}})`)
    assert.ok(report.setup.layout.every(item => item.inView), `every picture is in view: ${JSON.stringify(report.setup.layout)}`)
    report.setup.quality = Object.fromEntries(await Promise.all(ids.map(async roomId => [roomId, { ...(await ab.quality(roomId)), qn: views.uiState(roomId)?.current }])))
    // Which processes are which in a trace: the page, and in the native mode each room's player page.
    report.setup.processes = { page: win.webContents.getOSProcessId(), players: Object.fromEntries(ids.map(roomId => [roomId, views.contentsFor(roomId)?.getOSProcessId()]).filter(([, pid]) => pid)) }
    if (throttle > 1) {
      const targets = [win.webContents, ...ids.map(roomId => views.contentsFor(roomId)).filter(Boolean)]
      for (const contents of targets) {
        if (!contents.debugger.isAttached()) contents.debugger.attach('1.3')
        await contents.debugger.sendCommand('Emulation.setCPUThrottlingRate', { rate: throttle })
      }
      report.setup.throttle = { rate: throttle, pages: targets.length }
    }

    // Traffic: one batch per room every 100 ms, as RoomManager hands them over.
    const traffic = createTraffic(seed), state = ids.map(id => ({ id, seq: 0, superChats: [], owed: 0 }))
    let rate = sustainedRate, sent = 0, lastTick = performance.now()
    const pump = setInterval(() => {
      const now = performance.now(), elapsed = Math.min(1000, now - lastTick); lastTick = now
      const batches = []
      for (const room of state) {
        room.owed += rate * elapsed / 1000
        const events = []
        while (room.owed >= 1) { room.owed--; events.push(traffic.nextEvent(room)) }
        if (events.length) { sent += events.length; batches.push({ roomId: room.id, events }) }
      }
      if (batches.length) broadcast('room:events', batches)
    }, 100)
    try {
      console.log(`E3 ${mode.toUpperCase()} ${streams} streams: settling ${settleSeconds} s`)
      await ab.delay(settleSeconds * 1000)
      // `--capture`: a picture of the page itself (not the screen) once settled, to look at the columns.
      if (option('capture')) {
        const file = join(output, `${option('name', 'result')}-capture.png`)
        writeFileSync(file, (await win.webContents.capturePage()).toPNG())
        report.capture = file
        console.log(`E3 capture: ${file}`)
      }
      if (traceSeconds > 0) {
        report.traces = {}
        for (const name of ['sustained', 'burst']) {
          rate = name === 'burst' ? burstRate : sustainedRate
          if (name === 'burst') await ab.delay(3000)
          const frames = { before: await ab.uiSample() }
          // Through the page's DevTools session, as the Performance panel records: JSON, every process of the app.
          // (Electron's contentTracing writes Perfetto's binary format.)
          const session = win.webContents.debugger
          if (!session.isAttached()) session.attach('1.3')
          await session.sendCommand('Tracing.start', { traceConfig: { includedCategories: TRACE_CATEGORIES, recordMode: 'recordAsMuchAsPossible' }, transferMode: 'ReturnAsStream', streamFormat: 'json' })
          await ab.delay(traceSeconds * 1000)
          const complete = new Promise(resolve => {
            const listen = (_event, method, params) => { if (method === 'Tracing.tracingComplete') { session.off('message', listen); resolve(params.stream) } }
            session.on('message', listen)
          })
          await session.sendCommand('Tracing.end')
          const stream = await complete, parts = []
          for (;;) {
            const chunk = await session.sendCommand('IO.read', { handle: stream, size: 4 << 20 })
            parts.push(chunk.base64Encoded ? Buffer.from(chunk.data, 'base64') : Buffer.from(chunk.data, 'utf8'))
            if (chunk.eof) break
          }
          await session.sendCommand('IO.close', { handle: stream })
          const file = join(output, `${option('name', 'result')}-${name}.trace.json`)
          writeFileSync(file, Buffer.concat(parts))
          frames.after = await ab.uiSample()
          report.traces[name] = { file, seconds: traceSeconds, rate, frames }
          console.log(`E3 trace ${name}: ${file}`)
          save()
        }
        report.messagesSent = sent
        return
      }
      for (const roomId of ids) await ab.countWaiting(roomId)
      report.samples = []
      const started = performance.now(), burstFrom = (sampleSeconds - 2 * burstSeconds) * 1000, burstTo = (sampleSeconds - burstSeconds) * 1000
      console.log(`E3 ${mode.toUpperCase()} ${streams} streams: sampling ${sampleSeconds} s`)
      while (performance.now() - started < sampleSeconds * 1000) {
        const at = performance.now(), t = at - started
        const window = t >= burstFrom && t < burstTo ? 'burst' : t < burstFrom ? 'sustained' : 'after burst'
        rate = window === 'burst' ? burstRate : sustainedRate
        const rooms = Object.fromEntries(await Promise.all(ids.map(async roomId => [roomId, { ...(await ab.quality(roomId).catch(() => null)), waiting: await ab.countWaiting(roomId).catch(() => null), buffer: views.uiState(roomId)?.buffer?.ahead, phase: views.uiState(roomId)?.phase }])))
        const processes = ab.processes()
        const uiSample = await ab.uiSample()
        // Per column: the rows it renders, and how many messages behind the latest one sent its newest row is (the
        // generator numbers them `s<room>-<n>`; other viewers' gifts are never rows, so a few behind is normal).
        // Also how many chunks of rows (MessageRows) it has and whether its rows are in the order they were sent.
        const shown = await ui.evaluate(`Object.fromEntries([...document.querySelectorAll('.room-slot[data-room-id]')].map(slot=>{const rows=[...slot.querySelectorAll('.event-list [data-event-id]')],seqs=rows.map(row=>/^s\\d+-\\d+$/.test(row.dataset.eventId)?Number(row.dataset.eventId.split('-')[1]):null).filter(seq=>seq!==null);
          return [slot.dataset.roomId,{rows:rows.length,chunks:slot.querySelectorAll('.event-chunk').length,ordered:seqs.every((seq,i)=>i===0||seq>seqs[i-1]),last:seqs.at(-1)??null}]}))`)
        const lists = Object.fromEntries(state.map(room => [room.id, { rows: shown[room.id]?.rows ?? null, chunks: shown[room.id]?.chunks ?? null, ordered: shown[room.id]?.ordered ?? null, behind: shown[room.id]?.last == null ? null : room.seq - shown[room.id].last }]))
        // Seconds since the last keyboard or mouse input anywhere: someone using the machine makes a sample noisier.
        const userIdle = require('electron').powerMonitor.getSystemIdleTime()
        report.samples.push({ t: Math.round(t), window, sent, rooms, ui: uiSample, lists, userIdle, totals: ab.totals(processes) })
        // Kept as it goes: an overloaded page (a throttled CPU, say) can stall a sample for minutes, and `--timeout` then
        // ends the run without the summary below.
        save()
        await ab.delay(Math.max(0, 2000 - (performance.now() - at)))
      }
    } finally { clearInterval(pump) }
    report.messagesSent = sent

    // Per window: drop rate, waits and lowest buffer per room; the page's frame gaps, long tasks and answers; processes.
    report.windows = {}
    for (const name of ['sustained', 'burst']) {
      const samples = report.samples.filter(sample => sample.window === name)
      if (samples.length < 2) continue
      const first = samples[0], last = samples.at(-1)
      const perRoom = Object.fromEntries(ids.map(roomId => {
        const a = first.rooms[roomId], b = last.rooms[roomId], total = b.total - a.total, dropped = b.dropped - a.dropped
        return [roomId, { frames: total, dropped, dropRate: total > 0 ? dropped / total : null, waiting: b.waiting - a.waiting, minBuffer: Math.min(...samples.map(sample => sample.rooms[roomId].buffer ?? Infinity)), notPlaying: samples.filter(sample => sample.rooms[roomId].phase !== 'playing').length }]
      }))
      const p95s = samples.map(sample => sample.ui.frameP95).filter(value => value !== null)
      const types = Object.keys(first.totals.byType)
      report.windows[name] = {
        seconds: +((last.t - first.t) / 1000).toFixed(0), samples: samples.length, perRoom,
        ui: { frameP95Median: ab.percentile(p95s, 0.5), frameP95Worst: Math.max(...p95s), frameMax: Math.max(...samples.map(sample => sample.ui.frameMax ?? 0)), longTaskMax: Math.max(...samples.map(sample => sample.ui.longTaskMax)),
          answerMsMedian: ab.percentile(samples.map(sample => sample.ui.answerMs), 0.5), answerMsMax: Math.max(...samples.map(sample => sample.ui.answerMs)) },
        cpuMean: +ab.mean(samples.map(sample => sample.totals.cpu)).toFixed(2), workingSetMeanMB: Math.round(ab.mean(samples.map(sample => sample.totals.workingSetKB)) / 1024), workingSetMaxMB: Math.round(Math.max(...samples.map(sample => sample.totals.workingSetKB)) / 1024),
        byType: Object.fromEntries(types.map(type => [type, { cpuMean: +ab.mean(samples.map(sample => sample.totals.byType[type]?.cpu ?? 0)).toFixed(2), workingSetMeanMB: Math.round(ab.mean(samples.map(sample => sample.totals.byType[type]?.workingSetKB ?? 0)) / 1024), processes: first.totals.byType[type].count }])),
      }
    }
    save()
    const w = report.windows.sustained
    if (!w) { console.log(`E3 ${mode.toUpperCase()} ${streams}: too short a run for a summary`); return }
    console.log(`E3 ${mode.toUpperCase()} ${streams}: sustained frame p95 ${w.ui.frameP95Median} ms, long task max ${w.ui.longTaskMax} ms, cpu ${w.cpuMean}, memory ${w.workingSetMeanMB} MB, drop ${JSON.stringify(Object.values(w.perRoom).map(room => +(room.dropRate * 100).toFixed(2)))} %`)
  } })
}

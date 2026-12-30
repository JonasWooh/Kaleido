// E3 真实多路负载: with every decoder in the page's process, do the page and the pictures both stay smooth?
// N rooms play in their columns of a visible window while deterministic chat traffic (stress.cjs's
// generator) arrives: 80 messages per second and room throughout, 500 for 15 s near the end. After 30 s to settle,
// 3 minutes are sampled. One run is one count (`--streams=4|6`). The native pictures (mode A) were removed on 2026-12-18:
// only mode B runs now, and the A/B comparisons recorded before then (summary.cjs) are history.
const assert = require('node:assert/strict')
const { screen } = require('electron')
const createTraffic = require('../stress-traffic.cjs')

//
// Profiling (2026-11-27, where the page's time goes under this load):
//   `--trace=S` records a Chromium trace of S seconds in the sustained traffic and S seconds in the burst instead of
//   sampling, with the JS sampling profiler (trace-summary.cjs reads it). The build then keeps function names.
//   `--throttle=N` slows the page's main thread N times (DevTools CPU throttling), as a slower computer would.
//   `--variant=a,b` switches page features off with injected CSS, to see what each costs: `no-cv` (message rows
//   without content-visibility), `no-anim` (no arrival animation).
//   Each sample also records the rows each column renders, how far its newest row is behind the newest message sent
//   (`lists`), and the seconds since the last keyboard or mouse input (`userIdle`). Findings: docs/ui-frame-rate-2026-11-27.md.
const { join } = require('node:path')
const { writeFileSync } = require('node:fs')
const TRACE_CATEGORIES = ['toplevel', 'devtools.timeline', 'disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.timeline.frame',
  'v8.execute', 'v8', 'blink.user_timing', 'disabled-by-default-v8.cpu_profiler', 'media', 'ipc', 'mojom']

/** The main process's event-loop delay over a window's samples: the worst of their p99s and the longest single delay, ms. */
const loopDelay = samples => { const seen = samples.map(sample => sample.mainLoop).filter(Boolean); return seen.length ? { p99: Math.max(...seen.map(item => item.p99)), max: Math.max(...seen.map(item => item.max)) } : null }

/**
 * macOS: how busy the graphics card is, for the whole machine (the app's share is not told apart), as the driver
 * reports it without administrator rights.
 */
const gpuUse = () => new Promise(resolve => require('node:child_process').execFile('/usr/sbin/ioreg', ['-r', '-d', '1', '-w', '0', '-c', 'IOAccelerator'], { timeout: 1500 }, (error, text) => {
  const read = name => { const found = new RegExp(`"${name}"=(\\d+)`).exec(text ?? ''); return found ? Number(found[1]) : null }
  resolve(error ? null : { device: read('Device Utilization %'), renderer: read('Renderer Utilization %') })
}))

/**
 * macOS: the time the graphics card has worked for each process since it started (ns), as the driver keeps it for every
 * client and Activity Monitor shows it; read without administrator rights. `WindowServer` puts every app's windows on
 * screen, so its share is the whole machine's.
 */
const gpuTimes = () => new Promise(resolve => require('node:child_process').execFile('/usr/sbin/ioreg', ['-r', '-w', '0', '-c', 'IOAccelerator', '-l'], { timeout: 5000, maxBuffer: 64 << 20 }, (error, text) => {
  if (error) { resolve(null); return }
  const byPid = {}
  // One block of properties per client; a client's creator and its usage are lines of the same block.
  for (const block of text.split(/\n(?=[ |]*\+-o )/)) {
    const creator = /"IOUserClientCreator" = "pid (\d+), ([^"]*)"/.exec(block)
    if (!creator) continue
    const ns = [...block.matchAll(/"accumulatedGPUTime"=(\d+)/g)].reduce((sum, found) => sum + Number(found[1]), 0)
    const entry = byPid[creator[1]] ??= { name: creator[2], ns: 0 }
    entry.ns += ns
  }
  resolve(byPid)
}))
/** The graphics card's work between two readings, in ms per second: the app's own processes, and WindowServer. */
const gpuWork = (before, after, seconds, pids) => {
  if (!before || !after) return null
  const spent = test => Object.entries(after).filter(([pid, entry]) => test(pid, entry)).reduce((sum, [pid, entry]) => sum + entry.ns - (before[pid]?.ns ?? 0), 0) / 1e6 / seconds
  return { appMsPerSecond: +spent(pid => pids.includes(Number(pid))).toFixed(2), windowServerMsPerSecond: +spent((_pid, entry) => entry.name === 'WindowServer').toFixed(2) }
}

/**
 * `--layers`: what the display compositor did with each frame for three seconds. On macOS a frame is either handed to
 * CoreAnimation as layers (many candidates, no render pass drawn by Chromium) or drawn whole by Chromium into one
 * surface (one candidate, the root pass drawn with all its quads).
 */
async function layers(session, ab) {
  if (!session.isAttached()) session.attach('1.3')
  const events = []
  const done = new Promise(resolve => {
    const listen = (_event, method, params) => { if (method === 'Tracing.dataCollected') events.push(...params.value); else if (method === 'Tracing.tracingComplete') { session.off('message', listen); resolve() } }
    session.on('message', listen)
  })
  await session.sendCommand('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories: ['viz', 'benchmark'] } })
  await ab.delay(3000)
  await session.sendCommand('Tracing.end'); await done
  const candidates = {}, drawn = {}
  let frames = 0
  for (const event of events) {
    if (event.name === 'DirectRenderer::DrawFrame' && event.ph !== 'E') frames++
    if (event.name === 'DirectRenderer::DrawFrame ProcessForOverlays' && event.args && 'num candidates' in event.args) candidates[event.args['num candidates']] = (candidates[event.args['num candidates']] ?? 0) + 1
    if (event.name === 'DirectRenderer::DrawRenderPass' && event.args?.NumberOfQuads !== undefined) drawn[event.args.NumberOfQuads] = (drawn[event.args.NumberOfQuads] ?? 0) + 1
  }
  return { seconds: 3, frames, overlayCandidatesPerFrame: candidates, quadsPerDrawnRenderPass: drawn }
}

module.exports = async ({ harness, report, save, option, roomIds, real, realSource, output }) => {
  if (option('scenario') === 'mirror-recovery') {
    assert.ok(!real && report.args.includes('--local'), 'mirror-recovery requires --local')
    if (process.platform === 'darwin') assert.ok(report.args.includes('--unseen'), 'mirror-recovery requires --unseen on macOS')
    return harness({ roomIds: [201], research: async context => {
      report.recovery = await require('./mirror-recovery.cjs')(context)
    } })
  }
  if (option('scenario') === 'wall-quality') {
    assert.ok(!real && [4, 6].includes(Number(option('streams'))), 'wall-quality requires --local and 4 or 6 rooms')
    if (process.platform === 'darwin') assert.ok(report.args.includes('--unseen'), 'wall-quality requires --unseen on macOS')
    return require('./wall-quality.cjs')({ harness, report, option, gpuTimes, gpuWork })
  }
  // Same four-stream timing probe as the offscreen replay, on the production renderer. No screen capture.
  if (option('scenario') === 'motion') {
    assert.ok(!real && report.args.includes('--streams=4'), 'motion requires --local --streams=4')
    if (process.platform === 'darwin') assert.ok(report.args.includes('--unseen'), 'motion requires --unseen on macOS')
    return harness({ roomIds: [201, 202, 203, 204], research: async context => {
      report.motion = await require('../motion.cjs')(context, { gpu: true })
    } })
  }
  // Resolution 2 ms; the histogram reports the delay beyond it.
  const loop = require('node:perf_hooks').monitorEventLoopDelay({ resolution: 2 })
  const mode = option('mode', 'b'), streams = Number(option('streams', 4)), seed = Number(option('seed', 20261127))
  const traceSeconds = Number(option('trace', 0)), throttle = Number(option('throttle', 1))
  const variants = (option('variant', '') || '').split(',').filter(Boolean)
  const VARIANT_CSS = { 'no-cv': '.event-list > [data-event-id],.event-chunk{content-visibility:visible!important}', 'no-anim': '.ev-new{animation:none!important}',
    // The copy and +1 buttons at the end of every row, as if they were not there (no style, no boxes).
    'no-actions': '.message-actions{display:none!important}',
    // The two backdrop filters the Mac build leaves out (styles/mac.css): with either on the page Chromium cannot hand
    // the pictures to CoreAnimation as layers of their own. The comparison of 2026-12-18 is this variant against none.
    'backdrop-blur': '.topbar{backdrop-filter:blur(16px) saturate(140%)!important}.entry-hint{backdrop-filter:blur(8px)!important}',
    // The gift hints above the chat without their floating and sliding.
    'no-float': '.gift-ticker,.gift-ticker-line,.gift-ticker-count{animation:none!important;transition:none!important}' }
  // Variants that take style rules away instead of adding some: every rule whose selector matches is deleted from the
  // page's style sheets (2026-12-01: what `:has()` costs each style pass). The page may then look wrong; only its speed is read.
  const VARIANT_DROP = { 'no-has': ':has\\(', 'no-body-has': '^body:has\\(' }
  for (const name of variants) if (!VARIANT_CSS[name] && !VARIANT_DROP[name]) throw new Error(`Unknown --variant ${name}; known: ${[...Object.keys(VARIANT_CSS), ...Object.keys(VARIANT_DROP)].join(', ')}`)
  const settleSeconds = Number(option('settle', 30)), sampleSeconds = Number(option('seconds', 180)), burstSeconds = Math.min(15, Math.floor(sampleSeconds / 4))
  const sustainedRate = Number(option('rate', 80)), burstRate = Number(option('burst', 500))
  const ids = real ? roomIds.slice(0, streams) : [201, 202, 203, 204, 205, 206].slice(0, streams)
  report.setup = { mode, streams, rooms: ids, real, seed, settleSeconds, sampleSeconds, burstSeconds, sustainedRate, burstRate, sampleEveryMs: 2000, hardwareAcceleration: true,
    note: real ? '真实直播，只读拉流' : '本地流演练：流程与真实直播相同，结果不计入验收' }
  await harness({ roomIds: real ? roomIds : undefined, sourceFactory: real ? realSource : undefined, fixture: { width: 1280, height: 720, bitrate: 2500000 }, research: async context => {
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
      const width=Math.floor((inner-gap*(${streams}-1))/${streams})-2,style=document.createElement('style');style.id='e3-columns'
      style.textContent='.rooms{overflow:hidden!important}.room-slot{flex:0 0 '+width+'px!important;width:'+width+'px!important;min-width:0!important}.room-slot .room-column{width:100%!important;min-width:0!important}.room-slot .col-resizer{display:none!important}';document.head.append(style)})()`)
    if (variants.length) {
      await ui.evaluate(`(()=>{const style=document.createElement('style');style.textContent=${JSON.stringify(variants.map(name => VARIANT_CSS[name] ?? '').join('\n'))};document.head.append(style)})()`)
      report.setup.variants = variants
      const drops = variants.map(name => VARIANT_DROP[name]).filter(Boolean)
      if (drops.length) report.setup.droppedRules = await ui.evaluate(`(()=>{const pattern=new RegExp(${JSON.stringify(drops.join('|'))}),dropped=[]
        const walk=owner=>{let rules;try{rules=owner.cssRules}catch{return}
          for(let i=rules.length-1;i>=0;i--){const rule=rules[i];if(rule.selectorText!==undefined&&pattern.test(rule.selectorText)){dropped.push(rule.selectorText);owner.deleteRule(i)}else if(rule.cssRules)walk(rule)}}
        for(const sheet of document.styleSheets)walk(sheet);return dropped})()`)
    }
    // `--pace=N`: milliseconds of a frame spent telling columns of new messages (useRooms.ts); 0 tells all at once.
    // `--pace-share=K`: instead, the part of a frame's own cost its columns may take (the budget adapts; the app's is 0.5).
    if (option('pace') !== undefined || option('pace-share') !== undefined) {
      const pace = { ...(option('pace') !== undefined ? { budgetMs: Number(option('pace')) } : {}), ...(option('pace-share') !== undefined ? { share: Number(option('pace-share')) } : {}) }
      await ui.evaluate(`window.__roomPace=${JSON.stringify(pace)};void 0`)
      report.setup.pace = pace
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
    // Which process is the page in a trace: it decodes every room too.
    report.setup.processes = { page: win.webContents.getOSProcessId(), players: {} }
    if (throttle > 1) {
      const targets = [win.webContents]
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
      // `--view=wall` or `--view=focus`: the same traffic with the pictures in 监控室, or with the first room in focus.
      const view = option('view')
      if (view === 'wall') { await ui.click('.wall-trigger'); await ui.wait('document.querySelector(".app.is-wall")') }
      // The focused room takes the page: the columns' fixed widths above would keep its picture from being laid out.
      else if (view === 'focus') { await ui.evaluate('document.getElementById("e3-columns")?.remove();void 0'); await ui.click(`.room-slot[data-room-id="${ids[0]}"] .focus-toggle`); await ui.wait('document.querySelector(".app.is-focus")') }
      else if (view) throw new Error(`Unknown --view ${view}; known: wall, focus`)
      if (view) report.setup.view = view
      // `--covered=1` (macOS): the window as the page knows it once macOS reports nothing of it on screen (covered whole,
      // on another Space; window-cover.ts). The report is given here as Electron gives it; the window itself stays as it is.
      if (option('covered')) { win.emit('hide'); await ui.wait('document.documentElement.classList.contains("window-hidden")'); report.setup.covered = true }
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
          // `--trace-style`: per-selector matching time (DevTools' "selector stats") and what invalidated style, instead of
          // the JS profiler; both at once would time each other.
          const categories = option('trace-style') ? ['toplevel', 'devtools.timeline', 'disabled-by-default-devtools.timeline', 'blink', 'blink_style', 'disabled-by-default-blink.debug', 'disabled-by-default-devtools.timeline.invalidationTracking'] : TRACE_CATEGORIES
          await session.sendCommand('Tracing.start', { traceConfig: { includedCategories: categories, recordMode: 'recordAsMuchAsPossible' }, transferMode: 'ReturnAsStream', streamFormat: 'json' })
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
      // `--ancestry=1`: for the largest picture, every element from it up to the root with what makes the compositor
      // treat it apart (its own surface, a clip, a stacking context), and whatever lies over the picture.
      if (option('ancestry')) report.ancestry = await ui.evaluate(`(()=>{const plain=new Set(['none','normal','auto','visible','1','0px','static','flat','0s','all'])
        const told=el=>{const s=getComputedStyle(el),o={};for(const k of ['opacity','filter','backdropFilter','maskImage','clipPath','mixBlendMode','isolation','borderRadius','overflow','transform','willChange','contain','position','zIndex','viewTransitionName','perspective','transformStyle','contentVisibility','visibility','animationName']){const v=s[k];if(v&&!plain.has(v))o[k]=v}
          const r=el.getBoundingClientRect();return [el.tagName.toLowerCase()+(typeof el.className==='string'&&el.className.trim()?'.'+el.className.trim().split(/\\s+/).join('.'):''),Math.round(r.width)+'x'+Math.round(r.height),o]}
        const video=[...document.querySelectorAll('video')].sort((a,b)=>b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight)[0],up=[]
        for(let el=video;el;el=el.parentElement)up.push(told(el))
        const r=video.getBoundingClientRect(),over=document.elementsFromPoint(r.x+r.width/2,r.y+r.height/2).map(told)
        const stage=video.parentElement,inside=[...stage.querySelectorAll('*')].concat([...(stage.parentElement?.querySelectorAll('*')??[])]).filter((el,i,all)=>all.indexOf(el)===i).map(told).filter(item=>Object.keys(item[2]).some(k=>['opacity','filter','maskImage','clipPath','mixBlendMode','backdropFilter','willChange','transform','animationName'].includes(k)))
        return {up,over,inside}})()`)
      for (const roomId of ids) await ab.countWaiting(roomId)
      report.samples = []
      loop.enable(); loop.reset()
      const gpuBefore = process.platform === 'darwin' ? await gpuTimes() : null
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
        // How late the main process's event loop ran since the last sample (it batches the chat and carries the streams).
        const mainLoop = { p50: +(loop.percentile(50) / 1e6).toFixed(1), p99: +(loop.percentile(99) / 1e6).toFixed(1), max: +(loop.max / 1e6).toFixed(1) }
        loop.reset()
        report.samples.push({ t: Math.round(t), window, sent, rooms, ui: uiSample, lists, userIdle, mainLoop, totals: ab.totals(processes), ...(process.platform === 'darwin' ? { gpu: await gpuUse() } : {}) })
        // Kept as it goes: an overloaded page (a throttled CPU, say) can stall a sample for minutes, and `--timeout` then
        // ends the run without the summary below.
        save()
        await ab.delay(Math.max(0, 2000 - (performance.now() - at)))
      }
      if (gpuBefore) report.gpuWork = gpuWork(gpuBefore, await gpuTimes(), (performance.now() - started) / 1000, ab.processes().map(item => item.pid))
      if (option('layers')) { report.layers = await layers(win.webContents.debugger, ab); save() }
    } finally { clearInterval(pump) }
    report.messagesSent = sent

    // Per window: drop rate, waits and lowest buffer per room; the page's frame gaps, long tasks and answers; processes.
    report.windows = {}
    for (const name of ['sustained', 'burst', 'after burst']) {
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
        // Low frames: every sampled second's frame gaps pooled (ab.lows), and the long tasks (over 50 ms) per sampled second.
        lows: ab.lows(samples.map(sample => sample.ui.gaps ?? [])),
        longTasks: { perSecond: +ab.mean(samples.map(sample => sample.ui.longTasks)).toFixed(2), msPerSecond: Math.round(ab.mean(samples.map(sample => sample.ui.longTaskTotal ?? 0))) },
        mainLoop: loopDelay(samples),
        ui: { frameP95Median: ab.percentile(p95s, 0.5), frameP95Worst: Math.max(...p95s), frameMax: Math.max(...samples.map(sample => sample.ui.frameMax ?? 0)), longTaskMax: Math.max(...samples.map(sample => sample.ui.longTaskMax)),
          answerMsMedian: ab.percentile(samples.map(sample => sample.ui.answerMs), 0.5), answerMsMax: Math.max(...samples.map(sample => sample.ui.answerMs)) },
        ...(samples.some(sample => sample.gpu) ? { gpuDeviceMean: +ab.mean(samples.map(sample => sample.gpu?.device ?? 0)).toFixed(1), gpuRendererMean: +ab.mean(samples.map(sample => sample.gpu?.renderer ?? 0)).toFixed(1) } : {}),
        cpuMean: +ab.mean(samples.map(sample => sample.totals.cpu)).toFixed(2), workingSetMeanMB: Math.round(ab.mean(samples.map(sample => sample.totals.workingSetKB)) / 1024), workingSetMaxMB: Math.round(Math.max(...samples.map(sample => sample.totals.workingSetKB)) / 1024),
        byType: Object.fromEntries(types.map(type => [type, { cpuMean: +ab.mean(samples.map(sample => sample.totals.byType[type]?.cpu ?? 0)).toFixed(2), workingSetMeanMB: Math.round(ab.mean(samples.map(sample => sample.totals.byType[type]?.workingSetKB ?? 0)) / 1024), processes: first.totals.byType[type].count }])),
      }
    }
    save()
    const w = report.windows.sustained
    if (!w) { console.log(`E3 ${mode.toUpperCase()} ${streams}: too short a run for a summary`); return }
    for (const [name, window] of Object.entries(report.windows)) if (window.lows) console.log(`E3 lows ${name}: ${window.lows.fps} fps, 1% low ${window.lows.low1}, 0.1% low ${window.lows.low01}, gap p99 ${window.lows.p99} ms, max ${window.lows.max} ms, stutters ${window.lows.stuttersPerSecond}/s, long tasks ${window.longTasks.perSecond}/s (${window.longTasks.msPerSecond} ms/s), main loop p99 ${window.mainLoop?.p99} max ${window.mainLoop?.max} ms`)
    console.log(`E3 ${mode.toUpperCase()} ${streams}: sustained frame p95 ${w.ui.frameP95Median} ms, long task max ${w.ui.longTaskMax} ms, cpu ${w.cpuMean}, memory ${w.workingSetMeanMB} MB, drop ${JSON.stringify(Object.values(w.perRoom).map(room => +(room.dropRate * 100).toFixed(2)))} %`)
  } })
}

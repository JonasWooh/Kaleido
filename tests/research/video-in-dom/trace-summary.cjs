// Where a page's time goes, from the traces `e3 --trace=S` records (2026-11-27).
//   bun tests/research/video-in-dom/trace-summary.cjs test-results/video-in-dom/e3/<name>.json [--top=25]
// For each trace of the run: per process (the page; in the native mode each player page), how busy its main thread
// was, split into script, style, layout, paint, GC, media and the rest (self time of the trace events, the way
// DevTools' summary splits it, approximately), how busy its other threads were, and the JS functions and files that
// took the most time (the V8 sampling profiler in the trace).
const { readFileSync } = require('node:fs')
const { basename, resolve } = require('node:path')

const args = process.argv.slice(2), reportFile = args.find(arg => !arg.startsWith('--'))
const top = Number(args.find(arg => arg.startsWith('--top='))?.slice(6) ?? 25)
if (!reportFile) throw new Error('Usage: bun trace-summary.cjs <e3 report.json> [--top=25]')
const report = JSON.parse(readFileSync(resolve(reportFile), 'utf8'))
if (!report.traces) throw new Error('This run recorded no traces (run e3 with --trace=S)')

const CATEGORIES = [
  ['gc', /GC|Scavenge|MarkCompact|MinorMS|BlinkGC|ThreadState::|V8\.GC/],
  ['style', /^(UpdateLayoutTree|RecalculateStyles|ScheduleStyleRecalculation|StyleInvalidator|ParseAuthorStyleSheet|StyleEngine)/],
  ['layout', /^(Layout|InvalidateLayout|UpdateLayerTree|HitTest|IntersectionObserverController|LayoutShift)/],
  ['paint', /^(PrePaint|Paint|PaintImage|Layerize|CompositeLayers|Commit|UpdateLayer|ScrollLayer|Decode|Raster|LocalFrameView::(RunPaint|RunPrePaint|UpdateAllLifecycle)|PaintArtifact)/],
  ['media', /Media|SourceBuffer|WebMediaPlayer|Demux|VideoFrame|HTMLMediaElement|MSE/],
  ['script', /^(FunctionCall|EvaluateScript|v8\.|V8\.|TimerFire|EventDispatch|FireAnimationFrame|FireIdleCallback|RunMicrotasks|ProfileCall|ResizeObserver|MutationObserver|PostMessage|MessagePort|XHR|ParseHTML)/],
  ['ipc', /mojo|Mojo|IPC|Receive mojo message|ChannelAssociatedGroupController|SimpleWatcher/],
]
const categoryOf = name => CATEGORIES.find(([, pattern]) => pattern.test(name))?.[0] ?? 'other'
const ms = value => +(value / 1000).toFixed(1)
const pct = (part, whole) => whole ? `${(part / whole * 100).toFixed(1)}%` : '—'

function summarize(file, processes) {
  const data = JSON.parse(readFileSync(file, 'utf8'))
  const events = Array.isArray(data) ? data : data.traceEvents
  const threadNames = new Map()
  let first = Infinity, last = -Infinity
  for (const event of events) {
    if (event.ph === 'M' && event.name === 'thread_name') threadNames.set(`${event.pid}:${event.tid}`, event.args.name)
    if (typeof event.ts === 'number' && event.ts > 0) { first = Math.min(first, event.ts); last = Math.max(last, event.ts + (event.dur ?? 0)) }
  }
  const wall = last - first
  // Complete events per thread, with B/E pairs turned into complete ones.
  const byThread = new Map(), open = new Map()
  const push = (key, event) => { const list = byThread.get(key) ?? []; list.push(event); byThread.set(key, list) }
  for (const event of events) {
    const key = `${event.pid}:${event.tid}`
    if (event.ph === 'X' && typeof event.dur === 'number') push(key, { name: event.name, ts: event.ts, dur: event.dur })
    else if (event.ph === 'B') { const stack = open.get(key) ?? []; stack.push(event); open.set(key, stack) }
    else if (event.ph === 'E') { const begin = open.get(key)?.pop(); if (begin) push(key, { name: begin.name, ts: begin.ts, dur: event.ts - begin.ts }) }
  }
  // Self time per category: an event's duration minus the durations of the events inside it.
  const threadSummary = key => {
    const list = (byThread.get(key) ?? []).sort((a, b) => a.ts - b.ts || b.dur - a.dur)
    const self = {}, stack = []
    let busy = 0, tasks = 0, longest = 0, over16 = 0, over50 = 0
    const close = until => {
      while (stack.length && stack.at(-1).end <= until) {
        const done = stack.pop()
        self[done.category] = (self[done.category] ?? 0) + Math.max(0, done.dur - done.children)
      }
    }
    for (const event of list) {
      close(event.ts)
      const entry = { ...event, end: event.ts + event.dur, children: 0, category: /RunTask$/.test(event.name) ? 'other' : categoryOf(event.name) }
      if (stack.length) stack.at(-1).children += event.dur
      else {
        // An outermost event is one task (RunTask in DevTools' recording, ThreadControllerImpl::RunTask otherwise).
        busy += event.dur; tasks++; longest = Math.max(longest, event.dur)
        if (event.dur > 16_000) over16++
        if (event.dur > 50_000) over50++
      }
      stack.push(entry)
    }
    close(Infinity)
    return { busy, tasks, longest, over16, over50, self }
  }
  // The V8 sampling profiler: self time per function and per script, per profiled thread. A profile's chunks come from
  // the profiler's own thread; its `Profile` event names the thread that was sampled.
  const profiles = new Map(), sampledThread = new Map()
  for (const event of events) if (event.name === 'Profile' && event.ph === 'P') sampledThread.set(`${event.pid}:${event.id}`, event.tid)
  for (const event of events) {
    if (event.name !== 'ProfileChunk' || !event.args?.data) continue
    const key = `${event.pid}:${event.id}`
    const profile = profiles.get(key) ?? { pid: event.pid, tid: sampledThread.get(key) ?? event.tid, nodes: new Map(), self: new Map() }
    profiles.set(key, profile)
    const { cpuProfile, timeDeltas = [] } = event.args.data
    for (const node of cpuProfile?.nodes ?? []) profile.nodes.set(node.id, node)
    const samples = cpuProfile?.samples ?? []
    for (let i = 0; i < samples.length; i++) profile.self.set(samples[i], (profile.self.get(samples[i]) ?? 0) + Math.max(0, timeDeltas[i] ?? 0))
  }
  const hotspots = pid => {
    const functions = new Map(), files = new Map()
    let total = 0
    for (const profile of profiles.values()) {
      if (profile.pid !== pid || threadNames.get(`${profile.pid}:${profile.tid}`) !== 'CrRendererMain') continue
      for (const [id, time] of profile.self) {
        const frame = profile.nodes.get(id)?.callFrame ?? {}
        const special = /^\((idle|program|root)\)$/.test(frame.functionName ?? '')
        if (special) continue
        total += time
        const file = frame.url ? basename(frame.url.split('?')[0]) : frame.functionName?.startsWith('(') ? frame.functionName : '(native)'
        const fn = `${frame.functionName || '(anonymous)'}  ${file}${frame.url ? `:${(frame.lineNumber ?? 0) + 1}` : ''}`
        functions.set(fn, (functions.get(fn) ?? 0) + time)
        files.set(file, (files.get(file) ?? 0) + time)
      }
    }
    const sorted = map => [...map].sort((a, b) => b[1] - a[1])
    return { total, functions: sorted(functions).slice(0, top), files: sorted(files).slice(0, 12) }
  }

  const lines = [`trace ${basename(file)}: ${ms(wall)} ms`]
  const labelled = [['page', processes.page], ...Object.entries(processes.players ?? {}).map(([room, pid]) => [`player ${room}`, pid])]
  for (const [label, pid] of labelled) {
    const threads = [...threadNames].filter(([key]) => key.startsWith(`${pid}:`))
    const main = threads.find(([, name]) => name === 'CrRendererMain')
    if (!main) { lines.push(`  ${label} (pid ${pid}): no main thread in the trace`); continue }
    const summary = threadSummary(main[0])
    const parts = Object.entries(summary.self).sort((a, b) => b[1] - a[1]).map(([name, time]) => `${name} ${ms(time)} ms (${pct(time, wall)})`).join(', ')
    lines.push(`  ${label} (pid ${pid}) main thread busy ${ms(summary.busy)} ms = ${pct(summary.busy, wall)} of the time; ${summary.tasks} tasks, longest ${ms(summary.longest)} ms, ${summary.over16} over 16 ms, ${summary.over50} over 50 ms`)
    lines.push(`    by kind (self time): ${parts}`)
    const others = threads.filter(([key, name]) => key !== main[0] && /Worker|Compositor|Media|Video|Audio/i.test(name)).map(([key, name]) => [name, threadSummary(key).busy]).filter(([, busy]) => busy > 0)
    if (others.length) lines.push(`    other threads busy: ${others.sort((a, b) => b[1] - a[1]).slice(0, 8).map(([name, busy]) => `${name} ${ms(busy)} ms (${pct(busy, wall)})`).join(', ')}`)
    if (label === 'page' || labelled.length <= 2) {
      const hot = hotspots(pid)
      if (hot.total) {
        lines.push(`    JS on the main thread (sampled): ${ms(hot.total)} ms; by file: ${hot.files.map(([name, time]) => `${name} ${pct(time, hot.total)}`).join(', ')}`)
        for (const [name, time] of hot.functions) lines.push(`      ${String(ms(time)).padStart(7)} ms  ${pct(time, hot.total).padStart(6)}  ${name}`)
      }
    }
  }
  return lines.join('\n')
}

console.log(`${report.setup.mode.toUpperCase()} · ${report.setup.streams} rooms · throttle ${report.setup.throttle?.rate ?? 1}× · ${report.loading}`)
for (const [name, trace] of Object.entries(report.traces)) {
  console.log(`\n== ${name} (${trace.rate} messages per second and room; frames before ${trace.frames.before.frames}/s p95 ${trace.frames.before.frameP95} ms, after ${trace.frames.after.frames}/s p95 ${trace.frames.after.frameP95} ms)`)
  console.log(summarize(trace.file, report.setup.processes))
}

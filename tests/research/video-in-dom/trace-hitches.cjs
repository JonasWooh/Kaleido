// What the page's longest tasks are made of, from the traces `e3 --trace=S` records (2026-12-01, low frames).
//   bun tests/research/video-in-dom/trace-hitches.cjs test-results/video-in-dom/e3/<name>.json [--over=8] [--top=12]
// For each trace: the main thread's tasks longer than `--over` ms, how often they come, when they start within the
// 100 ms batch cycle, and for the longest ones the events inside them by self time. Also the gaps between the frames the
// main thread began (BeginMainThreadFrame), which is what requestAnimationFrame sees.
const { readFileSync } = require('node:fs')
const { basename, resolve } = require('node:path')
const args = process.argv.slice(2), reportFile = args.find(arg => !arg.startsWith('--'))
const number = (name, fallback) => Number(args.find(arg => arg.startsWith(`--${name}=`))?.split('=')[1] ?? fallback)
const over = number('over', 8) * 1000, top = number('top', 12)
if (!reportFile) throw new Error('Usage: bun trace-hitches.cjs <e3 report.json> [--over=8] [--top=12]')
const report = JSON.parse(readFileSync(resolve(reportFile), 'utf8'))
if (!report.traces) throw new Error('This run recorded no traces (run e3 with --trace=S)')
const ms = value => +(value / 1000).toFixed(1)
const percentile = (sorted, p) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] : 0

function hitches(file, pid) {
  const data = JSON.parse(readFileSync(file, 'utf8')), events = Array.isArray(data) ? data : data.traceEvents
  let tid
  for (const event of events) if (event.ph === 'M' && event.name === 'thread_name' && event.pid === pid && event.args.name === 'CrRendererMain') tid = event.tid
  const list = [], open = [], frames = []
  for (const event of events) {
    if (event.pid !== pid || event.tid !== tid) continue
    if (event.name === 'BeginMainThreadFrame') frames.push(event.ts)
    if (event.ph === 'X' && typeof event.dur === 'number') list.push({ name: event.name, ts: event.ts, dur: event.dur, args: event.args })
    else if (event.ph === 'B') open.push(event)
    else if (event.ph === 'E') { const begin = open.pop(); if (begin) list.push({ name: begin.name, ts: begin.ts, dur: event.ts - begin.ts, args: begin.args }) }
  }
  list.sort((a, b) => a.ts - b.ts || b.dur - a.dur)
  // Tasks (outermost events) with the self time of what ran inside them.
  const tasks = [], stack = []
  const close = until => { while (stack.length && stack.at(-1).end <= until) { const done = stack.pop(); const self = Math.max(0, done.dur - done.children); if (!/RunTask$/.test(done.name)) done.task.inside.set(done.name, (done.task.inside.get(done.name) ?? 0) + self) } }
  for (const event of list) {
    close(event.ts)
    const entry = { ...event, end: event.ts + event.dur, children: 0 }
    if (stack.length) { stack.at(-1).children += event.dur; entry.task = stack[0].task }
    else { entry.task = { ts: event.ts, dur: event.dur, inside: new Map(), scripts: new Set() }; tasks.push(entry.task) }
    const url = event.args?.data?.url ?? event.args?.data?.scriptName
    if (event.name === 'FunctionCall' && url) entry.task.scripts.add(`${event.args.data.functionName || '(anonymous)'} ${basename(String(url).split('?')[0])}:${(event.args.data.lineNumber ?? 0) + 1}`)
    stack.push(entry)
  }
  close(Infinity)
  const first = list[0]?.ts ?? 0, wall = (list.at(-1)?.ts ?? 0) - first
  const long = tasks.filter(task => task.dur >= over).sort((a, b) => b.dur - a.dur)
  const durations = tasks.map(task => task.dur).sort((a, b) => a - b)
  const lines = [`trace ${basename(file)}: ${ms(wall)} ms, ${tasks.length} tasks, p99 ${ms(percentile(durations, 0.99))} ms, longest ${ms(durations.at(-1) ?? 0)} ms`]
  lines.push(`  tasks of ${ms(over)} ms or more: ${long.length} (${(long.length * 1e6 / wall).toFixed(1)} per second, ${ms(long.reduce((sum, task) => sum + task.dur, 0) * 1e6 / wall)} ms per second)`)
  // What they are made of, all together.
  const makeup = new Map()
  for (const task of long) for (const [name, time] of task.inside) makeup.set(name, (makeup.get(name) ?? 0) + time)
  const total = [...makeup.values()].reduce((sum, time) => sum + time, 0)
  lines.push(`  inside them (self time): ${[...makeup].sort((a, b) => b[1] - a[1]).slice(0, top).map(([name, time]) => `${name} ${(time / total * 100).toFixed(0)}%`).join(', ')}`)
  // Spacing between their starts: a peak at 100 ms is the batch.
  const starts = long.map(task => task.ts).sort((a, b) => a - b), spacing = starts.slice(1).map((ts, index) => ts - starts[index]).sort((a, b) => a - b)
  if (spacing.length) lines.push(`  time between their starts: p10 ${ms(percentile(spacing, 0.1))}, p50 ${ms(percentile(spacing, 0.5))}, p90 ${ms(percentile(spacing, 0.9))} ms`)
  for (const task of long.slice(0, top)) {
    lines.push(`    ${String(ms(task.dur)).padStart(6)} ms at ${String(ms(task.ts - first)).padStart(8)} ms: ${[...task.inside].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([name, time]) => `${name} ${ms(time)}`).join(', ')}${task.scripts.size ? ` | ${[...task.scripts].slice(0, 3).join('; ')}` : ''}`)
  }
  const gaps = frames.sort((a, b) => a - b).slice(1).map((ts, index) => ts - frames[index]).sort((a, b) => a - b)
  if (gaps.length) lines.push(`  main-thread frames: ${frames.length} (${(frames.length * 1e6 / wall).toFixed(0)} per second), gaps p50 ${ms(percentile(gaps, 0.5))}, p95 ${ms(percentile(gaps, 0.95))}, p99 ${ms(percentile(gaps, 0.99))}, max ${ms(gaps.at(-1))} ms; over 12 ms: ${(gaps.filter(gap => gap > 12000).length * 1e6 / wall).toFixed(1)} per second`)
  return lines.join('\n')
}

console.log(`${report.setup.mode.toUpperCase()} · ${report.setup.streams} rooms · throttle ${report.setup.throttle?.rate ?? 1}× · ${report.loading}`)
for (const [name, trace] of Object.entries(report.traces)) {
  console.log(`\n== ${name} (${trace.rate} messages per second and room)`)
  console.log(hitches(trace.file, report.setup.processes.page))
}

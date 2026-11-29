// Compares the A and B runs of E3 and E4 by section 7.2 of docs/plan-video-in-dom-2026-11-26.md and writes summary.json.
const { readdirSync, readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const mean = values => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null
const read = (dir, prefix) => readdirSync(dir).filter(name => name.startsWith(prefix + 'run-') && /^run-\d+-[ab].*\.json$/.test(name.slice(prefix.length)) && !name.endsWith('-frames.json')).sort().map(name => ({ name, ...JSON.parse(readFileSync(join(dir, name), 'utf8')) }))

function e3(runs) {
  const groups = {}
  for (const count of [...new Set(runs.map(run => run.setup.streams))]) {
    const of = mode => runs.filter(run => run.setup.streams === count && run.setup.mode === mode && run.windows && !run.error)
    const a = of('a'), b = of('b'), group = groups[count] = { runs: { a: a.map(run => run.name), b: b.map(run => run.name) }, windows: {} }
    if (!a.length || !b.length) { group.verdict = 'incomplete'; continue }
    for (const name of ['sustained', 'burst']) {
      const pick = (list, read) => mean(list.map(run => read(run.windows[name])).filter(value => value !== null && value !== undefined))
      const rooms = a[0].setup.rooms
      const drop = Object.fromEntries(rooms.map(roomId => [roomId, { a: pick(a, w => w.perRoom[roomId]?.dropRate), b: pick(b, w => w.perRoom[roomId]?.dropRate), bWorst: Math.max(...b.map(run => run.windows[name].perRoom[roomId]?.dropRate ?? 0)) }]))
      const figures = {
        dropRate: drop,
        waiting: { a: pick(a, w => Object.values(w.perRoom).reduce((sum, room) => sum + room.waiting, 0)), b: pick(b, w => Object.values(w.perRoom).reduce((sum, room) => sum + room.waiting, 0)) },
        minBuffer: { a: Math.min(...a.flatMap(run => Object.values(run.windows[name].perRoom).map(room => room.minBuffer))), b: Math.min(...b.flatMap(run => Object.values(run.windows[name].perRoom).map(room => room.minBuffer))) },
        frameP95: { a: pick(a, w => w.ui.frameP95Median), b: pick(b, w => w.ui.frameP95Median) },
        longTaskMax: { a: Math.max(...a.map(run => run.windows[name].ui.longTaskMax)), b: Math.max(...b.map(run => run.windows[name].ui.longTaskMax)) },
        answerMsMax: { a: Math.max(...a.map(run => run.windows[name].ui.answerMsMax)), b: Math.max(...b.map(run => run.windows[name].ui.answerMsMax)) },
        cpu: { a: pick(a, w => w.cpuMean), b: pick(b, w => w.cpuMean) }, memoryMB: { a: pick(a, w => w.workingSetMeanMB), b: pick(b, w => w.workingSetMeanMB) },
        byType: Object.fromEntries([...new Set([...a, ...b].flatMap(run => Object.keys(run.windows[name].byType)))].map(type => [type, {
          cpu: { a: pick(a, w => w.byType[type]?.cpuMean ?? 0), b: pick(b, w => w.byType[type]?.cpuMean ?? 0) }, memoryMB: { a: pick(a, w => w.byType[type]?.workingSetMeanMB ?? 0), b: pick(b, w => w.byType[type]?.workingSetMeanMB ?? 0) } }])),
      }
      const checks = {
        'B 每路丢帧率 < 1%': Object.values(drop).every(room => room.bWorst < 0.01),
        'B 每路丢帧率 ≤ A + 0.2 个百分点': Object.values(drop).every(room => room.b <= room.a + 0.002),
        'B 界面帧间隔 p95 ≤ A × 1.1': figures.frameP95.b <= figures.frameP95.a * 1.1,
        'B 长任务最大值 ≤ 500 ms': figures.longTaskMax.b <= 500,
        'B 内存合计 ≤ A': figures.memoryMB.b <= figures.memoryMB.a,
        'B CPU 合计 ≤ A × 1.1': figures.cpu.b <= figures.cpu.a * 1.1,
      }
      group.windows[name] = { figures, checks, pass: Object.values(checks).every(Boolean) }
    }
    group.verdict = Object.values(group.windows).every(window => window.pass) ? 'pass' : 'fail'
  }
  return { groups, verdict: Object.values(groups).every(group => group.verdict === 'pass') ? 'pass' : Object.values(groups).some(group => group.verdict === 'fail') ? 'fail' : 'incomplete' }
}

function e4(runs) {
  const a = runs.filter(run => run.setup.mode === 'a' && run.phases?.length === 4), b = runs.filter(run => run.setup.mode === 'b' && run.phases?.length === 4)
  const result = { runs: { a: a.map(run => run.name), b: b.map(run => run.name) }, phases: [] }
  if (!a.length || !b.length) return { ...result, verdict: 'incomplete' }
  for (let index = 0; index < 4; index++) {
    const of = list => list.map(run => run.phases[index]), pa = of(a), pb = of(b)
    const figures = { hearing: pb[0].hearing, state: pb[0].state, seconds: pb[0].seconds,
      fps: { a: mean(pa.map(p => p.fps)), b: mean(pb.map(p => p.fps)) }, maxNoNewFrameMs: { a: Math.max(...pa.map(p => p.maxNoNewFrameMs)), b: Math.max(...pb.map(p => p.maxNoNewFrameMs)) },
      sourceStalls: { a: pa.reduce((sum, p) => sum + p.sourceStalledAt.length, 0), b: pb.reduce((sum, p) => sum + p.sourceStalledAt.length, 0) },
      bufferMaxAhead: { a: Math.max(...pa.map(p => p.buffer.maxAhead ?? 0)), b: Math.max(...pb.map(p => p.buffer.maxAhead ?? 0)) },
      cpu: { a: mean(pa.map(p => p.cpuMean)), b: mean(pb.map(p => p.cpuMean)) }, memoryMB: { a: mean(pa.map(p => p.workingSetMeanMB)), b: mean(pb.map(p => p.workingSetMeanMB)) } }
    const checks = {
      'B 持续出帧且最长无新帧时间在阈值内': pb.every(p => p.checks.keepsShowingFrames),
      'B 缓冲 ≤ 延迟目标 + 1 秒': pb.every(p => p.checks.bufferWithinTargetPlusOne),
      'B 延迟控制继续运行（每秒 4 次的控制循环不少于名义次数的 80%）': pb.every(p => p.checks.latencyControlKeepsRunning),
      'B 恢复后画面和界面回到原状态': pb.every(p => p.checks.returnsToNormal),
      ...(figures.state === 'minimized' ? { 'B 最小化期间 CPU 合计 ≤ A × 1.2': figures.cpu.b <= figures.cpu.a * 1.2 } : {}),
    }
    result.phases.push({ figures, checks, pass: Object.values(checks).every(Boolean) })
  }
  // The short schedule's long B run (`--hearing=muted`, the planned 15 + 5 minutes): the same checks, and its minimized
  // CPU against A's minimized stretch with a muted source.
  const long = runs.filter(run => run.setup.mode === 'b' && run.phases?.length && run.phases.length !== 4)
  const aMutedMinimized = mean(a.map(run => run.phases[2].cpuMean))
  result.long = long.map(run => ({ name: run.name, phases: run.phases.map(p => {
    const checks = {
      'B 持续出帧且最长无新帧时间在阈值内': p.checks.keepsShowingFrames,
      'B 缓冲 ≤ 延迟目标 + 1 秒': p.checks.bufferWithinTargetPlusOne,
      'B 延迟控制继续运行（每秒 4 次的控制循环不少于名义次数的 80%）': p.checks.latencyControlKeepsRunning,
      'B 恢复后画面和界面回到原状态': p.checks.returnsToNormal,
      ...(p.state === 'minimized' ? { 'B 最小化期间 CPU 合计 ≤ A（同为源静音、最小化）× 1.2': p.cpuMean <= aMutedMinimized * 1.2 } : {}),
    }
    return { hearing: p.hearing, state: p.state, seconds: p.seconds, fps: p.fps, maxNoNewFrameMs: p.maxNoNewFrameMs, sourceStalls: p.sourceStalledAt.length,
      bufferMaxAhead: p.buffer.maxAhead, latencyShare: p.latencyControl?.share, cpu: p.cpuMean, cpuA: aMutedMinimized, memoryMB: p.workingSetMeanMB, checks, pass: Object.values(checks).every(Boolean) }
  }) }))
  const longPass = result.long.every(run => run.phases.every(phase => phase.pass))
  return { ...result, verdict: result.phases.every(phase => phase.pass) && longPass ? 'pass' : 'fail' }
}

/** E7: per movement, the p95 of the page's frame intervals. B must not be worse than A; 5% is allowed as measuring noise. */
function e7(runs) {
  const a = runs.filter(run => run.setup.mode === 'a' && run.movements), b = runs.filter(run => run.setup.mode === 'b' && run.movements)
  const result = { runs: { a: a.map(run => run.name), b: b.map(run => run.name) }, tolerance: 'B 的 p95 ≤ A 的 p95 × 1.05（5% 测量噪声容差，写在脚本里，早于首次运行）', movements: {} }
  if (!a.length || !b.length) return { ...result, verdict: 'incomplete' }
  for (const name of Object.keys(b[0].movements)) {
    const figures = { p95: { a: mean(a.map(run => run.movements[name].p95)), b: mean(b.map(run => run.movements[name].p95)) }, p50: { a: mean(a.map(run => run.movements[name].p50)), b: mean(b.map(run => run.movements[name].p50)) },
      max: { a: Math.max(...a.map(run => run.movements[name].max)), b: Math.max(...b.map(run => run.movements[name].max)) },
      // Not part of the plan's criterion, but what a viewer can see: frames longer than one 60 Hz frame, and than two.
      over17ms: { a: a.reduce((sum, run) => sum + (run.movements[name].over17ms ?? 0), 0), b: b.reduce((sum, run) => sum + (run.movements[name].over17ms ?? 0), 0) }, over34ms: { a: a.reduce((sum, run) => sum + run.movements[name].over34ms, 0), b: b.reduce((sum, run) => sum + run.movements[name].over34ms, 0) },
      frames: { a: a.reduce((sum, run) => sum + run.movements[name].frames, 0), b: b.reduce((sum, run) => sum + run.movements[name].frames, 0) }, sourceNotLaidOutFrames: b.reduce((sum, run) => sum + (run.movements[name].sourceNotLaidOutFrames ?? 0), 0) }
    result.movements[name] = { ...figures, pass: figures.p95.b <= figures.p95.a * 1.05 && figures.sourceNotLaidOutFrames === 0 }
  }
  result.dialog = { a: a[0].observations?.dialog, b: b[0].observations?.dialog }
  return { ...result, verdict: Object.values(result.movements).every(item => item.pass) ? 'automatic part passed; judgement by eye pending' : 'fail' }
}

module.exports = (experiment, dir, prefix = '') => {
  const runs = read(dir, prefix)
  const summary = { experiment, at: new Date().toISOString(), rehearsal: runs.some(run => run.setup?.real === false), order: runs.map(run => run.name), ...(experiment === 'e3' ? e3(runs) : experiment === 'e7' ? e7(runs) : e4(runs)) }
  if (summary.rehearsal) summary.note = '含本地流演练的运行：只说明流程可执行，不计入验收；验收需要 KALEIDO_PROBE_ROOMS 下的真实直播运行。'
  writeFileSync(join(dir, prefix + 'summary.json'), JSON.stringify(summary, null, 2))
  return summary
}

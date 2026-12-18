// Compares the A and B runs of E3 and E4 by section 7.2 of docs/plan-video-in-dom-2026-11-26.md and writes summary.json.
// Mode A was removed on 2026-12-18 and the runner no longer calls this: it only reads runs recorded before then, as
// `require('./summary.cjs')(experiment, dir, prefix, comparisonId, runs)`.
const { readdirSync, readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { isDeepStrictEqual } = require('node:util')
const mean = values => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null
const nonnegative = value => Number.isFinite(value) && value >= 0
const positive = value => nonnegative(value) && value > 0
const read = (dir, prefix) => readdirSync(dir).filter(name => name.startsWith(prefix + 'run-') && /^run-\d+-[ab].*\.json$/.test(name.slice(prefix.length)) && !name.endsWith('-frames.json'))
  .sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).map(name => ({ ...JSON.parse(readFileSync(join(dir, name), 'utf8')), name }))
const same = values => values.every(value => isDeepStrictEqual(value, values[0]))
const abba = runs => runs.map(run => run.setup.mode).join('') === 'abba'
const verdict = values => ['invalid', 'fail', 'incomplete'].find(status => values.includes(status)) ?? (values.length ? 'pass' : 'incomplete')
const roomSetup = run => {
  const { rooms, window, real, quality } = run.setup
  return { rooms, window, real, quality: rooms.map(id => {
    const { qn, width, height, latency } = quality?.[id] ?? {}
    return { qn, width, height, latency }
  }), loading: run.loading, placement: run.placement, electron: run.electron, chrome: run.chrome, gpu: run.gpu }
}
const hasQuality = run => roomSetup(run).quality.every(quality => [quality.qn, quality.width, quality.height].every(positive))
const stages = ['sustained', 'burst']

function hasWindow(window, rooms) {
  return window && Number.isSafeInteger(window.samples) && window.samples >= 2 &&
    [window.ui?.frameP95Median, window.seconds].every(positive) &&
    [window.ui?.longTaskMax, window.ui?.answerMsMax, window.cpuMean, window.workingSetMeanMB].every(nonnegative) &&
    window.byType && rooms.every(id => {
      const room = window.perRoom?.[id]
      return room && Number.isSafeInteger(room.frames) && room.frames > 0 &&
        [room.dropRate, room.waiting, room.minBuffer].every(nonnegative) && room.dropRate <= 1
    })
}

function e3(runs) {
  const groups = {}
  for (const count of [...new Set(runs.map(run => run.setup.streams))]) {
    const groupRuns = runs.filter(run => run.setup.streams === count)
    const of = mode => groupRuns.filter(run => run.setup.mode === mode)
    const a = of('a'), b = of('b'), group = groups[count] = { runs: { a: a.map(run => run.name), b: b.map(run => run.name) }, windows: {} }
    if (groupRuns.length < 4 || groupRuns.some(run => run.error || !hasQuality(run) ||
      stages.some(name => !hasWindow(run.windows?.[name], run.setup.rooms)))) { group.verdict = 'incomplete'; continue }
    if (!abba(groupRuns) || groupRuns.some(run => run.setup.rooms.length !== count) || !same(groupRuns.map(run => {
      const { seed, layout, hardwareAcceleration, sampleSeconds, settleSeconds, burstSeconds, sustainedRate, burstRate, sampleEveryMs, variants, throttle } = run.setup
      return { ...roomSetup(run), seed, layout, hardwareAcceleration, sampleSeconds, settleSeconds, burstSeconds, sustainedRate,
        burstRate, sampleEveryMs, variants, throttle: throttle?.rate }
    }))) { group.verdict = 'invalid'; continue }
    for (const name of stages) {
      const pick = (list, read) => mean(list.map(run => read(run.windows[name])))
      const rooms = a[0].setup.rooms
      const drop = Object.fromEntries(rooms.map(roomId => [roomId, { a: pick(a, w => w.perRoom[roomId].dropRate), b: pick(b, w => w.perRoom[roomId].dropRate), bWorst: Math.max(...b.map(run => run.windows[name].perRoom[roomId].dropRate)) }]))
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
  return { groups, verdict: verdict(Object.values(groups).map(group => group.verdict)) }
}

const phaseChecks = ['keepsShowingFrames', 'bufferWithinTargetPlusOne', 'latencyControlKeepsRunning', 'returnsToNormal']
const hasPhase = phase => phase && [phase.frames, phase.fps, phase.seconds].every(positive) &&
  [phase.maxNoNewFrameMs, phase.buffer?.maxAhead, phase.buffer?.maxTarget, phase.cpuMean, phase.workingSetMeanMB].every(nonnegative) &&
  Array.isArray(phase.sourceStalledAt) && phaseChecks.every(key => typeof phase.checks?.[key] === 'boolean')
const phasePlan = phase => ({ hearing: phase.hearing, state: phase.state, seconds: phase.seconds })

function e4(runs) {
  const a = runs.filter(run => run.setup.mode === 'a' && run.phases?.length === 4), b = runs.filter(run => run.setup.mode === 'b' && run.phases?.length === 4)
  const result = { runs: { a: a.map(run => run.name), b: b.map(run => run.name) }, phases: [] }
  const short = runs[0]?.setup.schedule === 'short'
  const long = runs.filter(run => !a.includes(run) && !b.includes(run))
  if (runs.length < (short ? 3 : 4) || runs.some(run => run.error || !hasQuality(run) || !run.phases?.every(hasPhase))) {
    return { ...result, verdict: 'incomplete' }
  }
  const phaseStates = run => run.phases.map(phase => phase.state).join(',')
  if (!same(runs.map(run => ({ ...roomSetup(run), schedule: run.setup.schedule, warmup: run.setup.warmupSeconds, sampleEveryMs: run.setup.sampleEveryMs }))) ||
    [...a, ...b].some(run => phaseStates(run) !== 'minimized,hidden,minimized,hidden') ||
    !same([...a, ...b].map(run => run.phases.map(phasePlan))) ||
    (short ? runs.map(run => run.setup.mode).join('') !== 'abb' || a.length !== 1 || b.length !== 1 || long.length !== 1 ||
      long[0].setup.hearing !== 'muted' || phaseStates(long[0]) !== 'minimized,hidden' ||
      long[0].phases.some((phase, index) => phase.seconds !== [900, 300][index] || phase.hearing !== b[0].phases[index + 2].hearing)
      : !abba(runs) || a.length !== 2 || b.length !== 2)) return { ...result, verdict: 'invalid' }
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
  if (runs.length < 4 || runs.some(run => run.error || !run.movements || !Object.keys(run.movements).length ||
    Object.values(run.movements).some(move => ![move.frames, move.p95, move.p50, move.max].every(positive)))) return { ...result, verdict: 'incomplete' }
  if (!abba(runs) || !same(runs.map(run => ({ ...roomSetup(run), repeats: run.setup.repeats, movements: Object.keys(run.movements).sort() })))) {
    return { ...result, verdict: 'invalid' }
  }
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

function summarize(experiment, runs, prefix = '') {
  const header = { experiment, at: new Date().toISOString(), rehearsal: runs.some(run => run.setup?.real === false), order: runs.map(run => run.name) }
  if (!runs.length || runs.some(run => !run.setup)) return { ...header, verdict: 'incomplete' }
  if (runs.some(run => run.setup.mode !== /^run-\d+-([ab])/.exec(run.name.slice(prefix.length))?.[1] ||
    run.setup.declaredMode !== run.setup.mode || !Array.isArray(run.setup.rooms) || !run.setup.rooms.length ||
    new Set(run.setup.rooms).size !== run.setup.rooms.length || !run.setup.window || typeof run.setup.real !== 'boolean')) {
    return { ...header, verdict: 'invalid' }
  }
  return { ...header, ...(experiment === 'e3' ? e3(runs) : experiment === 'e7' ? e7(runs) : e4(runs)) }
}

module.exports = (experiment, dir, prefix = '', comparisonId, expectedRuns) => {
  const runs = read(dir, prefix).filter(run => comparisonId === undefined || run.comparisonId === comparisonId)
  const summary = summarize(experiment, runs, prefix)
  if (expectedRuns !== undefined && runs.length !== expectedRuns) summary.verdict = 'incomplete'
  if (summary.rehearsal) summary.note = '含本地流演练的运行：只说明流程可执行，不计入验收；验收需要 KALEIDO_PROBE_ROOMS 下的真实直播运行。'
  writeFileSync(join(dir, prefix + 'summary.json'), JSON.stringify(summary, null, 2))
  return summary
}
module.exports.summarize = summarize

import { expect, test } from 'bun:test'
const { summarize } = require('./research/video-in-dom/summary.cjs')

function e3Runs() {
  return ['a', 'b', 'b', 'a'].map((mode, index) => {
    const window = () => ({
      samples: 8, seconds: 14, cpuMean: 10, workingSetMeanMB: 800, byType: {},
      ui: { frameP95Median: 16, longTaskMax: 48, answerMsMax: 6 },
      perRoom: { 1: { frames: 1000, dropRate: 0.001 as number | null, minBuffer: 1.5, waiting: 0 } },
    })
    return {
      name: `run-${index + 1}-${mode}.json`,
      setup: { mode, declaredMode: mode, streams: 1, rooms: [1], seed: 29, real: true, window: { width: 1600, height: 1100 },
        quality: { 1: { qn: 250, width: 1280, height: 720 } } },
      windows: { sustained: window(), burst: window() as ReturnType<typeof window> & { ui: { frameP95Median: number | null } } },
    }
  })
}

test('E3 requires nonempty, complete A-B-B-A measurements and finite metrics', () => {
  expect(summarize('e3', []).verdict).toBe('incomplete')
  const runs = e3Runs()
  expect(summarize('e3', runs.slice(0, 3)).verdict).toBe('incomplete')
  expect(summarize('e3', runs).verdict).toBe('pass')
  runs[1].windows.burst.perRoom[1].frames = 0
  runs[1].windows.burst.perRoom[1].dropRate = null
  expect(summarize('e3', runs).verdict).toBe('incomplete')
  runs[1].windows.burst.perRoom[1].frames = 1000
  runs[1].windows.burst.perRoom[1].dropRate = 0.05
  expect(summarize('e3', runs).verdict).toBe('fail')
})

test('E3 rejects comparisons with different room quality, window, or message seed', () => {
  for (const change of [
    (run: ReturnType<typeof e3Runs>[number]) => { run.setup.seed++ },
    (run: ReturnType<typeof e3Runs>[number]) => { run.setup.window.width++ },
    (run: ReturnType<typeof e3Runs>[number]) => { run.setup.quality[1].qn++ },
  ]) {
    const runs = e3Runs()
    change(runs[1])
    expect(summarize('e3', runs).verdict).toBe('invalid')
  }
})

test('E4 rejects a missing buffer measurement even if an old check claims success', () => {
  const runs = e3Runs().map(run => ({
    name: run.name, setup: { ...run.setup, schedule: 'full' },
    phases: ['minimized', 'hidden', 'minimized', 'hidden'].map((state, index) => ({
      state, hearing: index < 2 ? 'heard' : 'muted', frames: 2400, fps: 24, seconds: 100,
      maxNoNewFrameMs: 90, cpuMean: 10, workingSetMeanMB: 800, sourceStalledAt: [],
      buffer: { maxAhead: 1.5 as number | null, maxTarget: 1 },
      checks: { keepsShowingFrames: true, bufferWithinTargetPlusOne: true, latencyControlKeepsRunning: true, returnsToNormal: true },
    })),
  }))
  expect(summarize('e4', runs).verdict).toBe('pass')
  runs[1].phases[0].buffer.maxAhead = null
  expect(summarize('e4', runs).verdict).toBe('incomplete')
})

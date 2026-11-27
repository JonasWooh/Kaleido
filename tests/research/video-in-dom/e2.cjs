// E2 镜像延迟: how much later the picture window shows a frame than the source element does.
// Both elements are visible and each reads the frame number drawn into the picture (flv-fixture's barcode) in its own
// requestVideoFrameCallback, timed with its own window's clock: performance.timeOrigin + expectedDisplayTime.
// `--target=overlay` measures the overlay's picture instead (the main page's page under the overlay's messages).
const assert = require('node:assert/strict')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')

// Runs in the window that owns `video`. One sample per presented frame: [number or -1, display time (epoch ms), presentedFrames].
const READER = `(function(video){
  const view = video.ownerDocument.defaultView, canvas = video.ownerDocument.createElement('canvas')
  canvas.width = 16; canvas.height = 1
  const context = canvas.getContext('2d', { willReadFrequently: true }), samples = [], state = { samples, stopped: false, origin: view.performance.timeOrigin }
  const read = (now, meta) => {
    if (state.stopped) return
    const strip = Math.round(video.videoHeight / 9)
    context.drawImage(video, 0, Math.round(strip * 0.25), video.videoWidth, Math.round(strip * 0.5), 0, 0, 16, 1)
    const data = context.getImageData(0, 0, 16, 1).data
    let low = 0, high = 0, clean = true
    for (let k = 0; k < 16; k++) {
      const luma = (data[k * 4] * 299 + data[k * 4 + 1] * 587 + data[k * 4 + 2] * 114) / 1000
      if (luma > 80 && luma < 176) clean = false
      if (luma >= 128) { if (k < 8) low |= 1 << k; else high |= 1 << (k - 8) }
    }
    samples.push([clean && (low ^ high) === 255 && low < 100 ? low : -1, view.performance.timeOrigin + meta.expectedDisplayTime, meta.presentedFrames])
    video.requestVideoFrameCallback(read)
  }
  video.requestVideoFrameCallback(read)
  return state
})`

const quantile = (sorted, q) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : null

/** Pairs each source frame with the mirror frame of the same number shown nearest after it (numbers repeat every 4 s). */
function analyse(source, mirror, edgeMs = 2000) {
  const start = Math.max(source[0][1], mirror[0][1]) + edgeMs, end = Math.min(source.at(-1)[1], mirror.at(-1)[1]) - edgeMs
  const inWindow = samples => samples.filter(sample => sample[1] >= start && sample[1] <= end)
  const s = inWindow(source), m = inWindow(mirror), all = mirror.filter(sample => sample[0] >= 0)
  const byNumber = new Map()
  for (const sample of all) { const list = byNumber.get(sample[0]) ?? []; list.push(sample); byNumber.set(sample[0], list) }
  const used = new Set(), delays = [], unpaired = []
  // A frame is shown once in the source; a repeat of the same number is the same frame still on screen.
  let previous = -2
  const firstShown = s.filter(sample => { const fresh = sample[0] >= 0 && sample[0] !== previous; previous = sample[0]; return fresh })
  for (const sample of firstShown) {
    let best
    for (const candidate of byNumber.get(sample[0]) ?? []) {
      if (used.has(candidate)) continue
      const delay = candidate[1] - sample[1]
      if (delay < -100 || delay > 1900) continue
      if (!best || Math.abs(delay) < Math.abs(best[1] - sample[1])) best = candidate
    }
    if (best) { used.add(best); delays.push(best[1] - sample[1]) } else unpaired.push(sample[1])
  }
  const sorted = [...delays].sort((a, b) => a - b)
  const gaps = samples => { let max = 0; for (let i = 1; i < samples.length; i++) max = Math.max(max, samples[i][1] - samples[i - 1][1]); return Math.round(max) }
  let unpairedRun = 0, longestUnpairedMs = 0
  for (let i = 1; i < unpaired.length; i++) { unpairedRun = unpaired[i] - unpaired[i - 1] < 60 ? unpairedRun + unpaired[i] - unpaired[i - 1] : 0; longestUnpairedMs = Math.max(longestUnpairedMs, unpairedRun) }
  return {
    windowSeconds: +((end - start) / 1000).toFixed(1),
    source: { presented: s.length, valid: s.filter(sample => sample[0] >= 0).length, distinctFrames: firstShown.length, readRate: s.length ? s.filter(sample => sample[0] >= 0).length / s.length : 0, longestGapMs: gaps(s) },
    mirror: { presented: m.length, valid: m.filter(sample => sample[0] >= 0).length, readRate: m.length ? m.filter(sample => sample[0] >= 0).length / m.length : 0, longestGapMs: gaps(m) },
    paired: delays.length, unpaired: unpaired.length, longestUnpairedRunMs: Math.round(longestUnpairedMs),
    pairingRate: firstShown.length ? delays.length / firstShown.length : 0,
    delayMs: { mean: delays.length ? +(delays.reduce((sum, value) => sum + value, 0) / delays.length).toFixed(2) : null, p50: quantile(sorted, 0.5), p95: quantile(sorted, 0.95), p99: quantile(sorted, 0.99), min: sorted[0] ?? null, max: sorted.at(-1) ?? null },
  }
}

module.exports = async ({ harness, report, save, option, output }) => {
  const seconds = Number(option('seconds', 120)), limits = report.thresholds.E2
  await harness({ inDom: true, fixture: { width: 1280, height: 720, bitrate: 2500000, barcode: true }, research: async context => {
    const lib = require('./lib.cjs')(context), { ui, win, popoutChild } = context
    const target = option('target', 'popout') === 'overlay' ? 'overlay' : 'popout'
    await lib.remember(201)
    if (target === 'overlay') { await lib.openOverlay(201); await lib.overlayVideo(201, true) } else await lib.popout(201)
    // Both elements are drawn, as the plan asks, and this is the app's own arrangement: while the picture window shows
    // the room, its source waits in the page's parking place, one nearly transparent pixel that is still composited.
    // `--source=large` shows the source at 480×270 instead, to see whether its drawn size changes the result.
    if (option('source') === 'large') await ui.evaluate(`(()=>{document.querySelector('.player-parking').style.cssText='position:fixed;left:12px;bottom:12px;width:480px;height:270px;z-index:2147483647;opacity:1;background:#000';void 0})()`)
    const child = target === 'overlay' ? require('../../support/ui.cjs').page(lib.overlayPicture().webContents) : lib.child()
    report.setup = { mode: 'b', target, fixture: context.fixture, sampleSeconds: seconds, warmupSeconds: 5, mainWindow: win.getBounds(), pictureWindow: (target === 'overlay' ? context.overlayWindow() : popoutChild()).getBounds(),
      source: await ui.evaluate(`(()=>{const p=document.querySelector('.player-parking'),r=p.getBoundingClientRect(),s=getComputedStyle(p);return {where:'parking place',width:r.width,height:r.height,opacity:s.opacity,display:s.display}})()`),
      devicePixelRatio: await ui.evaluate('devicePixelRatio'), timeOriginDifferenceMs: +(await child.evaluate('performance.timeOrigin') - await ui.evaluate('performance.timeOrigin')).toFixed(1),
      mirrorSize: await child.evaluate('(()=>{const v=document.querySelector("video.player-mirror");return {width:v.videoWidth,height:v.videoHeight,muted:v.muted}})()'),
      sourceMuted: (await lib.state(201)).muted }
    await lib.delay(5000)
    await ui.evaluate(`window.__reader=(${READER})(window.__playerProbe.room(201).video);void 0`)
    await child.evaluate(`window.__reader=(${READER})(document.querySelector('video.player-mirror'));void 0`)
    const before = await lib.snapshot(201, 'sampling starts')
    console.log(`E2 sampling ${seconds} s`)
    await lib.delay(seconds * 1000)
    const stop = 'window.__reader.stopped=true;window.__reader.samples'
    const source = await ui.evaluate(stop), mirror = await child.evaluate(stop)
    const after = await lib.snapshot(201, 'sampling ends')
    // One file per run: repeated runs (`--name=…`) must not write over each other's raw samples.
    const samples = join(output, `${option('name', 'result')}-samples.json`)
    writeFileSync(samples, JSON.stringify({ columns: ['frameNumber (-1 unreadable)', 'displayTimeEpochMs', 'presentedFrames'], source, mirror }))
    report.rawSamples = samples
    const result = report.result = analyse(source, mirror)
    report.criteria = { delayMeanMs: `≤ ${limits.delayMeanMs}`, delayP95Ms: `≤ ${limits.delayP95Ms}`, pairingRate: `≥ ${limits.minPairingRate}` }
    report.checks = { mean: result.delayMs.mean !== null && result.delayMs.mean <= limits.delayMeanMs, p95: result.delayMs.p95 !== null && result.delayMs.p95 <= limits.delayP95Ms, pairing: result.pairingRate >= limits.minPairingRate }
    report.verdict = Object.values(report.checks).every(Boolean) ? 'pass' : 'fail'
    report.continuity = { before, after }
    save()
    console.log('E2', JSON.stringify({ pairingRate: +result.pairingRate.toFixed(4), delayMs: result.delayMs, source: result.source, mirror: result.mirror, unpaired: result.unpaired }))
    lib.continuous(before, after)
    for (const check of context.checks) check()
    assert.equal(report.verdict, 'pass', `E2 thresholds not met: ${JSON.stringify(report.checks)}`)
  } })
}
module.exports.analyse = analyse

// E4 最小化与长时间: the picture window keeps playing, and its latency control keeps working, while the main window is
// minimized and while it is hidden. One room in the picture window, three more in the main window. Both ways of
// hearing are covered: the picture window's room is the one heard, and another room is (its source is then muted).
// The native pictures (mode A) were removed on 2026-12-18: only mode B runs now, and the A/B comparisons recorded before
// then (summary.cjs) are history.
const assert = require('node:assert/strict')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')

module.exports = async ({ harness, report, save, option, flag, output, roomIds, real, realSource }) => {
  const mode = option('mode', 'b'), limits = report.thresholds.E4
  const minimizeSeconds = Number(option('minimize', real ? 900 : 60)), hideSeconds = Number(option('hide', real ? 300 : 30)), warmupSeconds = Number(option('warmup', real ? 30 : 12))
  const ids = real ? roomIds.slice(0, 4) : [201, 202, 203, 204]
  report.setup = { mode, rooms: ids, real, minimizeSeconds, hideSeconds, warmupSeconds, sampleEveryMs: 2000, hearing: option('hearing', 'both'), cycles: Number(option('cycles', 1)),
    schedule: option('schedule', 'full'), note: real ? '真实直播，只读拉流' : '本地流演练：流程与真实直播相同，结果不计入验收' }
  await harness({ roomIds: real ? roomIds : undefined, sourceFactory: real ? realSource : undefined, fixture: { width: 1280, height: 720, bitrate: 2500000 }, research: async context => {
    const ab = require('./ab.cjs')(context, mode), { ui, views, win } = context
    await ui.evaluate('(async()=>{await window.api.player.setLimit(null);await window.api.player.setMode("multi-single")})()')
    for (const roomId of ids) await ab.join(roomId)
    for (const roomId of ids) await ab.playing(roomId)
    report.setup.quality = Object.fromEntries(await Promise.all(ids.map(async roomId => [roomId, { ...(await ab.quality(roomId)), qn: views.uiState(roomId)?.current, latency: views.uiState(roomId)?.latency }])))
    report.setup.window = win.getBounds()
    report.setup.declaredMode = context.domHost ? (context.domHost.host === win.webContents ? 'b' : 'a') : 'a'
    assert.equal(report.setup.declaredMode, mode, 'the page runs the mode this run is for')
    const shown = ids[0]
    await ab.popout(shown)
    await ab.installUiRecorder()
    await ab.delay(warmupSeconds * 1000)
    report.phases = []

    // `--diagnose` (B): the mirror showed no new frame across a sample although its source decoded on. What is the
    // state of things, and which nudge, tried in order, brings the picture back?
    const diagnose = async atMs => {
      const child = context.popoutChild(), childPage = ab.shownPage(shown), steps = []
      const frames = target => target.evaluate('new Promise(resolve=>{let n=0;const tick=()=>{n++;requestAnimationFrame(tick)};requestAnimationFrame(tick);setTimeout(()=>resolve(n),500)})').catch(error => String(error))
      const snap = async label => steps.push({ label, mirror: await ui.evaluate(`(()=>{const r=window.__playerProbe.room(${shown}),m=r.mirror,t=m.srcObject?.getVideoTracks()[0];return {frames:m.getVideoPlaybackQuality().totalVideoFrames,paused:m.paused,ended:m.ended,ready:m.readyState,network:m.networkState,time:m.currentTime,track:t&&{state:t.readyState,muted:t.muted,enabled:t.enabled},captures:r.mirrorState.captures,tracks:r.mirrorState.tracks,sourceFrames:r.video.getVideoPlaybackQuality().totalVideoFrames,sourcePaused:r.video.paused}})()`).catch(error => String(error)),
        childFramesIn500Ms: await frames(childPage), mainFramesIn500Ms: await frames(ui) })
      const stall = { atMs, child: { visible: child.isVisible(), minimized: child.isMinimized(), focused: child.isFocused(), bounds: child.getBounds(), alwaysOnTop: child.isAlwaysOnTop() }, main: { minimized: win.isMinimized(), visible: win.isVisible() }, steps }
      await snap('found')
      await ab.delay(1500); await snap('1.5 s later, nothing done (the mirror\'s own watchdog has had its turn)')
      await ui.evaluate(`window.__playerProbe.room(${shown}).mirror.play().then(()=>true,()=>false)`); await ab.delay(1200); await snap('after play() on the mirror')
      await ui.evaluate(`(()=>{const m=window.__playerProbe.room(${shown}).mirror,t=m.srcObject?.getVideoTracks()[0];if(t){m.srcObject=new MediaStream([t]);m.play().catch(()=>{})}})()`); await ab.delay(1200); await snap('after giving the mirror the same track again')
      child.webContents.invalidate(); await ab.delay(1200); await snap('after invalidating the picture window')
      console.log('E4 stall', JSON.stringify(stall))
      return stall
    }
    const phase = async (hearing, state, seconds) => {
      const record = { hearing, state, seconds, samples: [] }
      report.phases.push(record)
      const shownPage = ab.shownPage(shown), video = ab.shownVideo()
      // Every new frame the viewer of the picture window is shown, by that window's own monotonic clock.
      await shownPage.evaluate(`(video=>{const r=window.__rec={times:[performance.now()],stopped:false};const tick=()=>{if(r.stopped)return;r.times.push(performance.now());video.requestVideoFrameCallback(tick)};video.requestVideoFrameCallback(tick)})(${video});void 0`)
      const ticks = () => ab.source(shown, `window.__latencyTicks?.[${shown}] ?? 0`)
      const before = await ab.quality(shown), waitsBefore = await ab.countWaiting(shown), ticksBefore = await ticks()
      if (state === 'minimized') win.minimize(); else win.hide()
      await ab.delay(500)
      record.window = { minimized: win.isMinimized(), visible: win.isVisible() }
      record.page = await ui.evaluate('({visibility:document.visibilityState,windowHidden:document.documentElement.classList.contains("window-hidden"),idle:document.documentElement.classList.contains("app-idle")})').catch(() => null)
      const started = performance.now()
      let lastBuffer, bufferUpdates = 0
      while (performance.now() - started < seconds * 1000) {
        const at = performance.now()
        const [quality, processes] = await Promise.all([ab.quality(shown).catch(() => null), ab.processes()])
        const uiState = views.uiState(shown), buffer = uiState?.buffer
        if (buffer && JSON.stringify(buffer) !== lastBuffer) { lastBuffer = JSON.stringify(buffer); bufferUpdates++ }
        // B: what the mirror itself reports, to tell a mirror that stopped from a stream that stopped.
        const mirror = mode === 'b' ? await ui.evaluate(`(()=>{const r=window.__playerProbe.room(${shown}),m=r?.mirror,t=m?.srcObject?.getVideoTracks()[0];return m?{frames:m.getVideoPlaybackQuality().totalVideoFrames,paused:m.paused,ready:m.readyState,time:+m.currentTime.toFixed(2),track:t?{state:t.readyState,muted:t.muted}:null,captures:r.mirrorState.captures,tracks:r.mirrorState.tracks,childVisibility:m.ownerDocument.visibilityState}:null})()`).catch(() => null) : undefined
        const last = record.samples.at(-1)
        if (flag('diagnose') && mirror && last?.mirror && quality && last.source && mirror.frames === last.mirror.frames && quality.total > last.source.total && !record.stall) record.stall = await diagnose(Math.round(at - started))
        record.samples.push({ t: Math.round(at - started), source: quality, mirror, phase: uiState?.phase, buffer, totals: ab.totals(processes) })
        await ab.delay(Math.max(0, 2000 - (performance.now() - at)))
      }
      // The first entry is when recording began and the last when it ended, so a picture that stops, or never starts,
      // shows as one long wait instead of going unnoticed.
      const times = await shownPage.evaluate('window.__rec.stopped=true;window.__rec.times.push(performance.now());window.__rec.times')
      const after = await ab.quality(shown), waitsAfter = await ab.countWaiting(shown), latencyTicks = await ticks() - ticksBefore
      if (state === 'minimized') win.restore(); else win.show()
      await ab.delay(2500)
      // Frames and gaps of the background stretch only: from the first frame after the window went away.
      const gaps = []
      let maxGapMs = 0
      for (let i = 1; i < times.length; i++) { const gap = times[i] - times[i - 1]; if (gap > maxGapMs) maxGapMs = gap; if (gap > 250) gaps.push({ atMs: Math.round(times[i] - times[0]), gapMs: Math.round(gap) }) }
      const elapsedMs = times.length > 1 ? times.at(-1) - times[0] : 0
      const buffers = record.samples.map(sample => sample.buffer).filter(buffer => buffer && Number.isFinite(buffer.ahead) && Number.isFinite(buffer.target))
      // A gap the source shares (its own frame count stood still across a sample) is the stream's, not the mirror's.
      const sourceStalls = []
      for (let i = 1; i < record.samples.length; i++) { const a = record.samples[i - 1].source, b = record.samples[i].source; if (a && b && b.total === a.total) sourceStalls.push(record.samples[i].t) }
      const cpu = record.samples.map(sample => sample.totals.cpu), memory = record.samples.map(sample => sample.totals.workingSetKB)
      const file = join(output, `${option('name', 'result')}-${report.phases.length}-frames.json`)
      writeFileSync(file, JSON.stringify({ hearing, state, clock: 'performance.now() of the page showing the picture, ms; first entry = recording began, last = recording ended, between them one entry per new frame', times }))
      Object.assign(record, {
        rawFrameTimes: file, frames: times.length - 2, elapsedSeconds: +(elapsedMs / 1000).toFixed(1), fps: elapsedMs ? +((times.length - 2) / elapsedMs * 1000).toFixed(2) : 0,
        maxNoNewFrameMs: Math.round(maxGapMs), gapsOver250Ms: gaps.slice(0, 50), sourceStalledAt: sourceStalls,
        source: { framesDecoded: after.total - before.total, dropped: after.dropped - before.dropped, waiting: waitsAfter - waitsBefore, pausedAtEnd: after.paused, muted: after.muted },
        latencyControl: { ticks: latencyTicks, nominal: seconds * 4, share: +(latencyTicks / (seconds * 4)).toFixed(3) },
        buffer: { updates: bufferUpdates, maxAhead: buffers.length ? Math.max(...buffers.map(b => b.ahead)) : null, maxTarget: buffers.length ? Math.max(...buffers.map(b => b.target)) : null,
          withinTargetPlusOne: buffers.length > 0 && buffers.every(b => b.ahead <= b.target + 1) },
        cpuMean: +ab.mean(cpu).toFixed(2), cpuByType: Object.fromEntries(Object.keys(record.samples[0].totals.byType).map(type => [type, +ab.mean(record.samples.map(sample => sample.totals.byType[type]?.cpu ?? 0)).toFixed(2)])),
        workingSetMeanMB: Math.round(ab.mean(memory) / 1024),
        afterReturn: { window: { minimized: win.isMinimized(), visible: win.isVisible() },
          page: await ui.evaluate('({visibility:document.visibilityState,windowHidden:document.documentElement.classList.contains("window-hidden")})'),
          ui: await ab.uiSample(), phases: Object.fromEntries(ids.map(roomId => [roomId, views.uiState(roomId)?.phase])) },
      })
      record.checks = { keepsShowingFrames: record.fps > 0 && record.maxNoNewFrameMs <= limits.maxNoNewFrameMs, bufferWithinTargetPlusOne: record.buffer.withinTargetPlusOne, latencyControlKeepsRunning: latencyTicks >= seconds * 4 * 0.8,
        sourceNotPaused: !after.paused, returnsToNormal: record.afterReturn.window.visible && !record.afterReturn.window.minimized && !record.afterReturn.page.windowHidden && record.afterReturn.ui.frames > 20 && Object.values(record.afterReturn.phases).every(value => value === 'playing') }
      save()
      console.log(`E4 ${mode.toUpperCase()} ${hearing} / ${state}: ${record.fps} fps, longest wait ${record.maxNoNewFrameMs} ms, cpu ${record.cpuMean}`)
    }
    const heard = async roomId => { if (!views.state(roomId).listening) { await ui.evaluate(`window.api.player.command({roomId:${roomId},action:'mute'}).then(()=>true)`); await ab.until(() => views.state(roomId).listening === true, `room ${roomId} heard`) } }
    // --hearing=muted --cycles=N repeats only the case that needs the closest look.
    const cycles = Number(option('cycles', 1)), only = option('hearing', 'both')
    if (only !== 'muted') {
      await heard(shown)
      await phase('小窗房间在收听', 'minimized', minimizeSeconds)
      await phase('小窗房间在收听', 'hidden', hideSeconds)
    }
    await heard(ids[1])
    assert.equal(views.state(shown).listening, false, 'the picture window\'s source is muted now')
    for (let cycle = 0; cycle < cycles; cycle++) {
      await phase('收听其他房间（小窗源静音）', 'minimized', minimizeSeconds)
      await phase('收听其他房间（小窗源静音）', 'hidden', hideSeconds)
    }
    report.verdictOfRun = report.phases.every(item => Object.values(item.checks).every(Boolean)) ? 'pass' : 'fail'
  } })
}

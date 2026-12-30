// A real decoder playing a local recording, interrupted on system suspend.
// Only this Electron instance receives the events. Never suspend the host.
const assert = require('node:assert/strict')
const { join } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { powerMonitor } = require('electron')
const { until } = require('../support/ui.cjs')

module.exports = async ({ ui, views, port, dir, built, shift, hls }) => {
  const { captureHls, captureFlv } = require(join(built, 'main/recorder/capture.js'))
  const { ShiftTape } = require(join(built, 'main/recorder/shift.js'))
  const stop = new AbortController(), tape = new ShiftTape(), closings = []
  const video = 'document.querySelector(".player-source video")', room = 201
  const bar = '.variant-column .live-player-bar'
  let files = 0
  tape.growing = true
  const send = () => shift.tell([{ roomId: room, name: '测试主播', phase: 'recording', auto: false, startedAt: Date.now(), bytes: 0, ms: 0, files }],
    tape.pieces().length ? [{ roomId: room, tape: tape.id, pieces: tape.pieces(), growing: true }] : [])
  shift.source(id => id === room ? tape.source() : undefined)
  const deps = { fetch: (url, options) => fetch(url, options), userAgent: 'fixture', splitMs: 5000,
    nextPath: ext => join(dir, ++files + '.' + ext), closing: p => closings.push(p), progress: send, shift: tape.join() }
  const job = hls
    ? captureHls([`http://127.0.0.1:${port}/hls/201/index.m3u8`], 'fmp4', deps, stop.signal)
    : captureFlv([`http://127.0.0.1:${port}/live/201`], deps, stop.signal)
  const state = () => views.uiState(room)
  const sample = async () => ui.evaluate(`(() => { const v = ${video}
    return { time: v.currentTime, frames: v.getVideoPlaybackQuality().totalVideoFrames, paused: v.paused, rate: v.playbackRate, ready: v.readyState } })()`)
  let resumeAt
  const onResume = () => views.systemResumed(resumeAt)
  powerMonitor.on('resume', onResume)
  try {
    await until(() => tape.pieces().at(-1)?.to >= 16500, '16s of saved picture', 26500)
    await ui.click(bar + ' .shift-back')
    await until(() => state()?.shift?.moving, 'replay in progress')
    const before = state().shift, requests = shift.asked.length
    powerMonitor.emit('suspend')
    await ui.evaluate(video + '.pause()')
    await until(() => state()?.shift?.moving === false, 'OS paused the element directly')
    const held = await sample()
    assert(held.paused)
    const began = performance.now()
    powerMonitor.emit('resume')
    let next
    await until(async () => {
      next = await sample()
      return !next.paused && next.frames > held.frames && next.time > held.time + 0.05
    }, 'original replay resumes with a new picture', 5000)
    const elapsed = Math.round(performance.now() - began)
    assert.equal(next.rate, held.rate)
    assert.equal(shift.asked.length, requests)
    assert.equal(state().shift?.tape, before.tape)
    assert.equal(state().shift.startMs, before.startMs)
    await until(() => state()?.shift?.moving, 'the bar follows the video again')
    await ui.click(bar + ' [aria-label="暂停直播画面"]')
    await until(() => state()?.phase === 'paused', 'manual pause')
    const at = state().shift.at
    powerMonitor.emit('suspend')
    powerMonitor.emit('resume')
    await delay(1000)
    assert.equal(state().phase, 'paused')
    assert.equal(state().shift.at, at)
    await ui.click(bar + ' [aria-label="播放直播画面"]')
    await until(() => state()?.shift?.moving, 'resume manually', 10000)
    assert(Math.abs(state().shift.at - at) < 1500, 'the manually paused place survived sleep')
    // The timer expires while the OS has paused the element directly.
    // Inspect play events too: checking the eventual mute state alone
    // would miss an audible start before the registry applied the mute.
    await ui.evaluate(`window.wakeStarts=[]
      document.addEventListener('play',e=>{
        if(e.target.matches('.player-source video'))window.wakeStarts.push(e.target.muted)
      },true)`)
    for (const action of ['mute', 'stop']) {
      await ui.wait('!'+video+'.muted && !'+video+'.paused')
      const timer = views.setSleep({ minutes: 1, action, fade: true }, null).sleep
      const opened = shift.asked.length
      powerMonitor.emit('suspend')
      await ui.evaluate(`window.wakeStarts=[]; ${video}.pause()`)
      await until(() => state()?.shift?.moving === false, 'paused during sleep')
      resumeAt = timer.at + 1
      powerMonitor.emit('resume')
      powerMonitor.emit('resume')
      assert.equal(views.playbackState().sleep, undefined)
      if (action === 'mute') {
        await until(() => state()?.shift?.moving, 'timer lets muted replay continue')
        assert.deepEqual(await ui.evaluate('window.wakeStarts'), [true], 'mute applies before the first play event')
        assert(await ui.evaluate(video+'.muted'))
        views.toggleMuteAll()
      } else {
        await until(() => state()?.phase === 'paused', 'timer stops replay')
        const saved = tape.pieces().at(-1).to
        await until(() => tape.pieces().at(-1).to > saved, 'the recording keeps growing after a stop deadline', 10000)
        assert.equal(state().phase, 'paused')
        assert.equal(views.canStream(room), false)
        assert.deepEqual(await ui.evaluate('window.wakeStarts'), [], 'a second wake cannot restart a stopped replay')
      }
      assert.equal(shift.asked.length, opened, 'no extra replay request on wake')
    }
    console.log('PASS: resume replay', JSON.stringify({ format: hls ? 'hls' : 'flv', startMs: before.startMs, held, next, elapsed, requests, manual: at }))
  } finally {
    powerMonitor.off('resume', onResume)
    stop.abort()
    await job
    await Promise.all(closings)
  }
}

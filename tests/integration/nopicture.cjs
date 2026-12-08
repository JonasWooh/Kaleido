// A room whose FLV at the chosen quality holds sound alone (room 24904525's 原画 on 2026-12-08: header flags 4, no video
// tag in half a minute), on the real player through the real StreamProxy:
//   201 also offers that quality over HLS: the FLV is refused once, the picture comes over HLS, nothing is said.
//   202 offers nothing else: the sound plays and the picture area says why.
const assert = require('node:assert/strict')
const { until } = require('../support/ui.cjs')

module.exports = async ({ ui, views, proxy, liveReads, fixture, hls }) => {
  const video = id => `document.querySelector('.live-source[data-room-id="${id}"] video')`
  const overlay = id => ui.evaluate(`document.querySelector('.room-slot[data-room-id="${id}"] .live-player-overlay')?.textContent ?? ''`)
  const kinds = id => proxy.diagnostics(id).events.map(event => event.kind)

  // 201: the harness already waited for the first decoded frame.
  const state = views.uiState(201)
  assert.deepEqual(state.stream, { format: 'hls', codec: 'avc' }, 'the same quality over HLS')
  assert.equal(state.current, 10000, 'the quality asked for is the one shown')
  assert.ok(!state.soundOnly && !state.message, JSON.stringify(state))
  assert.equal(liveReads.get(201), 1, 'the FLV was asked for once')
  assert.ok(kinds(201).includes('no-picture'), `the refusal is in the diagnostics: ${kinds(201)}`)
  const sample = () => ui.evaluate(`(() => { const v = ${video(201)}; return { width: v.videoWidth, time: v.currentTime, frames: v.getVideoPlaybackQuality().totalVideoFrames } })()`)
  const first = await sample()
  assert.equal(first.width, fixture.width)
  await ui.evaluate('new Promise(resolve => setTimeout(resolve, 2000))')
  const later = await sample()
  assert.ok(later.frames - first.frames > 25 && later.time - first.time > 1.2, `the picture moves: ${JSON.stringify([first, later])}`)

  // Stopping and starting again does not go back to the FLV: what was found is remembered.
  await ui.evaluate(`window.api.player.command({ roomId: 201, action: 'pause' })`)
  await until(() => views.uiState(201)?.phase === 'paused', 'paused')
  const phases = []
  const sampler = setInterval(() => { const now = views.uiState(201); if (now && phases.at(-1) !== now.phase) phases.push(now.phase) }, 30)
  const again = performance.now()
  await ui.evaluate(`window.api.player.command({ roomId: 201, action: 'play' })`)
  await until(() => views.uiState(201)?.phase === 'playing', 'playing again')
  const restart = Math.round(performance.now() - again)
  clearInterval(sampler)
  assert.equal(liveReads.get(201), 1, 'the second start went straight to HLS')
  assert.ok(!phases.includes('error'), `no error on the way: ${phases}`)

  // 仅听声音 wants no picture: the FLV is right for it.
  await ui.evaluate(`window.api.player.command({ roomId: 201, action: 'audio' })`)
  await until(() => views.uiState(201)?.audioOnly && views.uiState(201)?.phase === 'playing', 'sound only by choice')
  assert.notEqual(views.uiState(201).stream.format, 'hls', 'sound only by choice uses the FLV')
  assert.equal(liveReads.get(201), 2)
  await ui.evaluate(`window.api.player.command({ roomId: 201, action: 'audio' })`)
  await until(() => !views.uiState(201)?.audioOnly && views.uiState(201)?.phase === 'playing' && views.uiState(201)?.stream?.format === 'hls', 'the picture again, over HLS')
  await until(() => ui.evaluate(`${video(201)}.videoWidth === ${fixture.width} && ${video(201)}.currentTime > 0.5`), 'the picture decodes again')
  assert.equal(liveReads.get(201), 2, 'the picture did not try the FLV again')

  // 202: nothing but the FLV. Refused once, then played as the sound it is.
  await ui.fill('.join-form input', '202'); await ui.evaluate('document.querySelector(".join-form").requestSubmit()')
  await ui.wait(`document.querySelector('.room-slot[data-room-id="202"] .player-toggle')`)
  const requestsBefore = hls.requests.playlist
  const started = performance.now()
  await ui.click('.room-slot[data-room-id="202"] .player-toggle')
  await until(() => views.uiState(202)?.phase === 'playing' && views.uiState(202)?.soundOnly, 'the sound-only stream plays', 10_000)
  const took = Math.round(performance.now() - started)
  const alone = views.uiState(202)
  assert.notEqual(alone.stream.format, 'hls')
  assert.ok(!alone.audioOnly, 'the viewer did not choose 仅听声音')
  assert.equal(liveReads.get(202), 2, 'refused once, then served')
  assert.match(await overlay(202), /只有声音，没有画面/)
  // The harness's window is hidden, and a hidden window's animations are held at their first frame: let them run for the picture.
  if (process.env.KALEIDO_UI_SHOTS) { await ui.evaluate('document.documentElement.classList.remove("window-hidden", "app-idle");void 0'); await ui.evaluate('new Promise(resolve => setTimeout(resolve, 600))'); await require('../support/shots.cjs')(ui, 'sound-only-stream') }
  const heard = () => ui.evaluate(`(() => { const v = ${video(202)}; return v ? v.currentTime : -1 })()`)
  const from = await heard()
  await until(async () => await heard() > from + 0.8, 'the sound moves on')
  assert.equal(await ui.evaluate(`${video(202)}.videoWidth`), 0, 'there is no picture to show')
  assert.ok(kinds(202).includes('no-picture'))
  assert.ok(hls.requests.playlist >= requestsBefore, 'the other room kept playing')
  assert.equal(views.uiState(201)?.phase, 'playing')
  console.log(`PASS nopicture: a sound-only FLV was refused once and the same quality played over HLS (restart ${restart} ms, FLV asked ${liveReads.get(201)} times, one of them for 仅听声音); ` +
    `with no HLS the sound played after ${took} ms and the picture area said so.`)
}

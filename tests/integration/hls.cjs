// A room that only offers HLS (like room 1907445415 on 2026-11-28), played in the page through the real StreamProxy and
// hls.js: decoded fixture frames, a delay target sized for 1 s segments, one session and one lookup for all of hls.js's
// requests, sound only through the audio element, and the session released when the picture is paused.
const assert = require('node:assert/strict')
const { until } = require('../support/ui.cjs')

module.exports = async ({ ui, views, proxy, sourceReads, fixture, hls, faults }) => {
  const room = 201, video = 'document.querySelector(".player-source video")'
  const sample = () => ui.evaluate(`(() => { const v = ${video}, q = v.getVideoPlaybackQuality(); return { width: v.videoWidth, height: v.videoHeight,
    time: v.currentTime, src: v.src, frames: q.totalVideoFrames, dropped: q.droppedVideoFrames, ahead: v.buffered.length ? v.buffered.end(v.buffered.length - 1) - v.currentTime : 0 } })()`)
  assert.deepEqual(views.uiState(room).stream, { format: 'hls', codec: 'avc' })
  const first = await sample()
  assert.deepEqual([first.width, first.height], [fixture.width, fixture.height])
  assert.match(first.src, /^blob:/)
  await ui.evaluate('new Promise(resolve => setTimeout(resolve, 3000))')
  const later = await sample()
  assert(later.time - first.time > 2, `the picture moves on: ${(later.time - first.time).toFixed(2)} s in 3 s`)
  assert(later.frames - first.frames > 40, `frames decoded: ${later.frames - first.frames} in 3 s`)
  // Started near the live edge (the playlist's own start point, 6 s back, is dropped) and kept there.
  assert(later.ahead > 0.3 && later.ahead < 4, `buffer ahead ${later.ahead.toFixed(2)} s`)
  await until(() => views.uiState(room)?.buffer?.target >= 1.5, 'an HLS target of at least 1.5 segments')
  // hls.js reloads the playlist about once a second, all through one session and the one lookup.
  assert.equal(proxy.streams, 1)
  assert.equal(sourceReads.get(room), 1)
  assert(hls.requests.playlist >= 3 && hls.requests.init >= 1 && hls.requests.segments >= 3, JSON.stringify(hls.requests))
  assert(hls.hosts.every(host => host === 'hls'), `the answering host stays first: ${[...new Set(hls.hosts)]}`)
  // Half the segments start without a keyframe (as Bilibili's): starting on one, hls.js loads segments again and again
  // ("append did not increase buffered coverage") before anything shows. The start is moved to a keyframe segment.
  assert.deepEqual(hls.log, [], 'hls.js started cleanly')

  await ui.evaluate(`window.api.player.command({ roomId: ${room}, action: 'audio' })`)
  await until(() => views.uiState(room)?.audioOnly && views.uiState(room)?.phase === 'playing', 'HLS sound only')
  await ui.wait('(() => { const a = document.querySelector(".player-source audio"); return Boolean(a && !a.paused && a.currentTime > 0.5) })()')
  assert.equal(await ui.evaluate(`${video}.getAttribute('src')`), null, 'the video element is let go in sound-only mode')
  assert.equal(proxy.streams, 1)

  await ui.evaluate(`window.api.player.command({ roomId: ${room}, action: 'audio' })`)
  await until(() => !views.uiState(room)?.audioOnly && views.uiState(room)?.phase === 'playing', 'HLS picture again')
  await until(() => ui.evaluate(`${video}.videoWidth === ${fixture.width} && ${video}.currentTime > 0.5`), 'HLS picture decoding again')
  await ui.evaluate(`window.api.player.command({ roomId: ${room}, action: 'pause' })`)
  await until(() => views.uiState(room)?.phase === 'paused', 'HLS paused')
  await until(() => proxy.streams === 0, 'the HLS session released after pause')
  const reloads = hls.requests.playlist
  await ui.evaluate('new Promise(resolve => setTimeout(resolve, 1500))')
  assert.equal(hls.requests.playlist, reloads, 'no playlist reloads after pause')
  console.log(`PASS hls: fMP4 HLS decoded in the page (${later.frames - first.frames} frames / 3 s, ${later.dropped} dropped), ahead ${later.ahead.toFixed(2)} s, ` +
    `${hls.requests.playlist} playlist loads on one session and one lookup, sound only, released on pause.`)

  // A fresh lookup says the broadcast is live but has no streams (8283520). Pause cancels a pending retry.
  proxy.stop(room)
  faults.emptyLive = true
  const command = action => ui.evaluate(`window.api.player.command({ roomId: ${room}, action: '${action}' })`)
  const events = () => proxy.diagnostics(room)?.events ?? []
  await command('play')
  await until(() => views.uiState(room)?.message === '暂未收到直播流', 'waiting for streams')
  assert.equal(views.uiState(room).current, undefined, 'no actual quality from the previous playback')
  await command('pause')
  await until(() => views.uiState(room)?.phase === 'paused', 'paused while waiting for streams')
  const paused = sourceReads.get(room)
  await ui.evaluate('new Promise(resolve => setTimeout(resolve, 1300))')
  assert.equal(sourceReads.get(room), paused, 'no lookup after pause')

  // Stay empty beyond the quick tries. The next lookup should take seconds, without a media failure or a click.
  await command('play')
  await until(() => views.uiState(room)?.phase === 'error', 'retry button after three quick tries', 16_000)
  assert.equal(sourceReads.get(room), paused + 4)
  assert.equal(hls.requests.playlist, reloads, 'no CDN requests while the list is empty')
  assert.equal(events().filter(event => event.kind === 'empty-live').length, 5)
  assert.match(views.uiState(room).message, /稍后自动重试$/)
  const last = events().at(-1).at
  faults.emptyLive = false
  await until(() => sourceReads.get(room) === paused + 5, 'a new lookup within the short retry window', 10_000)
  const delay = events().filter(event => event.kind === 'selecting').at(-1).at - last
  assert.ok(delay >= 4800 && delay < 10_000, `expected 5–8 s plus scheduling, got ${delay} ms`)
  await until(() => proxy.diagnostics(room)?.firstFrame, 'HLS picture returns automatically', 8000)
  assert.equal(views.uiState(room).phase, 'playing')
  assert.equal(events().some(event => event.kind === 'media-error'), false)
  console.log(`PASS hls: live room with an empty stream list recovered after ${delay} ms, no media error or retry after pause.`)
}

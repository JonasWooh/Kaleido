// A live picture that loses its stream, on the real player (mpegts.js through the real StreamProxy, decoding the local
// fixture) with interruptions at the sender:
//   stall: the sender stops sending but keeps the connection open. Nothing reports an error; the picture is reconnected
//          from the watch on its buffer.
//   video-loss: drop video tags only while the picture shares the connection with a temporary replay.
//   retry: the sender refuses every connection. Three quick tries, then the error with its slow tries; when the network
//          is back the picture does not wait out the half minute.
const assert = require('node:assert/strict')
const { until } = require('../support/ui.cjs')

module.exports = mode => {
  const missing = mode === 'video-loss'
  const control = { video: 0, audio: 0, generation: 0, quietUpTo: 0, refuse: false, refused: 0, open: new Set() }
  const hook = (_req, response) => {
    if (control.refuse) { control.refused++; response.writeHead(503); response.end(); return true }
    const generation = ++control.generation, write = response.write.bind(response)
    // liveFlv writes each tag whole. Keep the connection and the sound
    // running during video loss. The next connection is healthy.
    response.write = (...args) => {
      if (generation <= control.quietUpTo) {
        if (!missing) return true
        if (args[0][0] === 9) { control.video++; return true }
        if (args[0][0] === 8) control.audio++
      }
      return write(...args)
    }
    control.open.add(response); response.once('close', () => control.open.delete(response))
    return false
  }
  const run = async ({ ui, views, roomConnections, upstreamActive, faults, proxy, sourceReads }) => {
    const room = 201, video = 'document.querySelector(".player-source video")'
    const clock = () => ui.evaluate(`${video}.currentTime`)
    const moving = async label => { const from = await clock(); await until(async () => await clock() > from + 0.5, label) }
    const phases = []
    const sampler = setInterval(() => { const state = views.uiState(room); if (state && phases.at(-1)?.phase !== state.phase) phases.push({ phase: state.phase, message: state.message, at: Math.round(performance.now()) }) }, 50)
    try {
      await moving('the picture moves before anything goes wrong')
      const connections = roomConnections.get(room)
      if (missing) {
        await ui.evaluate('window.api.recorder.replay(201,30)')
        await until(async () => (await ui.evaluate('window.api.recorder.get()')).replay?.ms >= 3300, 'warm temporary replay', 10000)
      }
      if (mode === 'stall' || missing) {
        const interruptAt = await clock()
        const started = performance.now()
        control.quietUpTo = control.generation
        // The buffered second or so plays out; eight seconds without new data later the connection is given up.
        await until(() => roomConnections.get(room) > connections, 'a new connection after the sender went quiet', 20_000)
        const noticed = performance.now() - started
        assert.ok(noticed > 7000 && noticed < 16_000, `given up after about eight quiet seconds, not at once and not much later (${Math.round(noticed)} ms)`)
        await until(() => views.uiState(room)?.phase === 'playing', 'playing again', 10_000)
        await moving('the picture moves again')
        assert.ok(phases.some(entry => entry.phase === 'loading'), `the picture said it was reconnecting: ${JSON.stringify(phases)}`)
        assert.ok(!phases.some(entry => entry.phase === 'error'), `one quiet connection is not an error: ${JSON.stringify(phases)}`)
        assert.equal(roomConnections.get(room), connections + 1, 'one new connection')
        await until(() => upstreamActive() === 1, 'the quiet connection was closed')
        if (missing) {
          const replay = (await ui.evaluate('window.api.recorder.get()')).replay
          assert(control.video > 100 && control.audio > 200, 'only sound continued on the stale connection')
          assert(replay.ms > 0 && replay.message, 'the old partial recording is kept, with its interruption marked')
          const frames = await ui.evaluate(`${video}.getVideoPlaybackQuality().totalVideoFrames`)
          assert(frames > 5, 'the replacement really has picture')
          console.log('PASS: video-loss', JSON.stringify({ interruptAt, receivedAudio: control.audio, droppedVideo: control.video,
            reconnect: Math.round(noticed), moving: Math.round(performance.now() - started), frames, connections: roomConnections.get(room) }))
          return
        }
        // The room is refreshed and now has nothing to play (a password, here): said once, and not tried again. Whether
        // it is retried goes by the kind the main process hands back, not by the words (2026-12-17).
        faults.unplayable = { reason: 'restricted', message: '直播间已加密' }
        // As 刷新 does (room:refresh): the room's addresses are forgotten and its picture starts again.
        proxy.stop(room)
        views.refresh(room)
        await until(() => views.uiState(room)?.phase === 'error' && views.uiState(room)?.message === '直播间已加密', 'the room says why it does not play', 15_000)
          .catch(error => { throw new Error(`${error.message}: ${JSON.stringify(phases.slice(-6))} reads ${sourceReads.get(room)}`) })
        const reads = sourceReads.get(room), refusedConnections = roomConnections.get(room)
        await new Promise(resolve => setTimeout(resolve, 4000))
        assert.equal(sourceReads.get(room), reads, 'not asked again')
        assert.equal(roomConnections.get(room), refusedConnections, 'no connection tried')
        assert.equal(views.uiState(room)?.message, '直播间已加密')
        faults.unplayable = undefined
        return
      }
      control.refuse = true
      for (const response of control.open) response.destroy()
      // Tries after 1 s, 3 s and 10 s; then the error stays up, saying that it goes on trying.
      await until(() => views.uiState(room)?.phase === 'error', 'the error after the quick tries', 25_000)
      const state = views.uiState(room)
      assert.match(state.message ?? '', /稍后自动重试$/, JSON.stringify(state))
      assert.ok(control.refused >= 3, `the quick tries reached the sender (${control.refused})`)
      assert.equal(await ui.evaluate('[...document.querySelectorAll(".live-player button")].some(button => button.textContent.includes("重试"))'), true, 'the 重试 button is there meanwhile')
      const refusedAtError = control.refused
      // The network is back: the next try comes within a few seconds, not after the half minute of a slow try.
      control.refuse = false
      const back = performance.now()
      await ui.evaluate('window.dispatchEvent(new Event("online"));void 0')
      await until(() => views.uiState(room)?.phase === 'playing', 'playing again after the network returned', 8000)
      assert.ok(performance.now() - back < 8000)
      await moving('the picture moves again')
      assert.equal(control.refused, refusedAtError, 'no try was wasted on the refusing sender after the error')
    } finally { clearInterval(sampler) }
  }
  run.withRecorder = missing
  return { hook, run }
}

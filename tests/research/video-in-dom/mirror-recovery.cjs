// Interrupt a real captureStream receiver on a GPU surface without moving a window
// between displays. Measure presentation in the receiver, not just decoded frames.
const assert = require('node:assert/strict')
const { setTimeout: delay } = require('node:timers/promises')
const { screen } = require('electron')
const { page, until } = require('../../support/ui.cjs')

module.exports = async ({ ui, popoutChild, roomConnections, views }) => {
  const room = 201, source = 'document.querySelector(".player-source video")'
  const mirror = 'document.querySelector("video.player-mirror")'
  const displays = screen.getAllDisplays().map(({ size, scaleFactor }) => ({ ...size, scaleFactor }))
  await ui.click('[aria-label=小窗播放]')
  await until(() => popoutChild(), 'open the mirror')
  const receiver = page(popoutChild().webContents)
  await receiver.wait(mirror + '?.videoWidth > 0')
  const read = (target, selector) => target.evaluate(`(() => {
    const v = ${selector}, q = v.getVideoPlaybackQuality()
    return { visibility: document.visibilityState, time: v.currentTime, frames: q.totalVideoFrames,
      dropped: q.droppedVideoFrames, width: v.videoWidth, paused: v.paused, muted: v.muted,
      track: v.srcObject?.getVideoTracks()[0]?.readyState }
  })()`)
  const probe = () => ui.evaluate('window.__playerProbe.state(201).mirrorState')
  await delay(2000)
  const rows = [], causes = ['baseline', 'pause', 'disconnect', 'track', 'pause', 'reload', 'pause', 'pause', 'disconnect', 'track']
  for (let round = 1; round <= 3; round++) {
    for (const cause of causes) {
      await delay(850)
      const before = await probe(), from = await read(ui, source), connections = roomConnections.get(room)
      assert(before.live && from.width && !from.paused, 'healthy picture before the interruption')
      if (cause === 'track') await receiver.evaluate(mirror + '.srcObject.getVideoTracks()[0].stop()')
      if (cause === 'pause') await receiver.evaluate(mirror + '.pause()')
      if (cause === 'disconnect') await receiver.evaluate(mirror + '.srcObject = null')
      if (cause === 'reload') views.refresh(room)
      const start = performance.now()
      let row
      do {
        await delay(75)
        const v = await read(receiver, mirror), m = await probe()
        row = { round, cause, m, ms: Math.round(performance.now() - start), v, source: await read(ui, source),
          connections: roomConnections.get(room), capturesAdded: m.captures - before.captures }
        console.log('35-mirror', JSON.stringify(row))
        // A newly captured track can present the same decoded frame while the
        // live source is still being held for its initial cushion.
        if (cause === 'reload' && !(m.tracks > before.tracks && row.source.time > 0.5)) continue
        if (row.source.paused || (cause !== 'reload' && row.source.frames <= from.frames)) continue
        if (m.presented >= before.presented + 2 && v.width && !v.paused && v.track === 'live') break
      } while (row.ms < 5000)
      assert(row.ms < 5000, 'receiver did not resume presenting pictures in time')
      assert(row.v.muted && row.v.visibility === 'visible', 'only the original player makes sound')
      assert.equal(row.connections, connections + Number(cause === 'reload'), 'only refresh reconnects the source')
      if (cause !== 'reload') assert(row.source.time > from.time && row.source.frames > from.frames, 'the source kept moving')
      rows.push(row)
    }
  }
  return { displays, rows }
}

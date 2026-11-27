// E1 连续性: the room's one player, element, lease and connection survive every change of where it is shown.
// 20 rounds of column → focus → wall → back to the column → picture window → column → overlay's picture → picture
// window → column, through the page's own controls (the overlay's picture through the main window's overlay menu).
const assert = require('node:assert/strict')
module.exports = async ({ harness, report, save, option }) => {
  const rounds = Number(option('rounds', 20)), withOverlay = option('overlay', 'on') !== 'off'
  await harness({ inDom: true, fixture: { width: 1280, height: 720, bitrate: 2500000 }, research: async context => {
    const lib = require('./lib.cjs')(context), { ui, views, upstreamActive, popoutChild } = context
    report.viewTransitions = await lib.realTransitions()
    report.mode = { declared: 'b', hostIsMainPage: context.domHost.host === context.win.webContents }
    // Two more columns without a picture: the wall starts them for itself and must stop them again.
    await lib.join(202); await lib.join(203)
    // The overlay stays open on the room, showing messages only until a round turns its picture on.
    if (withOverlay) await lib.openOverlay(201)
    // Warm-up, not counted: the start-up buffer and the first catch-up are the stream's own, not a move's.
    await lib.delay(Number(option('warmup', 4000)))
    await lib.remember(201)
    await lib.watchFrames(201)
    report.rounds = []
    let previous = await lib.snapshot(201, 'start')
    report.start = previous
    const clock = () => ui.evaluate('Math.round(performance.now()-window.__frameWatch.started)')
    // The first half of the rounds stays at each place long enough for its transition to end and the picture to be
    // looked at; the second half moves on at once, in the middle of whatever transition is running.
    const dwellMs = Number(option('dwell', 700))
    let dwell = dwellMs
    const step = async (label, run, record) => {
      const fromMs = await clock()
      await run()
      const next = await lib.after(201, label, previous)
      lib.continuous(previous, next)
      record.steps.push({ label, fromMs, toMs: await clock(), totalVideoFrames: next.totalVideoFrames, owner: next.owner?.variant, parked: next.parked, events: next.events, attempts: next.attempts, lease: next.lease,
        upstreamRequests: next.upstreamRequests, proxyRequests: next.proxyRequests, sourceLookups: next.sourceLookups })
      previous = next
      if (dwell) { await lib.delay(dwell); const rested = await lib.snapshot(201, `${label} (shown ${dwell} ms)`); lib.continuous(previous, rested); previous = rested }
    }
    for (let round = 1; round <= rounds; round++) {
      dwell = round <= Math.ceil(rounds / 2) ? dwellMs : 0
      const record = { round, dwellMs: dwell, steps: [] }
      report.rounds.push(record)
      await step('column → focus', () => lib.focus(201), record)
      // One round changes the latency mode while playing: a setting of the same player, not a reconnect.
      if (round === 2) await step('latency mode low', async () => { await ui.fill('.room-slot.is-focused select[aria-label="延迟模式"]', 'low', 'HTMLSelectElement'); await lib.until(() => views.uiState(201)?.latency === 'low', 'latency low') }, record)
      await step('focus → wall', async () => {
        await lib.wall(201)
        await lib.until(() => [202, 203].every(id => views.uiState(id)?.phase === 'playing') && upstreamActive() === 3, 'the wall starts the two rooms that had no picture')
      }, record)
      await step('wall → column', async () => {
        await lib.leaveWall(201)
        await lib.until(() => views.playbackState().rooms.every(room => room.roomId === 201) && upstreamActive() === 1, 'rooms the wall started are released; the open one plays on')
      }, record)
      await step('column → picture window', () => lib.popout(201), record)
      const child = popoutChild()
      record.pictureWindow = { alwaysOnTop: child.isAlwaysOnTop(), visible: child.isVisible(), bounds: child.getBounds(), sameProcess: child.webContents.getOSProcessId() === context.win.webContents.getOSProcessId(),
        mirror: (await lib.state(201)).mirrorState }
      assert.equal(record.pictureWindow.sameProcess, true, 'the picture window is drawn by the main page')
      await step('picture window → column', () => lib.closePopout(201), record)
      if (withOverlay) await overlaySteps(record)
      if (round === 2) await step('latency mode normal', async () => { await ui.fill(`${lib.slot(201)} select[aria-label="延迟模式"]`, 'normal', 'HTMLSelectElement'); await lib.until(() => views.uiState(201)?.latency === 'normal', 'latency normal') }, record)
      save()
      console.log(`E1 round ${round}/${rounds} continuous`)
    }
    async function overlaySteps(record) {
      await step('column → overlay picture', () => lib.overlayVideo(201, true), record)
      const picture = lib.overlayPicture()
      record.overlayPicture = { bounds: picture.getBounds(), sameProcess: picture.webContents.getOSProcessId() === context.win.webContents.getOSProcessId(), mirror: (await lib.state(201)).mirrorState }
      assert.equal(record.overlayPicture.sameProcess, true, 'the overlay\'s picture is drawn by the main page')
      // No surface offers the picture window while the overlay shows the room, so this goes by the column.
      await step('overlay picture → column → picture window', async () => {
        await lib.overlayVideo(201, false, 'column')
        await lib.popout(201)
      }, record)
      await step('picture window → overlay picture', async () => {
        await ui.evaluate('window.api.overlay.update({showVideo:true}).then(()=>true)')
        await lib.until(() => !popoutChild() && !context.popout.state().open, 'the overlay takes the room from the picture window')
        await lib.owner(201, 'overlay')
        await lib.until(async () => Boolean(lib.overlayPicture()) && (await lib.state(201)).mirrorState?.frames > 0, 'the overlay picture shows frames')
      }, record)
      await step('overlay picture → column', () => lib.overlayVideo(201, false), record)
    }
    report.frames = await lib.frameWatch()
    // Which step each longer wait for a new frame fell into (25 fps: 40 ms between frames).
    const steps = report.rounds.flatMap(record => record.steps.map(item => ({ ...item, round: record.round })))
    for (const gap of report.frames.gapsOver120Ms) gap.during = steps.filter(item => item.fromMs <= gap.at && item.toMs >= gap.at - gap.gap).map(item => `round ${item.round}: ${item.label}`)
    report.end = previous
    dwell = 0

    // Paused: moving a paused room neither resumes it nor reconnects it; 播放 is then one counted start.
    const paused = report.paused = { steps: [] }
    await ui.click(`${lib.slot(201)} [aria-label="暂停直播画面"]`)
    await lib.until(() => views.uiState(201)?.phase === 'paused' && views.state(201).requested === false && upstreamActive() === 0, 'paused: the stream is released')
    let rest = await lib.snapshot(201, 'paused')
    paused.start = rest
    assert.equal(rest.lease, undefined, 'a paused room holds no lease')
    const still = async (label, run, others = 0) => {
      await run()
      await lib.delay(600)
      const next = await lib.snapshot(201, label)
      assert.equal(next.phase, 'paused', `${label}: still paused`)
      assert.equal(next.requested, false, `${label}: still not requested`)
      for (const key of ['instance', 'attempts', 'upstreamRequests', 'proxyRequests', 'sourceLookups']) assert.equal(next[key], rest[key], `${label}: ${key} unchanged, nothing reconnected`)
      assert.equal(next.lease, undefined, `${label}: no lease`); assert.equal(next.sameElement, true, `${label}: same element`); assert.equal(upstreamActive(), others, `${label}: no stream for the paused room (other rooms the wall plays: ${others})`)
      paused.steps.push({ label, phase: next.phase, owner: next.owner?.variant, attempts: next.attempts, upstreamRequests: next.upstreamRequests })
      rest = next
    }
    await still('paused: column → focus', () => lib.focus(201))
    await still('paused: focus → wall', async () => { await lib.wall(201); await lib.until(() => [202, 203].every(id => views.uiState(id)?.phase === 'playing') && upstreamActive() === 2, 'the wall plays its two other rooms') }, 2)
    await still('paused: wall → column', async () => { await lib.leaveWall(201); await lib.until(() => views.playbackState().rooms.every(room => room.roomId === 201) && upstreamActive() === 0, 'wall rooms released') })
    await still('paused: column → picture window', async () => {
      await ui.click(`${lib.slot(201)} [aria-label="小窗播放"]`)
      await lib.until(() => Boolean(popoutChild()) && context.popout.state().open, 'picture window opened'); await lib.owner(201, 'popout')
    })
    await still('paused: picture window → column', () => lib.closePopout(201))
    if (withOverlay) {
      await still('paused: column → overlay picture', async () => {
        await ui.evaluate('window.api.overlay.update({showVideo:true}).then(()=>true)')
        await lib.owner(201, 'overlay'); await lib.until(() => Boolean(lib.overlayPicture()), 'the overlay has its picture page')
      })
      await still('paused: overlay picture → column', () => lib.overlayVideo(201, false))
    }
    await ui.click(`${lib.slot(201)} [aria-label="播放直播画面"]`)
    await lib.playing(201)
    const resumed = await lib.snapshot(201, 'resumed')
    paused.resumed = resumed
    assert.equal(resumed.attempts, rest.attempts + 1, 'resuming is exactly one new start')
    assert.equal(resumed.upstreamRequests, rest.upstreamRequests + 1, 'resuming opens exactly one upstream connection')
    assert.equal(resumed.sameElement, true, 'resuming reuses the element')
    assert.ok(resumed.lease, 'resuming holds a lease')
    for (const check of context.checks) check()
    report.verdict = 'pass'
  } })
}

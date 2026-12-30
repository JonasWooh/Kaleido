// A temporary replay on the actual playback connection, without a recording.
// Use --suite=replayhls for the same lifecycle on a fragmented MP4 broadcast.
const assert = require('node:assert/strict')
const { readdirSync } = require('node:fs')
const { join } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { until } = require('../support/ui.cjs')
const shot = require('../support/shots.cjs')

module.exports = async ({ win, ui, views, roomConnections, upstreamActive, recorder, shift, dir, hls }) => {
  const column = id => `.room-slot[data-room-id="${id}"]`
  const button = id => column(id) + ' .video-record-toggle'
  const field = '.record-panel:popover-open [aria-label="临时回看"]'
  const choose = n => ui.fill(field, String(n), 'HTMLSelectElement')
  const snapshot = () => ui.evaluate('window.api.recorder.get()')
  const state = () => views.uiState(201)
  const bar = column(201) + ' .variant-column .live-player-bar'
  const files = () => readdirSync(join(dir, 'temporary-replay'))
  const picture = name => process.env.KALEIDO_UI_SHOTS && shot(ui, (hls ? 'replay-hls-' : 'replay-flv-') + name)
  const playing = () => state()?.phase === 'playing' && state().shift?.moving
  const moving = async () => {
    const at = state().shift.at
    await until(() => playing() && state().shift.at > at + 500, 'replay clock advances')
  }
  const check = async () => {
    const data = await snapshot()
    assert.equal(data.recordings.length, 0)
    assert.equal(data.finished.length, 0)
    assert.equal(data.replay?.message, undefined)
    assert.equal(data.replay.roomId, 201)
    assert.equal(recorder.active(), 0)
    return data.replay
  }
  await ui.click(button(201))
  await ui.wait(`document.querySelector('${field}')?.value === '0'`)
  await picture('off')
  await choose(30)
  await until(async () => (await snapshot()).replay?.seconds === 30, 'explicitly on')
  const { tape } = await check()
  await ui.click(button(201))
  await until(() => recorder.shifts()[0]?.pieces.at(-1).to > 13_000, 'ten seconds and a place to seek', 24000)
  const source = recorder.shift(201, tape), oldest = source.parts[0].path
  assert.equal(recorder.shift(202, tape), undefined)
  if (!hls) assert.equal(roomConnections.get(201), 1)
  await ui.click(button(201))
  await ui.wait(`document.querySelector('${field}')?.value === '30'`)
  await picture('ready')
  await ui.click(button(201))
  await ui.click(bar + ' .shift-back')
  await until(playing, 'back ten seconds from live', 12000)
  await moving()
  assert.equal(shift.asked[0].hls, !!hls)
  const began = state().shift.startMs
  await picture('behind')
  // Let the file we started playing disappear while this same decoder continues.
  await until(() => !source.parts.some(part => part.path === oldest) && !files().some(file => oldest.endsWith(file)), 'oldest file gone', 36000)
  await moving()
  assert.equal(state().shift.startMs, began, 'no decoder restart at an eviction')
  assert.equal((await check()).ms, 30000)
  assert.equal(shift.asked.length, 1)
  assert(!files().some(name => !name.startsWith(tape)))
  if (hls) assert(shift.loads.some(load => load.what === 'piece' && load.part > 3))
  await ui.click(bar + ' .shift-live')
  await until(() => !state()?.shift && state()?.phase === 'playing', 'live again')
  if (!hls) assert.equal(roomConnections.get(201), 1, 'same FLV on return')
  assert.equal((await check()).tape, tape)
  if (process.env.KALEIDO_REPLAY_PAUSE === '1') {
    await ui.click(bar + ' [aria-label="暂停直播画面"]')
    await until(() => state()?.phase === 'paused' && state()?.shift?.at > 0, 'remember the pause point')
    const held = state().shift.at
    await until(() => recorder.shifts()[0].pieces[0].from > held + 3000,'pause longer than the cache',42000)
    await ui.click(bar + ' [aria-label="播放直播画面"]')
    await until(playing, 'back after the cache moved',12000)
    assert(state().shift.at > held+2000, JSON.stringify(state().shift))
    await moving()
    assert.equal(await ui.evaluate(`document.querySelectorAll('${column(201)} .variant-column .shift-tag').length`), 1)
    await picture('expired')
    await ui.click(bar + ' .shift-live')
    await until(() => !state()?.shift && state()?.phase === 'playing', 'live after the pause')
    console.log('PASS pause past the oldest frame',JSON.stringify({held,first:recorder.shifts()[0].pieces[0].from}))
  }
  await ui.click(button(201))
  await choose(300)
  await until(async () => (await snapshot()).replay?.seconds === 300, 'longer window')
  assert.equal((await check()).tape, tape)
  await ui.click(button(201))

  await ui.fill('.join-form input', '202')
  await ui.evaluate('document.querySelector(".join-form").requestSubmit()')
  await ui.click(column(202) + ' .player-toggle')
  await until(() => views.uiState(202)?.phase === 'playing', 'second picture')
  await ui.click(button(202))
  await choose(60)
  const confirm = '.record-replay .confirm-actions'
  await ui.wait(`document.querySelector('${confirm}')?.contains(document.activeElement)`)
  await picture('replace')
  win.setSize(720, 540)
  win.webContents.setZoomFactor(1.25)
  await ui.evaluate("document.documentElement.dataset.theme='light'; document.documentElement.dataset.palette='purple'; void 0")
  await ui.wait('innerWidth <= 580')
  await ui.wait(`document.querySelector('${field}').value === '60'`)
  await ui.settled('.record-panel:popover-open')
  await ui.wait(`(()=>{const p=document.querySelector('.record-panel:popover-open'),r=p?.getBoundingClientRect();
    const buttons=document.querySelector('${confirm}'), b=buttons.getBoundingClientRect()
    return r && r.left>=0 && r.right<=innerWidth && r.top>=0 && r.bottom<=innerHeight && p.scrollWidth===p.clientWidth
      && buttons.contains(document.activeElement) && b.top>=r.top && b.bottom<=r.bottom})()`)
  await picture('narrow')
  await ui.click(confirm + ' button:first-child')
  assert.equal((await check()).tape, tape, 'cancel keeps the old buffer')
  await choose(60)
  await ui.click(confirm + ' button.danger')
  await until(async () => (await snapshot()).replay?.roomId === 202, 'move to the other room')
  assert.equal(recorder.shift(201, tape), undefined)
  assert(!files().some(name => name.startsWith(tape)))
  await until(() => files().length, 'second cache begins', 10000)
  await choose(0)
  await until(async () => !(await snapshot()).replay && !files().length, 'switch off and clear')
  await choose(60)
  await until(() => files().length, 'second cache begins again', 10000)
  await ui.click(button(202))
  win.setSize(1100, 820)
  win.webContents.setZoomFactor(1)
  for (const id of [202, 201]) await ui.click(column(id) + ' [aria-label=关闭直播间]')
  await until(() => !files().length && !upstreamActive(), 'no streams or temporary files after closing the rooms')
  assert.equal((await snapshot()).replay, undefined)
  console.log('PASS: temporary replay, seek, rolling files, return, resize, cancel, change rooms and clear', hls ? 'HLS' : 'FLV')
}

module.exports.withRecorder = true

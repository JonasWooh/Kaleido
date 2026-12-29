// Five broadcasts, three slots. The waiting tile the viewer asks for is not the next automatic choice.
const assert = require('node:assert/strict')
const { join } = require('node:path')
const { until } = require('../support/ui.cjs')
const shot = require('../support/shots.cjs')

module.exports = async context => {
  const { built, dir, port } = context
  const { captureFlv } = require(join(built, 'main/recorder/capture.js'))
  const stop = new AbortController(), bytes = new Map(), closing = []
  const records = [203, 205].map(id => captureFlv([`http://127.0.0.1:${port}/live/${id}`], {
    fetch, userAgent: 'fixture', splitMs: 0, nextPath: ext => join(dir, `recording-${id}.${ext}`),
    progress: sample => bytes.set(id, sample.bytes), closing: done => closing.push(done),
  }, stop.signal))
  try {
    await until(() => [203, 205].every(id => bytes.get(id) > 0), 'both recordings started')
    await checkSwap(context)
    const before = new Map(bytes)
    await until(() => [203, 205].every(id => bytes.get(id) > before.get(id)), 'both recordings keep growing after the swap')
  } finally {
    stop.abort()
    const ended = await Promise.all(records)
    await Promise.all(closing)
    assert.deepEqual(ended.map(result => result.end), ['stopped', 'stopped'])
  }
}

async function checkSwap({ win, views, ui, faults, roomConnections, upstreamActive, rooms }) {
  const tile = id => `.wall-tile[data-room-id="${id}"]`
  const video = id => `document.querySelector('.player-source[data-room-id="${id}"] video')`
  const playing = id => views.uiState(id)?.phase === 'playing'
  const playingIds = () => views.playbackState().rooms.filter(r => r.playing).map(r => r.roomId)
  const heard = () => views.playbackState().rooms.filter(r => r.listening).map(r => r.roomId)
  views.setMode('multi-single')
  views.setLimit(3)
  rooms.get(202).anchorName = '同名主播' + '超长的名字'.repeat(12)
  for (const id of [202, 203, 204, 205]) {
    await ui.fill('.join-form input', String(id))
    await ui.evaluate('document.querySelector(".join-form").requestSubmit()')
    await ui.wait(`document.querySelector('.room-slot[data-room-id="${id}"] .player-toggle')`)
  }
  await ui.click('.wall-trigger')
  await ui.wait('document.querySelector(".wall-tile") && !document.documentElement.classList.contains("wall-morphing")')
  await until(() => [201, 202, 203].every(playing) && upstreamActive() === 5, 'three active streams')
  assert.deepEqual(heard(), [201])
  const original = [roomConnections.get(201), roomConnections.get(202)]
  await ui.evaluate(`window.keptPictures=[${video(201)},${video(202)}];void 0`)
  const trigger = tile(205) + ' .wall-replace'
  const menu = tile(205) + ' .pop-menu:popover-open'
  const open = async () => {
    await ui.click(trigger)
    await ui.wait(`document.querySelectorAll('${menu} button').length===4`)
    assert.equal(await ui.evaluate(`document.querySelector('${menu}').textContent.includes('正在出声')`), true)
  }
  const replace = async () => {
    await open()
    await ui.click(menu + ' button[aria-label*="（203）"]')
  }
  await open()
  await ui.evaluate('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowUp",bubbles:true,cancelable:true}));void 0')
  assert.equal(await ui.evaluate('document.activeElement.textContent'), '调整上限')
  await ui.evaluate('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));void 0')
  await ui.wait(`document.activeElement===document.querySelector('${trigger}') && !document.querySelector('${menu}')`)
  assert.deepEqual(playingIds(), [201, 202, 203])
  // A real start refusal, through the same proxy and decoder as an encrypted room.
  faults.unplayable = { roomId: 205, reason: 'restricted', message: '直播间已加密' }
  await replace()
  await ui.wait('document.querySelector(".toast-stack")?.textContent.includes("正在恢复")')
  await until(() => playing(203) && !views.showsRoom(205) && upstreamActive() === 5, 'restore the previous stream on failure')
  assert.deepEqual(playingIds(), [201, 202, 203])
  assert.deepEqual(heard(), [201])
  assert.equal(roomConnections.get(204), undefined)
  await ui.click('.toast-stack [aria-label="关闭通知"]')
  await ui.wait('!document.querySelector(".toast-stack .toast-error")')
  faults.unplayable = undefined
  await ui.wait(`document.querySelector('${trigger}')`)
  win.setSize(720, 510)
  await ui.wait('innerWidth <= 720 && !document.querySelector(".monitor-wall[data-intro]")')
  await ui.settled('.wall-tile')
  await open()
  assert.ok(await ui.evaluate(`(()=>{const m=document.querySelector('${menu}'),r=m.getBoundingClientRect()
    return r.left>=0 && r.top>=0 && r.right<=innerWidth && r.bottom<=innerHeight && m.scrollWidth<=m.clientWidth+1 && m.querySelector('span').getBoundingClientRect().height>0})()`))
  if (process.env.KALEIDO_UI_SHOTS) await shot(ui, 'wall-replace')
  await ui.pointerClick(menu + ' button[aria-label*="（203）"]')
  await until(() => playing(205) && views.uiState(203)?.phase === 'paused' && upstreamActive() === 5, 'requested tile takes the exact slot')
  await ui.wait(`${video(205)}?.currentTime>0 && ${video(205)}.muted && !${video(201)}.muted`)
  assert.deepEqual(playingIds(), [201, 202, 205])
  assert.deepEqual(heard(), [201])
  assert.equal(views.limit, 3)
  assert.equal(roomConnections.get(204), undefined, 'no transient automatic connection')
  assert.deepEqual([roomConnections.get(201), roomConnections.get(202)], original)
  assert.ok(await ui.evaluate(`window.keptPictures[0]===${video(201)} && window.keptPictures[1]===${video(202)}`))
  if (process.env.KALEIDO_UI_SHOTS) await shot(ui, 'wall-replaced')
}

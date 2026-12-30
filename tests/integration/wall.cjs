// Five broadcasts, three slots. The waiting tile the viewer asks for is not the next automatic choice.
const assert = require('node:assert/strict')
const { join } = require('node:path')
const { until } = require('../support/ui.cjs')
const shot = require('../support/shots.cjs')

module.exports = async context => {
  const { built, dir, port, win } = context
  const zoom = win.webContents.getZoomFactor()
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
    win.webContents.setZoomFactor(zoom)
    stop.abort()
    const ended = await Promise.all(records)
    await Promise.all(closing)
    assert.deepEqual(ended.map(result => result.end), ['stopped', 'stopped'])
  }
}

async function checkSwap({ win, views, ui, proxy, faults, roomConnections, upstreamActive, rooms }) {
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
  // The new stream may be in its deliberate startup hold after presenting the first
  // frame. Start counting interruptions only once all three have left that hold.
  await until(() => playingIds().every(id => {
    const state = views.uiState(id)
    return state?.buffer && !state.starting
  }), 'all three players have started their clocks')
  await checkPeek({ win, ui, heard, playingIds, roomConnections, upstreamActive })

  // Both tiles have sessions now. Switching back must reuse the paused surface without admitting 204.
  const swapBack = async () => {
    const prior = tile(203) + ' .player-surface .wall-replace'
    const choices = tile(203) + ' .pop-menu:popover-open'
    await ui.settled('.wall-tile')
    await ui.pointerClick(prior)
    await ui.wait(`document.querySelectorAll('${choices} button').length===4`)
    await ui.settled(choices)
    if (process.env.KALEIDO_UI_SHOTS) await shot(ui, 'wall-swap-back')
    await ui.pointerClick(choices + ' button[aria-label*="（205）"]')
  }
  proxy.stop(203) // Expire the previous connection so returning must ask for a new address.
  faults.unplayable = { roomId: 203, reason: 'restricted', message: '直播间已加密' }
  await swapBack()
  await ui.wait('document.querySelector(".toast-stack")?.textContent.includes("正在恢复")')
  await until(() => playing(205) && views.uiState(203)?.phase === 'paused', 'failed return keeps the paused session')
  assert.deepEqual(playingIds(), [201, 202, 205])
  await ui.click('.toast-stack [aria-label="关闭通知"]')
  faults.unplayable = undefined
  await swapBack()
  await until(() => playing(203) && views.uiState(205)?.phase === 'paused', 'previous tile gets its exact slot back')
  await ui.wait(`${video(203)}?.currentTime>0 && ${video(203)}.muted && !${video(201)}.muted`)
  assert.deepEqual(playingIds(), [201, 202, 203])
  assert.deepEqual(heard(), [201])
  assert.equal(roomConnections.get(204), undefined)
  assert.deepEqual([roomConnections.get(201), roomConnections.get(202)], original)

  // Lift the limit while a waiting room has become restricted. Its message and Retry share
  // the short row between the name and player controls. A real press should restart that room.
  faults.unplayable = { roomId: 204, reason: 'restricted', message: '这间直播间暂时无法播放，请稍后再试' }
  win.setSize(900, 600)
  win.webContents.setZoomFactor(1.25)
  await ui.fill('.wall-layout-choice select', 'spotlight', 'HTMLSelectElement')
  views.setLimit(null)
  const retry = tile(204) + ' .live-player-overlay button'
  await ui.wait(`document.querySelector('${retry}')`)
  await ui.evaluate(`document.querySelector('${retry}').focus()`)
  await ui.settled('.wall-tile')
  assert.ok(await ui.evaluate(`(() => {
    const action = document.querySelector('${retry}'), tile = action.closest('.wall-tile')
    const top = tile.querySelector('.wall-tile-tag').getBoundingClientRect().bottom
    const bottom = tile.querySelector('.live-player-bar').getBoundingClientRect().top
    const text = [...tile.querySelectorAll('.live-player-overlay span, .live-player-overlay small')].find(e => e.offsetWidth > 1)
    const r = action.getBoundingClientRect()
    return text && text.getBoundingClientRect().top >= top && text.getBoundingClientRect().bottom <= bottom &&
      r.top >= top && r.bottom <= bottom && r.height >= 26 &&
      [r.top + 2, r.bottom - 2].every(y => action.contains(document.elementFromPoint(r.left + r.width / 2, y)))
  })()`), 'the message and retry button fit between the name and controls')
  if (process.env.KALEIDO_UI_SHOTS) await shot(ui, 'wall-retry')
  faults.unplayable = undefined
  await ui.pointerClick(retry)
  await until(() => playing(204), 'retry starts the failed stream')
  assert.deepEqual(heard(), [201])
}

async function checkPeek({ win, ui, heard, playingIds, roomConnections, upstreamActive }) {
  const mouse = (type, point) => win.webContents.sendInputEvent({ type, ...point, ...(type === 'mouseMove' ? {} : { button: 'left', clickCount: 1 }) })
  const wall = 'document.querySelector(".monitor-wall")'
  const active = 'document.querySelector(".wall-tile[data-peek=open]")'
  const atRest = '!document.querySelector(".wall-tile[data-peek], .wall-grid[data-peeking], .monitor-wall[data-gesture]")'
  const key = (type, code) => ui.evaluate(`${wall}.dispatchEvent(new KeyboardEvent('${type}',{key:'${code === 'Space' ? ' ' : code}',code:'${code}',bubbles:true,cancelable:true}));void 0`)
  const live = '[...document.querySelectorAll(".wall-tile video")].filter(v=>v.closest(".phase-playing"))'
  const before = [...roomConnections]
  const geometry = () => ui.evaluate(`[...document.querySelectorAll('.wall-tile')].map(t=>[t.dataset.roomId,t.classList.contains('is-main'),t.offsetLeft,t.offsetTop,t.offsetWidth,t.offsetHeight])`)
  const layout = async value => {
    await ui.fill('.wall-layout-choice select', value, 'HTMLSelectElement')
    await ui.wait(`document.querySelector('.wall-layout-choice select').value==='${value}'`)
    await ui.settled('.wall-tile')
  }
  const target = id => `document.querySelector('.wall-tile[data-room-id="${id}"]')`
  const start = async (id = 202) => {
    const point = await ui.evaluate(`(()=>{const r=${target(id)}.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`)
    mouse('mouseMove', point); mouse('mouseDown', point)
    return point
  }
  const check = async initial => {
    await ui.wait(atRest)
    await ui.frames()
    assert.deepEqual(await geometry(), initial, 'original wall layout and main tile')
    assert.deepEqual(heard(), [201])
    assert.deepEqual(playingIds(), [201, 202, 205])
    assert.deepEqual([...roomConnections], before, 'no new stream for a preview')
    assert.equal(upstreamActive(), 5)
    assert.deepEqual(await ui.evaluate(`window.peekVideos.map(({id,v,pauses})=>[id,
      v===document.querySelector('.wall-tile[data-room-id="'+id+'"] video'),v.paused,pauses])`),
      [201,202,205].map(id=>[id,true,false,0]), 'same unpaused videos, including while the preview was open')
  }
  await ui.wait(`${live}.every(v=>!v.paused)`)
  await ui.evaluate(`window.peekVideos=${live}.map(v=>{
    const watch={v,id:Number(v.closest('.wall-tile').dataset.roomId),pauses:0}
    v.addEventListener('pause',()=>watch.pauses++)
    return watch
  }).sort((a,b)=>a.id-b.id);void 0`)
  const grid = await geometry()
  assert.equal(await ui.evaluate('window.peekVideos.length'), 3)
  const startTime = await ui.evaluate(`${target(202)}.querySelector('video').currentTime`)
  const point = await start()
  await ui.wait(`${active}===${target(202)}`)
  await ui.settled('.wall-tile[data-peek]')
  const fit = await ui.evaluate(`(()=>{const t=${active},r=t.querySelector('video').getBoundingClientRect(),g=t.closest('.wall-grid').getBoundingClientRect(),v=t.querySelector('video')
    const k=Math.min(r.width/v.videoWidth,r.height/v.videoHeight)
    return [r.width>t.offsetWidth*1.1,Math.abs(r.x+r.width/2-g.x-g.width/2)<1,Math.abs(r.y+r.height/2-g.y-g.height/2)<1,
      v.videoWidth*k<=g.width && v.videoHeight*k<=g.height,v.currentTime>${startTime}]})()`)
  assert.deepEqual(fit, [true,true,true,true,true])
  mouse('mouseMove', { x: point.x + 24, y: point.y + 20 })
  if (process.env.KALEIDO_UI_SHOTS) await shot(ui, 'wall-peek')
  mouse('mouseUp', { x: point.x + 24, y: point.y + 20 })
  await check(grid)
  await layout('spotlight')
  const main = await geometry()
  const held = await start()
  await ui.wait(active)
  if (process.env.KALEIDO_UI_SHOTS) await shot(ui, 'wall-peek-small')
  await key('keydown', 'Escape')
  await ui.wait(atRest)
  mouse('mouseUp', held)
  await check(main)
  await ui.evaluate(`${wall}.focus()`)
  await key('keydown', 'ArrowRight')
  await key('keydown', 'Space')
  await ui.wait(active)
  await key('keyup', 'Space')
  await key('keydown', 'Space')
  await ui.wait(active)
  await ui.evaluate("window.dispatchEvent(new Event('blur'));void 0")
  await key('keyup', 'Space')
  await check(main)
  await layout('free')
  const free = await geometry()
  await ui.evaluate("window.addEventListener('pointerdown',e=>window.peekPointer=e.pointerId,{once:true});void 0")
  const over = await start()
  await ui.wait(active)
  const cancel = id => ui.evaluate(`window.dispatchEvent(new PointerEvent('pointercancel',{pointerId:window.peekPointer+${id}}));void 0`)
  await cancel(1)
  assert.ok(await ui.evaluate(`!!${active}`), 'another pointer does not end the preview')
  await cancel(0)
  mouse('mouseUp', over)
  await check(free)
  const debug = win.webContents.debugger
  debug.attach()
  try {
    await debug.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
    const p = await start()
    await ui.wait(active)
    assert.equal(await ui.evaluate(`${active}.querySelector('.player-surface').getAnimations().length`), 0)
    mouse('mouseUp', p)
    await check(free)
  } finally {
    await debug.sendCommand('Emulation.setEmulatedMedia', { features: [] })
    debug.detach()
  }
  const waiting = await start(204)
  await new Promise(resolve => setTimeout(resolve, 440))
  assert.equal(await ui.evaluate(atRest), true, 'waiting tiles cannot acquire a slot by holding')
  mouse('mouseUp', waiting)
  await check(free)
}

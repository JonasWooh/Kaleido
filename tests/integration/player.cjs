// The player scenario with pictures in the page (option B, the app's only way since 2026-11-27): one room through a
// refresh, full screen, focus with 超分 and 补帧, the focus sidebar, the panels over it, the picture window and the
// overlay; then several rooms with their sound and volume, the playback limit, pause and the monitor wall. Real decoders
// on the local fixture, the real main-process player services (tests/player-integration.cjs wires them).
//
// Until 2026-12-18 this ran in player-integration.cjs against the native pictures (option A). Each of its checks is
// here as it shows in the page: the room's one `<video>` (`.player-source`) is the same element and in the place that
// shows it, the stream is the same connection, the picture is live on screen (the fixture changes colour every frame),
// and a room that is not heard has its element muted. What only the native views had is gone with them: the holes cut
// into the page for a view to show through, a view's own bounds, how often they were set, and its mute in the main
// process. docs/roadmap.md (2026-12-18) lists each.
const assert = require('node:assert/strict')
const { join } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { page, until } = require('../support/ui.cjs')

/** A close of the main window that is cancelled keeps the playback session; removing a tile never lives on through another's. */
async function closeCancel(built) {
  const load = name => require(join(built, `main/${name}.js`))
  const { createLayeredWindow } = load('layered-window'), { PlayerViewService } = load('player-view')
  const room = { roomId: 42, shortId: 0, anchorUid: 789, anchorName: '测试主播', title: '本地视频', liveStatus: 1, historyBefore: 1, superChats: [] }
  const host = createLayeredWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } })
  const view = new PlayerViewService({ room: id => ({ ...room, roomId: id }), publish() {} })
  const tile = roomId => ({ id: 'test' + roomId, roomId, activate: true, variant: 'column', visible: true, bounds: { x: 0, y: 0, width: 640, height: 360 } })
  try {
    await host.loadURL('data:text/html,<title>test</title>')
    view.setDomHost(host.webContents)
    view.attach(host, [tile(42)])
    host.once('close', event => event.preventDefault())
    const before = view.state(42)
    host.close()
    await delay(420)
    assert.ok(!host.isDestroyed() && view.canStream(42))
    assert.deepEqual(view.state(42), before)
    view.attach(host, [tile(43), tile(44)])
    view.detach(host, 'test43')
    for (let i = 0; i < 8; i++) { await delay(80); view.observe(44) }
    assert.ok(!view.playbackState().rooms.some(item => item.roomId === 43))
    view.detach(host, 'test42'); await delay(40); view.attach(host, [tile(42)])
    await delay(280)
    assert.ok(view.playbackState().rooms.some(item => item.roomId === 42))
    host.close()
    await until(() => !view.playbackState().rooms.length, 'closed window releases every player')
  } finally { view.dispose(); if (!host.isDestroyed()) host.destroy() }
}

module.exports = async context => {
  const { win, views, ui, rooms, roomConnections, sourceReads, leases, popout, overlay, faults, broadcast, connections, checks, built } = context
  const active = context.upstreamActive
  await closeCancel(built)

  // The room's one player in this page, wherever it is shown.
  const source = id => `.player-source[data-room-id="${id}"]`
  const video = id => `document.querySelector('${source(id)} video')`
  const slot = id => `.room-slot[data-room-id="${id}"]`
  const remember = id => ui.evaluate(`(window.__sources??={})[${id}]=${video(id)};void 0`)
  const kept = id => ui.evaluate(`Boolean(${video(id)}) && ${video(id)}===window.__sources?.[${id}] && window.__sources[${id}].isConnected`)
  const lease = id => leases.find(item => item.roomId === id)?.owner
  let initial = roomConnections.get(201), owner = lease(201)
  /** The same player (its `<video>` and its lease) on the same connection. */
  const same = async label => {
    assert.equal(await kept(201), true, label + ': same video')
    assert.equal(lease(201), owner, label + ': same lease')
    assert.equal(roomConnections.get(201), initial, label + ': same upstream')
  }
  /** Where the room's player is in the page: the room slot or wall tile it is in, or its parking place. */
  const placeOf = id => ui.evaluate(`(()=>{const el=document.querySelector('${source(id)}');if(!el)return null;if(el.parentElement?.classList.contains('player-parking'))return 'parked'
    const tile=el.closest('.wall-tile');if(tile)return 'tile '+tile.dataset.roomId;const room=el.closest('.room-slot');return room?(room.classList.contains('is-focused')&&el.closest('.focus-player')?'focus ':'column ')+room.dataset.roomId:'elsewhere'})()`)
  const inPlace = async (id, where, label) => {
    try { await until(async () => await placeOf(id) === where, label) }
    catch { throw new Error(`${label}: room ${id}'s player is in ${await placeOf(id)}, not ${where}`) }
  }
  /**
   * The picture is on screen and moving. The fixture paints each frame in another colour (tests/flv-fixture.cjs), so the
   * middle of the picture, clear of the frame's number, reads differently a moment later: not a still, not an avatar or
   * background over it, not an empty box.
   */
  const pictureAt = id => ui.evaluate(`(()=>{const v=${video(id)};if(!v||!v.videoWidth)return null;const b=v.getBoundingClientRect()
    return {x:Math.round(b.left+b.width/2),y:Math.round(b.top+b.height/2),width:1,height:1}})()`)
  const live = async (id, label) => {
    const point = await pictureAt(id)
    assert(point, `${label}: room ${id} has a picture`)
    const read = async () => [...(await ui.capture(point)).toBitmap()].slice(0, 4)
    const clock = () => ui.evaluate(`(()=>{const v=${video(id)};return v?[v.currentTime.toFixed(2),v.readyState,v.paused,v.buffered.length?v.buffered.end(v.buffered.length-1).toFixed(2):'-'].join('/'):'gone'})()`)
    // Past the start-up hold (LivePlayer.tsx: a picture that has just connected is paused for a moment until a small
    // cushion is buffered). Read inside it, a picture that was fine stood still for the 300 ms: seen whenever the
    // scenario got here a little sooner after 刷新 (three runs in four on 2026-12-20, paused at 0.21 s with data arriving).
    await until(() => ui.evaluate(`(()=>{const v=${video(id)};return !!v&&!v.paused})()`), `${label}: room ${id}'s picture plays`)
    const before = await clock(), first = await read()
    let second = first
    for (const until = Date.now() + 3000; Date.now() < until && second.slice(0, 3).join() === first.slice(0, 3).join();) { await delay(150); second = await read() }
    assert.ok(first[3] === 255 && second[3] === 255 && first.slice(0, 3).join() !== second.slice(0, 3).join(), `${label}: the picture shows and moves at ${JSON.stringify(point)}: ${first} then ${second} (time/readyState/paused/buffered ${before} then ${await clock()})`)
  }
  const advancing = async (id, label) => {
    const from = await ui.evaluate(`${video(id)}.currentTime`)
    await ui.wait(`${video(id)}.currentTime>${from + 0.2}`).catch(() => { throw new Error(`${label}: room ${id}'s picture does not move`) })
  }
  const picture = { source, video, remember, kept, placeOf, inPlace, live }

  await remember(201)
  const readsBeforeRefresh = sourceReads.get(201)
  const volumeBeforeRefresh = await ui.evaluate(`${video(201)}.volume`)
  await ui.click('[aria-label="刷新直播间连接"]')
  await until(() => roomConnections.get(201) > initial && views.uiState(201)?.phase === 'playing', 'room refresh reconnects video')
  await ui.wait(`${video(201)}.currentTime>0`)
  assert.equal(sourceReads.get(201), readsBeforeRefresh + 1, 'refresh requests a fresh source even inside the cache TTL')
  assert.equal(await ui.evaluate(`${video(201)}.volume`), volumeBeforeRefresh)
  initial = roomConnections.get(201); owner = lease(201)
  await same('refresh preserves the video')
  const startTime = await ui.evaluate(`${video(201)}.currentTime`)
  // The column's entrance and the fade of the stage's cover run first; then the picture is in the column, live.
  await ui.wait('document.querySelector(".player-surface.is-active .live-player.phase-playing") && !document.querySelector(".room-column").getAnimations({subtree:true}).some(a=>a.playState==="running"&&a.effect.getComputedTiming().iterations!==Infinity)')
  await inPlace(201, 'column 201', 'the picture is in its column')
  await live(201, 'the column shows its picture')
  await ui.click('.composer-toggle')
  await ui.wait('document.querySelector(".composer-reveal").getBoundingClientRect().height<1')
  await same('collapsing composer')
  await ui.click('.composer-toggle'); await ui.settled('.composer')
  await same('expanding composer')

  // Full screen of a column's picture: its stage takes the screen inside the page, and the rest of the page hides under it.
  const columnWindowBounds = win.getBounds()
  // From a narrow column: the bar in full screen is laid out for the screen, not for the column it came from (the
  // buffer reading, 小窗播放 and the wide volume slider were left out there).
  const fullscreenBar = () => ui.evaluate(`(()=>{const stage=document.querySelector('${slot(201)} .live-player-stage'),shown=s=>{const el=stage.querySelector(s);return !!el&&el.checkVisibility({visibilityProperty:true})}
    return {buffer:shown('.live-player-buffer'),popout:shown('[aria-label=小窗播放]'),wideVolume:!stage.querySelector('.player-volume-panel').classList.contains('is-vertical')}})()`)
  await ui.evaluate(`document.querySelector('${slot(201)} .live-player').style.width='320px';void 0`)
  await ui.wait(`document.querySelector('${slot(201)} .live-player-buffer') && document.querySelector('${slot(201)} .player-volume-panel.is-vertical')`)
  await ui.frames()
  assert.deepEqual(await fullscreenBar(), { buffer: false, popout: false, wideVolume: false }, 'a 320 px column keeps its bar short')
  await win.webContents.executeJavaScript('document.querySelector(".player-surface [aria-label=全屏]").click()', true)
  await ui.wait('document.querySelector(".live-player-stage:fullscreen [aria-label=画面增强]")')
  await ui.wait(`!document.querySelector('${slot(201)} .player-volume-panel.is-vertical')`).catch(() => {})
  assert.deepEqual(await fullscreenBar(), { buffer: true, popout: true, wideVolume: true }, 'full screen from a narrow column has the whole bar')
  await until(() => views.state(201).variant === 'column' && views.state(201).fullscreen === true, 'column fullscreen protocol')
  assert.equal(await ui.evaluate('document.querySelector(".live-player-stage:fullscreen [aria-label=画面增强]").disabled'), false)
  assert.deepEqual(await ui.evaluate(`(()=>{const f=document.fullscreenElement,r=f.getBoundingClientRect();return [f.closest('.room-slot')?.dataset.roomId,f.contains(document.querySelector('${source(201)}')),Math.round(r.width)===innerWidth&&Math.round(r.height)===innerHeight]})()`),
    ['201', true, true], 'the full-screen picture is the column\'s own stage, holds the room\'s video and fills the page')
  await same('column fullscreen')
  // The rest of the page is hidden under a fullscreen picture, by a class on the root (playerFullscreen.ts) rather than
  // a `:has()` on the body; the picture and its controls stay visible.
  const pageHiddenUnder = () => ui.evaluate(`[document.documentElement.classList.contains('player-fullscreen'),getComputedStyle(document.querySelector('#root')).visibility,getComputedStyle(document.fullscreenElement??document.querySelector('.live-player-stage')).visibility]`)
  assert.deepEqual(await pageHiddenUnder(), [true, 'hidden', 'visible'], 'the page is hidden under the fullscreen picture')
  await ui.click('[aria-label="退出画面全屏"]')
  await ui.wait('!document.fullscreenElement && !document.querySelector("[aria-label=画面增强]")')
  assert.deepEqual(await pageHiddenUnder(), [false, 'visible', 'visible'], 'the page is back after fullscreen')
  await ui.wait(`document.querySelector('${slot(201)} .player-volume-panel.is-vertical')`)
  await ui.frames()
  assert.deepEqual(await fullscreenBar(), { buffer: false, popout: false, wideVolume: false }, 'back in the narrow column, the short bar again')
  await ui.evaluate(`document.querySelector('${slot(201)} .live-player').style.width='';void 0`)
  await until(() => views.state(201).fullscreen === false, 'column fullscreen exit protocol')
  await same('column fullscreen exit')
  assert.equal(win.isVisible(), false, 'background fullscreen never opens a desktop window')
  assert.deepEqual(win.getBounds(), columnWindowBounds, 'background fullscreen leaves OS window bounds unchanged')

  await ui.click('.focus-toggle'); await until(() => views.state().variant === 'focus', 'focus'); await same('focus')
  await inPlace(201, 'focus 201', 'the picture is on the focus stage')
  // 超分: a menu in two levels. The first names the ways of enhancing (and off); opening one shows that way's own three
  // strengths beside it, so the strength of one says nothing about the other. Off until chosen, off again after leaving
  // focus, and nothing is kept. Whether the graphics card can do it is its own question: either it runs and says
  // what it does, or the original picture stays.
  const enhancement = () => views.uiState()?.enhancement
  const menu = 'button[aria-label=画面增强]', outer = '.enhancement-menu:not(.enhancement-submenu):popover-open', inner = '.enhancement-submenu:popover-open'
  const press = async keyCode => { for (const type of ['keyDown', 'keyUp']) win.webContents.sendInputEvent({ type, keyCode }); await delay(30) }
  const inside = selector => ui.evaluate(`(() => { const r = document.querySelector('${selector}').getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight })()`)
  const pickEnhancement = async value => {
    if (!await ui.evaluate(`!!document.querySelector('${outer}')`)) await ui.click(menu)
    await ui.wait(`document.querySelector('${outer}')?.dataset.positioned === ''`)
    if (value === 'off') { await ui.click(`${outer} > [data-enhance=off]`); return }
    await ui.click(`${outer} > [data-enhance-way=${value.split(':')[0]}]`)
    await ui.wait(`document.querySelector('${inner}')?.dataset.positioned === '' && document.querySelector('${inner} [data-enhance="${value}"]')`)
    await ui.click(`${inner} [data-enhance="${value}"]`)
    await ui.wait(`!document.querySelector('${outer}') && !document.querySelector('${inner}')`)
  }
  // Which of the room's two pictures is on screen: the processed one (a canvas) or the video itself.
  const shown = () => ui.evaluate(`[getComputedStyle(document.querySelector('${source(201)} canvas.enhanced-video')).visibility, getComputedStyle(${video(201)}).visibility]`)
  const processedShown = `getComputedStyle(document.querySelector('${source(201)} canvas.enhanced-video')).visibility === "visible" && getComputedStyle(${video(201)}).visibility === "hidden"`
  const originalShown = `getComputedStyle(${video(201)}).visibility === "visible"`
  await ui.wait(`document.querySelector("${menu}")?.dataset.value === "off" && document.querySelector("${menu}").textContent === "超分：关"`)
  assert.equal(await ui.evaluate('!!document.querySelector("[aria-label=增强强度]") || !!document.querySelector("select[aria-label=画面增强]")'), false, 'no second control for the strength')
  // The first level: off, and the two ways, each saying what it is. Nothing is chosen by opening it.
  await ui.click(menu); await ui.wait(`document.querySelector('${outer}')?.dataset.positioned === ''`)
  assert.deepEqual(await ui.evaluate(`[...document.querySelectorAll('${outer} > button')].map(b => [b.getAttribute('role'), b.textContent, b.getAttribute('aria-checked'), b.getAttribute('aria-haspopup')])`), [
    ['menuitemradio', '关', 'true', null], ['menuitem', '轻量增强放大加锐化，显卡负担小', null, 'menu'], ['menuitem', '动漫超分先修复噪点和糊边，需要时再放大', null, 'menu']])
  assert.equal(await ui.evaluate(`!!document.querySelector('${inner}')`), false, 'the strengths are not there until a way is opened')
  assert.equal(await inside(outer), true, 'the menu is inside the window')
  // Opening a way shows its own three strengths beside it; opening the other replaces them with that one's.
  await ui.click(`${outer} > [data-enhance-way=anime]`); await ui.wait(`document.querySelector('${inner}')?.dataset.positioned === ''`)
  assert.deepEqual(await ui.evaluate(`[...document.querySelectorAll('${inner} > button')].map(b => [b.dataset.enhance, b.textContent, b.getAttribute('aria-checked')])`), [
    ['anime:low', '弱柔和修复，模型最小', 'false'], ['anime:medium', '中修复', 'false'], ['anime:high', '强高质量修复，显卡占用最高', 'false']])
  assert.equal(await inside(inner), true, 'the second level is inside the window')
  assert.equal(await ui.evaluate(`(() => { const a = document.querySelector('${outer}').getBoundingClientRect(), b = document.querySelector('${inner}').getBoundingClientRect(); return b.left >= a.right - 1 || b.right <= a.left + 1 })()`), true, 'beside the first level, not over it')
  // Move only the trigger, then let both open levels respond to a resize. Their origins stay opposite the
  // button and the selected row, including when the viewport forces both levels to flip.
  assert.deepEqual(await ui.evaluate(`(() => {
    const button = document.querySelector('${menu}'), panel = document.querySelector('${outer}'), sub = document.querySelector('${inner}')
    const old = button.style.translate, base = button.getBoundingClientRect()
    const origin = el => getComputedStyle(el).transformOrigin.split(' ').map(parseFloat)
    const near = (a, b) => Math.abs(a - b) < 2
    const check = (left, top) => {
      button.style.translate = (left - base.left) + 'px ' + (top - base.top) + 'px'
      window.dispatchEvent(new Event('resize'))
      const anchor = button.getBoundingClientRect(), row = panel.querySelector('[data-enhance-way=anime]').getBoundingClientRect()
      const a = panel.getBoundingClientRect(), b = sub.getBoundingClientRect(), [x, y] = origin(panel), [sx, sy] = origin(sub)
      const above = a.bottom <= anchor.top, right = b.left >= row.right
      return [above, right, near(a.left + x, anchor.left + anchor.width / 2) && near(y, above ? a.height : 0),
        near(b.top + sy, row.top + row.height / 2) && near(sx, right ? 0 : b.width)]
    }
    try { return [check(10, 10), check(innerWidth - base.width - 10, innerHeight - base.height - 10)] }
    finally { button.style.translate = old; window.dispatchEvent(new Event('resize')) }
  })()`), [[false, true, true, true], [true, false, true, true]], 'both levels face the trigger after flipping')
  assert.equal(enhancement()?.mode ?? 'off', 'off', 'nothing is chosen by opening the levels')
  // The control's own description stays away while its menu is open: over the control it would cover the items.
  // The pointer on an item is inside the described element in the page, and somewhere else on screen.
  const tipOpen = () => ui.evaluate('!!document.querySelector(".app-tooltip:popover-open")')
  const centre = selector => ui.evaluate(`(() => { const r = document.querySelector('${selector}').getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) } })()`)
  for (const selector of [`${outer} > [data-enhance-way=clarity]`, `${inner} > button`, menu]) {
    win.webContents.sendInputEvent({ type: 'mouseMove', x: 4, y: 4 }); await ui.frames()
    win.webContents.sendInputEvent({ type: 'mouseMove', ...await centre(selector) }); await delay(500)
    assert.equal(await tipOpen(), false, `no description over the open menu (pointer on ${selector})`)
    assert.equal(await ui.evaluate(`!!document.querySelector('${menu}').closest('.enhancement-control').getAttribute('title')`), false, 'and the browser gets no title to draw its own bubble from')
  }
  await ui.wait(`document.querySelector('${outer}') && document.querySelector('${inner}')`, 'moving over the items closes nothing')
  await ui.click(`${outer} > [data-enhance-way=anime]`); await ui.wait(`document.querySelector('${inner} [data-enhance="anime:low"]')`)
  win.webContents.sendInputEvent({ type: 'mouseMove', x: 4, y: 4 })
  if (process.env.KALEIDO_UI_SHOTS) await require('../support/shots.cjs')(ui, 'enhancement-menu')
  await ui.click(`${outer} > [data-enhance-way=clarity]`); await ui.wait(`document.querySelector('${inner} [data-enhance="clarity:low"]')`)
  assert.deepEqual(await ui.evaluate(`[...document.querySelectorAll('${inner} > button')].map(b => b.dataset.enhance)`), ['clarity:low', 'clarity:medium', 'clarity:high'])
  // With a real mouse: pointing at a way opens its strengths, and clicking it then leaves them open with the focus
  // inside, however often. The press light-dismisses the inner level (the item's nearest open popover is the outer
  // one), which el.click() above never does: each click used to close or open the strengths in turn.
  const mouseClick = async selector => {
    const point = await centre(selector)
    win.webContents.sendInputEvent({ type: 'mouseMove', ...point }); await ui.frames()
    win.webContents.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 1 })
    win.webContents.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: 1 })
    await ui.frames(); await ui.frames()
  }
  await ui.evaluate(`document.querySelector('${outer} > [data-enhance-way=anime]').focus()`)
  win.webContents.sendInputEvent({ type: 'mouseMove', ...await centre(`${outer} > [data-enhance-way=anime]`) })
  await ui.wait(`document.querySelector('${inner} [data-enhance="anime:low"]')`, 'pointing at a way opens its strengths')
  assert.equal(await ui.evaluate(`document.activeElement?.dataset.enhanceWay`), 'anime', 'pointing does not take the focus')
  for (const round of [1, 2]) {
    await mouseClick(`${outer} > [data-enhance-way=anime]`)
    assert.equal(await ui.evaluate(`!!document.querySelector('${inner} [data-enhance="anime:low"]') && document.querySelector('${inner}').contains(document.activeElement)`), true,
      `a real click on a way leaves its strengths open with the focus inside (click ${round})`)
  }
  // Pointing at the other way afterwards shows its strengths; the menu stays open.
  win.webContents.sendInputEvent({ type: 'mouseMove', ...await centre(`${outer} > [data-enhance-way=clarity]`) })
  await ui.wait(`document.querySelector('${inner} [data-enhance="clarity:low"]') && document.querySelector('${outer}')`)
  win.webContents.sendInputEvent({ type: 'mouseMove', x: 4, y: 4 })
  // The keyboard: Esc closes the second level and leaves the first; → opens it again with the focus inside; ← goes back.
  await press('Escape'); await ui.wait(`!document.querySelector('${inner}') && document.querySelector('${outer}')`)
  await ui.evaluate(`document.querySelector('${outer} > [data-enhance-way=anime]').focus()`)
  await press('Right'); await ui.wait(`document.querySelector('${inner}')?.contains(document.activeElement)`)
  // A quick keyboard reopen also cancels the previous exit's discrete display and overlay transitions.
  assert.deepEqual(await ui.evaluate(`(() => {
    const el = document.querySelector('${inner}'), style = getComputedStyle(el)
    return [style.opacity, style.transform, el.getAnimations().map(a => a.transitionProperty)]
  })()`), ['1', 'none', []], 'the keyboard opens the strengths immediately')
  await press('Left'); await ui.wait(`!document.querySelector('${inner}') && document.activeElement?.dataset.enhanceWay === 'anime'`)
  await press('Escape'); await ui.wait(`!document.querySelector('${outer}')`)
  assert.equal(enhancement()?.mode ?? 'off', 'off', 'closing it chooses nothing')
  await pickEnhancement('anime:medium')
  await until(() => enhancement()?.mode === 'anime' && enhancement()?.strength === 'medium' && ['active', 'unavailable'].includes(enhancement()?.status), 'the enhancement settled')
  await ui.wait(`document.querySelector("${menu}").dataset.value === "anime:medium" && document.querySelector("${menu}").textContent === "动漫超分 · 中"`)
  // Opened again it says what is on: the way carries its strength, and that strength is the checked one inside.
  await ui.click(menu); await ui.wait(`document.querySelector('${outer}')?.dataset.positioned === ''`)
  assert.equal(await ui.evaluate(`document.querySelector('${outer} > [data-enhance-way=anime]').textContent`), '动漫超分当前：中')
  await ui.click(`${outer} > [data-enhance-way=anime]`); await ui.wait(`document.querySelector('${inner} [data-enhance="anime:medium"]')?.getAttribute('aria-checked') === 'true'`)
  await ui.click(`${outer} > [data-enhance-way=clarity]`); await ui.wait(`document.querySelector('${inner} [data-enhance="clarity:medium"]')?.getAttribute('aria-checked') === 'false'`)
  await press('Escape'); await press('Escape'); await ui.wait(`!document.querySelector('${outer}')`)
  const ran = enhancement().status === 'active'
  if (ran) {
    assert.match(enhancement().message, /^(已降档：)?(柔和修复|修复|高质量修复|锐化|放大 \+ 锐化)( \+ 2 倍放大)?$/, 'the bar says what is being done, not what it costs')
    assert.match(enhancement().detail, /修复.*\d+×\d+/, 'what is being done and at which size, for the hover text')
    await ui.wait(processedShown)
    // Held down, the original picture shows and says so; let go, the processed one is back without being set up again.
    const compare = '.variant-focus .compare-original'
    await ui.wait(`document.querySelector('${compare}')?.getAttribute('aria-pressed') === 'false'`)
    const point = await ui.evaluate(`(() => { const r = document.querySelector('${compare}').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } })()`)
    win.webContents.sendInputEvent({ type: 'mouseMove', ...point }); win.webContents.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 1 })
    await until(() => views.uiState()?.comparing === true, 'holding the control shows the original')
    await ui.wait(`document.querySelector('${compare}').getAttribute('aria-pressed') === 'true' && document.querySelector('.variant-focus .compare-tag')?.textContent === '原画'`)
    assert.deepEqual(await shown(), ['hidden', 'visible'], 'the original picture is on screen while held')
    assert.equal(enhancement().status, 'active', 'the enhancement goes on behind it')
    if (process.env.KALEIDO_UI_SHOTS) await require('../support/shots.cjs')(ui, 'enhancement-compare')
    win.webContents.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: 1 })
    await until(() => !views.uiState()?.comparing, 'letting go ends it')
    await ui.wait(`document.querySelector('${compare}').getAttribute('aria-pressed') === 'false' && !document.querySelector('.variant-focus .compare-tag')`)
    assert.deepEqual(await shown(), ['visible', 'hidden'], 'the processed picture is back')
  } else {
    await ui.wait('document.querySelector(".enhancement-control [role=status]")?.textContent === "已回退原画"')
    assert.equal(await ui.evaluate('!!document.querySelector(".compare-original")'), false, 'nothing to compare when nothing is processed')
    assert.match(enhancement().detail, /（.+），可重选再试/, 'says why')
  }
  console.log(`PASS: 超分 ${ran ? `ran on this graphics card: ${enhancement().message}` : `is not available in this session and the original picture stayed (${enhancement().detail})`}`)
  await pickEnhancement('anime:high')
  await until(() => enhancement()?.strength === 'high' && ['active', 'unavailable'].includes(enhancement()?.status), 'the strength applies')
  if (ran) assert.match(enhancement().detail, /高质量修复|已自动降档/)
  const barFits = () => ui.evaluate(`(()=>{const bar=document.querySelector('.variant-focus .live-player-bar'),bounds=bar.getBoundingClientRect();return [...bar.querySelectorAll('button,select')].filter(el=>el.getClientRects().length).every(el=>{const r=el.getBoundingClientRect();return r.left>=bounds.left-.5 && r.right<=bounds.right+.5})})()`)
  assert.equal(await barFits(), true, 'the controls still fit the bar with the way, its strength and the status shown')
  if (process.env.KALEIDO_UI_SHOTS) { win.webContents.sendInputEvent({ type: 'mouseMove', x: 300, y: 400 }); win.webContents.sendInputEvent({ type: 'mouseMove', x: 320, y: 420 }); await require('../support/shots.cjs')(ui, 'enhancement-controls') }
  // The other way is chosen with a strength of its own: 强 of the one is not carried over.
  await pickEnhancement('clarity:low')
  await until(() => enhancement()?.mode === 'clarity' && enhancement()?.strength === 'low', 'each way has its own strength')
  // Leaving focus switches it off, and coming back does not start it again: nothing heavy loads during the move.
  await ui.click('.focus-exit'); await until(() => views.state().variant === 'column' && enhancement()?.mode === 'off', 'leaving focus stops the enhancement')
  await ui.click('.focus-toggle'); await until(() => views.state().variant === 'focus', 'focus again')
  await ui.wait(`document.querySelector("${menu}")?.dataset.value === "off"`)
  await delay(300)
  assert.deepEqual([enhancement()?.mode, enhancement()?.status], ['off', 'off'], 'still off in focus until chosen again')
  assert.equal(await ui.evaluate('localStorage.getItem("player.enhancementStrength.v1")'), null, 'nothing about it is stored')
  await pickEnhancement('clarity:medium')
  await until(() => enhancement()?.mode === 'clarity' && enhancement()?.strength === 'medium', 'on again')
  await pickEnhancement('off')
  await until(() => enhancement()?.status === 'off' && enhancement()?.mode === 'off', 'switched off')
  await ui.wait(originalShown)
  // 补帧 (experimental): off until chosen, runs together with 超分 as one chain, off again after leaving focus. Whether the
  // graphics card can do it is its own question, as with 超分.
  const interpolation = () => views.uiState()?.interpolation
  await ui.wait('document.querySelector("[aria-label=补帧]")?.value === "off"')
  assert.match(await ui.evaluate('document.querySelector(".interpolation-control").title'), /补帧 ×2（实验），显卡占用较高/, 'the price is in the hover text before it is switched on')
  await pickEnhancement('clarity:medium')
  await until(() => enhancement()?.mode === 'clarity', '超分 on first')
  await ui.fill('[aria-label=补帧]', 'on', 'HTMLSelectElement')
  // Running, both report the one chain; once it has failed, 超分 reports for itself.
  await until(() => interpolation()?.on && enhancement()?.mode === 'clarity' && (interpolation()?.status === 'active' ? enhancement()?.status === 'active'
    : interpolation()?.status === 'unavailable' && ['active', 'unavailable'].includes(enhancement()?.status)), '补帧 settled with 超分 still chosen')
  await ui.wait('document.querySelector("button[aria-label=画面增强]").dataset.value === "clarity:medium"')
  const interpolated = interpolation().status === 'active'
  if (interpolated) {
    assert.match(interpolation().detail, /^补帧 ×2（实验）：\d+×\d+.*每帧同步超分/)
    assert.match(enhancement().detail, /^(锐化|Lanczos).*与补帧同开/, 'the hover text of 超分 is about 超分, not a copy of the one of 补帧')
    await ui.wait(processedShown)
  } else {
    // The chain could not run: 补帧 says why, and 超分 is handed back to run by itself. Without a graphics card that
    // fails for its own reason and the original picture stays; when it runs (a 60-frame stream on a 60 Hz display),
    // its picture is the one on screen and 对比 is offered, by one rule, and 补帧 does not claim the original is back.
    assert.match(interpolation().detail, /^补帧不可用，超分改为单独运行（.+），可重选再试/, 'says why, and that 超分 is handed back')
    if (enhancement().status === 'active') {
      assert.match(enhancement().detail, /^(锐化|Lanczos)/, '超分 reports for itself again')
      await ui.wait(processedShown)
      await ui.wait('document.querySelector(".variant-focus .compare-original")')
      await ui.wait('document.querySelector(".interpolation-control [role=status]")?.textContent === "不可用"')
    } else {
      assert.match(enhancement().detail, /^画面增强不可用/, '超分 reports for itself again')
      await ui.wait('document.querySelector(".interpolation-control [role=status]")?.textContent === "已回退原画"')
      await ui.wait(originalShown)
      assert.equal(await ui.evaluate('!!document.querySelector(".compare-original")'), false, 'nothing to compare when nothing is processed')
    }
  }
  console.log(`PASS: 补帧 ${interpolated ? `ran on this graphics card: ${interpolation().message}` : `is not available in this session and the original picture stayed (${interpolation().detail})`}`)
  assert.equal(await barFits(), true, 'the controls still fit the bar with 补帧 and its status shown')
  // The rate beside 补帧 goes between two and three digits while it runs: nothing to its left may move with it.
  const lefts = await ui.evaluate(`(()=>{const status=document.querySelector('.variant-focus .interpolation-control [role=status]'),was=status.textContent,bar=status.closest('.live-player-bar')
    const read=text=>{status.textContent=text;return [...bar.querySelectorAll('button,select')].filter(el=>el.getClientRects().length).map(el=>el.getBoundingClientRect().left)}
    const out=['8 帧','98 帧','111 帧','119 帧','240 帧'].map(read);status.textContent=was;return out})()`)
  assert.ok(lefts[0].length > 5 && lefts.every(row => row.every((left, index) => Math.abs(left - lefts[0][index]) < 0.01)), `a rate of one, two or three digits leaves every control where it was: ${JSON.stringify(lefts.map(row => row[0]))}`)
  if (process.env.KALEIDO_UI_SHOTS) { win.webContents.sendInputEvent({ type: 'mouseMove', x: 300, y: 400 }); win.webContents.sendInputEvent({ type: 'mouseMove', x: 320, y: 420 }); await require('../support/shots.cjs')(ui, 'interpolation-controls') }
  // Either can be switched off by itself; the other goes on.
  await pickEnhancement('off')
  await until(() => enhancement()?.mode === 'off' && enhancement()?.status === 'off' && interpolation()?.on === true && ['active', 'unavailable'].includes(interpolation()?.status), '超分 off, 补帧 goes on alone')
  if (!interpolated) assert.match(interpolation().detail, /^补帧不可用/)
  await pickEnhancement('clarity:medium'); await until(() => enhancement()?.mode === 'clarity' && interpolation()?.on === true, 'both again')
  await ui.fill('[aria-label=补帧]', 'off', 'HTMLSelectElement')
  await until(() => interpolation()?.on === false && interpolation()?.status === 'off' && enhancement()?.mode === 'clarity' && ['active', 'unavailable'].includes(enhancement()?.status), '补帧 off, 超分 goes on alone')
  await ui.fill('[aria-label=补帧]', 'on', 'HTMLSelectElement'); await until(() => interpolation()?.on === true, 'both once more')
  await ui.click('.focus-exit'); await until(() => views.state().variant === 'column' && interpolation()?.on === false && enhancement()?.mode === 'off', 'leaving focus stops both')
  assert.equal(await ui.evaluate('!!document.querySelector("[aria-label=补帧]")'), false, 'no 补帧 control on a column')
  await ui.click('.focus-toggle'); await until(() => views.state().variant === 'focus', 'focus once more')
  await ui.wait('document.querySelector("[aria-label=补帧]")?.value === "off"')
  await delay(300)
  assert.deepEqual([interpolation()?.on, interpolation()?.status], [false, 'off'], '补帧 stays off in focus until chosen again')
  await ui.wait(originalShown)
  await same('focus')
  // A modal dialog over the picture (设置) stops 超分 and gives the graphics card back; the picture itself stays on and
  // keeps playing, and the choice runs again once the dialog is closed (LivePlayer's `effect`, playerPresentation.ts).
  await pickEnhancement('clarity:medium')
  await until(() => enhancement()?.mode === 'clarity' && ['active', 'unavailable'].includes(enhancement()?.status), '超分 chosen before the dialog')
  await ui.evaluate('window.dispatchEvent(new KeyboardEvent("keydown",{key:",",code:"Comma",ctrlKey:window.api.platform!=="darwin",metaKey:window.api.platform==="darwin",bubbles:true,cancelable:true}));void 0')
  await ui.wait('document.querySelector(".settings-modal")')
  await until(() => enhancement()?.mode === 'clarity' && enhancement()?.status === 'off', 'a modal dialog stops 超分')
  await ui.wait(originalShown)
  await advancing(201, 'under the dialog')
  await ui.button('.settings-modal', '取消'); await ui.wait('!document.querySelector(".settings-modal")')
  await until(() => enhancement()?.mode === 'clarity' && ['active', 'unavailable'].includes(enhancement()?.status), 'closing the dialog runs 超分 again')
  await pickEnhancement('off')
  await until(() => enhancement()?.status === 'off' && enhancement()?.mode === 'off', 'switched off after the dialog')
  await same('a dialog over focus')
  const escapePopover = async () => {
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
    await ui.wait('!document.querySelector(":popover-open")')
  }
  const checkSoundBars = async () => {
    await ui.wait('document.querySelector(".playback-panel:popover-open .playback-source .sound-bars")')
    await ui.evaluate('Promise.allSettled(document.querySelector(".playback-panel:popover-open").getAnimations().map(a=>a.finished))')
    const layout = await ui.evaluate(`(()=>{const panel=document.querySelector('.playback-panel:popover-open'),trigger=document.querySelector('[aria-label="播放模式"][aria-expanded=true]'),badge=trigger.querySelector('.sound-bars'),t=trigger.getBoundingClientRect(),b=badge.getBoundingClientRect();return {badgeInside:b.left>=t.left&&b.right<=t.right&&b.top>=t.top&&b.bottom<=t.bottom,rows:[...panel.querySelectorAll('.playback-source .sound-bars')].map(bars=>{const r=bars.closest('.playback-source').getBoundingClientRect(),s=bars.getBoundingClientRect();return {inside:s.left>=r.left&&s.right<=r.right&&s.top>=r.top&&s.bottom<=r.bottom,centered:Math.abs((s.top+s.bottom-r.top-r.bottom)/2)<1}})}})()`)
    assert.equal(layout.badgeInside, true, 'compact sound badge stays inside its trigger')
    assert.ok(layout.rows.length > 0)
    assert.ok(layout.rows.every(row => row.inside && row.centered), 'each listening indicator stays centered in its own source row')
  }
  await ui.click('.focus-bar .playback-menu-trigger'); await checkSoundBars(); await escapePopover()
  await ui.wait('document.querySelector(".room-slot.is-focused .player-volume-trigger")')
  await ui.click('.room-slot.is-focused .player-volume-trigger')
  await ui.wait('document.querySelector(".player-volume-panel:popover-open input").getAttribute("aria-orientation")==="horizontal"')
  await ui.fill('.player-volume-panel:popover-open input', '0.36')
  await ui.wait(`${video(201)}.volume===0.36`)
  await escapePopover()
  assert.equal(await ui.evaluate('Boolean(document.querySelector(".app.is-focus"))'), true, 'volume Escape preserves focus mode')
  const focusListen = '.variant-focus .live-player-bar > .listen-toggle'
  const volumeLeft = () => ui.evaluate(`document.querySelector('${focusListen} + .player-volume-control').getBoundingClientRect().left`)
  const initialLeft = await volumeLeft()
  const heard = async on => {
    await ui.wait(`['${focusListen}', '.focus-bar .listen-toggle', '.variant-focus .player-volume-mute'].every(s=>document.querySelector(s)?.getAttribute('aria-pressed')==='${on}')
      && document.querySelector('${focusListen} .listen-label').textContent==='${on ? '收听中' : '收听'}'
      && ${video(201)}.muted===${!on} && ${video(201)}.volume===0.36`)
  }
  await ui.click(focusListen); await heard(false)
  assert.equal(await volumeLeft(), initialLeft, 'muting keeps the volume button in place')
  await ui.click('.focus-bar .listen-toggle'); await heard(true)
  win.setSize(720, 820)
  await ui.wait('innerWidth<750')
  await ui.wait(`document.querySelector('${focusListen}').offsetWidth===28 && !document.querySelector('${focusListen} .listen-label').offsetWidth`)
  assert.equal(await barFits(), true, 'focus audio controls fit the narrow player')
  await ui.click(focusListen); await heard(false)
  await win.webContents.executeJavaScript('document.querySelector(".variant-focus [aria-label=全屏]").click()', true)
  await ui.wait('document.querySelector(".live-player-stage:fullscreen .listen-label")?.offsetWidth>0')
  await ui.click(focusListen); await heard(true)
  await ui.click('[aria-label="退出画面全屏"]')
  await ui.wait('!document.fullscreenElement && document.querySelector(".variant-focus .listen-toggle").offsetWidth===28')
  assert.equal(await ui.evaluate('(()=>{const bar=document.querySelector(".focus-bar"), last=bar.lastElementChild.getBoundingClientRect();return last.right<=bar.getBoundingClientRect().right})()'), true, 'focus controls fit narrow window')
  await ui.click('.focus-bar .playback-menu-trigger'); await checkSoundBars()
  await escapePopover()
  await same('narrow focus')
  win.setSize(1100, 820); await ui.wait('innerWidth>1000')
  await ui.wait('getComputedStyle(document.querySelector(".focus-navigation-trigger")).opacity==="0"')
  assert.equal(await ui.evaluate('document.querySelector(".focus-navigation-trigger").textContent'), '', 'edge button is icon only')
  win.webContents.sendInputEvent({ type: 'mouseMove', x: 2, y: 84 })
  await ui.wait('getComputedStyle(document.querySelector(".focus-navigation-trigger")).opacity==="1"')
  assert.equal(await ui.evaluate('document.querySelector(".focus-navigation-trigger").getBoundingClientRect().width'), 28)
  win.webContents.sendInputEvent({ type: 'mouseMove', x: 600, y: 180 })
  await ui.wait('getComputedStyle(document.querySelector(".focus-navigation-trigger")).opacity==="0"')
  await ui.click('.focus-navigation-toolbar'); await ui.wait('document.querySelector(".focus-navigation")===document.activeElement')
  await ui.click('.focus-navigation-toolbar')
  await ui.wait('!document.querySelector(".focus-navigation") && document.activeElement===document.querySelector(".focus-navigation-toolbar")')
  // The navigation chunk is warm. Reverse twice in one frame, seeking each transition instead of racing a timer.
  const reversal = await ui.evaluate(`(async()=>{
    const toggle=async()=>{document.querySelector('.focus-navigation-toolbar').dispatchEvent(new MouseEvent('click',{detail:1,bubbles:true}));await Promise.resolve()}
    await toggle()
    const panel=document.querySelector('.focus-navigation')
    const sample=()=>[panel.getBoundingClientRect().left,Number(getComputedStyle(panel).opacity)]
    if(matchMedia('(prefers-reduced-motion: reduce)').matches)return {reduced:true,atRest:sample()}
    const partway=()=>{
      for(const a of panel.getAnimations()){a.pause();a.currentTime=a.effect.getTiming().duration/3}
      return sample()
    }
    const entering=partway()
    await toggle()
    const reversed=sample(),inert=panel.inert,leaving=partway()
    await toggle()
    return {entering,reversed,inert,leaving,reopened:sample(),active:panel===document.activeElement&&!panel.inert}
  })()`)
  if (reversal.reduced) assert.deepEqual(reversal.atRest, [10, 1], 'the sidebar appears in place under reduced motion')
  else {
    const { entering, reversed, inert, leaving, reopened, active } = reversal
    assert(inert && active && entering[1] < 1 && leaving[1] > 0 && leaving[1] < entering[1], JSON.stringify(reversal))
    for (const [a, b] of [[entering, reversed], [leaving, reopened]]) {
      assert(Math.abs(a[0] - b[0]) < 0.1 && Math.abs(a[1] - b[1]) < 0.01, `sidebar did not turn at its current frame: ${JSON.stringify(reversal)}`)
    }
  }
  await ui.settled('.focus-navigation')
  await ui.wait('document.querySelector(".focus-navigation")===document.activeElement')
  await ui.fill('.focus-navigation-join input', 'https://live.bilibili.com/202')
  await ui.evaluate('document.querySelector(".focus-navigation-join").requestSubmit()')
  await ui.wait(`document.querySelector('[data-preview-room="202"][aria-pressed=true]')`)
  const chat = index => ({ id: `preview-${index}`, kind: 'danmaku', roomId: 202, ts: Date.now(), uid: 99, uname: '预览观众', text: `预览弹幕 ${index}` })
  broadcast('room:events', [{ roomId: 202, events: Array.from({ length: 120 }, (_, i) => chat(i)) }])
  await ui.wait('document.querySelectorAll(".focus-chat-preview [data-event-id]").length===100')
  assert.equal(await ui.evaluate('Boolean(document.querySelector(".focus-chat-preview [data-event-id=preview-0]"))'), false)
  assert.equal(await ui.evaluate('Boolean(document.querySelector(".focus-chat-preview [aria-label=加一发送相同弹幕]"))'), false)
  // With the pointer on a row of the preview, its time and copy button show on a plate at the row's end. As in a column
  // the plate is the colour of its row (messages.css): a pixel in the plate's left padding and one of the row's own
  // fill, in the padding above its text, read from the picture. The same to within one level of 255 a channel: the
  // plate lays the row's fill over the card's surface in one paint, the page in two, and they do not always round alike.
  const previewRow = 'document.querySelector(".focus-chat-preview [data-event-id=preview-119]")'
  win.webContents.sendInputEvent({ type: 'mouseMove', ...await ui.evaluate(`(()=>{const r=${previewRow}.querySelector(".text").getBoundingClientRect();return {x:Math.round(r.x+4),y:Math.round(r.y+r.height/2)}})()`) })
  await ui.wait(`${previewRow}.querySelector("[aria-label=复制弹幕]") && getComputedStyle(${previewRow}.querySelector(".message-end")).display !== "none" && ${previewRow}.getAnimations({subtree:true}).length === 0`)
  const previewAt = await ui.evaluate(`(()=>{const r=${previewRow}.getBoundingClientRect(),p=${previewRow}.querySelector(".message-end").getBoundingClientRect();return {plate:{x:Math.round(p.left+2),y:Math.round(p.top+p.height/2)},row:{x:Math.round(r.left+r.width/2),y:Math.round(r.top+2)}}})()`)
  const previewPixel = async point => [...(await ui.capture({ ...point, width: 1, height: 1 })).toBitmap()].slice(0, 3)
  const previewSeen = { plate: await previewPixel(previewAt.plate), row: await previewPixel(previewAt.row) }
  assert.ok(previewSeen.plate.every((value, channel) => Math.abs(value - previewSeen.row[channel]) <= 1), `in the focus preview the plate at a row's end is the colour of that row: ${JSON.stringify(previewSeen)}`)
  if (process.env.KALEIDO_UI_SHOTS) await require('../support/shots.cjs')(ui, 'plate-focus-preview')
  win.webContents.sendInputEvent({ type: 'mouseMove', x: 4, y: 4 })
  // A real wheel up: the preview pauses on what the user does, as a column does (the follow scenario checks the rules).
  const previewList = 'document.querySelector(".focus-chat-preview .event-list")'
  win.webContents.sendInputEvent({ type: 'mouseWheel', ...await ui.evaluate(`(()=>{const r=${previewList}.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`), deltaX: 0, deltaY: 240, canScroll: true })
  await ui.wait('document.querySelector(".focus-preview-latest")')
  // The wheel's glide has ended before the next message comes.
  await ui.evaluate(`new Promise(resolve=>{const l=${previewList};let last=l.scrollTop,still=0;const check=()=>{still=l.scrollTop===last?still+1:0;last=l.scrollTop;if(still>=8)resolve(true);else requestAnimationFrame(check)};requestAnimationFrame(check)})`)
  win.webContents.sendInputEvent({ type: 'mouseMove', x: 4, y: 4 })
  broadcast('room:events', [{ roomId: 202, events: [chat(120)] }])
  await ui.wait('document.querySelector(".focus-chat-preview [data-event-id=preview-120]")')
  await ui.frames()
  assert.equal(await ui.evaluate(`(()=>{const l=${previewList};return l.scrollHeight-l.clientHeight-l.scrollTop>40&&Boolean(document.querySelector(".focus-preview-latest"))})()`), true, 'reading position retained')
  // Pressed from the keyboard, 回到最新 goes away and leaves the keyboard on the panel, where its keys work.
  await ui.evaluate('document.querySelector(".focus-preview-latest").focus();void 0')
  await ui.click('.focus-preview-latest')
  await ui.wait('!document.querySelector(".focus-preview-latest")')
  assert.equal(await ui.evaluate('document.activeElement===document.querySelector(".focus-navigation")'), true, '回到最新 leaves the focus on the panel')
  // An SC the room's admins removed is marked, as in the room's own column. An anonymous sender's row (a name that is
  // no button) can still be reached with Tab: the place for its buttons stays focusable while its time is not shown.
  broadcast('room:events', [{ roomId: 202, events: [{ ...chat('anon'), uid: 0, uname: '' }, { roomId: 202, id: 'preview-sc', kind: 'superchat', ts: Date.now(), uid: 98, uname: '留言观众', text: '预览留言', price: 30 }] }])
  await ui.wait('document.querySelector(".focus-chat-preview [data-event-id=preview-sc]") && document.querySelector(".focus-chat-preview [data-event-id=preview-anon]")')
  broadcast('room:events', [{ roomId: 202, events: [{ roomId: 202, id: 'preview-sc-gone', kind: 'superchat-delete', ts: Date.now(), ids: ['preview-sc'] }] }])
  await ui.wait('document.querySelector(".focus-chat-preview .ev-sc[data-event-id=preview-sc].is-deleted")')
  const anonymous = '.focus-chat-preview [data-event-id=preview-anon]'
  // The test window never has the system's focus, so the browser sends no focus events: the one a real Tab would
  // bring is sent here, and the copy button comes to that row.
  assert.deepEqual(await ui.evaluate(`(()=>{const row=document.querySelector('${anonymous}'),place=row.querySelector('.message-actions[tabindex]'),time=()=>getComputedStyle(row.querySelector('.ev-time')).display
    const before=time();place.focus();place.dispatchEvent(new FocusEvent('focusin',{bubbles:true}));return [before,document.activeElement===place,time()!=='none']})()`), ['none', true, true], 'the anonymous row takes the focus and then shows its time')
  await ui.wait(`document.querySelector('${anonymous} [aria-label=复制弹幕]')`)
  await ui.evaluate('document.querySelector(".focus-navigation").focus();void 0')
  await ui.fill('.focus-navigation-join input', 'bad-address'); await ui.evaluate('document.querySelector(".focus-navigation-join").requestSubmit()')
  await ui.wait('document.querySelector(".focus-navigation [role=alert]")')
  await ui.button('.focus-navigation-tabs', '直播列表')
  // Here the mode row starts a pixel or two above the box's edge; unmoved, that is not pinned (it drew the pinned
  // shadow at rest and kept a screen of blank under each list).
  await ui.wait('document.querySelector(".focus-navigation-directory .directory-modes")'); await ui.frames()
  assert.deepEqual(await ui.evaluate('(()=>{const box=document.querySelector(".focus-navigation-directory");return [box.scrollTop,box.querySelector(".directory-modes").classList.contains("is-pinned")]})()'), [0, false], 'the mode row is not pinned at rest')
  await ui.button('.directory-modes', 'B 站关注')
  await ui.wait('document.querySelectorAll(".focus-navigation .following-card").length===2')
  const joined = context.joins()
  await ui.click('.focus-navigation .following-card'); await ui.wait('document.querySelector(".focus-chat-preview [data-event-id=preview-120]")')
  assert.equal(context.joins(), joined, 'already opened preview reuses connection')
  await ui.button('.focus-navigation-tabs', '直播列表'); await ui.button('.directory-modes', 'B 站关注')
  await ui.wait('document.querySelectorAll(".focus-navigation .following-card").length===2')
  await ui.evaluate('document.querySelectorAll(".focus-navigation .following-card")[1].click()')
  // A room opened from the directory leaves the directory showing, so several can be opened in a row.
  await ui.wait('document.querySelectorAll(".focus-navigation .following-card.is-opened").length===2')
  assert.equal(await ui.evaluate('Boolean(document.querySelector(".focus-navigation-directory"))'), true, 'opening from the directory stays there')
  await ui.click('.focus-navigation-tabs button')
  await ui.wait(`document.querySelector('[data-preview-room="203"][aria-pressed=true]')`)
  // The room in focus is listed, but its chat is already on screen: nothing to preview.
  assert.equal(await ui.evaluate(`!document.querySelector('[data-preview-room="201"]') && document.querySelector('.focus-room[data-current] .focus-room-tag').textContent`), '聚焦中')
  // Room 202 was put away when the directory opened; what arrives after that is counted on its row.
  broadcast('room:events', [{ roomId: 202, events: [chat(121), chat(122)] }])
  await ui.wait(`document.querySelector('[data-preview-room="202"]').closest('.focus-room').querySelector('.focus-room-unseen')?.textContent==='+2'`)
  await ui.fill('.focus-navigation-join input', '203')
  await ui.wait('document.querySelectorAll(".focus-navigation-rooms .focus-room").length===1')
  await ui.fill('.focus-navigation-join input', '')
  await ui.wait('document.querySelectorAll(".focus-navigation-rooms .focus-room").length===3')
  // The arrow keys move the preview from the input, skipping the room in focus.
  await ui.evaluate('document.querySelector(".focus-navigation-join input").dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowDown",bubbles:true}))')
  await ui.wait(`document.querySelector('[data-preview-room="202"][aria-pressed=true]')`)
  await ui.evaluate('document.querySelector(".focus-navigation-join input").dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowUp",bubbles:true}))')
  await ui.wait(`document.querySelector('[data-preview-room="203"][aria-pressed=true]')`)
  // The same keys work with the keyboard on the panel, which is where opening it leaves it; starting to type goes to the input.
  const panelKey = key => ui.evaluate(`(()=>{const panel=document.querySelector(".focus-navigation");panel.focus();panel.dispatchEvent(new KeyboardEvent("keydown",{key:${JSON.stringify(key)},bubbles:true}))})();void 0`)
  await panelKey('ArrowDown'); await ui.wait(`document.querySelector('[data-preview-room="202"][aria-pressed=true]')`)
  await panelKey('ArrowUp'); await ui.wait(`document.querySelector('[data-preview-room="203"][aria-pressed=true]')`)
  assert.equal(await ui.evaluate('document.activeElement===document.querySelector(".focus-navigation")'), true, 'the arrow keys leave the keyboard on the panel')
  assert.equal(await ui.evaluate('getComputedStyle(document.querySelector(".focus-navigation")).outlineStyle'), 'none', 'the panel draws no frame for it')
  await panelKey('2'); await ui.wait('document.activeElement===document.querySelector(".focus-navigation-join input")')
  assert.equal(await ui.evaluate('getComputedStyle(document.querySelector(".focus-navigation-join input")).outlineStyle'), 'none', 'the box shows the focus, not a second frame inside it')
  if (process.env.KALEIDO_NAV_SHOTS) {
    const { mkdirSync, writeFileSync } = require('node:fs')
    mkdirSync(process.env.KALEIDO_NAV_SHOTS, { recursive: true }); await delay(400)
    writeFileSync(join(process.env.KALEIDO_NAV_SHOTS, 'nav-input-focused.png'), (await ui.capture({ x: 0, y: 0, width: 480, height: 300 })).toPNG())
    // The whole focus view with the player's controls showing: the window's and the picture's full-screen buttons together.
    win.webContents.sendInputEvent({ type: 'mouseMove', x: 620, y: 400 }); win.webContents.sendInputEvent({ type: 'mouseMove', x: 640, y: 420 })
    await delay(500)
    writeFileSync(join(process.env.KALEIDO_NAV_SHOTS, 'focus-controls.png'), (await ui.capture()).toPNG())
  }
  await ui.evaluate('document.querySelector(".focus-navigation").focus();void 0')
  assert.equal(await ui.evaluate('document.querySelector(".room-slot.is-focused").dataset.roomId'), '201', 'preview preserves main room')
  assert.equal(views.state().effect, 'clear', 'sidebar does not blur or conceal playback')
  await same('sidebar preview')
  // The sidebar is drawn over the picture, opaque.
  assert.equal(await ui.evaluate('Boolean(document.elementFromPoint(60,400)?.closest(".focus-navigation"))'), true, 'the sidebar is on top at its place')
  assert.equal((await ui.capture({ x: 60, y: 400, width: 1, height: 1 })).toBitmap()[3], 255)
  // Design previews, on request only: KALEIDO_NAV_SHOTS=<folder>.
  if (process.env.KALEIDO_NAV_SHOTS) {
    const { mkdirSync, writeFileSync } = require('node:fs')
    mkdirSync(process.env.KALEIDO_NAV_SHOTS, { recursive: true })
    const before = await ui.evaluate('document.documentElement.dataset.theme')
    for (const theme of ['dark', 'light', before]) {
      await ui.evaluate(`document.documentElement.dataset.theme=${JSON.stringify(theme)};void 0`); await delay(500)
      writeFileSync(join(process.env.KALEIDO_NAV_SHOTS, `nav-${theme}.png`), (await ui.capture({ x: 0, y: 0, width: 480, height: 820 })).toPNG())
    }
  }
  // A press inside the panel keeps it open; a press anywhere else in the window puts it away, still in focus mode.
  await ui.evaluate('document.querySelector(".focus-navigation-rooms").dispatchEvent(new PointerEvent("pointerdown",{bubbles:true}));void 0'); await ui.frames()
  assert.equal(await ui.evaluate('Boolean(document.querySelector(".focus-navigation:not([data-leaving])"))'), true, 'a press inside keeps the sidebar')
  await ui.evaluate('document.querySelector(".focus-stage").dispatchEvent(new PointerEvent("pointerdown",{bubbles:true}));void 0')
  await ui.wait('!document.querySelector(".focus-navigation")')
  assert.equal(await ui.evaluate('Boolean(document.querySelector(".app.is-focus"))'), true, 'a press outside only closes the sidebar')
  await ui.click('.focus-navigation-toolbar'); await ui.wait('document.querySelector(".focus-navigation")===document.activeElement')
  await ui.evaluate('window.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))')
  await ui.wait('!document.querySelector(".focus-navigation") && document.activeElement===document.querySelector(".focus-navigation-toolbar")')
  assert.equal(await ui.evaluate('Boolean(document.querySelector(".app.is-focus"))'), true, 'first Esc only closes sidebar')
  await ui.evaluate('window.dispatchEvent(new KeyboardEvent("keydown",{code:"KeyL",ctrlKey:window.api.platform!=="darwin",metaKey:window.api.platform==="darwin",bubbles:true}))')
  await ui.wait('document.querySelector(".focus-navigation-join input")===document.activeElement')
  // The previous close's focus callback must not steal Ctrl+L's input when both shortcuts occur before the next frame.
  await ui.evaluate(`(async()=>{
    window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await Promise.resolve()
    window.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyL',ctrlKey:window.api.platform!=='darwin',metaKey:window.api.platform==='darwin',bubbles:true}))
  })()`)
  await ui.frames()
  assert.equal(await ui.evaluate(`(()=>{
    const panel=document.querySelector('.focus-navigation')
    return panel?.querySelector('input')===document.activeElement && !panel.inert && !panel.getAnimations().length &&
      getComputedStyle(panel).opacity==='1' && getComputedStyle(panel).transform==='none'
  })()`), true, 'immediate Ctrl+L after Esc leaves the input focused and the navigation still')
  // With nothing typed, Enter takes the previewed room into focus.
  assert.equal(await ui.evaluate('document.querySelector(".focus-navigation-action button").getAttribute("aria-label").startsWith("切换聚焦到")'), true)
  await ui.evaluate('document.querySelector(".focus-navigation-join input").dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true}))')
  await ui.wait('document.querySelector(".room-slot.is-focused").dataset.roomId==="202" && !document.querySelector(".focus-navigation")')
  await until(() => views.state().roomId === 202, 'explicit focus switch changes player room')
  await ui.wait(`document.querySelector('${slot(202)} ${focusListen}:enabled')?.getAttribute('aria-pressed')===String(!${video(202)}?.muted) && ${video(202)}?.currentTime>0`)
  // Return through the same navigation for the remaining player transition checks.
  win.webContents.sendInputEvent({ type: 'mouseMove', x: 2, y: 84 })
  await ui.wait('getComputedStyle(document.querySelector(".focus-navigation-trigger")).opacity==="1"')
  await ui.click('.focus-navigation-trigger'); await ui.click('[data-preview-room="201"]'); await ui.click('.focus-navigation-action button')
  await until(() => views.state().roomId === 201 && views.uiState()?.roomId === 201 && views.uiState()?.phase === 'playing', 'return to main room')
  // Switching rooms intentionally starts new streams; subsequent layout moves preserve this stream.
  assert.equal(await kept(201), true, 'the main room kept its player while another room had focus')
  await ui.wait(`${video(201)}.currentTime>0`)
  await remember(201)
  initial = roomConnections.get(201); owner = lease(201)
  await ui.click('.focus-exit'); await until(() => views.state().variant === 'column', 'column'); await same('column')
  await inPlace(201, 'column 201', 'the picture is back in its column')

  // The volume slider follows the hand: it shows the level chosen at once, not the player's report a moment later.
  await ui.click(`${slot(201)} .player-volume-trigger`); await ui.wait('document.querySelector(".player-volume-panel:popover-open")')
  const drag = value => ui.evaluate(`(()=>{const el=document.querySelector('.player-volume-panel:popover-open input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'${value}');el.dispatchEvent(new Event('input',{bubbles:true}));return el.value})()`)
  assert.deepEqual([await drag(0.7), await drag(0.9)], ['0.7', '0.9'], 'the slider shows the chosen level without waiting for the report')
  await ui.wait(`${video(201)}.volume===0.9`); await ui.frames()
  assert.equal(await ui.evaluate('document.querySelector(".player-volume-panel:popover-open input").value'), '0.9')
  await escapePopover()

  // Leaving focus lands the picture's frame on the column's own picture. The frame is drawn from the room's video in this
  // page (focusMorph.ts), the video's shape and nothing around it, and the column's player sits at a height the user
  // chose; a frame sized for anything else stops short of the picture it stands in for.
  await ui.evaluate(`(()=>{delete document.startViewTransition;window.landing={};window.landingObserver=new MutationObserver(()=>{
    if(document.documentElement.classList.contains('focus-morphing')){window.landing.seen=true;const f=document.querySelector('.focus-still');if(f&&!window.landing.frame)window.landing.frame=[f.width,f.height];return}
    if(!window.landing.seen||window.landing.still)return
    const box=el=>{const r=el?.getBoundingClientRect();return r?[r.x,r.y,r.width,r.height]:null}
    window.landing.still=box(document.querySelector('.focus-still'));window.landing.stage=box(document.querySelector('${slot(201)} .room-column .live-player-stage'))})
    window.landingObserver.observe(document.documentElement,{attributes:true,attributeFilter:['class']})})()`)
  const grip = `document.querySelector('${slot(201)} .live-player-resize')`
  const heightKeys = key => ui.evaluate(`(()=>{const grip=${grip};grip.focus();for(let i=0;i<4;i++)grip.dispatchEvent(new KeyboardEvent('keydown',{key:'${key}',bubbles:true,cancelable:true}));void 0})()`)
  const usualHeight = await ui.evaluate(`${grip}.getAttribute('aria-valuenow')`)
  await heightKeys('ArrowDown')
  await ui.wait(`${grip}?.getAttribute('aria-valuenow') === '280'`)
  await ui.click(`${slot(201)} .room-header .focus-toggle`); await ui.wait(`document.querySelector('${slot(201)}.is-focused') && !document.documentElement.classList.contains('focus-morphing')`)
  await ui.evaluate('window.landing={};void 0')
  await ui.click(`${slot(201)} .focus-exit`); await ui.wait('!document.querySelector(".app.is-focus") && !document.documentElement.classList.contains("focus-morphing")')
  const landing = await ui.evaluate('(()=>{window.landingObserver.disconnect();document.startViewTransition=undefined;return window.landing})()')
  const reducedMotion = await ui.evaluate("matchMedia('(prefers-reduced-motion: reduce)').matches")
  const stage = reducedMotion ? await ui.evaluate(`(()=>{const r=document.querySelector('${slot(201)} .room-column .live-player-stage')?.getBoundingClientRect();return r?[r.x,r.y,r.width,r.height]:null})()`) : landing.stage
  assert(stage, 'the column picture is mounted after leaving focus')
  const [, windowHeight] = win.getContentSize()
  assert(Math.abs(stage[3] - Math.min(280, stage[2] * 9 / 16, windowHeight * 0.7)) < 1, 'the restored picture height respects the column and window aspect caps')
  if (!reducedMotion) {
    assert(landing.still && landing.frame, `the frame is still over the column's stage when the transition ends: ${JSON.stringify(landing)}`)
    const ratio = fixtureRatio(context)
    assert(Math.abs(landing.frame[0] / landing.frame[1] - ratio) < 0.02 && landing.frame[0] <= 1280, `the frame has the video's shape: ${JSON.stringify(landing.frame)}`)
    const [stageX, stageY, stageW, stageH] = stage, width = Math.min(stageW, stageH * ratio), height = width / ratio
    const expected = [stageX + (stageW - width) / 2, stageY + (stageH - height) / 2, width, height]
    assert(landing.still.every((value, i) => Math.abs(value - expected[i]) <= 1), `the frame lands on the picture's own rectangle: ${JSON.stringify(landing)} expected ${JSON.stringify(expected)}`)
  }
  await same('focus and back with the transition')
  // The usual height again for what follows.
  await heightKeys('ArrowUp'); await ui.wait(`${grip}.getAttribute('aria-valuenow') === ${JSON.stringify(usualHeight)}`)
  await ui.evaluate('localStorage.removeItem("player.height.v1.201");document.activeElement?.blur();void 0')
  await ui.settled()

  // The panels over the picture: the drawer and a modal dialog leave the picture in view and playing (the page draws no
  // blur of its own; under a dialog only 超分 and 补帧 stop, checked in focus above).
  const steady = async label => {
    assert.equal(views.state().effect, 'clear', `${label}: the picture is not concealed`)
    assert.equal(await ui.evaluate(originalShown), true, `${label}: the video is shown`)
    await advancing(201, label); await same(label)
  }
  await ui.click('[aria-label=打开关注直播]'); await ui.wait('document.querySelector(".community-backdrop:not([hidden])")')
  await steady('the drawer')
  await ui.click('[aria-label=打开设置]'); await ui.wait('document.querySelector(".settings-modal")')
  await steady('a dialog over the drawer')
  await ui.button('.settings-modal', '取消'); await ui.wait('!document.querySelector(".settings-modal")')
  await ui.click('.community-backdrop:not([hidden]) [aria-label="关闭"]'); await ui.wait('!document.querySelector(".community-backdrop:not([hidden])")')
  await steady('the drawer closed')
  await ui.evaluate('window.api.player.command({roomId:201,action:"volume",value:0.25})')
  await ui.wait(`${video(201)}.volume===0.25`)

  // The picture window. It fails to open: the reason shows for five seconds and the picture stays in the column.
  faults.popoutIpc = true
  await ui.click('[aria-label=小窗播放]')
  await ui.wait('document.querySelector(".player-transfer-error[role=alert]")?.textContent.includes("模拟小窗打开失败")')
  await same('failed opening leaves playback in column')
  assert.equal(popout.state().open, false); assert.equal(context.popoutChild(), undefined, 'no window was opened')
  await inPlace(201, 'column 201', 'a failed opening leaves the picture in its column')
  // It does not stay over the picture: gone after five seconds, as the 回看 notices.
  await ui.wait('!document.querySelector(".player-transfer-error")')
  faults.popoutIpc = false
  // A picture height the user chose, which the column keeps while the picture window shows the room (the chat below
  // did jump by the difference to a fixed 200 px).
  await heightKeys('ArrowDown'); await ui.wait(`${grip}?.getAttribute('aria-valuenow') === '280'`)
  const columnHeight = () => ui.evaluate(`Math.round(document.querySelector('${slot(201)} .player-surface').getBoundingClientRect().height)`)
  const heldHeight = await columnHeight()
  // Opened: the window this page opened shows a mirror, the room's player waits in its parking place and goes on playing.
  await ui.click('[aria-label=小窗播放]')
  await until(() => views.state().variant === 'popout' && popout.state().open && popout.state().roomId === 201 && Boolean(context.popoutChild()), 'move into hidden picture')
  await same('popout'); assert.equal(await ui.evaluate(`${video(201)}.volume`), 0.25)
  await inPlace(201, 'parked', 'the room\'s player waits in this page while the picture window shows it')
  const childPage = page(context.popoutChild().webContents)
  await childPage.wait('document.querySelector(".player-surface.variant-popout .player-source-slot video.player-mirror")')
  await ui.wait(`[...document.querySelectorAll('${slot(201)} .player-placeholder')].some(p=>p.textContent.includes('正在小窗播放'))`)
  assert.equal(await columnHeight(), heldHeight, 'the column keeps the picture\'s height while the picture window shows it')
  assert.equal(context.popoutChild().isVisible(), false, 'the background run never shows the picture window')
  // In a light scheme the picture window is still a picture on black: the stage fills it (a rule from the native
  // picture kept 32 px above it for a title bar that never left), the bar waits for the pointer, and its buttons are
  // white, not the scheme's greys. The same for the button on the black placeholder the column shows meanwhile.
  const inLight = read => `(()=>{const d=document.documentElement,was=d.dataset.theme;d.dataset.theme='light';try{return(${read})()}finally{if(was===undefined)delete d.dataset.theme;else d.dataset.theme=was}})()`
  assert.deepEqual(await childPage.evaluate(inLight(`()=>{const bar=document.querySelector('.popout-bar'),stage=document.querySelector('.live-player-stage').getBoundingClientRect()
    return{fills:Math.round(stage.top)===0&&Math.round(stage.height)===innerHeight,bar:getComputedStyle(bar).opacity,page:getComputedStyle(document.body,'::before').backgroundColor,
      buttons:[...bar.querySelectorAll('.icon-btn')].map(button=>getComputedStyle(button).color)}}`)),
    { fills: true, bar: '0', page: 'rgb(0, 0, 0)', buttons: ['rgb(255, 255, 255)', 'rgb(255, 255, 255)'] })
  assert.equal(await ui.evaluate(inLight(`()=>getComputedStyle([...document.querySelectorAll('${slot(201)} .player-placeholder button')].find(button=>button.textContent.includes('收回到这里'))).color`)), 'rgb(255, 255, 255)')
  // The pressed 收听's dot is the bar's white, as its icon (the accent on the pressed tint was 1.7 to 2.3:1).
  assert.deepEqual(await childPage.evaluate(`[${['', 'green', 'pink', 'purple'].map(palette => inLight(`()=>{const d=document.documentElement,was=d.dataset.palette
    ${palette ? `d.dataset.palette='${palette}'` : `d.dataset.theme='dark'`};try{return getComputedStyle(document.querySelector('.popout-bar .listen-dot')).backgroundColor}finally{if(was===undefined)delete d.dataset.palette;else d.dataset.palette=was}}`)).join(',')}]`),
    Array(4).fill('rgb(255, 255, 255)'), 'the listen dot is white in every scheme')
  // A lottery in the room: its pills stand below the title bar, so 关闭 and the bar's other buttons are pressed and not
  // the pill above them (they lay over 关闭 and opened the lottery's details). The tags in the top left stand below the
  // title too, and in the smallest window with the most pills the control bar's buttons stay above the pills.
  // The picture window in this run is a hidden window whose page has no size of its own: it is given the window's sizes
  // through the DevTools protocol: 400 × 225, and the smallest the window can be made.
  const lottery = (id, kind = 'anchor') => ({ kind, id, roomId: 201, endsAt: Date.now() + (3 * 3600 + 58 * 60 + 52) * 1000, title: kind === 'anchor' ? '天选时刻' : '人气红包', requirement: '关注主播', icon: '' })
  const childTools = context.popoutChild().webContents.debugger
  childTools.attach()
  const popoutCorners = async (count, width, height) => {
    broadcast('lottery:changed', { roomId: 201, lotteries: Array.from({ length: count }, (_, index) => lottery(index + 1, index % 2 ? 'red' : 'anchor')), icon: true, popup: false })
    await childPage.wait(`document.querySelectorAll('.popout-page .lottery-pill').length===${count} && document.querySelector('.popout-page .lottery-time')?.textContent.startsWith('3:58:')`)
    await childTools.sendCommand('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    // And past the surface's entrance, which holds the pills in a layer of its own while it runs (with no size, the page
    // drew no frames and the entrance did not end).
    await childPage.wait(`innerWidth===${width} && innerHeight===${height} && document.querySelector('.popout-page .player-surface').getAnimations().every(a=>a.playState!=='running')`)
    await childPage.frames() // allow the bar's ResizeObserver to apply the new layout
    return childPage.evaluate(`(()=>{const page=document.querySelector('.popout-page'),tag=document.createElement('span');tag.className='live-player-tag shift-tag';tag.textContent='回看 -00:12:34'
      page.querySelector('.live-player-stage').append(tag)
      try{const box=el=>el.getBoundingClientRect(),hit=el=>{const r=box(el);const at=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return el===at||el.contains(at)}
        const bar=page.querySelector('.popout-bar'),controls=page.querySelector('.live-player-bar'),pills=[...page.querySelectorAll('.lottery-pill')]
        // A clipped control must fail even when its centre is still in the window.
        const buttons=[...controls.querySelectorAll('button,select')].filter(b=>b.checkVisibility({visibilityProperty:true}))
        const overlapped=buttons.filter(b=>pills.some(p=>{const a=box(b),c=box(p);return a.left<c.right&&c.left<a.right&&a.top<c.bottom&&c.top<a.bottom}))
        // A pill clear of the control bar is pressed itself; one reaching into it (several in a small window) is under it.
        const clear=pills.filter(p=>box(p).bottom<=box(controls).top)
        return {title:[...bar.querySelectorAll('button')].filter(b=>b.checkVisibility()).every(hit),pillsBelow:pills.every(p=>box(p).top>=box(bar).bottom),pills:clear.length>0&&clear.every(hit),
          tagBelow:box(tag).top>=box(bar).bottom,controls:buttons.every(b=>box(b).left>=0&&box(b).right<=innerWidth&&hit(b)),overlapped:overlapped.length>0}}
      finally{tag.remove()}})()`)
  }
  try {
    assert.deepEqual(await popoutCorners(1, 400, 225), { title: true, pillsBelow: true, pills: true, tagBelow: true, controls: true, overlapped: false }, 'one lottery in the picture window')
    assert.deepEqual(await popoutCorners(4, 400, 225), { title: true, pillsBelow: true, pills: true, tagBelow: true, controls: true, overlapped: false }, 'four lotteries in the picture window')
    assert.deepEqual(await popoutCorners(4, 256, 144), { title: true, pillsBelow: true, pills: true, tagBelow: true, controls: true, overlapped: true }, 'four lotteries in the smallest picture window')
    // At minimum size there is no room for both full selectors. Folded controls stay measurable
    // but cannot get the keyboard. Change latency in the menu and read it back on the wide bar.
    const folded = '.player-more-panel:popover-open select[aria-label="延迟模式"]'
    await childPage.wait('document.querySelector(".live-player-bar > select[aria-label=延迟模式]")?.inert')
    await childPage.click('.player-more-trigger')
    await childPage.wait(`document.querySelector('${folded}')?.checkVisibility({visibilityProperty:true})`)
    assert.equal(await childPage.evaluate(`(() => {
      const button = document.querySelector('.player-more-trigger').getBoundingClientRect()
      const panel = document.querySelector('.player-more-panel:popover-open'), r = panel.getBoundingClientRect()
      const [x, y] = getComputedStyle(panel).transformOrigin.split(' ').map(parseFloat)
      return Math.abs(r.left + x - button.left - button.width / 2) < 1 && Math.abs(y - (r.bottom <= button.top ? r.height : 0)) < 1
    })()`), true, 'the clamped More panel grows from the button in the small picture window')
    const prior = await childPage.evaluate(`document.querySelector('${folded}').value`)
    const next = prior === 'low' ? 'stable' : 'low'
    await childPage.fill(folded, next, 'HTMLSelectElement')
    await childPage.wait(`document.querySelector('${folded}').value === '${next}'`)
    assert.equal(await childPage.evaluate(`document.querySelectorAll('.live-player-bar select[aria-label=清晰度]:not([inert])').length`), 1)
    await childPage.click('.player-more-trigger')
    await childTools.sendCommand('Emulation.setDeviceMetricsOverride', { width: 500, height: 300, deviceScaleFactor: 1, mobile: false })
    const expanded = '.live-player-bar > select[aria-label="延迟模式"]:not([inert])'
    await childPage.wait(`document.querySelector('${expanded}')?.value === '${next}'`)
    await childPage.fill(expanded, prior, 'HTMLSelectElement')
    await childPage.wait(`document.querySelector('${expanded}').value === '${prior}'`)
  } finally {
    await childTools.sendCommand('Emulation.clearDeviceMetricsOverride').catch(() => {})
    childTools.detach()
  }
  broadcast('lottery:changed', { roomId: 201, lotteries: [], icon: true, popup: false })
  await childPage.wait('!document.querySelector(".popout-page .lottery-badges")')
  // A real press in the child page must reach the picture. Offscreen Electron gives no desktop
  // pointer travel, so supply the screen coordinates for the captured moves, as for the overlay grip.
  {
    const panel = context.popoutChild()
    const down = async (x, y) => {
      await childPage.evaluate(`window.pressPoint=null;document.addEventListener('pointerdown',e=>{
        window.pressPoint={id:e.pointerId,x:e.screenX,y:e.screenY,hit:e.target.closest('.player-hit-area')!==null}
        window.pressedNode=e.target
      },{once:true,capture:true});void 0`)
      panel.webContents.sendInputEvent({type:'mouseDown',x,y,button:'left',clickCount:1})
      await childPage.wait('window.pressPoint!==null')
      return childPage.evaluate('window.pressPoint.hit')
    }
    const move = (dx, dy) => childPage.evaluate(`(()=>{const p=window.pressPoint
      window.pressedNode.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,pointerId:p.id,buttons:1,screenX:p.x+${dx},screenY:p.y+${dy}}))})()`)
    const up = (x,y) => panel.webContents.sendInputEvent({type:'mouseUp',x,y,button:'left',clickCount:1})
    const original = panel.getBounds()
    const {width,height} = original
    // A fractional Windows scale rounds the two edges separately. Compare with the
    // original on every move, and require identical bounds on revisiting a position.
    const rounding = process.platform === 'win32' && !Number.isInteger(require('electron').screen.getDisplayMatching(original).scaleFactor) ? 2 : 0
    const checkSize = bounds => {
      assert(Math.abs(bounds.width-width)<=rounding && Math.abs(bounds.height-height)<=rounding,
        `drag changed the picture from ${width}x${height} to ${bounds.width}x${bounds.height}`)
    }
    // Offscreen macOS gives a hidden child a zero-sized viewport until it is shown.
    const tools = panel.webContents.debugger
    tools.attach()
    try {
      await tools.sendCommand('Emulation.setDeviceMetricsOverride', {width,height,deviceScaleFactor:1,mobile:false})
      await childPage.wait(`innerWidth===${width} && innerHeight===${height} && document.querySelector('.player-surface').getAnimations().every(a=>a.playState!=='running')`)
      for (const [x,y] of [[Math.floor(width/2),Math.floor(height/2)],[24,Math.floor(height/2)],[width-24,Math.floor(height/2)]]) {
        const start = panel.getBounds()
        assert.equal(await down(x,y),true,'the picture takes the press')
        assert.equal(await childPage.evaluate('window.pressedNode.hasPointerCapture(window.pressPoint.id)'),true,'the picture captures the drag')
        await move(2,1); await childPage.frames()
        assert.deepEqual(panel.getBounds(),start,'a slight tremor leaves double-click available')
        await move(-32,-18)
        await until(()=>panel.getBounds().x===start.x-32 && panel.getBounds().y===start.y-18,'dragging the picture moves its window')
        const firstMove = panel.getBounds()
        checkSize(firstMove)
        for (let step=1; step<=10; step++) {
          await move(-32-step,-18-step)
          await until(()=>panel.getBounds().x===start.x-32-step && panel.getBounds().y===start.y-18-step,'continuous picture drag')
          checkSize(panel.getBounds())
        }
        await move(-32,-18)
        await until(()=>panel.getBounds().x===start.x-32 && panel.getBounds().y===start.y-18,'return to the first drag position')
        assert.deepEqual(panel.getBounds(),firstMove,'moving back to the same point keeps the exact same size')
        await move(-14,-9)
        await until(()=>panel.getBounds().x===start.x-14 && panel.getBounds().y===start.y-9,'screen displacement stays relative to the press')
        const beforeRelease = panel.getBounds()
        checkSize(beforeRelease)
        up(x,y)
        await childPage.frames()
        assert.deepEqual(panel.getBounds(),beforeRelease,'release keeps size and position')
      }
      const atRest = panel.getBounds()
      await move(-50,-40); await childPage.frames()
      assert.deepEqual(panel.getBounds(),atRest,'motion after release is ignored')
      const play = await childPage.evaluate(`(()=>{const b=document.querySelector('.live-player-bar button').getBoundingClientRect()
        return {x:Math.round(b.left+b.width/2),y:Math.round(b.top+b.height/2)}})()`)
      assert.equal(await down(play.x,play.y),false,'the player button receives the press')
      assert.equal(await childPage.evaluate("!!window.pressedNode.closest('.live-player-bar button')"),true)
      await move(-48,-32); await childPage.frames()
      up(Math.floor(width/2),Math.floor(height/2))
      assert.deepEqual(panel.getBounds(),atRest,'dragging a control does not move the window')
    } finally {
      const end = panel.getBounds()
      popout.drag(201, original.x-end.x, original.y-end.y, true)
      await tools.sendCommand('Emulation.clearDeviceMetricsOverride')
      tools.detach()
    }
    await same('dragging the picture keeps the player')
  }
  // Taking it back fails: it stays in the picture window, and says so in the column.
  faults.popoutClose = true
  await ui.button('.player-placeholder', '收回到这里')
  await ui.wait('document.querySelector(".player-placeholder [role=alert]")?.textContent.includes("模拟小窗收回失败")')
  assert.equal(views.state().variant, 'popout'); assert.equal(popout.state().open, true)
  await same('failed return leaves playback in popout')
  faults.popoutClose = false
  await ui.button('.player-placeholder', '收回到这里')
  await until(() => views.state().variant === 'column' && !popout.state().open && !context.popoutChild(), 'return'); await same('return')
  await inPlace(201, 'column 201', 'taken back, the picture is in its column again')
  assert.equal(await columnHeight(), heldHeight, 'and the same height again')
  await heightKeys('ArrowUp'); await ui.wait(`${grip}.getAttribute('aria-valuenow') === ${JSON.stringify(usualHeight)}`)
  await ui.evaluate('localStorage.removeItem("player.height.v1.201");document.activeElement?.blur();void 0')
  await until(() => ui.evaluate(`${video(201)}.currentTime>${startTime + 0.1}`), 'video advances across moves')

  // The always-on-top window can show the same player under its messages, as an option. The picture is a page this page
  // opened, laid by the main process under the overlay's own page, which draws the controls.
  const overlayPicture = () => {
    const shown = context.overlayWindow()
    if (!shown || shown.isDestroyed()) return undefined
    return shown.contentView.children.find(view => view.webContents && view.webContents !== shown.webContents && !view.webContents.isDestroyed())
  }
  overlay.open(201, '测试主播 201', 1)
  const overlayWindow = context.overlayWindow(), overlayPage = page(overlayWindow.webContents)
  await overlayPage.wait('document.querySelector(".overlay-video-toggle")')
  assert.equal(await overlayPage.evaluate('document.querySelector(".overlay-video-toggle").getAttribute("aria-pressed")'), 'false', 'off by default')
  assert.equal(views.state().variant, 'column')
  await overlayPage.click('.overlay-video-toggle')
  await until(() => views.state().variant === 'overlay' && Boolean(overlayPicture()), 'picture moves under the overlay'); await same('overlay')
  const layers = overlayWindow.contentView.children
  assert.ok(layers.indexOf(overlayPicture()) < layers.length - 1 && layers.at(-1).webContents === overlayWindow.webContents, 'picture stays below the messages')
  await inPlace(201, 'parked', 'the room\'s player waits in this page while the overlay shows it')
  await ui.wait('document.querySelector(".player-placeholder")?.textContent.includes("置顶弹幕窗")')
  await overlayPage.wait('document.querySelector(".overlay.has-video .live-player.variant-overlay")')
  assert.equal(await overlayPage.evaluate('["ledger","payments","scReservations","revenue"].some(key=>key in window.api)'), false)
  assert.equal(await overlayPage.evaluate('getComputedStyle(document.querySelector(".overlay")).backgroundColor'), 'rgba(0, 0, 0, 0)')
  await require('../overlay-video-integration.cjs')({ ui: overlayPage, win: overlayWindow, view: overlayPicture, roomId: 201, ratio: fixtureRatio(context), same })
  // The window's resize corner lies over the picture's control bar: its buttons keep clear of it (a press on the corner
  // of 更多 used to start resizing the window), at this size and the narrowest, where choices move to 更多.
  const corner = () => overlayPage.evaluate(`(()=>{const bar=document.querySelector('.overlay .live-player-bar'),grip=document.querySelector('.overlay-grip').getBoundingClientRect(),own=bar.getBoundingClientRect()
    const items=[...bar.querySelectorAll('button,select')].filter(el=>el.checkVisibility({visibilityProperty:true})&&!el.closest('[popover]')).map(el=>el.getBoundingClientRect())
    return {clear:items.every(r=>r.right<=grip.left||r.bottom<=grip.top),fits:items.every(r=>r.left>=own.left-.5&&r.right<=own.right+.5)}})()`)
  const overlayBounds = overlayWindow.getBounds()
  for (const width of [overlayBounds.width, 240]) {
    overlayWindow.setBounds({ ...overlayBounds, width }); await overlayPage.wait(`innerWidth===${width}`)
    await overlayPage.frames()
    const read = await corner()
    assert.deepEqual(read, { clear: true, fits: true }, `overlay ${width} px wide: the picture's controls keep clear of the resize corner: ${JSON.stringify(read)}`)
  }
  overlayWindow.setBounds(overlayBounds); await overlayPage.wait(`innerWidth===${overlayBounds.width}`)
  await overlayPage.evaluate('window.api.overlay.setLocked(true)')
  await overlayPage.wait('getComputedStyle(document.querySelector(".overlay")).display!=="" && document.querySelector(".overlay.is-locked")')
  await overlayPage.evaluate('window.api.overlay.setLocked(false)')
  await ui.click('.player-placeholder button')
  await until(() => views.state().variant === 'column' && !overlayPicture(), 'picture returns'); await same('overlay return')
  assert.equal(overlay.state().preferences.showVideo, false)
  // Closing the window while it holds the picture also gives it back.
  overlay.update({ showVideo: true })
  await until(() => views.state().variant === 'overlay' && Boolean(overlayPicture()), 'second move'); await same('overlay again')
  overlay.update({ showVideo: false }); overlay.close()
  await until(() => views.state().variant === 'column' && !overlay.state().open, 'overlay closed'); await same('overlay closed')
  await inPlace(201, 'column 201', 'the picture is back in its column')

  // Several real decoders, each room's picture in its own column, independent volume and centralized sound selection.
  const second = slot(202)
  await ui.click(second + ' .player-toggle')
  await until(() => views.uiState(202)?.phase === 'playing' && views.uiState(201)?.phase === 'playing', 'two rooms playing')
  await ui.wait(`${video(202)}?.currentTime>0 && ${video(202)}.muted`)
  await remember(202)
  await require('../reorder-integration.cjs')({ win, views, ui, connections, picture })
  for (const roomId of [201, 202]) { await inPlace(roomId, `column ${roomId}`, `room ${roomId}: in its own column`); await live(roomId, `room ${roomId}: its column shows its picture`) }
  const resizeSecond = key => ui.evaluate(`document.querySelector('${second} .col-resizer').dispatchEvent(new KeyboardEvent('keydown',{key:'${key}',bubbles:true,cancelable:true}));void 0`)
  // Exercise the vertical volume control at a deliberately narrow column width.
  await resizeSecond('ArrowLeft')
  await resizeSecond('ArrowLeft')
  await ui.click(second + ' .player-volume-trigger')
  await ui.wait('document.querySelector(".player-volume-panel:popover-open input")?.getAttribute("aria-orientation")==="vertical"')
  await ui.fill('.player-volume-panel:popover-open input', '0.23')
  await ui.wait(`${video(202)}.volume===0.23`)
  assert.equal(await ui.evaluate(`${video(201)}.volume`), 0.25, 'room volumes are independent')
  const track = await ui.evaluate('(()=>{const r=document.querySelector(".player-volume-panel:popover-open input").getBoundingClientRect();return {x:Math.round(r.x+r.width/2),low:Math.round(r.y+r.height*0.8),high:Math.round(r.y+r.height*0.2)}})()')
  win.webContents.sendInputEvent({ type: 'mouseMove', x: track.x, y: track.low })
  win.webContents.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, x: track.x, y: track.low })
  win.webContents.sendInputEvent({ type: 'mouseMove', button: 'left', x: track.x, y: track.high })
  win.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, x: track.x, y: track.high })
  await ui.wait(`${video(202)}.volume>0.6`)
  const secondVolume = await ui.evaluate(`${video(202)}.volume`)
  await escapePopover()
  // The quality's name carries the picture's height (`1080P 原画`): the bar still holds every control in the narrowest column.
  for (let step = 0; step < 12; step++) { await resizeSecond('ArrowLeft'); await ui.frames() }
  const narrowBar = await ui.evaluate(`(()=>{const bar=document.querySelector('${second} .live-player-bar'),bounds=bar.getBoundingClientRect(),items=[...bar.querySelectorAll('button,select')].filter(el=>el.checkVisibility({visibilityProperty:true})&&!el.closest('[popover]')).map(el=>({name:el.getAttribute('aria-label')||el.textContent,left:Math.round(el.getBoundingClientRect().left-bounds.left),right:Math.round(el.getBoundingClientRect().right-bounds.left)})).sort((a,b)=>a.left-b.left);return {width:Math.round(bounds.width),quality:bar.querySelector('select[aria-label="清晰度"]').selectedOptions[0]?.textContent,items}})()`)
  assert.ok(narrowBar.width <= 340, 'the column is at its narrowest'); assert.equal(narrowBar.quality, '1080P 原画')
  assert.ok(narrowBar.items[0].left >= 0 && narrowBar.items.at(-1).right <= narrowBar.width && narrowBar.items.every((item, index) => !index || item.left >= narrowBar.items[index - 1].right), `the controls fit the bar of the narrowest column: ${JSON.stringify(narrowBar)}`)
  await resizeSecond('Home')
  const otherHeight = `document.querySelector('${second} .live-player-resize').getAttribute('aria-valuenow')`
  const initialOther = await ui.evaluate(otherHeight)
  await heightKeys('ArrowDown'); await ui.wait(`${grip}.getAttribute('aria-valuenow') === '280'`)
  assert.equal(await ui.evaluate(otherHeight), initialOther, 'each column keeps its own picture height')
  await heightKeys('ArrowUp'); await ui.wait(`${grip}.getAttribute('aria-valuenow') === ${JSON.stringify(usualHeight)}`)
  // What is heard: the page mutes each room's own element, in the order the main process says (playerRegistry.ts).
  const muted = id => ui.evaluate(`${video(id)}.muted`)
  await ui.click(second + ' .listen-toggle')
  await ui.wait(`${video(201)}.muted && !${video(202)}.muted`)
  const soundConnections = connections()
  await ui.click('.topbar .playback-menu-trigger'); await ui.wait('document.querySelector(".playback-panel:popover-open")')
  const mode = async index => {
    await ui.evaluate(`document.querySelectorAll('.playback-panel:popover-open [role=radio]')[${index}].click()`)
    await ui.wait(`document.querySelectorAll('.playback-panel:popover-open [role=radio]')[${index}].getAttribute('aria-checked')==='true'`)
  }
  await mode(2); await ui.click('[data-listen-room="201"]')
  await ui.wait(`!${video(201)}.muted && !${video(202)}.muted`)
  await checkSoundBars()
  await escapePopover()
  const ear = await centre(second + ' .listen-toggle')
  win.webContents.sendInputEvent({ type: 'mouseMove', ...ear }); await ui.frames()
  win.webContents.sendInputEvent({ type: 'mouseDown', ...ear, button: 'left', clickCount: 1 })
  await ui.wait(`${video(201)}.muted && !${video(202)}.muted`)
  win.webContents.sendInputEvent({ type: 'mouseUp', ...ear, button: 'left', clickCount: 1 })
  await ui.wait(`!${video(201)}.muted && !${video(202)}.muted`)
  await ui.evaluate('window.api.player.muteAll()')
  await ui.wait(`${video(201)}.muted && ${video(202)}.muted`)
  await ui.evaluate('window.api.player.muteAll(true)')
  await ui.wait(`!${video(201)}.muted && !${video(202)}.muted`)
  // Start in the background via the global command. No pause, new connection or focus change.
  await ui.evaluate('window.beforeMuteFocus = document.activeElement; void 0')
  const beforeMute = connections()
  views.toggleMuteAll()
  await ui.wait(`${video(201)}.muted && ${video(202)}.muted && !${video(201)}.paused && !${video(202)}.paused`)
  views.toggleMuteAll()
  await ui.wait(`!${video(201)}.muted && !${video(202)}.muted`)
  assert.equal(await ui.evaluate('window.beforeMuteFocus === document.activeElement'), true)
  await ui.evaluate('delete window.beforeMuteFocus; void 0')
  assert.equal(connections(), beforeMute)
  // In the picture window the room's own element goes on sounding; the window's mirror is silent.
  await ui.click(second + ' [aria-label=小窗播放]')
  await until(() => views.state(202).variant === 'popout' && Boolean(context.popoutChild()), 'second room moves to picture window')
  assert.equal(await kept(201), true); assert.equal(await kept(202), true)
  assert.deepEqual([await muted(201), await muted(202)], [false, false], 'both rooms are still heard')
  await inPlace(202, 'parked', 'the second room\'s player waits in this page')
  const pictureMenu = page(context.popoutChild().webContents)
  await pictureMenu.wait('document.querySelector("video.player-mirror")?.muted===true')
  // An already open picture window has its own document. A pending switch in it must expire on wall entry.
  await ui.evaluate('window.api.player.setLimit(2)')
  await pictureMenu.click('.playback-menu-trigger')
  await pictureMenu.click('.playback-panel:popover-open [role=radio]')
  await pictureMenu.wait('document.querySelector(".playback-confirm .danger")')
  await ui.click('.wall-trigger')
  await ui.wait('document.querySelector(".wall-tile") && !document.documentElement.classList.contains("wall-morphing")')
  const singleLocked = async menu => menu.evaluate(`(()=>{const panel=document.querySelector('.playback-panel:popover-open')
    const single=panel.querySelector('[role=radio]');single.click()
    return [single.disabled, !!panel.querySelector('.playback-confirm')]})()`)
  assert.deepEqual(await singleLocked(pictureMenu), [true, false], 'the picture window cannot confirm a pending switch or ask again in the wall')
  assert.equal(views.playbackState().mode, 'multi-mix')
  assert.deepEqual([await muted(201), await muted(202)], [false, false])
  await ui.click('.wall-exit')
  await ui.wait('!document.querySelector(".app.is-wall") && !document.documentElement.classList.contains("wall-morphing")')
  await pictureMenu.wait('!document.querySelector(".playback-panel [role=radio]").disabled')
  assert.equal(await pictureMenu.evaluate('!!document.querySelector(".playback-confirm")'), false, 'exit does not restore the stale question')
  await pictureMenu.click('.playback-panel:popover-open [role=radio]')
  await pictureMenu.wait('document.querySelector(".playback-confirm .danger")')
  await ui.evaluate('window.api.player.setLimit(3)')
  // The picture window is a portal. Its own blur must release a hold even without pointerup.
  await pictureMenu.click('.playback-menu-trigger')
  await pictureMenu.wait('!document.querySelector(".playback-panel:popover-open")')
  // The hidden child has no OS pointer. Real capture and mouseUp are covered on the main page above.
  await pictureMenu.evaluate(`(() => {
    const ear = document.querySelector('.popout-bar .listen-toggle')
    ear.setPointerCapture = () => {}
    try { ear.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, isPrimary: true, pointerId: 7, button: 0, buttons: 1 })) }
    finally { delete ear.setPointerCapture }
  })()`)
  await ui.wait(`${video(201)}.muted && !${video(202)}.muted`)
  await pictureMenu.evaluate("window.dispatchEvent(new Event('blur'))")
  await ui.wait(`!${video(201)}.muted && !${video(202)}.muted`)
  await ui.evaluate('window.api.popout.close()'); await until(() => views.state(202).variant === 'column' && !context.popoutChild(), 'second room returns')
  await ui.wait(`!${video(201)}.muted && !${video(202)}.muted`)
  assert.equal(views.playbackState().soloRoom, undefined)
  await ui.click('.topbar .playback-menu-trigger'); await ui.wait('document.querySelector(".playback-panel:popover-open")')
  await mode(1); await ui.wait(`${video(202)}.muted`)
  assert.equal(await muted(201), false, 'single sound retains last selected room')
  assert.equal(connections(), soundConnections, 'audio selection and mode changes do not reload streams')
  assert.equal(await kept(202), true)
  assert.equal(await ui.evaluate(`${video(202)}.volume`), secondVolume)
  // The arrow keys only move between the modes: from the last one they once went round to 单画面 and chose it.
  await ui.evaluate(`document.querySelector('.playback-panel:popover-open [role=radio][aria-checked=true]').focus()`)
  for (const key of ['ArrowDown', 'ArrowDown']) await ui.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'${key}',bubbles:true,cancelable:true}));void 0`)
  assert.ok((await ui.evaluate('document.activeElement.textContent')).startsWith('单画面'), 'the arrow keys move to 单画面')
  await delay(150)
  assert.equal(views.playbackState().mode, 'multi-single', 'the arrow keys choose nothing')
  // 单画面 with another picture playing asks first, in the menu.
  await ui.evaluate(`document.querySelectorAll('.playback-panel:popover-open [role=radio]')[0].click()`)
  await ui.wait(`document.querySelector('.playback-panel:popover-open .playback-confirm')?.textContent.includes('将暂停其他 1 路画面')`)
  assert.equal(views.playbackState().mode, 'multi-single', '单画面 waits for 切换')
  assert.equal(views.uiState(202)?.phase, 'playing')
  await ui.evaluate(`document.querySelector('.playback-panel:popover-open .playback-confirm .danger').click()`)
  await ui.wait(`document.querySelectorAll('.playback-panel:popover-open [role=radio]')[0].getAttribute('aria-checked')==='true' && !document.querySelector('.playback-confirm')`)
  // The question's row is gone and the modes were disabled for a moment: the keyboard is back on the chosen mode.
  await ui.wait(`document.activeElement===document.querySelectorAll('.playback-panel:popover-open [role=radio]')[0]`)
  await until(() => views.uiState(202)?.phase === 'paused', 'single-picture pauses other rooms')
  await mode(1); await escapePopover()
  await ui.click(second + ' [aria-label=播放直播画面]')
  await until(() => views.uiState(202)?.phase === 'playing', 'resume second picture')
  await ui.click(second + ' .listen-toggle'); await ui.wait(`${video(201)}.muted`)
  await ui.click(second + ' [aria-label=暂停直播画面]')
  await until(() => !views.playbackState().rooms.some(r => r.listening), 'pausing selected source leaves silence')
  await ui.click(`${slot(203)} .player-toggle`)
  await until(() => views.uiState(203)?.phase === 'playing', 'third room plays silently')
  await ui.wait(`${video(203)}?.muted===true`)
  await ui.click(second + ' [aria-label=播放直播画面]')
  await until(() => views.playbackState().rooms.filter(r => r.playing).length === 3, 'three pictures active')

  // The playback limit: a fourth picture is refused and says why; nothing already playing is stopped for it.
  await ui.fill('.join-form input', '204'); await ui.evaluate('document.querySelector(".join-form").requestSubmit()')
  await ui.wait(`document.querySelector('${slot(204)} .player-toggle')`)
  await ui.click(`${slot(204)} .player-toggle`)
  await ui.wait('[...document.querySelectorAll(".player-placeholder")].some(el=>el.textContent.includes("已播放 3 路"))')
  assert.equal(views.showsRoom(204), false, 'fourth picture cannot evict an existing decoder')
  assert.equal(await ui.evaluate(`!${video(204)}`), true, 'and has no player in the page')
  assert.equal(await kept(201), true); assert.equal(await kept(202), true)
  await ui.click('.topbar .playback-menu-trigger'); await ui.wait('document.querySelector(".playback-panel:popover-open")')
  await ui.fill('[aria-label="同时播放上限"]', '6', 'HTMLSelectElement')
  await until(() => views.limit === 6, 'user selects six-room limit'); await escapePopover()
  await ui.click(`${slot(204)} .player-placeholder button`)
  for (const roomId of [205, 206]) {
    await ui.fill('.join-form input', String(roomId)); await ui.evaluate('document.querySelector(".join-form").requestSubmit()')
    await ui.wait(`document.querySelector('${slot(roomId)} .player-toggle')`)
    await ui.click(`${slot(roomId)} .player-toggle`)
  }
  const six = [201, 202, 203, 204, 205, 206]
  await until(() => six.every(roomId => views.uiState(roomId)?.phase === 'playing') && active() === 6, 'six live decoders and streams')
  await until(() => ui.evaluate(`${JSON.stringify(six)}.every(id=>{const v=document.querySelector('.player-source[data-room-id="'+id+'"] video');return v?.videoWidth===320&&v.currentTime>0})`), 'all six video clocks advance')
  const sixConnections = connections()
  await ui.click('.topbar .playback-menu-trigger'); await ui.wait('document.querySelector(".playback-panel:popover-open")')
  await ui.fill('[aria-label="同时播放上限"]', 'custom', 'HTMLSelectElement')
  await ui.fill('[aria-label="自定义播放上限"]', '5'); await ui.evaluate('document.querySelector(".playback-custom-limit").requestSubmit()')
  await until(() => views.limit === 5, 'custom limit applies')
  assert.equal(active(), 6); assert.equal(connections(), sixConnections, 'lowering limit preserves existing streams')
  win.setSize(1100, 500); await ui.wait('innerHeight<550')
  await ui.wait('(()=>{const r=document.querySelector(".playback-panel:popover-open").getBoundingClientRect();return r.top>=0 && r.bottom<=innerHeight})()')
  win.setSize(1100, 820); await ui.wait('innerHeight>750')
  await ui.fill('[aria-label="同时播放上限"]', 'unlimited', 'HTMLSelectElement')
  await until(() => views.limit === null, 'explicit unlimited mode')
  await ui.fill('[aria-label="同时播放上限"]', '3', 'HTMLSelectElement')
  await until(() => views.limit === 3, 'restore default limit'); await escapePopover()
  const sixthConnection = roomConnections.get(206)
  await remember(206)
  await ui.evaluate('window.api.player.command({roomId:206,action:"play"})')
  await until(() => roomConnections.get(206) === sixthConnection + 1 && views.uiState(206)?.phase === 'playing' && active() === 6, 'admitted room reconnects above lowered limit')
  assert.equal(await kept(206), true, 'reconnecting keeps the room\'s player')
  const closed = id => !views.showsRoom(id) && !leases.some(item => item.roomId === id)
  for (const roomId of [205, 206]) await ui.click(`${slot(roomId)} [aria-label=关闭直播间]`)
  await until(async () => closed(205) && closed(206) && await placeOf(205) === null && await placeOf(206) === null, 'extra streams released')
  await ui.click(`${slot(203)} [aria-label=暂停直播画面]`)
  await until(() => active() === 3 && views.uiState(203)?.phase === 'paused', 'three active streams remain')
  await ui.click(second + ' [aria-label=关闭直播间]'); await until(async () => closed(202) && await placeOf(202) === null, 'close second room')
  await ui.fill('.join-form input', '202'); await ui.evaluate('document.querySelector(".join-form").requestSubmit()')
  await ui.wait(`document.querySelector('${second} .player-toggle')`)
  // Two other playing rooms remain; reopening has the third slot and restores only its own volume.
  await ui.click(second + ' .player-toggle')
  await until(() => views.uiState(202)?.phase === 'playing', 'reopen restores room player')
  await ui.wait(`${video(202)}?.volume===${secondVolume}`)
  for (const roomId of [202, 203, 204]) await ui.click(`${slot(roomId)} [aria-label=关闭直播间]`)
  await until(async () => [202, 203, 204].every(closed) && (await Promise.all([202, 203, 204].map(placeOf))).every(where => where === null), 'closing other rooms releases their decoders')
  await ui.click(`${slot(201)} .listen-toggle`)
  await ui.wait(`!${video(201)}.muted`)

  await ui.click('[aria-label=暂停直播画面]'); await until(() => active() === 0, 'pause stops stream')
  const paused = connections()
  await ui.click('[aria-label="刷新直播间连接"]')
  await ui.wait('!document.querySelector("[aria-label=刷新直播间连接]").disabled')
  assert.equal(views.uiState(201).phase, 'paused'); assert.equal(connections(), paused, 'refresh never starts a paused player')

  // Browser play() can hang without rejecting. A bounded start retries and can recover with the same player. Only room
  // 201 has a player in this page now, so changing these for the page changes them for it alone.
  await ui.evaluate(`window.savedVideoPlay=HTMLMediaElement.prototype.play;window.savedStartTimeout=window.setTimeout;HTMLMediaElement.prototype.play=function(){return new Promise(()=>{})};window.setTimeout=function(fn,ms,...args){return window.savedStartTimeout(fn,ms===30000?40:ms,...args)};void 0`)
  try {
    await ui.click('[aria-label=播放直播画面]')
    await until(() => views.uiState(201)?.message?.includes('连接超时'), 'pending play has a deadline')
  } finally { await ui.evaluate('HTMLMediaElement.prototype.play=window.savedVideoPlay;window.setTimeout=window.savedStartTimeout;delete window.savedVideoPlay;delete window.savedStartTimeout;void 0') }
  await until(() => views.uiState(201)?.phase === 'playing', 'startup recovers on its next retry')
  await ui.wait(`${video(201)}.currentTime>0`)
  assert.equal(await kept(201), true, 'recovered with the same player')
  await ui.click('[aria-label=暂停直播画面]'); await until(() => active() === 0, 'pause after recovery stops stream')
  const pausedAfterRecovery = connections()
  // Sound only, a column's stage is one row above the bar: the notice and its button sit side by side in it, the
  // words whole and the button clear of the bar (stacked, the words were cut off and the button went under the bar).
  await ui.evaluate('window.api.player.command({roomId:201,action:"audio"}).then(()=>true)')
  await ui.wait(`document.querySelector('${slot(201)} .live-player.audio-only.phase-paused .live-player-overlay button')`)
  assert.deepEqual(await ui.evaluate(`(()=>{const player=document.querySelector('${slot(201)} .live-player'),box=s=>player.querySelector(s).getBoundingClientRect()
    const stage=box('.live-player-stage'),text=box('.live-player-overlay span'),button=box('.live-player-overlay button'),bar=box('.live-player-bar')
    return [Math.round(stage.height),text.top>=stage.top,text.bottom<=bar.top,button.top>=stage.top,button.bottom<=bar.top]})()`), [72, true, true, true, true])
  await ui.evaluate('window.api.player.command({roomId:201,action:"audio"}).then(()=>true)')
  await ui.wait(`!document.querySelector('${slot(201)} .live-player.audio-only')`)
  assert.equal(connections(), pausedAfterRecovery, 'sound only and back while paused connects nothing')
  await ui.click('.focus-toggle'); await until(() => views.state(201).variant === 'focus', 'paused focus')
  assert.equal(views.uiState(201).phase, 'paused'); assert.equal(connections(), pausedAfterRecovery)
  await ui.click('.focus-exit')
  await ui.click('.room-slot [aria-label="关闭直播间"]'); await until(async () => closed(201) && await placeOf(201) === null, 'room closes player')
  // A rapid single-picture switch: the room deselected before it started never connects.
  await ui.evaluate('window.api.player.setMode("single")')
  for (const roomId of [202, 203]) {
    await ui.fill('.join-form input', String(roomId)); await ui.evaluate('document.querySelector(".join-form").requestSubmit()')
    await ui.wait(`document.querySelector('${slot(roomId)} .player-toggle')`)
  }
  const beforeRapid = roomConnections.get(202)
  // The media keys' handlers as the browser gets them, to press them as the system would (nothing is heard now, so
  // they are set again once something is).
  await ui.evaluate(`(()=>{Object.defineProperty(navigator,'platform',{value:'MacIntel',configurable:true})
    localStorage.removeItem('player.systemPause.v1')
    const media=navigator.mediaSession,set=media.setActionHandler
    media.setActionHandler=function(action,handler){if(action==='pause')window.pauseMedia=handler;if(action==='play')window.playMedia=handler;return set.call(this,action,handler)}
    window.restoreMedia=()=>{delete media.setActionHandler;delete window.pauseMedia;delete window.playMedia}})()`)
  await ui.evaluate('[202,203].forEach(id=>document.querySelector(`.room-slot[data-room-id="${id}"] .player-toggle`).click())')
  await until(() => views.uiState(202)?.phase === 'paused' && views.uiState(203)?.phase === 'playing', 'rapid single-picture selection')
  assert.equal(roomConnections.get(202), beforeRapid, 'a deselected room cannot start its stream')
  // 单画面: the 暂停 key stops the room heard; another room is played from its bar after it (silent, so the keys stay
  // with the pause); the 播放 key then leaves both as they are. It went straight to 播放 before, which stopped the room
  // chosen since (LivePlayer.tsx hands the key to resumeFromKey, playerRegistry.ts).
  try {
    if (!views.playbackState().rooms.find(room => room.roomId === 203)?.listening) await ui.click(`${slot(203)} .listen-toggle`)
    await ui.wait('typeof window.pauseMedia==="function" && typeof window.playMedia==="function"')
    // Same media action as a device change on macOS, then a native pause independent of the action.
    const connectionsBeforePause = roomConnections.get(203)
    await ui.evaluate(`window.pauseMedia({action:'pause'});${video(203)}.pause()`)
    await delay(250)
    await ui.wait(`!${video(203)}.paused`)
    assert.equal(views.canStream(203), true)
    assert.equal(roomConnections.get(203), connectionsBeforePause)
    await ui.evaluate("localStorage.setItem('player.systemPause.v1','true')")
    const secondLevel = views.uiState(202)?.volume?.volume
    await ui.evaluate('window.api.player.command({roomId:202,action:"volume",value:0}).then(()=>true)')
    await until(() => views.uiState(202)?.volume?.volume === 0, 'the second room is silent')
    await ui.evaluate('window.pauseMedia({action:"pause"})')
    await until(() => views.uiState(203)?.phase === 'paused' && !views.canStream(203), 'the 暂停 key stops the room heard')
    await ui.click(`${slot(202)} [aria-label=播放直播画面]`)
    await until(() => views.uiState(202)?.phase === 'playing', 'the other room is played from its bar')
    await ui.evaluate('window.playMedia({action:"play"})')
    await delay(500)
    assert.deepEqual([views.uiState(202)?.phase, views.uiState(203)?.phase, views.canStream(203)], ['playing', 'paused', false], 'the 播放 key does not take the one picture back')
    if (secondLevel !== undefined) await ui.evaluate(`window.api.player.command({roomId:202,action:"volume",value:${secondLevel}}).then(()=>true)`)
  } finally { await ui.evaluate("delete navigator.platform;localStorage.removeItem('player.systemPause.v1');window.restoreMedia?.();delete window.restoreMedia;void 0") }
  for (const roomId of [202, 203]) await ui.click(`${slot(roomId)} [aria-label=关闭直播间]`)
  await until(() => closed(202) && closed(203), 'rapid switch cleanup')
  await ui.wait('!document.querySelector(".room-slot") && !document.querySelector(".player-source")')

  // The wall keeps a picture that was already playing, fills the remaining slots in room order,
  // and releases only the wall-started decoders when it exits.
  rooms.get(204).liveStatus = 0
  rooms.get(205).liveStatus = 2
  await ui.evaluate('(async()=>{await window.api.player.setLimit(3);await window.api.player.setMode("single")})()')
  for (const roomId of six) {
    await ui.fill('.join-form input', String(roomId)); await ui.evaluate('document.querySelector(".join-form").requestSubmit()')
    await ui.wait(`document.querySelector('${slot(roomId)} .player-toggle')`)
  }
  await ui.click(`${slot(201)} .player-toggle`)
  await until(() => views.uiState(201)?.phase === 'playing', 'existing picture starts before wall entry')
  await ui.wait(`${video(201)}?.currentTime>0`)
  await remember(201)
  const wallConnection = roomConnections.get(201)
  // 单画面: the button asks in its own place (it was a window.confirm, which held the whole page until 2026-12-17).
  await ui.click('.wall-trigger')
  await ui.wait('document.querySelector(".wall-confirm .confirm-actions") && document.activeElement?.textContent==="取消"')
  assert.equal(await ui.evaluate('document.querySelector(".wall-confirm").textContent.includes("将切换为「多画面 · 单声音」")'), true, 'the question says the mode stays changed')
  await ui.button('.wall-confirm', '取消')
  await ui.wait('!document.querySelector(".wall-confirm") && document.querySelector(".wall-trigger")')
  assert.equal(await ui.evaluate('document.activeElement?.classList.contains("wall-trigger")'), true, '取消 puts focus back on the 监控室 button')
  assert.equal(views.playbackState().mode, 'single', 'cancelling the mode confirmation leaves playback mode unchanged')
  assert.equal(await ui.evaluate('!!document.querySelector(".app.is-wall")'), false, 'cancelling the mode confirmation stays in columns')
  // Esc answers 取消 as well; Alt+W asks the same question.
  await ui.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'w',code:'KeyW',altKey:true,metaKey:window.api.platform==='darwin',bubbles:true}));void 0`)
  await ui.wait('document.activeElement?.closest(".wall-confirm")')
  await ui.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));void 0`)
  await ui.wait('!document.querySelector(".wall-confirm") && document.activeElement?.classList.contains("wall-trigger")')
  assert.equal(views.playbackState().mode, 'single', 'Esc leaves playback mode unchanged')

  await ui.click('.wall-trigger')
  await ui.button('.wall-confirm', '切换并进入')
  await until(() => views.playbackState().mode === 'multi-single' && [201, 202, 203].every(id => views.state(id).variant === 'wall'), 'wall enters after confirmed playback mode change')
  await until(() => [201, 202, 203].every(id => views.uiState(id)?.phase === 'playing') && active() === 3, 'wall fills the three available live slots')
  await ui.wait(`${video(202)}?.currentTime>0`)
  await remember(202)
  await ui.wait('document.querySelectorAll(".wall-tile").length===6')
  await ui.wait(`${video(201)}.currentTime>0`)
  assert.equal(await kept(201), true, 'the column picture keeps its video element in the wall')
  assert.equal(roomConnections.get(201), wallConnection, 'the column picture keeps its stream in the wall')
  assert.equal((await ui.evaluate('document.querySelector(".wall-tile[data-room-id=\\\"204\\\"] .wall-tile-state").textContent')).trim(), '未开播')
  assert.equal(views.showsRoom(204), false, 'an offline room does not create a decoder')
  assert.match(await ui.evaluate('document.querySelector(".wall-tile[data-room-id=\\\"205\\\"] .wall-tile-state").textContent'), /轮播中/)
  assert.equal(views.showsRoom(205), false, 'round playback does not start until requested')
  assert.match(await ui.evaluate(`document.querySelector('.wall-tile[data-room-id="206"] .wall-tile-state').textContent`), /已播放 3 路，已达上限换一路/)
  assert.equal(views.showsRoom(206), false, 'room 206 is not opened above the playback limit')
  assert.equal(await ui.evaluate(`!${video(204)} && !${video(205)} && !${video(206)}`), true, 'no player in the page for a tile that does not play')
  // Each playing room's picture is in its own tile, and seen: the grid, the tile and its blurred avatar used to paint
  // over every picture.
  for (const roomId of [201, 202, 203]) await inPlace(roomId, `tile ${roomId}`, `room ${roomId} is shown by its wall tile`)
  await ui.wait('[201,202,203].every(id=>document.querySelector(`.wall-tile[data-room-id="${id}"] .live-player.phase-playing`))')
  await ui.settled('.wall-tile')
  for (const roomId of [201, 202, 203]) await live(roomId, `room ${roomId}: the wall leaves its picture visible`)
  const tileCentre = await ui.evaluate(`(()=>{const r=document.querySelector('.wall-tile[data-room-id="204"]').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2),width:1,height:1}})()`)
  assert.equal((await ui.capture(tileCentre)).toBitmap()[3], 255, 'an offline tile keeps its own background')
  assert.equal(await ui.evaluate('getComputedStyle(document.querySelector(".monitor-wall")).colorScheme'), 'dark', 'the layout list opens dark, whatever the app theme')
  // In a light scheme the wall's own controls are still on black: their focus ring is white, not the scheme's dark
  // accent (about 2.3:1 on black). The test window never has the system's focus, so the browser draws no keyboard focus
  // by itself: the state is forced through the DevTools protocol.
  const rings = []
  const devtools = win.webContents.debugger
  devtools.attach()
  try {
    await devtools.sendCommand('DOM.enable'); await devtools.sendCommand('CSS.enable')
    const { root } = await devtools.sendCommand('DOM.getDocument', { depth: 0 })
    for (const selector of ['.wall-bar > .wall-panel-button', '.wall-bar .wall-layout-choice select', '.wall-tile[data-room-id="206"] .wall-tile-state button']) {
      const { nodeId } = await devtools.sendCommand('DOM.querySelector', { nodeId: root.nodeId, selector })
      await devtools.sendCommand('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['focus-visible'] })
      rings.push(await ui.evaluate(inLight(`()=>getComputedStyle(document.querySelector(${JSON.stringify(selector)})).outlineColor`)))
      await devtools.sendCommand('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] })
    }
  } finally { devtools.detach() }
  assert.deepEqual(rings, Array(3).fill('rgb(255, 255, 255)'), 'the wall\'s own controls have a white focus ring in a light scheme')
  // A tile's name stops short of the buttons in its top right corner, however long it is; and while those buttons
  // show (here: the keyboard in the tile), the 缓冲中 notice under them steps aside.
  assert.equal(await ui.evaluate(`(()=>{const tile=document.querySelector('.wall-tile[data-room-id="204"]'),name=tile.querySelector('.wall-tile-name').firstChild,was=name.nodeValue
    name.nodeValue='很长的主播名字'.repeat(12);const tag=tile.querySelector('.wall-tile-tag').getBoundingClientRect(),actions=tile.querySelector('.wall-tile-actions').getBoundingClientRect()
    name.nodeValue=was;return tag.right<=actions.left})()`), true, 'a long name stops short of the tile\'s buttons')
  assert.deepEqual(await ui.evaluate(`(()=>{const tile=document.querySelector('.wall-tile[data-room-id="201"]'),tag=document.createElement('span')
    tag.className='live-player-tag live-player-buffering';tag.textContent='缓冲中';tile.querySelector('.live-player-stage').append(tag);const before=getComputedStyle(tag).visibility
    tile.querySelector('.wall-tile-action').focus();const during=getComputedStyle(tag).visibility;document.activeElement.blur();tag.remove();return [before,during]})()`), ['visible', 'hidden'])
  // Check the actual floating toolbar first. It must not cover any part of an upper label or an action.
  assert.equal(await ui.evaluate(`(()=>{
    const w=document.querySelector('.monitor-wall'),bar=w.querySelector('.wall-bar').getBoundingClientRect()
    return !w.hasAttribute('data-intro') || [...w.querySelectorAll('.wall-tile-tag,.wall-tile-actions')].every(node=>node.getBoundingClientRect().top>=bar.bottom)
  })()`),true,'floating toolbar clears names and remove buttons')
  // A press in the picture dismisses the introduction. Below we override the tile size directly, independent
  // of the layout and any room reserved by that introduction.
  await ui.evaluate('document.querySelector(".wall-grid").dispatchEvent(new PointerEvent("pointerdown",{bubbles:true}));void 0')
  await ui.wait('!document.querySelector(".monitor-wall[data-intro], .wall-bar[data-near]")')
  // The shortest tiles (about 90 px). With one lottery or two the pills reach the control bar: while it shows, its
  // buttons are pressed and not a pill over them (全屏 opened a lottery's details); once it has gone, the pills are.
  const shortTile = async (roomId, height, width, read) => ui.evaluate(`(()=>{const tile=document.querySelector('.wall-tile[data-room-id="${roomId}"]'),was=tile.style.cssText
    tile.style.height='${height}px';${width ? `tile.style.width='${width}px';` : ''}try{const box=el=>el.getBoundingClientRect(),hit=el=>{const r=box(el),at=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return el===at||el.contains(at)}
      return (${read})(tile,box,hit)}finally{tile.style.cssText=was}})()`)
  const tileLottery = (roomId, count) => broadcast('lottery:changed', { roomId, lotteries: Array.from({ length: count }, (_, index) => ({ kind: index ? 'red' : 'anchor', id: index + 1, roomId,
    endsAt: Date.now() + (3 * 3600 + 58 * 60 + 52) * 1000, title: index ? '人气红包' : '天选时刻', requirement: '关注主播', icon: '' })), icon: true, popup: false })
  for (const count of [1, 2]) {
    tileLottery(201, count)
    await ui.wait(`document.querySelectorAll('.wall-tile[data-room-id="201"] .lottery-pill').length===${count}`)
    for (const height of [90, 110]) {
      const read = `(tile,box,hit)=>{const bar=tile.querySelector('.live-player-bar'),pills=[...tile.querySelectorAll('.lottery-pill')],full=tile.querySelector('[aria-label="全屏"]')
        tile.querySelector('[aria-label="全屏"]').focus();const buttons=[...bar.querySelectorAll('button')].filter(b=>b.checkVisibility())
        const under=pills.some(p=>{const a=box(full),c=box(p);return a.left<c.right&&c.left<a.right&&a.top<c.bottom&&c.top<a.bottom})
        const shown={under,buttons:buttons.every(hit)};document.activeElement.blur();return {...shown,pill:hit(pills[0])}}`
      assert.deepEqual(await shortTile(201, height, 0, read), { under: count === 2 || height === 90, buttons: true, pill: true }, `${count} lottery pills in a ${height} px tile`)
    }
  }
  tileLottery(201, 0)
  await ui.wait('!document.querySelector(\'.wall-tile[data-room-id="201"] .lottery-badges\')')
  // And a tile over the limit, as short and narrow: the button under its heading is whole, and the heading shows whole
  // lines, one where there is room for no more (the column squeezed it, and a line was cut through: 14 px of a 17.55 px
  // line at 90 px, 27 px of two at 103).
  for (const [height, width] of [[90, 220], [103, 220], [110, 220], [130, 220], [90, 0], [103, 0]]) {
    assert.deepEqual(await shortTile(206, height, width, `(tile,box,hit)=>{const button=tile.querySelector('.wall-tile-state button'),b=box(button),t=box(tile),tag=box(tile.querySelector('.wall-tile-tag')),heading=tile.querySelector('.wall-tile-state strong'),title=box(heading)
      const lines=title.height/parseFloat(getComputedStyle(heading).lineHeight)
      return {whole:b.top>=tag.bottom&&b.bottom<=t.bottom,pressed:hit(button),titleClear:title.top>=tag.bottom-0.5,wholeLines:lines>0.95&&Math.abs(lines-Math.round(lines))<0.05}}`),
    { whole: true, pressed: true, titleClear: true, wholeLines: true }, `a ${height} px tile over the limit${width ? `, ${width} px wide` : ''}`)
  }
  // A smaller window: the tiles shrink and every picture stays in its own.
  const oldWidth = await ui.evaluate('document.querySelector(".wall-grid").clientWidth')
  win.setSize(1000, 720)
  await ui.wait('document.querySelector(".wall-grid").clientWidth!==' + oldWidth)
  for (const roomId of [201, 202, 203]) await inPlace(roomId, `tile ${roomId}`, `room ${roomId} stays in its tile when the window changes size`)

  await ui.click('.wall-tile[data-room-id="202"]')
  await until(() => views.playbackState().rooms.find(room => room.roomId === 202)?.listening === true, 'clicking a wall tile selects its sound')
  await ui.wait('document.querySelector(".wall-tile[data-room-id=\\"202\\"]").classList.contains("is-listening")')
  await ui.wait(`!${video(202)}.muted && ${video(201)}.muted && ${video(203)}.muted`)
  await ui.click('.wall-tile[data-room-id="202"]')
  await delay(80)
  assert.equal(views.playbackState().rooms.find(room => room.roomId === 202)?.listening, true, 'clicking an already audible tile is idempotent')

  await ui.evaluate('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"1",code:"Digit1",bubbles:true,cancelable:true}));void 0')
  await until(() => views.playbackState().rooms.find(room => room.roomId === 201)?.listening === true, 'wall number key selects audio')
  await ui.wait('document.querySelector(".wall-tile.is-selected[data-room-id=\\"201\\"]")')
  await ui.evaluate('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowRight",code:"ArrowRight",bubbles:true,cancelable:true}));void 0')
  await ui.wait('document.querySelector(".wall-tile.is-selected[data-room-id=\\"202\\"]")')
  await ui.evaluate('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",code:"Enter",bubbles:true,cancelable:true}));void 0')
  await until(() => views.state(202).variant === 'focus' && active() === 3, 'wall arrow navigation and Enter focus the selected tile')
  await inPlace(202, 'focus 202', 'the focused room is shown by the focus stage')
  await ui.click('.focus-bar .playback-menu-trigger')
  assert.deepEqual(await singleLocked(ui), [true, false], 'focus from the wall still requires multiple pictures')
  assert.equal(await ui.evaluate(`(()=>{const modes=document.querySelectorAll('.playback-panel:popover-open [role=radio]')
    modes[2].dispatchEvent(new KeyboardEvent('keydown',{key:'Home',bubbles:true,cancelable:true}))
    return document.activeElement===modes[1]})()`), true, 'Home skips the disabled single-picture option')
  assert.equal(views.playbackState().mode, 'multi-single')
  assert.deepEqual(await Promise.all([201, 202, 203].map(muted)), [false, true, true])
  await escapePopover()
  await ui.click('.focus-exit')
  await until(async () => await ui.evaluate('!!document.querySelector(".app.is-wall")') && views.state(202).variant === 'wall', 'keyboard focus returns to the wall')

  // The drawer opens over the wall: rooms are added without leaving it, and the pictures stay connected.
  await ui.evaluate('document.querySelector(".wall-bar").dataset.near="";void 0')
  await ui.button('.wall-bar', '直播列表')
  await ui.wait('document.querySelector(".community-tabs [data-tab=following]")?.getAttribute("aria-pressed")==="true" && !document.querySelector(".community-backdrop").hidden && document.querySelector(".app.is-wall")')
  await ui.click('.community-heading > .icon-btn'); await ui.wait('document.querySelector(".community-backdrop").hidden')
  assert.ok([201, 202, 203].every(id => views.uiState(id)?.phase === 'playing'), 'opening the drawer over the wall keeps every picture playing')
  await ui.evaluate('delete document.querySelector(".wall-bar").dataset.near;void 0')

  // Picked with the mouse, the list lets go of focus so the bar can fade again.
  await ui.evaluate('document.querySelector(".wall-layout-choice select").focus();document.querySelector(".wall-layout-choice select").dispatchEvent(new PointerEvent("pointerdown",{bubbles:true}));void 0')
  await ui.fill('.wall-layout-choice select', 'spotlight', 'HTMLSelectElement')
  await ui.wait('localStorage.getItem("wall.layout.v1")==="spotlight" && document.querySelector(".wall-tile.is-main")')
  assert.equal(await ui.evaluate('document.activeElement?.matches(".wall-layout-choice select")'), false, 'a mouse pick does not pin the bar open')
  await ui.evaluate('document.querySelector(".wall-live-filter input").click();void 0')
  await ui.wait('localStorage.getItem("wall.liveOnly.v1")==="true" && document.querySelectorAll(".wall-tile").length===4')
  await ui.evaluate('document.querySelector(".wall-live-filter input").click();void 0')
  await ui.wait('localStorage.getItem("wall.liveOnly.v1")==="false" && document.querySelectorAll(".wall-tile").length===6')

  await require('../wall-order-integration.cjs')({ win, views, ui })
  await require('../wall-free-integration.cjs')({ win, views, ui, picture })
  await ui.fill('.wall-layout-choice select', 'spotlight', 'HTMLSelectElement')
  await ui.wait('localStorage.getItem("wall.layout.v1")==="spotlight" && document.querySelector(".wall-tile.is-main") && !document.querySelector(".wall-gutter")')
  await ui.settled('.wall-tile')

  await ui.evaluate('document.querySelector(".monitor-wall").focus();void 0')
  await ui.evaluate('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"f",code:"KeyF",bubbles:true,cancelable:true}));void 0')
  await ui.wait('document.querySelector(".wall-tile.is-selected .live-player-stage:fullscreen")')
  assert.equal(await ui.evaluate(`document.fullscreenElement.contains(document.querySelector('.player-source[data-room-id="'+document.querySelector('.wall-tile.is-selected').dataset.roomId+'"]'))`), true, 'the tile\'s full screen holds its room\'s video')
  await ui.click('.wall-tile.is-selected [aria-label="退出画面全屏"]')
  await ui.wait('!document.fullscreenElement')
  await ui.evaluate('window.dispatchEvent(new KeyboardEvent("keydown",{key:"f",code:"KeyF",altKey:true,metaKey:window.api.platform==="darwin",bubbles:true,cancelable:true}));void 0')
  await until(() => views.state(202).variant === 'focus' && active() === 3, 'Alt+F focuses the selected wall tile')
  await ui.click('.focus-exit')
  await until(async () => await ui.evaluate('!!document.querySelector(".app.is-wall")') && views.state(202).variant === 'wall', 'Alt+F focus returns to the wall')

  await ui.evaluate('document.querySelector(".wall-tile[data-room-id=\\"202\\"]").dispatchEvent(new MouseEvent("dblclick",{bubbles:true}));void 0')
  await ui.wait('document.querySelector(".wall-tile.is-main[data-room-id=\\"202\\"]") && document.querySelector(".app.is-wall")')
  await ui.evaluate('document.querySelector(".wall-tile[data-room-id=\\"202\\"]").dispatchEvent(new MouseEvent("dblclick",{bubbles:true}));void 0')
  await until(() => views.state(202).variant === 'focus' && active() === 3, 'double-clicking a grid tile enters focus without stopping the other decoders')
  assert.equal(await kept(202), true, 'wall-to-focus keeps the promoted room\'s player')
  await ui.click('.focus-exit')
  await until(async () => await ui.evaluate('!!document.querySelector(".app.is-wall")') && views.state(202).variant === 'wall' && active() === 3, 'leaving focus returns to the wall')
  const altExit = await ui.evaluate('(()=>{const event=new KeyboardEvent("keydown",{key:"w",code:"KeyW",altKey:true,metaKey:window.api.platform==="darwin",bubbles:true,cancelable:true});window.dispatchEvent(event);return event.defaultPrevented})()')
  assert.equal(altExit, true, 'Alt+W is handled')
  await ui.wait('!document.querySelector(".app.is-wall")')
  await require('../wall-morph-integration.cjs')({ win, views, ui, picture })
  await require('../wall-list-integration.cjs')({ win, views, ui, joinFlags: context.joinFlags, wallOnlyCalls: context.wallOnlyCalls, leaveCalls: context.leaveCalls })
  await require('../wall-send-integration.cjs')({ win, ui })
  await ui.evaluate('window.dispatchEvent(new KeyboardEvent("keydown",{key:"w",code:"KeyW",altKey:true,metaKey:window.api.platform==="darwin",bubbles:true,cancelable:true}));void 0')
  await until(async () => await ui.evaluate('!!document.querySelector(".app.is-wall")') && [201, 202, 203].every(id => views.state(id).variant === 'wall'), 'Alt+W reenters the wall')
  // Pausing a picture gives its slot to the live tile still waiting (wallAdmission.ts), and the paused tile keeps its
  // picture with its own 播放. Until 2026-12-17 the paused tile, earlier in the order, took the slot straight back:
  // 206 kept saying 「请先暂停其他画面」 however many were paused.
  const tileState = roomId => `(document.querySelector('.wall-tile[data-room-id="${roomId}"] .wall-tile-state')?.textContent ?? '')`
  await until(() => [201, 202, 203].every(id => views.uiState(id)?.phase === 'playing'), 'the wall plays three pictures again')
  await ui.wait(`${tileState(206)}.includes('已播放 3 路')`)
  await ui.evaluate('window.api.player.command({ roomId: 203, action: "pause" }).then(()=>true)')
  await until(() => views.uiState(203)?.phase === 'paused' && views.uiState(206)?.phase === 'playing', 'the paused slot goes to the waiting tile')
  await ui.wait(`document.querySelector('.wall-tile[data-room-id="203"] .player-surface .wall-replace') && ${tileState(203)}.includes('已暂停') && !${tileState(206)}`)
  await inPlace(206, 'tile 206', 'the waiting tile shows its picture')
  // Back as it was: 206 paused (it keeps its picture), 203 playing in the slot that frees.
  await ui.evaluate('window.api.player.command({ roomId: 206, action: "pause" }).then(()=>true)')
  await until(() => views.uiState(206)?.phase === 'paused', 'the second picture pauses')
  await ui.evaluate('window.api.player.command({ roomId: 203, action: "play" }).then(()=>true)')
  await until(() => views.uiState(203)?.phase === 'playing' && views.playbackState().rooms.filter(room => room.playing).length === 3, 'the first one plays again in the freed slot')
  for (const type of ['keyDown', 'keyUp']) win.webContents.sendInputEvent({ type, keyCode: 'Escape' })
  await ui.wait('!document.querySelector(".app.is-wall")')
  await until(() => views.state(201).variant === 'column' && !views.showsRoom(202) && !views.showsRoom(203) && !views.showsRoom(206) && active() === 1, 'wall exit preserves the original picture and stops wall-only pictures')
  assert.equal(await kept(201), true, 'the column picture is the one it was before the wall')
  await inPlace(201, 'column 201', 'and back in its column')
  for (const roomId of six) await ui.click(`${slot(roomId)} [aria-label="关闭直播间"]`)
  await ui.wait('!document.querySelector(".room-slot") && !document.querySelector(".player-source")')
  await until(() => !views.playbackState().rooms.length && !leases.length && active() === 0, 'closing every room releases every player')
  await ui.evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')
  views.dispose()
  assert.throws(() => views.attach(win, {}), /播放器已关闭/)
  for (const check of checks) check()
}

/** The fixture's picture shape (tests/flv-fixture.cjs), which every still and fitted rectangle is checked against. */
function fixtureRatio({ fixture }) { return (fixture?.width ?? 320) / (fixture?.height ?? 180) }

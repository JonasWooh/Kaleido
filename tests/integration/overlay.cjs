// The overlay with its picture in the default (page) mode: the main page plays the room and draws its picture under the
// overlay's messages, the overlay's own page draws the controls (PlayerSurfaceRemote.tsx). Here, a room the playback
// limit refuses. Until 2026-12-17 the overlay said 画面加载中… for as long as it stayed open, and the room's column said
// 正在置顶弹幕窗播放 while nothing played anywhere. Both now say why and offer 播放; the overlay's 播放 is passed on by
// the main process to the main page, which tries again as its own 播放 does.
const assert = require('node:assert/strict')
const { until, page } = require('../support/ui.cjs')

module.exports = async ({ ui, win, views, overlay, overlayWindow }) => {
  const first = 201, room = 202, column = `.room-slot[data-room-id="${room}"]`, remote = '.overlay .player-surface.is-remote'
  const reason = '已播放 1 路'
  const says = (scope, text) => `[...document.querySelectorAll('${scope} .player-placeholder')].some(p=>p.textContent.includes('${text}'))`
  const offers = scope => `[...document.querySelectorAll('${scope} .player-placeholder button')].some(b=>b.textContent.trim()==='播放')`
  assert.equal(views.uiState(first)?.phase, 'playing')
  await ui.evaluate('window.api.player.setLimit(1).then(()=>true)')

  // The second room's column picture: refused at the limit, it says so (as before).
  await ui.fill('.join-form input', String(room)); await ui.evaluate('document.querySelector(".join-form").requestSubmit()')
  await ui.click(`${column} .player-toggle`)
  await ui.wait(`${says(column, reason)} && ${offers(column)}`)

  // The overlay on that room with its picture: refused as well, and every window hears why.
  await ui.evaluate(`window.api.overlay.open(${room}).then(()=>window.api.overlay.update({showVideo:true})).then(()=>true)`)
  await until(() => Boolean(overlayWindow()) && overlay.state().open && overlay.state().preferences.showVideo, 'overlay opened with its picture')
  const shown = page(overlayWindow().webContents)
  await shown.wait(`${says(remote, reason)} && ${offers(remote)}`)
  assert.equal(await shown.evaluate(says(remote, '画面加载中')), false, 'the overlay does not wait for a picture that is not coming')
  assert.equal(views.state(room).surfaceId, undefined)
  assert.ok(views.state(room).error?.includes(reason), `the main process keeps the reason: ${JSON.stringify(views.state(room))}`)
  // The overlay's picture outranks the column, yet nothing plays there: the column says why too.
  await ui.wait(`${says(column, reason)} && ${offers(column)} && !${says(column, '正在置顶弹幕窗播放')}`)

  // The reason stays up until dealt with, over whatever is behind the window (the picture's backdrop is a quarter black
  // by default): outlined as the messages are. Locked, presses go through the window, so no 播放 is offered then.
  // The room's connection, while down, is a row of its own: over neither the messages nor the lock's notice.
  const placeholder = `${remote} .player-placeholder`
  const reads = () => shown.evaluate(`(()=>{const p=document.querySelector('${placeholder}'),b=p.querySelector('button'),s=getComputedStyle(p)
    return {color:s.color,outlined:s.textShadow!=='none',button:Boolean(b)&&getComputedStyle(b).display!=='none'}})()`)
  assert.deepEqual(await reads(), { color: 'rgb(255, 255, 255)', outlined: true, button: true })
  overlay.observe(room, undefined, 'reconnecting')
  await shown.wait('document.querySelector(".overlay-conn")?.textContent==="重连中"')
  const apart = () => shown.evaluate(`(()=>{const box=s=>document.querySelector(s)?.getBoundingClientRect(),c=box('.overlay-conn'),l=box('.overlay-lines'),bar=box('.overlay-bar'),hint=box('.overlay-hint')
    return {lines:c.bottom<=l.top,bar:!bar||c.top>=bar.bottom,hint:!hint||hint.top>=c.bottom||hint.bottom<=c.top,hinted:!!hint}})()`)
  assert.deepEqual(await apart(), { lines: true, bar: true, hint: true, hinted: false }, 'the connection row is above the messages, below the bar')
  overlay.setLocked(true)
  await shown.wait('document.querySelector(".overlay.is-locked") && !document.querySelector(".overlay-bar") && document.querySelector(".overlay-hint")')
  assert.deepEqual(await reads(), { color: 'rgb(255, 255, 255)', outlined: true, button: false }, 'locked: the reason, without 播放')
  assert.deepEqual(await apart(), { lines: true, bar: true, hint: true, hinted: true }, 'locked: the lock\'s notice is below the connection row')
  overlay.setLocked(false)
  await shown.wait('document.querySelector(".overlay-bar") && !document.querySelector(".overlay.is-locked")')
  assert.equal((await reads()).button, true)
  overlay.observe(room, undefined, 'connected')
  await shown.wait('!document.querySelector(".overlay-conn")')

  // The room's last surface going takes its reason away in the main process too: the overlay's picture switched off
  // (the column still shows it, so the reason stays), then the column's. Until 2026-12-19 the page never said the last
  // one had gone once the room was refused, and the main process kept the reason and the place until the room closed.
  await ui.evaluate('window.api.overlay.update({showVideo:false}).then(()=>true)')
  await shown.wait(`!document.querySelector('${remote}')`)
  await ui.wait(`${says(column, reason)}`)
  assert.ok(views.state(room).error?.includes(reason), 'the column still shows the refused room')
  await ui.click(`${column} .player-toggle`)
  await until(() => !views.state(room).error, 'the reason goes with the last surface')
  // Back as it was: refused in the column and in the overlay.
  await ui.click(`${column} .player-toggle`)
  await ui.wait(`${says(column, reason)} && ${offers(column)}`)
  await ui.evaluate('window.api.overlay.update({showVideo:true}).then(()=>true)')
  await shown.wait(`${says(remote, reason)} && ${offers(remote)}`)

  // 播放 in the overlay while still at the limit: tried again through the main page, refused again.
  const before = views.state(room).revision
  await shown.button(`${remote} .player-placeholder`, '播放')
  await until(() => views.state(room).revision > before, 'the overlay\'s 播放 reaches the main page, which tries again')
  assert.ok(views.state(room).error?.includes(reason) && !views.state(room).surfaceId, 'still at the limit: refused again')
  await shown.wait(`${says(remote, reason)} && ${offers(remote)}`)

  // A place freed: the overlay's 播放 starts the room, shown in the overlay, and the reason is gone everywhere.
  await ui.evaluate(`window.api.player.command({roomId:${first},action:'pause'}).then(()=>true)`)
  await until(() => views.uiState(first)?.phase === 'paused' && !views.canStream(first), 'the first room paused')
  await shown.button(`${remote} .player-placeholder`, '播放')
  await until(() => views.state(room).surfaceId && !views.state(room).error && views.uiState(room)?.phase === 'playing', 'the overlay\'s picture plays', 15000)
  assert.equal(views.state(room).variant, 'overlay')
  await shown.wait(`document.querySelector('${remote} .live-player.variant-overlay') && !document.querySelector('${remote} .player-placeholder')`)
  await ui.wait(`${says(column, '正在置顶弹幕窗播放')} && !${says(column, reason)}`)

  await ui.evaluate('window.api.overlay.close().then(()=>true)')
  await until(() => !overlay.state().open, 'overlay closed')

  // Not the overlay, but read here, where the main page is at hand in a short scenario: the picture viewer's hint with
  // reduced motion shows at once and still goes after its time (until 2026-12-19 it stayed over the picture for good).
  const emulation = win.webContents.debugger
  emulation.attach()
  try {
    await emulation.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
    assert.deepEqual(await ui.evaluate(`(()=>{const viewer=document.createElement('div');viewer.className='image-viewer';viewer.innerHTML='<p class="image-viewer-hint">提示</p>';document.body.append(viewer)
      const style=getComputedStyle(viewer.firstChild),read=[style.animationName,style.animationDelay];viewer.remove();return read})()`), ['image-viewer-out', '3.2s'])
  } finally {
    await emulation.sendCommand('Emulation.setEmulatedMedia', { features: [] }).catch(() => {})
    emulation.detach()
  }
  // Likewise 录像 waiting for the broadcast, in a light scheme: its words (the room's chip, the panel's note) are the
  // scheme's warning text, which reads at 4.5:1 on its pale ground; the fill step mixed toward the text was near 4.4:1.
  const [chip, note, text] = await ui.evaluate(`(()=>{const root=document.documentElement,was=root.dataset.theme;root.dataset.theme='light'
    const meta=document.createElement('div');meta.className='room-meta';meta.innerHTML='<button class="video-record-toggle is-waiting">等开播</button><div class="record-panel"><p class="record-panel-note is-warn">提示</p></div><i style="color:var(--warn-text)"></i>'
    document.body.append(meta);const read=[...meta.querySelectorAll('button,p,i')].map(el=>getComputedStyle(el).color);meta.remove()
    if(was===undefined)delete root.dataset.theme;else root.dataset.theme=was;return read})()`)
  assert.deepEqual([chip, note], [text, text], 'waiting to record is written in the warning text colour')
}

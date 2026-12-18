// The overlay with its picture in the default (page) mode: the main page plays the room and draws its picture under the
// overlay's messages, the overlay's own page draws the controls (PlayerSurfaceRemote.tsx). Here, a room the playback
// limit refuses. Until 2026-12-17 the overlay said 画面加载中… for as long as it stayed open, and the room's column said
// 正在置顶弹幕窗播放 while nothing played anywhere. Both now say why and offer 播放; the overlay's 播放 is passed on by
// the main process to the main page, which tries again as its own 播放 does.
const assert = require('node:assert/strict')
const { until, page } = require('../support/ui.cjs')

module.exports = async ({ ui, views, overlay, overlayWindow }) => {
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
}

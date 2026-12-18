// Explicit desktop checks use the player fixture, without replaying the background player suite. The room's player is in
// the page (option B): while the window is minimized the page says so to itself and to the main process, and goes on
// decoding (player-dom.ts turns its throttling off); restored, the same player is shown again.
const assert = require('node:assert/strict')
const { until } = require('../support/ui.cjs')
module.exports = async ({ win, ui, views, roomConnections }) => {
  const video = 'document.querySelector(\'.player-source[data-room-id="201"] video\')'
  await ui.evaluate(`window.originalVideo=${video};void 0`)
  const uiId = win.webContents.id, connections = roomConnections.get(201)
  const uiView = win.contentView.children.at(-1)
  const hiddenClass = () => ui.evaluate("document.documentElement.classList.contains('window-hidden')")
  win.showInactive(); await ui.fill('.join-form input', '保留草稿')
  await until(() => views.state(201).visible === true, 'the shown window shows the picture')
  for (let index = 0; index < 3; index++) {
    win.minimize(); await until(() => win.isMinimized(), 'minimized')
    await until(async () => await hiddenClass() && views.state(201).visible === false, 'minimized: the page and the main process know nobody sees the picture')
    const at = await ui.evaluate(`${video}.currentTime`)
    const bounds = uiView.getBounds(); win.emit('resize'); assert.deepEqual(uiView.getBounds(), bounds)
    await ui.wait(`${video}.currentTime>${at + 0.3}`)
    uiView.setVisible(false); win.restore()
    await until(() => !win.isMinimized() && uiView.getVisible() && win.contentView.children.at(-1) === uiView, 'restored UI')
    await until(async () => !await hiddenClass() && views.state(201).visible === true, 'restored: the picture is shown again')
    assert.equal(win.webContents.id, uiId)
    assert.equal(await ui.evaluate('document.querySelector(".join-form input").value'), '保留草稿')
    assert.equal(await ui.evaluate(`${video}===window.originalVideo`), true, 'the same player throughout')
  }
  await win.webContents.executeJavaScript('document.querySelector(".live-player-stage").requestFullscreen()', true)
  await ui.wait('document.fullscreenElement')
  await ui.evaluate('document.exitFullscreen()'); await ui.wait('!document.fullscreenElement')
  assert.equal(roomConnections.get(201), connections)
  assert.equal(await ui.evaluate(`${video}===window.originalVideo`), true)
  win.hide()
}

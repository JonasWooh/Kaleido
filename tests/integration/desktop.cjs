// Explicit desktop checks use the player fixture, without replaying the background player suite.
const assert = require('node:assert/strict')
const { until } = require('../support/ui.cjs')
module.exports = async ({ win, ui, host, views, roomConnections }) => {
  const uiId = win.webContents.id, playerId = views.contentsFor(201).id, connections = roomConnections.get(201)
  const uiView = win.contentView.children.at(-1)
  win.showInactive(); await ui.fill('.join-form input', '保留草稿')
  for (let index = 0; index < 3; index++) {
    win.minimize(); await until(() => win.isMinimized(), 'minimized')
    const bounds = uiView.getBounds(); win.emit('resize'); assert.deepEqual(uiView.getBounds(), bounds)
    uiView.setVisible(false); win.restore()
    await until(() => !win.isMinimized() && uiView.getVisible() && win.contentView.children.at(-1) === uiView, 'restored UI')
    assert.equal(win.webContents.id, uiId)
    assert.equal(await ui.evaluate('document.querySelector(".join-form input").value'), '保留草稿')
  }
  await win.webContents.executeJavaScript('document.querySelector(".live-player-stage").requestFullscreen()', true)
  await ui.wait('document.fullscreenElement')
  await ui.evaluate('document.exitFullscreen()'); await ui.wait('!document.fullscreenElement')
  assert.equal(views.contentsFor(201).id, playerId); assert.equal(roomConnections.get(201), connections)
  assert.equal(await host.evaluate('document.querySelector("video")===window.originalVideo'), true)
  win.hide()
}

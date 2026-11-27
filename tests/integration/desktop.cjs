// Explicit desktop checks use the player fixture, without replaying the background player suite.
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { until } = require('../support/ui.cjs')
module.exports = async ({ win, ui, host, views, roomConnections }) => {
  const uiId = win.webContents.id, playerId = views.contentsFor(201).id, connections = roomConnections.get(201)
  const uiView = win.contentView.children.at(-1)
  const mac = process.platform === 'darwin'
  win.showInactive(); await ui.fill('.join-form input', '保留草稿')
  if (mac) { win.focus(); await until(() => win.isFocused(), 'native desktop window focused') }
  for (let index = 0; index < 3; index++) {
    const minimized = mac ? once(win, 'minimize') : Promise.resolve()
    win.minimize(); await minimized; await until(() => win.isMinimized(), 'minimized')
    const bounds = uiView.getBounds(); win.emit('resize'); assert.deepEqual(uiView.getBounds(), bounds)
    const restored = mac ? once(win, 'restore') : Promise.resolve()
    uiView.setVisible(false); win.restore(); await restored
    await until(() => !win.isMinimized() && uiView.getVisible() && win.contentView.children.at(-1) === uiView, 'restored UI')
    assert.equal(win.webContents.id, uiId)
    assert.equal(await ui.evaluate('document.querySelector(".join-form input").value'), '保留草稿')
  }
  if (mac) {
    win.setAlwaysOnTop(false)
    const entered = once(win, 'enter-full-screen')
    win.setFullScreen(true)
    await entered
    assert.equal(win.isFullScreen(), true)
  }
  await win.webContents.executeJavaScript('document.querySelector(".live-player-stage").requestFullscreen()', true)
  await ui.wait('document.fullscreenElement')
  await win.webContents.executeJavaScript('document.exitFullscreen()', mac)
  await ui.wait('!document.fullscreenElement')
  if (mac && win.isFullScreen()) {
    const left = once(win, 'leave-full-screen')
    win.setFullScreen(false)
    await left
  }
  if (mac) assert.equal(win.isFullScreen(), false)
  assert.equal(views.contentsFor(201).id, playerId); assert.equal(roomConnections.get(201), connections)
  assert.equal(await host.evaluate('document.querySelector("video")===window.originalVideo'), true)
  win.hide()
}

// Explicit desktop checks use the player fixture, without replaying the background player suite.
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { until } = require('../support/ui.cjs')
module.exports = async ({ win, ui, host, views, roomConnections }) => {
  const uiId = win.webContents.id, playerId = views.contentsFor(201).id, connections = roomConnections.get(201)
  const uiView = win.contentView.children.at(-1)
  const mac = process.platform === 'darwin'
  const nativeEvent = name => mac ? once(win, name, { signal: AbortSignal.timeout(7000) }).catch(error => {
    throw new Error(`Waiting for macOS ${name} (visible=${win.isVisible()}, focused=${win.isFocused()}, minimized=${win.isMinimized()}, fullscreen=${win.isFullScreen()})`, { cause: error })
  }) : Promise.resolve()
  win.showInactive(); await ui.fill('.join-form input', '保留草稿')
  if (mac) { win.focus(); await until(() => win.isFocused(), 'native desktop window focused') }
  for (let index = 0; index < 3; index++) {
    const minimized = nativeEvent('minimize')
    win.minimize(); await minimized; await until(() => win.isMinimized(), 'minimized')
    const bounds = uiView.getBounds(); win.emit('resize'); assert.deepEqual(uiView.getBounds(), bounds)
    const restored = nativeEvent('restore')
    uiView.setVisible(false); win.restore(); await restored
    await until(() => !win.isMinimized() && uiView.getVisible() && win.contentView.children.at(-1) === uiView, 'restored UI')
    assert.equal(win.webContents.id, uiId)
    assert.equal(await ui.evaluate('document.querySelector(".join-form input").value'), '保留草稿')
  }
  if (mac) {
    win.setAlwaysOnTop(false)
    const entered = nativeEvent('enter-full-screen')
    win.setFullScreen(true)
    await entered
    assert.equal(win.isFullScreen(), true)
  }
  await win.webContents.executeJavaScript('document.querySelector(".live-player-stage").requestFullscreen()', true)
  await ui.wait('document.fullscreenElement')
  await win.webContents.executeJavaScript('document.exitFullscreen()', mac)
  await ui.wait('!document.fullscreenElement')
  if (mac && win.isFullScreen()) {
    const left = nativeEvent('leave-full-screen')
    win.setFullScreen(false)
    await left
  }
  if (mac) assert.equal(win.isFullScreen(), false)
  assert.equal(views.contentsFor(201).id, playerId); assert.equal(roomConnections.get(201), connections)
  assert.equal(await host.evaluate('document.querySelector("video")===window.originalVideo'), true)
  win.hide()
}

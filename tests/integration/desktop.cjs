// Explicit desktop checks use the player fixture, without replaying the background player suite.
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { BaseWindow } = require('electron')
const { page, until } = require('../support/ui.cjs')
module.exports = async ({ win, ui, host, views, roomConnections }) => {
  const uiId = win.webContents.id, playerId = views.contentsFor(201).id, connections = roomConnections.get(201)
  const uiView = win.contentView.children.at(-1)
  win.show(); win.focus(); await until(() => win.isFocused(), 'desktop window focused')
  await ui.fill('.join-form input', '保留草稿')
  for (let index = 0; index < 3; index++) {
    const minimized = once(win, 'minimize')
    win.minimize()
    await minimized
    assert(win.isMinimized())
    const bounds = uiView.getBounds(); win.emit('resize'); assert.deepEqual(uiView.getBounds(), bounds)
    const restored = once(win, 'restore')
    uiView.setVisible(false)
    win.restore()
    await restored
    await until(() => !win.isMinimized() && uiView.getVisible() && win.contentView.children.at(-1) === uiView, 'restored UI')
    assert.equal(win.webContents.id, uiId)
    assert.equal(await ui.evaluate('document.querySelector(".join-form input").value'), '保留草稿')
  }
  const entered = process.platform === 'darwin' ? once(win, 'enter-full-screen') : Promise.resolve()
  await win.webContents.executeJavaScript('document.querySelector(".live-player-stage").requestFullscreen()', true)
  await ui.wait('document.fullscreenElement')
  await entered
  const left = process.platform === 'darwin' ? once(win, 'leave-full-screen') : Promise.resolve()
  await ui.evaluate('document.exitFullscreen()'); await ui.wait('!document.fullscreenElement')
  await left
  assert.equal(views.contentsFor(201).id, playerId); assert.equal(roomConnections.get(201), connections)
  assert.equal(await host.evaluate('document.querySelector("video")===window.originalVideo'), true)
  // Native/menu entry belongs to the OS; leaving focus must preserve it.
  const focus = '.room-slot[data-room-id="201"] [aria-label="聚焦这个直播间"]'
  await ui.click(focus)
  win.setFullScreen(true)
  await ui.wait('document.querySelector(".focus-stage [aria-label=退出窗口全屏]")')
  await ui.click('.focus-stage [aria-label=退出聚焦]')
  await ui.wait('!document.querySelector(".focus-stage")')
  assert(win.isFullScreen())
  await ui.click(focus)
  await ui.wait('document.querySelector(".focus-stage [aria-label=退出窗口全屏]")')
  win.setFullScreen(false)
  await ui.wait('document.querySelector(".focus-stage [aria-label=窗口全屏]")')
  await ui.click('.focus-stage [aria-label=窗口全屏]')
  await ui.wait('document.querySelector(".focus-stage [aria-label=退出窗口全屏]")')
  const exited = once(win, 'leave-full-screen')
  await ui.click('.focus-stage [aria-label=退出聚焦]')
  await exited
  assert.equal(win.isFullScreen(), false)
  await ui.click(focus)
  await ui.wait('document.querySelector(".focus-stage [aria-label=窗口全屏]:enabled")')
  const transitionFinished = once(win, 'leave-full-screen')
  await ui.evaluate(`document.querySelector('.focus-stage [aria-label=窗口全屏]').click(); document.querySelector('.focus-stage [aria-label=退出聚焦]').click()`)
  await transitionFinished
  assert.equal(win.isFullScreen(), false, 'leaving focus during native entry releases fullscreen')
  // Move the same decoder into a real native floating window and exercise its own fullscreen Space.
  await ui.click('[aria-label=小窗播放]')
  await until(() => views.state(201).variant === 'popout', 'popout attached')
  const popout = BaseWindow.getAllWindows().find(w => w.webContents.getURL().endsWith('#popout'))
  const picture = page(popout.webContents)
  const enterPicture = process.platform === 'darwin' ? once(popout, 'enter-full-screen') : Promise.resolve()
  await popout.webContents.executeJavaScript('document.querySelector(".live-player-stage").requestFullscreen()', true)
  await enterPicture
  await picture.wait('document.fullscreenElement')
  const exitPicture = process.platform === 'darwin' ? once(popout, 'leave-full-screen') : Promise.resolve()
  await picture.evaluate('document.exitFullscreen()')
  await exitPicture
  await picture.click('[aria-label=关闭小窗]')
  await until(() => views.state(201).variant === 'column', 'popout returned')
  assert.equal(views.contentsFor(201).id, playerId)
  assert.equal(roomConnections.get(201), connections)
  assert.equal(await host.evaluate('document.querySelector("video")===window.originalVideo'), true)
  await ui.click('[aria-label=关闭直播间]')
  await ui.wait('!document.querySelector(".room-slot")')
  await until(() => !views.contentsFor(201), 'desktop decoder released')
  win.hide()
}

const assert = require('node:assert/strict')
const { until } = require('./support/ui.cjs')

module.exports = async ({ ui, host, win, views, roomId, same }) => {
  const bounds = win.getBounds()
  const state = () => ui.evaluate('window.api.overlay.state()')
  const applied = async () => {
    const s = await state(), position = s.videoPositionPreview ?? s.preferences.videoPosition
    await host.wait(`document.querySelector('.live-player').style.getPropertyValue('--player-position')==='${position.x * 100}% ${position.y * 100}%'`)
    return position
  }
  const dragTo = async target => {
    await ui.wait('document.querySelector(".overlay-video-drag")')
    await ui.frames()
    const start = await applied()
    const geometry = await ui.evaluate(`(()=>{
      const frame=document.querySelector('.overlay-video-drag'),r=frame.getBoundingClientRect(),bar=document.querySelector('.overlay-bar').getBoundingClientRect();
      window.videoDragDown=false;frame.addEventListener('pointerdown',()=>{window.videoDragDown=true},{once:true});
      return{x:Math.round(r.left+r.width/2),y:Math.round(Math.min(r.bottom-8,Math.max(r.top+r.height*.7,bar.bottom+8))),slackX:innerWidth-r.width,slackY:innerHeight-r.height}
    })()`)
    const end = { x: Math.round(geometry.x + (target.x - start.x) * geometry.slackX), y: Math.round(geometry.y + (target.y - start.y) * geometry.slackY) }
    for (const type of ['mouseMove', 'mouseDown']) win.webContents.sendInputEvent({ type, x: geometry.x, y: geometry.y, button: 'left', clickCount: 1 })
    await ui.wait('window.videoDragDown===true')
    win.webContents.sendInputEvent({ type: 'mouseMove', ...end, button: 'left' })
    await ui.wait(`(()=>{const r=document.querySelector('.overlay-video-drag').getBoundingClientRect();return Math.abs(r.left-${geometry.slackX * target.x})<2 && Math.abs(r.top-${geometry.slackY * target.y})<2})()`)
    win.webContents.sendInputEvent({ type: 'mouseUp', ...end, button: 'left', clickCount: 1 })
    await ui.frames()
    return applied()
  }
  for (const size of [{ width: 380, height: 460 }, { width: 800, height: 300 }]) {
    win.setBounds({ ...bounds, ...size })
    const [width, height] = win.getContentSize()
    await until(() => views.contentsView(roomId).getBounds().width === width && views.contentsView(roomId).getBounds().height === height, 'overlay video resizes')
    await host.wait(`innerWidth===${width} && innerHeight===${height}`)
    await ui.wait(`innerWidth===${width} && innerHeight===${height}`)
    assert.equal(await ui.evaluate('document.elementFromPoint(innerWidth-8,innerHeight-8)?.classList.contains("overlay-grip")'), true, 'video overlay retains its bottom-right resize hit area')
    const aspect = await host.evaluate('document.querySelector("video").videoWidth/document.querySelector("video").videoHeight')
    const padding = width / height < aspect ? { x: Math.floor(width / 2), y: height - 8 } : { x: 8, y: Math.floor(height / 2) }
    for (const value of [0, 0.9, 0.5]) {
      await ui.fill('[aria-label=背景不透明度]', String(value))
      await ui.wait(`document.querySelector('.overlay').style.getPropertyValue('--ov-bg')==='${value}'`)
      await host.wait(`document.querySelector('.live-player').style.getPropertyValue('--player-backdrop')==='${value}'`)
      await host.wait('document.querySelector(".live-player-stage").getAnimations().every(animation=>animation.playState!=="running")')
      const alpha = (await host.capture({ ...padding, width: 1, height: 1 })).toBitmap()[3]
      assert(Math.abs(alpha - Math.round(value * 255)) <= 1, `${width}x${height}: video padding at ${value} must have matching alpha, got ${alpha}`)
      assert.equal((await host.capture({ x: Math.floor(width / 2), y: Math.floor(height / 2), width: 1, height: 1 })).toBitmap()[3], 255, 'the video itself stays opaque')
      await same('overlay background changes preserve playback')
    }
    await ui.fill('[aria-label=背景不透明度]', '0')
    await host.wait('document.querySelector(".live-player").style.getPropertyValue("--player-backdrop")==="0"')
    const pictureWidth = Math.min(width, height * aspect), pictureHeight = pictureWidth / aspect
    const before = (await state()).preferences.videoPosition
    await ui.click('[aria-label=调整画面位置]')
    for (const target of [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 0.37, y: 0.72 }]) {
      const position = await dragTo(target)
      const x = (width - pictureWidth) * position.x, y = (height - pictureHeight) * position.y
      assert.equal((await host.capture({ x: Math.round(x + 4), y: Math.round(y + 4), width: 1, height: 1 })).toBitmap()[3], 255, 'drag preview moves actual video pixels')
      const empty = height - pictureHeight > 20
        ? { x: Math.floor(width / 2), y: Math.round(y > 10 ? y - 5 : y + pictureHeight + 5) }
        : { x: Math.round(x > 10 ? x - 5 : x + pictureWidth + 5), y: Math.floor(height / 2) }
      assert.equal((await host.capture({ ...empty, width: 1, height: 1 })).toBitmap()[3], 0, 'drag preview preserves transparent padding')
      assert.deepEqual((await state()).preferences.videoPosition, before, 'preview does not save the draft')
      await same('overlay drag preserves playback')
    }
    const saved = (await state()).videoPositionPreview
    await ui.button('.overlay-tools', '保存位置')
    await ui.wait('!document.querySelector(".overlay-video-editor")')
    assert.deepEqual((await state()).preferences.videoPosition, saved)
    assert.equal((await state()).videoPositionPreview, undefined)
    for (const cancel of ['button', 'escape', 'lock']) {
      await ui.click('[aria-label=调整画面位置]'); await dragTo({ x: 0, y: 0 })
      if (cancel === 'button') await ui.click('[aria-label=取消调整画面]')
      else if (cancel === 'escape') {
        win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' }); win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
      } else await ui.click('.overlay-lock')
      await ui.wait('!document.querySelector(".overlay-video-editor")')
      assert.deepEqual(await applied(), saved, `${cancel} restores the saved position`)
      if (cancel === 'lock') { await ui.evaluate('window.api.overlay.setLocked(false)'); await ui.wait('document.querySelector(".overlay-bar")') }
      await same('cancelled placement preserves playback')
    }
    await ui.click('[aria-label=调整画面位置]'); await dragTo({ x: 0.5, y: 0.5 }); await ui.button('.overlay-tools', '保存位置')
    await ui.wait('!document.querySelector(".overlay-video-editor")'); await applied()
  }
  win.setBounds(bounds)
}

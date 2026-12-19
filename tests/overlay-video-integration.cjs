const assert = require('node:assert/strict')
const { page, until } = require('./support/ui.cjs')

/**
 * The overlay's picture, inside the player scenario with room 201 shown by the overlay. The picture is a page the main
 * page opened and draws (DomPlayers.tsx), laid by the main process under the overlay's own page (`view()`, the view in
 * the overlay window); the overlay's page draws the messages and the controls. Checked: the picture fills the window as
 * it changes size, the overlay's background shows around the picture at the chosen opacity while the picture itself is
 * opaque, and placing the picture moves it, saves only when asked and is cancelled by its button, Esc and locking.
 * `ratio` is the picture's shape; `same(label)` checks the room's player and its stream are the ones they were.
 */
module.exports = async ({ ui, win, view, roomId, ratio, same }) => {
  const bounds = win.getBounds()
  const state = () => ui.evaluate('window.api.overlay.state()')
  const picture = () => page(view().webContents)
  const surface = `.player-surface.overlay-picture[data-room-id="${roomId}"]`
  const applied = async () => {
    const s = await state(), position = s.videoPositionPreview ?? s.preferences.videoPosition
    await picture().wait(`document.querySelector('${surface}')?.style.getPropertyValue('--player-position')==='${position.x * 100}% ${position.y * 100}%'`)
    return position
  }
  const alpha = async point => (await picture().capture({ ...point, width: 1, height: 1 })).toBitmap()[3]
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
    await until(() => view()?.getBounds().width === width && view().getBounds().height === height, 'overlay picture resizes')
    await picture().wait(`innerWidth===${width} && innerHeight===${height}`)
    await ui.wait(`innerWidth===${width} && innerHeight===${height}`)
    assert.equal(await ui.evaluate('document.elementFromPoint(innerWidth-8,innerHeight-8)?.classList.contains("overlay-grip")'), true, 'video overlay retains its bottom-right resize hit area')
    // The mirror has the source's picture to show before the pixels below mean anything.
    await picture().wait(`document.querySelector('${surface} video.player-mirror')?.videoWidth>0`)
    const padding = width / height < ratio ? { x: Math.floor(width / 2), y: height - 8 } : { x: 8, y: Math.floor(height / 2) }
    for (const value of [0, 0.9, 0.5]) {
      await ui.fill('[aria-label=背景不透明度]', String(value))
      await ui.wait(`document.querySelector('.overlay').style.getPropertyValue('--ov-bg')==='${value}'`)
      await picture().wait(`document.querySelector('${surface}').style.getPropertyValue('--player-backdrop')==='${value}'`)
      await picture().wait('document.getAnimations().every(animation=>animation.playState!=="running")')
      const around = await alpha(padding)
      assert(Math.abs(around - Math.round(value * 255)) <= 1, `${width}x${height}: video padding at ${value} must have matching alpha, got ${around}`)
      assert.equal(await alpha({ x: Math.floor(width / 2), y: Math.floor(height / 2) }), 255, 'the video itself stays opaque')
      await same('overlay background changes preserve playback')
    }
    await ui.fill('[aria-label=背景不透明度]', '0')
    await picture().wait(`document.querySelector('${surface}').style.getPropertyValue('--player-backdrop')==='0'`)
    const pictureWidth = Math.min(width, height * ratio), pictureHeight = pictureWidth / ratio
    const before = (await state()).preferences.videoPosition
    await ui.click('[aria-label=调整画面位置]')
    for (const target of [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 0.37, y: 0.72 }]) {
      const position = await dragTo(target)
      const x = (width - pictureWidth) * position.x, y = (height - pictureHeight) * position.y
      assert.equal(await alpha({ x: Math.round(x + 4), y: Math.round(y + 4) }), 255, 'drag preview moves actual video pixels')
      const empty = height - pictureHeight > 20
        ? { x: Math.floor(width / 2), y: Math.round(y > 10 ? y - 5 : y + pictureHeight + 5) }
        : { x: Math.round(x > 10 ? x - 5 : x + pictureWidth + 5), y: Math.floor(height / 2) }
      assert.equal(await alpha(empty), 0, 'drag preview preserves transparent padding')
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

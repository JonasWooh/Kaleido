// E6 子窗口清单, the part a script can check (option B). What needs a person, a game, a second display or another
// scale factor is listed in `report.manual` and stays 待验证 until someone has looked.
// `--file` runs it against the optimized build opened from file://.
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { writeFileSync, readFileSync } = require('node:fs')
const { join } = require('node:path')
const { app, screen } = require('electron')

module.exports = async ({ harness, report, save, output, flag }) => {
  report.manual = [
    '置顶窗（纯弹幕和带画面）盖在游戏窗口和播放器上；锁定后真实鼠标点击穿透；Ctrl+Alt+L 全局快捷键解锁（脚本只核对了锁定状态与不可聚焦）',
    '带画面置顶窗：透过 0% 底色能看到桌面；用鼠标拖动置顶窗、拖右下角调大小时画面跟着走；「调整画面」的拖动手感（脚本只核对了层次、像素、设置生效和 setBounds 后画面层跟随）',
    '小窗用鼠标拖动、拖边调大小并保持 16:9（脚本只核对了窗口属性与位置记忆逻辑）',
    '系统缩放 100% 和 150%（本机为 125%）；在两块显示器之间移动小窗和置顶窗（本机只有一块显示器）',
    '小窗和置顶窗里的输入法（小窗内目前没有输入框）',
    '主进程的崩溃恢复对话框（E9 的恢复入口）',
  ]
  await harness({ inDom: true, fixture: { width: 1280, height: 720, bitrate: 2500000 }, research: async context => {
    const lib = require('./lib.cjs')(context), { ui, win, views, overlay, popout, popoutChild, leases, domHost, dir } = context
    const { page } = require('../../support/ui.cjs')
    const checks = report.checks = []
    const pass = (name, detail = {}) => { checks.push({ name, ok: true, ...detail }); save(); console.log(`E6 ok: ${name}`) }
    report.display = { scaleFactor: screen.getPrimaryDisplay().scaleFactor, displays: screen.getAllDisplays().length, primary: screen.getPrimaryDisplay().size }
    /** 设置 → 直播画面 → 使用旧版画面, then 保存. The mode itself changes with the next load of the page. */
    const switchPictureMode = async native => {
      await ui.click('[aria-label=打开设置]'); await ui.click('[data-settings-tab=player]')
      await ui.wait('document.querySelector(\'.settings-modal input[aria-label="使用旧版画面"]\')')
      const box = 'document.querySelector(\'.settings-modal input[aria-label="使用旧版画面"]\')'
      if (await ui.evaluate(`${box}.checked`) !== native) await ui.click('.settings-modal input[aria-label="使用旧版画面"]')
      await ui.wait(`[...document.querySelectorAll('.settings-modal .hint')].some(p=>p.textContent.includes('现在用的是${native ? '新版' : '旧版'}画面'))`)
      const shot = native ? `settings-picture-mode${flag('file') ? '-file' : ''}.png` : undefined
      if (shot) {
        // After the dialog's fade and the tab switch have finished, so the picture is the settled page.
        await ui.settled('.settings-modal')
        const rect = await ui.evaluate('(()=>{const r=document.querySelector(".settings-modal").getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height)}})()')
        writeFileSync(join(output, shot), (await win.webContents.capturePage(rect)).toPNG())
      }
      await ui.button('.settings-modal', '保存')
      await ui.wait('!document.querySelector(".settings-modal")')
      await ui.wait(`[...document.querySelectorAll('.toast')].some(t=>t.textContent.includes('已改为${native ? '旧版' : '新版'}画面'))`)
      const stored = await ui.evaluate('localStorage.getItem("player.inDom.v1")')
      assert.equal(stored, native ? 'off' : null, 'the setting writes the switch, or removes it for the default')
      return { stored, screenshot: shot }
    }

    // ── The overlay with its picture (migrated, plan section 9) ─────────────────────────────────────────────
    // The saved choice is in force: the overlay opens with the picture, which the main page draws under its messages.
    const overlayFile = join(dir, 'player-overlay.json')
    writeFileSync(overlayFile, JSON.stringify({ preferences: { showVideo: true, fontSize: 18, background: 0 } }))
    await overlay.load()
    await lib.remember(201)
    let previous = await lib.snapshot(201, 'column')
    const opened = await ui.evaluate('window.api.overlay.open(201)')
    assert.equal(opened.pagePicture, true); assert.equal(opened.preferences.showVideo, true, 'the saved picture choice is in force in option B')
    await lib.until(() => Boolean(context.overlayWindow()), 'overlay window')
    const overlayWindow = context.overlayWindow(), overlayPage = page(overlayWindow.webContents)
    await lib.owner(201, 'overlay')
    await lib.until(async () => { const room = await lib.state(201); return Boolean(lib.overlayPicture()) && room.parked && room.mirrorState?.live && room.mirrorState.frames > 0 }, 'the overlay picture shows frames')
    let next = await lib.after(201, 'overlay', previous)
    lib.continuous(previous, next); previous = next
    // The contents are kept apart: a view gives none once they are destroyed.
    const pictureView = lib.overlayPicture(), pictureContents = pictureView.webContents, picturePage = page(pictureContents)
    const layer = { index: overlayWindow.contentView.children.indexOf(pictureView), views: overlayWindow.contentView.children.length, topIsMessages: overlayWindow.contentView.children.at(-1).webContents === overlayWindow.webContents,
      bounds: pictureView.getBounds(), content: overlayWindow.getContentBounds(), url: pictureView.webContents.getURL(), sameProcess: pictureView.webContents.getOSProcessId() === win.webContents.getOSProcessId() }
    assert.equal(layer.index, 0, 'the picture lies under the messages'); assert.equal(layer.topIsMessages, true)
    assert.equal(layer.sameProcess, true, 'drawn by the main page\'s own process')
    assert.ok(layer.bounds.width === layer.content.width && layer.bounds.height === layer.content.height, `the picture fills the overlay: ${JSON.stringify(layer)}`)
    await overlayPage.wait('document.querySelector(".overlay.has-video .player-surface.is-remote .live-player.variant-overlay")')
    const overlayLook = await overlayPage.evaluate(`(()=>({overlay:getComputedStyle(document.querySelector('.overlay')).backgroundColor,stage:getComputedStyle(document.querySelector('.overlay .live-player-stage')).backgroundColor,
      videos:document.querySelectorAll('video').length,toggle:document.querySelector('.overlay-video-toggle')?.getAttribute('aria-pressed')}))()`)
    assert.deepEqual([overlayLook.videos, overlayLook.toggle, overlayLook.stage], [0, 'true', 'rgba(0, 0, 0, 0)'], `the overlay's page draws controls only, over a see-through stage: ${JSON.stringify(overlayLook)}`)
    const pictureLook = await picturePage.evaluate(`(()=>{const s=document.querySelector('.overlay-picture'),m=s?.querySelector('video.player-mirror');return {root:document.documentElement.className,html:getComputedStyle(document.documentElement).backgroundColor,
      body:getComputedStyle(document.body).backgroundColor,before:getComputedStyle(document.body,'::before').content,surface:s&&getComputedStyle(s).backgroundColor,chrome:document.querySelectorAll('.live-player-bar').length,
      mirror:m&&{width:m.clientWidth,height:m.clientHeight,video:m.videoWidth+'x'+m.videoHeight,background:getComputedStyle(m).backgroundColor,position:getComputedStyle(m).objectPosition},window:{width:innerWidth,height:innerHeight},
      sheets:[...document.styleSheets].map(s=>{let rules;try{rules=s.cssRules.length}catch(e){rules=String(e.name)}return {href:s.href&&s.href.split('/').pop(),rules}}),
      links:[...document.querySelectorAll('link[rel="stylesheet"]')].map(l=>({href:l.getAttribute('href'),resolved:l.href.split('/').slice(-3).join('/'),crossOrigin:l.crossOrigin,loaded:Boolean(l.sheet)})),base:document.baseURI}})()`)
    assert.ok(pictureLook.root.includes('overlay-picture-root') && pictureLook.chrome === 0, `the picture page holds only the picture: ${JSON.stringify(pictureLook)}`)
    assert.deepEqual([pictureLook.html, pictureLook.body, pictureLook.surface, pictureLook.mirror?.background], ['rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)'], `0% 底色 leaves the desktop visible around the picture: ${JSON.stringify(pictureLook)}`)
    assert.ok(pictureLook.mirror.width === pictureLook.window.width && pictureLook.mirror.video === '1280x720', `the mirror fills the overlay at the source's size: ${JSON.stringify(pictureLook)}`)
    await lib.delay(600)
    const overlayShot = await pictureView.webContents.capturePage()
    writeFileSync(join(output, `overlay-picture${flag('file') ? '-file' : ''}.png`), overlayShot.toPNG())
    {
      const size = overlayShot.getSize(), bitmap = overlayShot.toBitmap(), pixel = (x, y) => { const i = (Math.floor(y) * size.width + Math.floor(x)) * 4; return { rgb: bitmap[i] + bitmap[i + 1] + bitmap[i + 2], alpha: bitmap[i + 3] } }
      const height = size.width * 9 / 16, top = (size.height - height) / 2
      layer.pixels = { picture: pixel(size.width / 2, top + height * 0.75), letterbox: pixel(size.width / 2, Math.max(1, top / 2)) }
      assert.ok(layer.pixels.picture.rgb > 60, `the overlay shows the picture, not black: ${JSON.stringify(layer.pixels)}`)
      assert.equal(layer.pixels.letterbox.alpha, 0, 'the picture view leaves the letterbox transparent')
    }
    await ui.wait(`document.querySelector('${lib.slot(201)} .player-placeholder')?.textContent.includes('正在置顶弹幕窗播放')`)
    pass('带画面置顶窗：已保存 showVideo:true 时带画面打开；画面层在弹幕下面、铺满窗口，由主界面进程绘制；置顶窗自己的页面只画控件；同一个源播放器和 lease', { layer, overlay: overlayLook, picture: pictureLook, screenshot: `overlay-picture${flag('file') ? '-file' : ''}.png` })

    // Its controls are the overlay's own and reach the room's one player; its settings reach the picture.
    const commands = [], command = views.command.bind(views)
    views.command = (sender, value) => { commands.push({ from: sender.id, overlay: sender === overlayWindow.webContents, ...value }); return command(sender, value) }
    const frameCount = () => overlayPage.evaluate('new Promise(resolve=>{let n=0;const start=performance.now();const tick=()=>{n++;if(performance.now()-start<300)requestAnimationFrame(tick);else resolve(n)};requestAnimationFrame(tick);setTimeout(()=>resolve(n),600)})')
    if (process.platform === 'darwin') {
      // Editing a visible overlay gives its controls focus; a synthetic DOM click alone does not activate the window.
      app.focus({ steal: true })
      overlayWindow.focus()
      await lib.until(() => overlayWindow.isFocused(), 'overlay window focused for editing')
    }
    const framesSeen = { beforeClick: await frameCount() }
    await overlayPage.click('.overlay .player-volume-trigger')
    framesSeen.afterClick = await frameCount()
    await overlayPage.fill('.player-volume-panel:popover-open input', '0.37')
    framesSeen.afterFill = await frameCount()
    console.log('E6 overlay frames', JSON.stringify(framesSeen))
    await lib.until(async () => (await ui.evaluate('window.__playerProbe.room(201).video.volume')) === 0.37, 'the overlay\'s volume slider sets the source\'s level').catch(async error => {
      const frame = await overlayPage.evaluate('new Promise(resolve=>{const timer=setTimeout(()=>resolve("no frame in 1 s"),1000);requestAnimationFrame(()=>{clearTimeout(timer);resolve("frame")})})')
      const mainFrame = await ui.evaluate('new Promise(resolve=>{const timer=setTimeout(()=>resolve("no frame in 1 s"),1000);requestAnimationFrame(()=>{clearTimeout(timer);resolve("frame")})})')
      // A locked session or a sleeping display stops all drawing; this machine is often used remotely.
      const { powerMonitor } = require('electron'), system = { idle: powerMonitor.getSystemIdleState(60), idleSeconds: powerMonitor.getSystemIdleTime() }
      const visibility = { overlay: await overlayPage.evaluate('document.visibilityState'), mainFrame, system }
      const direct = await overlayPage.evaluate('window.api.player.command({roomId:201,action:"volume",value:0.41}).then(()=>"sent",error=>String(error))')
      await lib.delay(500)
      throw new Error(`${error.message}: ${JSON.stringify({ commands, frame, visibility, direct, ui: views.uiState(201)?.volume, source: await ui.evaluate('window.__playerProbe.room(201).video.volume'),
        slider: await overlayPage.evaluate('document.querySelector(".player-volume-panel:popover-open input")?.value ?? null') })}`)
    })
    views.command = command
    await overlayPage.evaluate('document.querySelector(".player-volume-panel:popover-open").hidePopover();void 0')
    await ui.evaluate('window.api.overlay.previewVideoPosition({x:0,y:0.5}).then(()=>true)')
    await picturePage.wait(`getComputedStyle(document.querySelector('.overlay-picture video.player-mirror')).objectPosition==='0% 50%'`)
    await ui.evaluate('window.api.overlay.previewVideoPosition(null).then(()=>true)')
    await picturePage.wait(`getComputedStyle(document.querySelector('.overlay-picture video.player-mirror')).objectPosition==='50% 50%'`)
    await ui.evaluate('window.api.overlay.update({background:0.5}).then(()=>true)')
    await picturePage.wait(`getComputedStyle(document.querySelector('.overlay-picture')).backgroundColor==='rgba(0, 0, 0, 0.5)'`)
    await ui.evaluate('window.api.overlay.update({background:0}).then(()=>true)')
    overlay.forward([{ roomId: 201, events: [{ kind: 'danmaku', roomId: 201, id: 'e6-1', ts: Date.now(), uid: 7, uname: '观众', text: '置顶窗弹幕', guardLevel: 0, isAdmin: false }] }])
    await overlayPage.wait('[...document.querySelectorAll(".overlay-line")].some(line=>line.textContent.includes("置顶窗弹幕"))')
    const locked = await ui.evaluate('window.api.overlay.setLocked(true)')
    assert.equal(locked.locked, true); assert.equal(overlayWindow.isFocusable(), false, 'a locked overlay takes no focus')
    await ui.evaluate('window.api.overlay.setLocked(false).then(()=>true)')
    assert.equal(overlayWindow.isAlwaysOnTop(), true)
    if (process.platform === 'darwin') assert.equal(overlayWindow.isVisibleOnAllWorkspaces(), true)
    overlayWindow.setBounds({ ...overlayWindow.getBounds(), width: 520, height: 400 })
    await lib.until(() => { const b = lib.overlayPicture()?.getBounds(), c = overlayWindow.getContentBounds(); return Boolean(b) && b.width === c.width && b.height === c.height }, 'the picture follows the overlay\'s size')
    next = await lib.after(201, 'overlay controls', previous); lib.continuous(previous, next); previous = next
    pass('带画面置顶窗：音量控件作用于源播放器；画面位置预览、底色随设置生效；弹幕叠在画面上；锁定、置顶；窗口变大小时画面层跟随', { resized: lib.overlayPicture().getBounds(), overlayFramesPer300Ms: framesSeen })

    // The main window minimized for a while: the overlay's picture goes on, as the picture window's does (E4). Its page
    // is drawn by the main page, which option B never throttles, inside the overlay, which stays on screen.
    await picturePage.evaluate(`(()=>{const v=document.querySelector('video.player-mirror'),w=window.__overlayFrames={max:0,last:0,count:0};const f=now=>{if(w.last)w.max=Math.max(w.max,now-w.last);w.last=now;w.count++;v.requestVideoFrameCallback(f)};v.requestVideoFrameCallback(f);void 0})()`)
    win.minimize()
    await lib.until(() => win.isMinimized(), 'main window minimized')
    await lib.delay(10000)
    const minimizedFrames = await picturePage.evaluate('(()=>{const w=window.__overlayFrames;return {max:Math.round(w.max),count:w.count}})()')
    win.restore()
    await lib.until(() => !win.isMinimized(), 'main window restored')
    assert.ok(minimizedFrames.count >= 200 && minimizedFrames.max <= report.thresholds.E4.maxNoNewFrameMs, `the overlay's picture goes on while the main window is minimized: ${JSON.stringify(minimizedFrames)}`)
    next = await lib.after(201, 'main window back', previous); lib.continuous(previous, next); previous = next
    pass('主窗口最小化 10 秒：置顶窗画面持续出帧', { frames: minimizedFrames, limitMs: report.thresholds.E4.maxNoNewFrameMs })

    // macOS reports a window with nothing of it on screen (window-cover.ts): covered whole by another window, the page
    // is told as when minimized, and told again once the cover is gone. Each change of what the page is told is counted
    // from here on, for the check at the end of the run.
    const outOfSight = 'document.documentElement.classList.contains("window-hidden")'
    if (process.platform === 'darwin') {
      await ui.wait(`!${outOfSight}`)
      await ui.evaluate(`(()=>{const root=document.documentElement,seen=window.__outOfSight={changes:0,last:root.classList.contains('window-hidden')};new MutationObserver(()=>{const now=root.classList.contains('window-hidden');if(now!==seen.last){seen.last=now;seen.changes++}}).observe(root,{attributes:true,attributeFilter:['class']});void 0})()`)
      const { BrowserWindow } = require('electron')
      const area = win.getBounds()
      const cover = new BrowserWindow({ x: area.x - 10, y: area.y - 10, width: area.width + 20, height: area.height + 20, show: false, frame: false, focusable: false, hasShadow: false, backgroundColor: '#202020' })
      try {
        // Above the main window, which this fixture keeps above ordinary windows.
        cover.setAlwaysOnTop(true, 'screen-saver')
        cover.showInactive()
        const over = cover.getBounds()
        assert.ok(over.x <= area.x && over.y <= area.y && over.x + over.width >= area.x + area.width && over.y + over.height >= area.y + area.height, `the cover lies over the whole main window: ${JSON.stringify({ over, area })}`)
        await ui.wait(outOfSight)
        assert.equal(win.isVisible(), true, 'the covered window is still open: only the report from macOS says it is out of sight')
      } finally { cover.destroy() }
      await ui.wait(`!${outOfSight}`)
      assert.equal(await ui.evaluate('window.__outOfSight.changes'), 2)
      next = await lib.after(201, 'main window uncovered', previous); lib.continuous(previous, next); previous = next
      pass('macOS：主窗口被另一个窗口整个盖住时页面进入不可见状态，移开后恢复，播放不中断')
    }

    // Off and on again, 收回到这里 in the column, and the picture window taking the picture: one player throughout.
    await overlayPage.click('.overlay-video-toggle')
    await lib.owner(201, 'column')
    await lib.until(() => !lib.overlayPicture() && pictureContents.isDestroyed(), 'turned off: the picture page is closed')
    next = await lib.after(201, 'overlay off', previous); lib.continuous(previous, next); previous = next
    await lib.overlayVideo(201, true)
    await ui.button(`${lib.slot(201)} .player-placeholder`, '收回到这里')
    await lib.owner(201, 'column'); await lib.until(() => !lib.overlayPicture(), 'taken back: the picture page is closed')
    assert.equal(overlay.state().preferences.showVideo, false, '收回到这里 turns the overlay\'s picture off')
    // One picture per room. No surface offers the picture window for a room the overlay shows; asked anyway, the main
    // process turns the overlay's picture off first. The other way, the overlay takes the room from the picture window.
    await lib.overlayVideo(201, true)
    await ui.evaluate('window.api.popout.open(201).then(()=>true)')
    await lib.until(() => overlay.state().preferences.showVideo === false && !lib.overlayPicture(), 'asked for the picture window, the overlay gives the picture up')
    await ui.evaluate('window.api.popout.close().then(()=>true)')
    await lib.owner(201, 'column')
    await lib.popout(201)
    await ui.evaluate('window.api.overlay.update({showVideo:true}).then(()=>true)')
    await lib.until(() => !popoutChild() && !popout.state().open, 'the overlay takes the picture from the picture window')
    await lib.owner(201, 'overlay')
    await lib.until(async () => Boolean(lib.overlayPicture()) && (await lib.state(201)).mirrorState?.frames > 0, 'the overlay picture is back')
    next = await lib.after(201, 'overlay after picture window', previous); lib.continuous(previous, next); previous = next
    pass('带画面置顶窗：关掉和再打开画面、栏内「收回到这里」、与小窗互相接管，都是同一个源播放器和 lease，关掉时画面页随即关闭')

    // Closing the overlay closes its picture page; the saved choice and size are kept.
    const lastPicture = lib.overlayPicture().webContents
    await ui.evaluate('window.api.overlay.update({fontSize:20}).then(()=>true)')
    await ui.evaluate('window.api.overlay.close().then(()=>true)')
    await lib.until(() => !overlay.state().open && lastPicture.isDestroyed(), 'overlay and its picture page closed')
    await lib.owner(201, 'column')
    await lib.delay(700)
    const savedOverlay = JSON.parse(readFileSync(overlayFile, 'utf8')).preferences
    assert.equal(savedOverlay.showVideo, true, 'the saved picture choice survives'); assert.equal(savedOverlay.fontSize, 20)
    next = await lib.after(201, 'overlay closed', previous); lib.continuous(previous, next); previous = next
    pass('关闭带画面置顶窗：画面页一起关闭，画面回到栏，存盘偏好保留', { saved: savedOverlay })

    // ── The picture window ───────────────────────────────────────────────────────────────────────────
    await lib.popout(201)
    let child = popoutChild(), childPage = lib.child()
    const windowState = { alwaysOnTop: child.isAlwaysOnTop(), resizable: child.isResizable(), minimizable: child.isMinimizable(), maximizable: child.isMaximizable(), bounds: child.getBounds(), minimum: child.getMinimumSize(),
      focusable: child.isFocusable(), title: child.getTitle(), url: child.webContents.getURL(), sameProcess: child.webContents.getOSProcessId() === win.webContents.getOSProcessId() }
    assert.deepEqual([windowState.alwaysOnTop, windowState.resizable, windowState.minimizable, windowState.sameProcess], [true, true, false, true])
    if (process.platform === 'darwin') {
      // AppKit reports the zoom capability of a resizable, fullscreenable window even with a frameless title bar.
      assert.equal(child.isFullScreenable(), true)
      assert.equal(child.isVisibleOnAllWorkspaces(), true)
      windowState.maximizableCheck = 'Windows only: AppKit shares the zoom/fullscreen capability'
    } else assert.equal(windowState.maximizable, false)
    assert.deepEqual(windowState.minimum, [256, 144]); assert.ok(Math.abs(windowState.bounds.width / windowState.bounds.height - 16 / 9) < 0.05, '16:9 by default')
    const styled = await childPage.evaluate(`(()=>{const bar=document.querySelector('.popout-bar'),stage=document.querySelector('.live-player-stage'),mirror=document.querySelector('video.player-mirror'),s=getComputedStyle(bar)
      return {sheets:document.styleSheets.length,rules:[...document.styleSheets].reduce((n,sheet)=>{try{return n+sheet.cssRules.length}catch{return n}},0),barPosition:s.position,barDrag:s.getPropertyValue('-webkit-app-region')||s.webkitAppRegion,
        stage:{width:stage.clientWidth,height:stage.clientHeight},window:{width:innerWidth,height:innerHeight},mirror:{width:mirror.clientWidth,height:mirror.clientHeight,video:mirror.videoWidth+'x'+mirror.videoHeight},
        theme:document.documentElement.dataset.theme,rootClass:document.documentElement.className,protocol:location.href,base:document.baseURI}})()`)
    assert.ok(styled.rules > 100 && styled.barPosition === 'absolute', `the picture window has the app's styles: ${JSON.stringify(styled)}`)
    assert.ok(Math.abs(styled.stage.width - styled.window.width) <= 1 && styled.mirror.width > 0 && styled.mirror.video === '1280x720', `the mirror fills the window at the source's size: ${JSON.stringify(styled)}`)
    await lib.delay(600)
    const shot = await child.webContents.capturePage()
    writeFileSync(join(output, `picture-window${flag('file') ? '-file' : ''}.png`), shot.toPNG())
    const size = shot.getSize(), bitmap = shot.toBitmap(), at = (x, y) => { const i = (Math.floor(y) * size.width + Math.floor(x)) * 4; return bitmap[i] + bitmap[i + 1] + bitmap[i + 2] }
    assert.ok(at(size.width / 2, size.height * 0.75) > 60, 'the picture window shows the picture, not black')
    pass('小窗窗口属性、样式与画面', { window: windowState, page: styled, screenshot: `picture-window${flag('file') ? '-file' : ''}.png` })

    // Its controls work where they are: the menu and the volume panel open inside this window, and the tooltip is its own.
    await childPage.click('.popout-bar .playback-menu-trigger')
    const menu = await childPage.evaluate(`new Promise(resolve=>requestAnimationFrame(()=>{const p=document.querySelector('.playback-panel:popover-open')?.getBoundingClientRect();resolve(p&&{left:p.left,right:p.right,top:p.top,inside:p.left>=0&&p.right<=innerWidth&&p.top>=0})}))`)
    assert.ok(menu?.inside, `the playback menu opens inside the picture window: ${JSON.stringify(menu)}`)
    await childPage.evaluate('document.querySelector(".playback-panel:popover-open").hidePopover();void 0')
    await childPage.click('.player-volume-trigger')
    const volume = await childPage.evaluate(`new Promise(resolve=>requestAnimationFrame(()=>{const p=document.querySelector('.player-volume-panel:popover-open')?.getBoundingClientRect();resolve(p&&{inside:p.left>=0&&p.right<=innerWidth+1&&p.top>=0&&p.bottom<=innerHeight+1,left:p.left,top:p.top})}))`)
    assert.ok(volume?.inside, `the volume panel opens inside the picture window: ${JSON.stringify(volume)}`)
    await childPage.fill('.player-volume-panel:popover-open input', '0.42')
    await lib.until(async () => (await ui.evaluate('window.__playerProbe.room(201).video.volume')) === 0.42, 'the volume slider in the picture window sets the source\'s level')
    await childPage.evaluate('document.querySelector(".player-volume-panel:popover-open").hidePopover();void 0')
    await childPage.evaluate(`(()=>{const el=document.querySelector('.popout-close');el.dispatchEvent(new PointerEvent('pointerover',{bubbles:true,pointerType:'mouse',clientX:5,clientY:5}))})()`)
    await childPage.wait('document.querySelector(".app-tooltip:popover-open")?.textContent.includes("关闭小窗")')
    assert.equal(await ui.evaluate('Boolean(document.querySelector(".app-tooltip:popover-open"))'), false, 'the tooltip belongs to the picture window, not the main one')
    await childPage.evaluate(`document.querySelector('.popout-close').dispatchEvent(new PointerEvent('pointerout',{bubbles:true,pointerType:'mouse'}));void 0`)
    pass('小窗内控件在小窗自己的文档里工作（播放菜单、音量、提示）', { menu, volume })

    // Full screen is the picture window's own; Esc leaves it; window shortcuts typed here do nothing to the main window.
    child.focus()
    const mac = process.platform === 'darwin'
    const entered = mac ? once(child, 'enter-full-screen') : Promise.resolve()
    await child.webContents.executeJavaScript('document.querySelector("[aria-label=全屏]").click()', true)
    await childPage.wait('document.fullscreenElement?.classList.contains("live-player-stage")')
    await entered
    await lib.until(() => child.isFullScreen() && child.isFocused(), 'focused picture window in full screen')
    const full = { child: await childPage.evaluate('({mirror:document.fullscreenElement.querySelector("video.player-mirror")?.clientWidth,width:innerWidth,screen:screen.width})'), main: await ui.evaluate('Boolean(document.fullscreenElement)'), mainWindowFullScreen: win.isFullScreen() }
    assert.equal(full.main, false, 'the main page is not in full screen'); assert.equal(full.mainWindowFullScreen, false); assert.ok(full.child.mirror >= full.child.width - 1, 'the mirror fills the screen')
    await lib.until(() => views.state(201).fullscreen === true, 'the main process knows the picture is full screen')
    const left = mac ? once(child, 'leave-full-screen') : Promise.resolve()
    for (const type of ['keyDown', 'keyUp']) child.webContents.sendInputEvent({ type, keyCode: 'Escape' })
    await childPage.wait('!document.fullscreenElement'); await lib.until(() => !child.isFullScreen(), 'left full screen')
    await left
    const roomKeys = process.platform === 'darwin' ? ['alt', 'meta'] : ['alt']
    const reloadKeys = process.platform === 'darwin' ? ['meta'] : ['control']
    for (const [keyCode, modifiers] of [['F', roomKeys], ['W', roomKeys], ['R', reloadKeys]]) for (const type of ['keyDown', 'keyUp']) child.webContents.sendInputEvent({ type, keyCode, modifiers })
    await lib.delay(500)
    assert.equal(await ui.evaluate('Boolean(document.querySelector(".app.is-focus,.app.is-wall"))'), false, 'Alt+F / Alt+W in the picture window leave the main window alone')
    assert.equal(await childPage.evaluate('Boolean(document.querySelector("video.player-mirror"))'), true, 'Ctrl+R does not reload the picture window\'s document away')
    pass('小窗全屏用小窗自己的文档，Esc 退出；聚焦、监控室和重新加载快捷键不影响主窗口和小窗内容', full)

    // Position and size are remembered (the service's part; dragging by hand is in the manual list).
    child.setBounds({ x: 180, y: 160, width: 640, height: 360 }); child.emit('moved'); child.emit('resized')
    await lib.delay(700)
    await lib.closePopout(201)
    // At a scale factor other than 100% the system may round what was asked for; what counts is that the window
    // comes back exactly where it was left.
    const moved = child.isDestroyed() ? undefined : child.getBounds(), saved = JSON.parse(readFileSync(join(dir, 'player-popout.json'), 'utf8')).bounds
    const near = (a, b) => ['x', 'y', 'width', 'height'].every(key => Math.abs(a[key] - b[key]) <= 2)
    assert.ok(near(saved, { x: 180, y: 160, width: 640, height: 360 }), `the new place is saved: ${JSON.stringify({ saved, moved })}`)
    await lib.popout(201); child = popoutChild()
    assert.deepEqual(child.getBounds(), saved, `the picture window reopens where it was: ${JSON.stringify({ saved, reopened: child.getBounds() })}`)
    pass('小窗记住位置和大小', { saved, reopened: child.getBounds() })

    // 收回到这里 in the column gives the picture back.
    await ui.button(`${lib.slot(201)} .player-placeholder`, '收回到这里')
    await lib.until(() => !popoutChild() && !popout.state().open, 'picture window closed from the column'); await lib.owner(201, 'column')
    pass('栏内「收回到这里」关闭小窗并把画面交还原房间')

    // Reloading the main window with the overlay's picture: its page goes with the old page, the overlay itself stays,
    // and the reloaded page gives it a picture again.
    await lib.openOverlay(201)
    await lib.owner(201, 'overlay')
    await lib.until(() => Boolean(lib.overlayPicture()), 'the overlay opens with its picture')
    const shownPage = page(context.overlayWindow().webContents)
    await shownPage.wait('document.querySelector(".overlay .player-surface.is-remote")')
    const oldPicture = lib.overlayPicture(), oldContents = oldPicture.webContents
    const reloaded = new Promise(resolve => win.webContents.once('did-finish-load', resolve))
    win.webContents.reload()
    await lib.until(() => oldContents.isDestroyed() && leases.length === 0, 'reload: the overlay\'s picture page and the leases are taken back', 5000)
    assert.equal(overlay.state().open, true, 'the overlay itself stays open')
    // Meanwhile it keeps the round's mode, messages only: no native picture of its own, no stream of its own.
    assert.equal(overlay.state().pagePicture, true, 'the overlay keeps the round\'s mode while the page is away')
    assert.equal(await shownPage.evaluate('Boolean(document.querySelector(".overlay .player-surface.is-remote"))'), true, 'the overlay still draws its controls only')
    assert.equal(views.contentsView(201), undefined, 'no native picture for the overlay meanwhile')
    await reloaded
    await lib.until(() => domHost.host === win.webContents, 'the reloaded page hosts its pictures again')
    await ui.wait('document.querySelector(".account-name") && window.__playerProbe')
    await ui.evaluate('document.querySelector(".tour-skip")?.click();void 0')
    await lib.until(() => Boolean(lib.overlayPicture()) && lib.overlayPicture() !== oldPicture, 'the reloaded page gives the overlay its picture again', 15000)
    await lib.owner(201, 'overlay')
    await lib.until(async () => (await lib.state(201))?.mirrorState?.frames > 0, 'the new overlay picture shows frames', 15000)
    pass('主窗口重载：置顶窗的画面页和旧 lease 随旧页面清理，置顶窗本身保留，新页面重新给它画面')
    await ui.evaluate('window.api.overlay.close().then(()=>true)')
    await lib.until(() => !overlay.state().open && !lib.overlayPicture(), 'overlay closed')
    // The reloaded page does not reopen the column's own player (恢复播放器 is off by default); open it for what follows.
    if (!await ui.evaluate(`Boolean(document.querySelector('${lib.slot(201)} .player-surface'))`)) await ui.click(`${lib.slot(201)} .player-toggle`)
    await lib.playing(201); await lib.owner(201, 'column')

    // Reloading the main window (Ctrl+R) takes the picture window, the sessions and the leases with it; the reloaded
    // page opens the picture window again on the same room, as the native one, which never went, keeps showing it.
    await lib.popout(201); child = popoutChild()
    const loaded = new Promise(resolve => win.webContents.once('did-finish-load', resolve))
    win.webContents.reload()
    await lib.until(() => child.isDestroyed() && leases.length === 0, 'reload: the picture window and the leases are taken back', 5000)
    await loaded
    await lib.until(() => domHost.host === win.webContents, 'the reloaded page hosts its pictures again')
    await ui.wait('document.querySelector(".account-name") && window.__playerProbe')
    await lib.until(() => Boolean(popoutChild()) && popoutChild() !== child && popout.state().open && popout.state().roomId === 201, 'the reloaded page opens the picture window again', 15000)
    await lib.owner(201, 'popout')
    await lib.until(async () => (await lib.state(201))?.mirrorState?.frames > 0, 'the picture window shows the room again', 15000)
    pass('主窗口重载：旧小窗、窗口状态和旧 lease 清理，页面重新声明模式，小窗在同一房间自己回来')

    // Back to the native mode the way a user does it: 设置 → 直播画面 → 使用旧版画面, 保存, then Ctrl+R. The overlay's
    // saved picture choice is in force again, and the picture window that was open comes back as a native one.
    const pictureMode = await switchPictureMode(true)
    const again = new Promise(resolve => win.webContents.once('did-finish-load', resolve))
    win.webContents.reload(); await again
    await ui.wait('document.querySelector(".account-name")')
    await lib.until(() => domHost.host === undefined, 'native mode declared')
    await lib.until(() => popout.state().open && popout.state().roomId === 201, 'native mode: the picture window comes back as a native window', 15000)
    assert.equal(popoutChild(), undefined, 'the native picture window is the main process\'s own window, not one the page opened')
    const nativeOverlay = overlay.state()
    assert.equal(nativeOverlay.pagePicture, undefined); assert.equal(nativeOverlay.preferences.showVideo, true, 'back in the native mode the saved picture choice applies')
    // The way back still works: the overlay shows the room's native view under its messages, as before option B.
    await lib.openOverlay(201)
    await lib.until(() => {
      const native = views.contentsView(201), shown = context.overlayWindow()
      if (!native || !shown || shown.isDestroyed()) return false
      const at = shown.contentView.children.indexOf(native)
      return at >= 0 && at < shown.contentView.children.length - 1
    }, 'native mode: the overlay holds the room\'s native view under its messages', 15000)
    await lib.until(() => views.uiState(201)?.phase === 'playing', 'native mode: the overlay\'s picture plays', 15000)
    await ui.evaluate('window.api.overlay.close().then(()=>true)')
    await lib.until(() => !overlay.state().open, 'overlay closed')
    assert.equal(popout.state().open, false, 'the overlay took the picture from the native picture window')
    pass('切回 A（设置里的「使用旧版画面」）：小窗以原生窗口回来；置顶窗的 showVideo 偏好照常生效，画面重新是原生视图', { showVideo: nativeOverlay.preferences.showVideo, setting: pictureMode })

    // Unticked again, the switch is gone and the page runs option B, the default. Closing the main window then leaves
    // no picture window behind (checked last: it ends the run).
    await switchPictureMode(false)
    const third = new Promise(resolve => win.webContents.once('did-finish-load', resolve))
    win.webContents.reload(); await third
    await lib.until(() => domHost.host === win.webContents, 'option B again, by default')
    await ui.wait(`document.querySelector('${lib.slot(201)} .player-toggle') && window.__playerProbe`)
    if (!await ui.evaluate(`Boolean(document.querySelector('${lib.slot(201)} .player-surface'))`)) await ui.click(`${lib.slot(201)} .player-toggle`)
    await lib.playing(201); await lib.popout(201); child = popoutChild()
    if (process.platform === 'darwin') {
      // Entering and leaving full screen moves the window to a Space of its own and back. It is in sight throughout,
      // and the page must not be told otherwise: that would stop 超分 and 补帧 at every change.
      await ui.wait(`!${outOfSight}`)
      await ui.evaluate(`(()=>{const root=document.documentElement,seen=window.__outOfSight={changes:0,last:root.classList.contains('window-hidden')};new MutationObserver(()=>{const now=root.classList.contains('window-hidden');if(now!==seen.last){seen.last=now;seen.changes++}}).observe(root,{attributes:true,attributeFilter:['class']});void 0})()`)
      win.setAlwaysOnTop(false)
      const enteredFull = once(win, 'enter-full-screen', { signal: AbortSignal.timeout(10000) })
      win.setFullScreen(true); await enteredFull
      await lib.delay(1000)
      const leftFull = once(win, 'leave-full-screen', { signal: AbortSignal.timeout(10000) })
      win.setFullScreen(false); await leftFull
      await lib.delay(1000)
      const told = await ui.evaluate('({changes:window.__outOfSight.changes,now:document.documentElement.classList.contains("window-hidden")})')
      assert.deepEqual(told, { changes: 0, now: false }, 'full screen and back never reads as out of sight')
      pass('macOS：主窗口进出全屏期间页面始终是可见状态')
    }
    win.destroy()
    await lib.until(() => child.isDestroyed() && leases.length === 0 && domHost.host === undefined, 'closing the main window takes the picture window and leases with it', 5000)
    pass('主窗口关闭后子窗和 lease 清理')
    report.verdict = 'automatic part passed; manual items pending'
  } })
}

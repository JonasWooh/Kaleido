// Shared steps of the video-in-DOM experiments. Every step goes through the page's own controls.
const assert = require('node:assert/strict')
const { setTimeout: delay } = require('node:timers/promises')
const { until, page } = require('../../support/ui.cjs')

const slot = roomId => `.room-slot[data-room-id="${roomId}"]`
const RELOAD_EVENTS = ['emptied', 'loadstart', 'abort', 'error']

module.exports = context => {
  const { ui, views, roomConnections, proxyRequests, sourceReads, leases, popoutChild } = context
  // The overlay window may be replaced (closed and opened again); always ask the harness for the current one.
  const state = roomId => ui.evaluate(`window.__playerProbe.state(${roomId})`)
  const lib = {
    slot, delay, until, assert, state,
    /** The harness turns view transitions off for the native scenario; the experiments use the app as it ships. */
    realTransitions: () => ui.evaluate('delete document.startViewTransition;typeof document.startViewTransition'),
    async join(roomId, play = false) {
      await ui.fill('.join-form input', String(roomId)); await ui.evaluate('document.querySelector(".join-form").requestSubmit()')
      await ui.wait(`document.querySelector('${slot(roomId)} .player-toggle')`)
      if (play) { await ui.click(`${slot(roomId)} .player-toggle`); await lib.playing(roomId) }
    },
    playing: (roomId, timeout = 15000) => until(async () => views.uiState(roomId)?.phase === 'playing' &&
      await ui.evaluate(`(()=>{const v=window.__playerProbe.room(${roomId})?.video;return Boolean(v&&v.videoWidth>0&&v.currentTime>0)})()`), `room ${roomId} playing`, timeout).catch(async error => {
      const ui_ = views.uiState(roomId)
      throw new Error(`${error.message} ${JSON.stringify({ phase: ui_?.phase, message: ui_?.message, session: views.state(roomId), drawing: await lib.drawingRate() })}`)
    }),
    /** Animation frames the main page got in 300 ms: about 108 on this 360 Hz screen, none while its window is not drawn. */
    drawingRate: () => ui.evaluate('new Promise(resolve=>{let n=0;const start=performance.now();const tick=()=>{n++;if(performance.now()-start<300)requestAnimationFrame(tick);else resolve(n)};requestAnimationFrame(tick);setTimeout(()=>resolve(n),600)})').catch(() => -1),
    remember: roomId => ui.evaluate(`(window.__sources??={})[${roomId}]=window.__playerProbe.room(${roomId}).video;void 0`),
    /** Everything that identifies the room's one player and its one connection. */
    async snapshot(roomId, label) {
      const probe = await ui.evaluate(`(()=>{const p=window.__playerProbe,r=p.state(${roomId});return r&&{...r,sameElement:p.room(${roomId}).video===window.__sources?.[${roomId}]}})()`)
      return { label, at: Math.round(performance.now()), ...probe, lease: leases.find(lease => lease.roomId === roomId)?.owner,
        upstreamRequests: roomConnections.get(roomId) ?? 0, proxyRequests: proxyRequests.get(roomId) ?? 0, sourceLookups: sourceReads.get(roomId) ?? 0 }
    },
    /** The same source element, player instance, attempt and lease; no reload event; no new request; frames went on. */
    continuous(before, after, { frames = true, pauseAllowed = false } = {}) {
      const where = `${before.label} → ${after.label}`
      assert.equal(after.sameElement, true, `${where}: same source element`)
      assert.equal(after.connected, true, `${where}: source element stays in the document`)
      assert.equal(after.instance, before.instance, `${where}: same player instance`)
      assert.equal(after.attempts, before.attempts, `${where}: no new connection attempt`)
      assert.equal(after.lease, before.lease, `${where}: same lease`)
      for (const key of ['upstreamRequests', 'proxyRequests', 'sourceLookups']) assert.equal(after[key], before[key], `${where}: ${key} unchanged`)
      for (const event of RELOAD_EVENTS) assert.equal(after.events[event], before.events[event], `${where}: no ${event} event`)
      if (!pauseAllowed) assert.equal(after.events.pause, before.events.pause, `${where}: no pause event`)
      if (frames) assert.ok(after.totalVideoFrames > before.totalVideoFrames, `${where}: frames advanced (${before.totalVideoFrames} → ${after.totalVideoFrames})`)
    },
    /** After a step, give the picture time to show new frames, then read. */
    async after(roomId, label, previous) {
      if (previous) await until(async () => (await state(roomId))?.totalVideoFrames > previous.totalVideoFrames, `${label}: new frames`, 4000).catch(() => {})
      const snapshot = await lib.snapshot(roomId, label)
      // A window that is not being drawn (the screen off or locked, say) presents no frames at all. That is the
      // machine's state, not the player's: the run is void, and says so.
      if (previous && !(snapshot.totalVideoFrames > previous.totalVideoFrames)) {
        const drawing = await lib.drawingRate()
        if (drawing < 20) throw new Error(`${label}: 实验窗口没有在绘制（300 ms 内 ${drawing} 次动画帧；屏幕熄灭、锁定或窗口被挡住），本轮作废，请在无人使用电脑时重跑`)
      }
      return snapshot
    },
    async owner(roomId, variant) {
      try { await until(async () => { const room = await state(roomId); return room?.owner?.variant === variant && views.state(roomId).variant === variant }, `room ${roomId} shown by ${variant}`) }
      catch (error) {
        const room = await state(roomId)
        throw new Error(`${error.message}; page: ${JSON.stringify({ owner: room?.owner, surfaces: room?.surfaces, parked: room?.parked, phase: room?.phase })}; main: ${JSON.stringify(views.state(roomId))}; classes: ${await ui.evaluate('document.querySelector(".app").className')}`)
      }
    },
    key: (code, key, modifiers = {}) => ui.evaluate(`(()=>{const event=new KeyboardEvent('keydown',{key:${JSON.stringify(key)},code:${JSON.stringify(code)},bubbles:true,cancelable:true,...${JSON.stringify(modifiers)}});window.dispatchEvent(event);return event.defaultPrevented})()`),
    async focus(roomId) { await ui.click(`${slot(roomId)} .focus-toggle`); await ui.wait('document.querySelector(".app.is-focus")'); await lib.owner(roomId, 'focus') },
    async unfocus(roomId) { await ui.click('.focus-exit'); await ui.wait('!document.querySelector(".app.is-focus")'); await lib.owner(roomId, 'column') },
    async wall(roomId) { assert.equal(await lib.key('KeyW', 'w', { altKey: true, metaKey: process.platform === 'darwin' }), true, 'Alt+W handled'); await ui.wait('document.querySelector(".app.is-wall")'); if (roomId) await lib.owner(roomId, 'wall') },
    async leaveWall(roomId) { await lib.key('KeyW', 'w', { altKey: true, metaKey: process.platform === 'darwin' }); await ui.wait('!document.querySelector(".app.is-wall")'); if (roomId) await lib.owner(roomId, 'column') },
    child: () => { const child = popoutChild(); return child && !child.isDestroyed() ? page(child.webContents) : undefined },
    async popout(roomId) {
      await ui.click(`${slot(roomId)} [aria-label="小窗播放"]`)
      await until(() => Boolean(popoutChild()) && context.popout.state().open, 'picture window opened')
      await lib.owner(roomId, 'popout')
      await until(async () => { const room = await state(roomId); return room.parked && room.mirrorState?.live && room.mirrorState.frames > 0 }, 'mirror shows frames')
    },
    async closePopout(roomId) {
      const child = lib.child()
      await child.wait('document.querySelector(".popout-close") && !document.querySelector(".popout-close").disabled')
      // From a timer: the click closes the very window that would answer this call.
      await child.evaluate('setTimeout(()=>document.querySelector(".popout-close").click(),0);true')
      await until(() => !popoutChild() && !context.popout.state().open, 'picture window closed')
      if (roomId) await lib.owner(roomId, 'column')
    },
    /** The overlay's picture page (option B): the view under the overlay's messages, while there is one. */
    overlayPicture() {
      const win = context.overlayWindow?.()
      if (!win || win.isDestroyed()) return undefined
      return win.contentView.children.find(view => view.webContents && view.webContents !== win.webContents && !view.webContents.isDestroyed())
    },
    async openOverlay(roomId) {
      await ui.evaluate(`window.api.overlay.open(${roomId}).then(()=>true)`)
      await until(() => Boolean(context.overlayWindow?.()) && context.overlay.state().open, 'overlay opened')
    },
    /** Turns the overlay's picture on or off from the main window, as its menu does, and waits until it is there or gone. */
    async overlayVideo(roomId, on = true, back = 'column') {
      await ui.evaluate(`window.api.overlay.update({showVideo:${on}}).then(()=>true)`)
      await lib.owner(roomId, on ? 'overlay' : back)
      if (on) await until(async () => { const room = await state(roomId); return Boolean(lib.overlayPicture()) && room.parked && room.mirrorState?.live && room.mirrorState.frames > 0 }, 'the overlay picture shows frames')
      else await until(() => !lib.overlayPicture(), 'the overlay picture page is closed')
    },
    /** Longest time between two new frames of the room's source, sampled in the page from now on. */
    watchFrames: roomId => ui.evaluate(`(()=>{const video=window.__playerProbe.room(${roomId}).video;let last=video.getVideoPlaybackQuality().totalVideoFrames,at=performance.now();
      const watch=window.__frameWatch={max:0,gaps:[],frames:0,started:at,timer:setInterval(()=>{const now=performance.now(),frames=video.getVideoPlaybackQuality().totalVideoFrames;
        if(frames!==last){const gap=now-at;if(gap>watch.max)watch.max=gap;if(gap>120)watch.gaps.push({at:Math.round(now-watch.started),gap:Math.round(gap)});watch.frames+=frames-last;last=frames;at=now}},10)};void 0})()`),
    frameWatch: () => ui.evaluate('(()=>{const w=window.__frameWatch;clearInterval(w.timer);return {maxGapMs:Math.round(w.max),gapsOver120Ms:w.gaps,frames:w.frames,seconds:+((performance.now()-w.started)/1000).toFixed(1)}})()'),
  }
  return lib
}

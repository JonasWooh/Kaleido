// E9 渲染进程崩溃: the main page hosts every picture, so a crash of it stops them all. What must hold: its picture
// window, its sessions, leases and streams are taken back at once, and a reload brings back a usable page in time,
// starting players again only when 恢复播放器 is on. Local stream, isolated profile.
//
// The way back for the user is the dialog app-lifecycle.ts shows on `render-process-gone` (重新加载界面), which this
// harness does not include; the script performs the same reload itself. The dialog needs a look by hand.
const assert = require('node:assert/strict')

module.exports = async ({ harness, report, save, option }) => {
  const limits = report.thresholds.E9
  report.recoveryEntry = '主进程在 render-process-gone 时弹出原生对话框「界面意外退出 → 重新加载界面 / 退出应用」（src/main/app-lifecycle.ts）；本脚本直接执行同一个 reload。'
  report.runs = []
  // One setting per process (the runner starts both): each needs a profile that has never seen the app.
  for (const restore of [option('restore', 'on') === 'on']) {
    await harness({ inDom: true, fixture: { width: 1280, height: 720, bitrate: 2500000 }, research: async context => {
      const lib = require('./lib.cjs')(context), { ui, win, views, playback, proxy, popout, popoutChild, leases, upstreamActive, roomConnections, domHost } = context
      const run = { restorePlayers: restore }
      report.runs.push(run)
      // The setting is read when the page starts; it only matters after the reload below.
      await ui.evaluate(`(()=>{const key='displayPreferences.v2',value=JSON.parse(localStorage.getItem(key)??'{}');value.restorePlayers=${restore};localStorage.setItem(key,JSON.stringify(value));return localStorage.getItem('player.open.v1')})()`)
      await lib.join(202, true)
      await lib.popout(201)
      const child = popoutChild()
      // The other room in the overlay with its picture: the crash must take that page back too.
      await lib.openOverlay(202)
      await lib.overlayVideo(202, true)
      // The contents are kept apart: a view gives none once they are destroyed.
      const overlayPicture = lib.overlayPicture()?.webContents
      run.before = { leases: leases.length, streams: proxy.streams, upstreamActive: upstreamActive(), sessions: views.playbackState().rooms.length, pictureWindow: !child.isDestroyed(), host: domHost.host === win.webContents,
        overlayPicture: Boolean(overlayPicture), upstreamRequests201: roomConnections.get(201) }
      assert.deepEqual([run.before.leases, run.before.sessions, run.before.pictureWindow, run.before.overlayPicture, run.before.host], [2, 2, true, true, true])

      const gone = new Promise(resolve => win.webContents.once('render-process-gone', (_event, details) => resolve(details)))
      const crashedAt = performance.now()
      win.webContents.forcefullyCrashRenderer()
      run.crash = { reason: (await gone).reason }
      await lib.until(() => child.isDestroyed() && !popout.state().open && overlayPicture.isDestroyed() && !lib.overlayPicture() && leases.length === 0 && views.playbackState().rooms.length === 0 && domHost.host === undefined,
        'the crashed page\'s windows, sessions and leases are taken back', 5000)
      await lib.until(() => proxy.streams === 0 && upstreamActive() === 0, 'its streams and upstream connections end', 5000)
      run.cleanup = { ms: Math.round(performance.now() - crashedAt), pictureWindowDestroyed: child.isDestroyed(), popoutOpen: popout.state().open, overlayPictureClosed: overlayPicture.isDestroyed(),
        overlayOpen: context.overlay.state().open, leases: leases.length, sessions: views.playbackState().rooms.length, proxyStreams: proxy.streams, upstreamActive: upstreamActive(), host: domHost.host === undefined ? 'none' : 'still set' }
      assert.equal(run.cleanup.overlayOpen, true, 'the overlay itself stays open, showing messages')
      // Nothing may start by itself while the page is down.
      await lib.delay(1500)
      assert.equal(upstreamActive(), 0); assert.equal(roomConnections.get(201), run.before.upstreamRequests201, 'no reconnect while the page is gone')

      // Recovery: the reload the dialog offers.
      const reloadAt = performance.now()
      win.webContents.reload()
      await lib.until(() => ui.evaluate('Boolean(document.querySelector(".account-name") && window.__playerProbe)').catch(() => false), 'the page is back', 20000)
      run.uiUsableMs = Math.round(performance.now() - reloadAt)
      assert.equal(domHost.host, win.webContents, 'the reloaded page hosts its pictures again')
      // The page brings its columns back by itself; whether their pictures start again follows the setting.
      await ui.evaluate('document.querySelector(".tour-skip")?.click();void 0')
      await ui.wait(`document.querySelector('${lib.slot(201)}') && document.querySelector('${lib.slot(202)}')`)
      run.columnsBackMs = Math.round(performance.now() - reloadAt)
      // The overlay outlived the page and still shows room 202's picture: it gets it back either way, as in the native
      // mode, where the overlay's picture never stops when the main page goes.
      await lib.until(async () => Boolean(lib.overlayPicture()) && (await lib.state(202))?.mirrorState?.frames > 0, 'the overlay, still open, gets its picture back', 15000)
      run.overlayPictureBackMs = Math.round(performance.now() - reloadAt)
      // The picture window that was open comes back on its room either way, as the native one never closed.
      await lib.until(async () => Boolean(popoutChild()) && popout.state().open && popout.state().roomId === 201 && (await lib.state(201))?.mirrorState?.frames > 0, 'the picture window comes back', 15000)
      run.pictureWindowBackMs = Math.round(performance.now() - reloadAt)
      if (restore) {
        await lib.playing(201, 15000)
        run.restoredFirstFrameMs = Math.round(performance.now() - reloadAt)
        await lib.playing(202, 15000)
        run.restored = { sessions: views.playbackState().rooms.map(room => room.roomId).sort(), leases: leases.length, upstreamActive: upstreamActive() }
        assert.deepEqual(run.restored.sessions, [201, 202], 'exactly the rooms whose pictures were open are restored')
        assert.equal(run.restored.leases, 2); assert.equal(run.restored.upstreamActive, 2)
      } else {
        await lib.delay(3000)
        run.restored = { sessions: views.playbackState().rooms.map(room => room.roomId).sort(), leases: leases.length, upstreamActive: upstreamActive(), playerOpen: await ui.evaluate(`Boolean(document.querySelector('${lib.slot(201)} .player-surface'))`) }
        assert.deepEqual(run.restored.sessions, [201, 202], 'with 恢复播放器 off no column starts by itself; the open overlay and picture window have their pictures back')
        assert.equal(run.restored.upstreamActive, 2); assert.equal(run.restored.playerOpen, false)
      }
      run.checks = { uiUsable: run.uiUsableMs <= limits.uiUsableMs, ...(restore ? { restoredFirstFrame: run.restoredFirstFrameMs <= limits.restoredFirstFrameMs } : {}) }
      // The picture window works as before after recovery: its own button gives the picture back (to the column, if its
      // player is open), and it opens again from the column.
      await lib.closePopout(restore ? 201 : undefined)
      if (restore) { await lib.popout(201); await lib.closePopout(201) }
      run.pictureWindowAfterRecovery = true
      save()
      console.log(`E9 restorePlayers=${restore}`, JSON.stringify({ cleanupMs: run.cleanup.ms, uiUsableMs: run.uiUsableMs, restoredFirstFrameMs: run.restoredFirstFrameMs, pictureWindowBackMs: run.pictureWindowBackMs }))
    } })
  }
  report.criteria = { uiUsableMs: `≤ ${limits.uiUsableMs}`, restoredFirstFrameMs: `≤ ${limits.restoredFirstFrameMs}` }
  report.verdict = report.runs.every(run => Object.values(run.checks).every(Boolean)) ? 'pass' : 'fail'
  assert.equal(report.verdict, 'pass', JSON.stringify(report.runs.map(run => run.checks)))
}

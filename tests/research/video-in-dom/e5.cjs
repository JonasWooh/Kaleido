// E5 流程覆盖: what a player does besides playing, with pictures in the page. Every source change is run twice, with
// the room shown in its column and with it in the picture window, where the mirror has to come back on its own.
// `--file` runs the same against an optimized build opened from file://, as the packaged app loads it.
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { join } = require('node:path')
const { generateMp4 } = require('../../flv-fixture.cjs')

async function compareDanmaku({ ui, broadcast, message }) {
  const samples = []
  let sequence = 0
  for (const enabled of [false, true, true, false, false, true]) {
    await ui.click('[aria-label="更多播放选项"]')
    const toggle = '.picture-danmaku-settings input[type=checkbox]'
    if (await ui.evaluate(`document.querySelector('${toggle}').checked`) !== enabled) await ui.click(toggle)
    await ui.evaluate('document.querySelector(".player-more-panel").hidePopover()')
    await ui.wait(`Boolean(document.querySelector('.picture-danmaku')) === ${enabled}`)
    const send = () => broadcast('room:events', [{ roomId: 201, events: Array.from({ length: 6 }, () => {
      const event = message(201), id = ++sequence
      return { ...event, id: `bench-${id}`, text: `画面压力样本 ${id}` }
    }) }])
    const timer = setInterval(send, 200)
    try {
      const times = await ui.evaluate(`new Promise(resolve => requestAnimationFrame(start => {
        const times = []; let last = start
        const frame = now => {
          if (last >= start + 1000) times.push(now - last)
          last = now
          if (now >= start + 5000) resolve(times); else requestAnimationFrame(frame)
        }
        requestAnimationFrame(frame)
      }))`)
      assert.ok(times.length > 0, 'the benchmark measured rendered frames')
      const sorted = times.sort((a, b) => a - b)
      samples.push({ enabled, frames: times.length, p95Ms: sorted[Math.ceil(times.length * .95) - 1], slowFrames: times.filter(ms => ms > 33.4).length })
    } finally { clearInterval(timer) }
  }
  return { offeredPerSecond: 30, secondsPerSample: 4, samples }
}

module.exports = async ({ harness, report, save, built, flag }) => {
  let port
  const items = new Map(), roundRequests = []
  const QUALITIES = [{ qn: 10000, name: '原画' }, { qn: 400, name: '蓝光' }]
  // Live rooms are FLV; a room in round-play (liveStatus 2) is a finite MP4 the proxy serves with ranges.
  const status = new Map([[204, 0], [205, 2]]), roundStart = new Map()
  // Told apart by its type, as the site's reply is (the proxy is bundled on its own, so its own copy of the class).
  const { StreamOfflineError } = require(join(built, 'main/stream-proxy.js'))
  const source = (roomId, qn) => {
    const liveStatus = status.get(roomId) ?? 1
    if (liveStatus === 0) throw new StreamOfflineError()
    if (liveStatus === 2) {
      const id = items.get(roomId) ?? 1
      return { roomId, qn: 64, liveStatus: 2, format: 'mp4', qualities: [], round: { id, position: roundStart.get(roomId) ?? 0.1, syncedAt: Date.now(), duration: 12 }, urls: [`http://127.0.0.1:${port}/round/${roomId}?item=${id}`] }
    }
    return { roomId, qn: QUALITIES.some(q => q.qn === qn) ? qn : 10000, liveStatus: 1, qualities: QUALITIES, urls: [`http://127.0.0.1:${port}/live/${roomId}?qn=${qn}`] }
  }
  await harness({ inDom: true, autoplay: false, liveStatuses: Object.fromEntries(status), fixture: { width: 640, height: 360, bitrate: 1000000 },
    sourceFactory: (roomId, qn) => source(roomId, qn),
    upstreamHook: req => { if (req.url.startsWith('/round/')) roundRequests.push({ url: req.url, range: req.headers.range ?? null }); return false },
    research: async context => {
      port = context.port
      context.setMp4(generateMp4(context.encoded, require(join(built, 'mp4-generator.cjs')).default))
      const lib = require('./lib.cjs')(context), { ui, views, rooms, proxy, broadcast, popoutChild, faults, upstreamActive } = context
      const cases = report.cases = []
      const pass = (name, detail = {}) => { cases.push({ name, ok: true, ...detail }); save(); console.log(`E5 ok: ${name}`) }
      const setStatus = (roomId, liveStatus) => { status.set(roomId, liveStatus); rooms.get(roomId).liveStatus = liveStatus; proxy.stop(roomId); views.observe(roomId); broadcast('room:status', { roomId, state: 'connected', liveStatus }) }
      report.viewTransitions = await lib.realTransitions()
      // In the page: from the next `emptied` of the room's source to its first new frame, and to the mirror's first new frame after that.
      await ui.evaluate(`window.__traceSwitch=(roomId,mirrored)=>new Promise(resolve=>{
        const room=window.__playerProbe.room(roomId),video=room.video,started=performance.now(),result={mirrored}
        let emptied=false,settled=false
        const finish=()=>{if(settled)return;settled=true;clearTimeout(timer);video.removeEventListener('emptied',onEmptied);video.removeEventListener('loadeddata',onData);resolve(result)}
        const onEmptied=()=>{emptied=true;result.emptiedMs??=Math.round(performance.now()-started)}
        const onData=()=>{
          if(!emptied||result.sourceFrameMs!==undefined)return
          result.sourceFrameMs=Math.round(performance.now()-started);result.sourceWidth=video.videoWidth
          const mirror=window.__playerProbe.room(roomId).mirror
          if(!mirrored||!mirror||!video.videoWidth){finish();return}
          mirror.requestVideoFrameCallback(()=>{result.mirrorFrameMs=Math.round(performance.now()-started);result.mirrorAfterSourceMs=result.mirrorFrameMs-result.sourceFrameMs;finish()})
        }
        const timer=setTimeout(finish,20000)
        video.addEventListener('emptied',onEmptied);video.addEventListener('loadeddata',onData)
      });void 0`)
      /** Runs `operate`, which changes the room's source, and checks the picture (and its mirror) comes back. */
      const sourceChange = async (name, roomId, where, operate, { picture = true } = {}) => {
        const before = await lib.snapshot(roomId, 'before')
        await ui.evaluate(`window.__switch=window.__traceSwitch(${roomId},${where === 'popout'});void 0`)
        await operate()
        const trace = await ui.evaluate('window.__switch')
        assert.ok(trace.emptiedMs !== undefined, `${name} (${where}): the source was replaced`)
        assert.ok(trace.sourceFrameMs !== undefined, `${name} (${where}): the source has data again: ${JSON.stringify(trace)}`)
        if (picture && where === 'popout') {
          assert.ok(trace.mirrorFrameMs !== undefined, `${name} (popout): the mirror shows a new frame: ${JSON.stringify(trace)}`)
          assert.ok(trace.mirrorAfterSourceMs <= 1000, `${name} (popout): mirror within 1 s of the source's first new frame, took ${trace.mirrorAfterSourceMs} ms`)
        }
        if (picture) await lib.playing(roomId)
        else await lib.until(() => views.uiState(roomId)?.phase === 'playing', `room ${roomId} playing without a picture`)
        const after = await lib.snapshot(roomId, 'after')
        assert.equal(after.sameElement, true, `${name} (${where}): same source element`)
        assert.equal(after.instance, before.instance, `${name} (${where}): same player instance`)
        if (where === 'popout') { assert.equal(after.mirrorState.error, undefined, `${name}: mirror capture error ${after.mirrorState.error}`); assert.equal(after.parked, true) }
        pass(`${name} · ${where}`, { operationToSourceFrameMs: trace.sourceFrameMs, mirrorAfterSourceMs: trace.mirrorAfterSourceMs, captures: after.mirrorState?.captures })
      }
      // A source that has just (re)started holds and releases its picture once while its start-up buffer fills. Checks
      // that nothing happened to the player wait until that is over.
      const settled = async roomId => { await lib.until(() => views.uiState(roomId)?.starting === false && views.uiState(roomId)?.buffer !== undefined, `room ${roomId} past its start-up buffer`); await lib.delay(1500) }
      const chrome = (roomId, where) => where === 'popout' ? { page: lib.child(), scope: '' } : { page: ui, scope: `${lib.slot(roomId)} ` }
      const audioOnly = async (roomId, where) => { const { page, scope } = chrome(roomId, where); await page.click(`${scope}[aria-label="更多播放选项"]`); await page.click(`${scope}[aria-label="仅听声音"]`) }

      // ── Live FLV room 201 ────────────────────────────────────────────────────────────────────────────
      await ui.click(`${lib.slot(201)} .player-toggle`); await lib.playing(201)
      await lib.remember(201)
      for (const where of ['column', 'popout']) {
        if (where === 'popout') await lib.popout(201)
        const { page, scope } = chrome(201, where)
        await sourceChange('重连（刷新直播间）', 201, where, () => ui.click(`${lib.slot(201)} [aria-label="刷新直播间连接"]`))
        await sourceChange('换清晰度', 201, where, () => page.fill(`${scope}select[aria-label="清晰度"]`, '400', 'HTMLSelectElement'))
        assert.equal(views.uiState(201).current, 400)
        await sourceChange('换回原画', 201, where, () => page.fill(`${scope}select[aria-label="清晰度"]`, '10000', 'HTMLSelectElement'))
        // A latency mode is a setting of the running player: nothing is replaced, the mirror just goes on.
        await settled(201)
        const steady = await lib.snapshot(201, 'before latency')
        await page.fill(`${scope}select[aria-label="延迟模式"]`, 'low', 'HTMLSelectElement'); await lib.until(() => views.uiState(201)?.latency === 'low', 'latency low')
        lib.continuous(steady, await lib.after(201, 'after latency', steady))
        await page.fill(`${scope}select[aria-label="延迟模式"]`, 'normal', 'HTMLSelectElement'); await lib.until(() => views.uiState(201)?.latency === 'normal', 'latency normal')
        pass(`换延迟模式 · ${where}`)
        if (where === 'column') {
          // Full screen from the column: the stage and the picture inside it fill the window; the player is untouched.
          await settled(201)
          const calm = await lib.snapshot(201, 'before full screen')
          const { win } = context
          const mac = process.platform === 'darwin'
          const nativeEvent = name => mac ? once(win, name, { signal: AbortSignal.timeout(8000) }) : Promise.resolve()
          await Promise.all([
            nativeEvent('enter-full-screen'),
            win.webContents.executeJavaScript(`document.querySelector('${lib.slot(201)} [aria-label="全屏"]').click()`, true),
          ])
          await ui.wait('document.fullscreenElement?.classList.contains("live-player-stage")')
          await lib.until(() => views.state(201).fullscreen === true, 'the main process knows the column picture is full screen')
          const filled = await ui.evaluate('(()=>{const v=window.__playerProbe.room(201).video,r=v.getBoundingClientRect();return {video:[Math.round(r.width),Math.round(r.height)],window:[innerWidth,innerHeight],inStage:document.fullscreenElement.contains(v),shown:v.checkVisibility({visibilityProperty:true})}})()')
          assert.ok(filled.inStage && filled.shown && Math.abs(filled.video[0] - filled.window[0]) <= 1 && Math.abs(filled.video[1] - filled.window[1]) <= 1, `the picture fills the screen: ${JSON.stringify(filled)}`)
          await ui.click('[aria-label="更多播放选项"]'); await ui.click('.player-diagnostics summary')
          await ui.wait('document.querySelector(".player-diagnostics-content")?.textContent.includes("首帧到达")')
          const diagnostics = await ui.evaluate('window.api.player.diagnostics(201)')
          assert.ok(diagnostics.firstFrame)
          assert.equal(await ui.evaluate('window.api.player.diagnostics(201,' + diagnostics.revision + ')'), null)
          assert.equal(await ui.evaluate('document.querySelector(".picture-danmaku-settings input[type=checkbox]").checked'), false)
          await ui.click('.picture-danmaku-settings input[type=checkbox]')
          await ui.wait('document.querySelector(".picture-danmaku")')
          const message = roomId => ({ id: `picture-${roomId}`, kind: 'danmaku', roomId, ts: Date.now(), uid: 99, uname: '测试观众', text: `画面弹幕 ${roomId}` })
          broadcast('room:events', [202, 201].map(roomId => ({ roomId, events: [message(roomId)] })))
          await ui.wait('document.querySelector(".picture-danmaku-line:not([data-measuring])")?.textContent === "画面弹幕 201"')
          assert.equal(await ui.evaluate('document.querySelectorAll(".picture-danmaku-line").length'), 1)
          await ui.evaluate('document.querySelector(".player-more-panel").hidePopover()')
          if (flag('danmaku-benchmark')) {
            report.danmakuBenchmark = await compareDanmaku({ ui, broadcast, message })
            save()
            console.log('画面弹幕帧间隔', JSON.stringify(report.danmakuBenchmark))
          }
          await Promise.all([
            nativeEvent('leave-full-screen'),
            mac ? win.webContents.executeJavaScript('document.querySelector("[aria-label=退出画面全屏]").click()', true)
              : ui.click('[aria-label="退出画面全屏"]'),
          ])
          await ui.wait('!document.fullscreenElement && !document.querySelector(".picture-danmaku")')
          await lib.until(() => views.state(201).fullscreen === false, 'full screen left')
          lib.continuous(calm, await lib.after(201, 'after full screen', calm))
          pass('栏内全屏、诊断与实时画面弹幕', filled)
        }
        // Sound only: the picture leaves (no frozen frame under the notice), the sound plays on; then the picture returns.
        await sourceChange('进入仅听声音', 201, where, () => audioOnly(201, where), { picture: false })
        const silent = await ui.evaluate(`(()=>{const r=window.__playerProbe.room(201),v=r.video,slot=(r.mirror??v).closest('.player-source-slot');return {audioOnly:${JSON.stringify(true)},width:v.videoWidth,paused:v.paused,time:v.currentTime,audioBytes:v.webkitAudioDecodedByteCount,slotVisibility:slot?getComputedStyle(slot).visibility:null}})()`)
        await lib.delay(700)
        const later = await ui.evaluate('(()=>{const v=window.__playerProbe.room(201).video;return {time:v.currentTime,audioBytes:v.webkitAudioDecodedByteCount}})()')
        assert.equal(views.uiState(201).audioOnly, true); assert.equal(silent.width, 0, 'no picture is decoded'); assert.equal(silent.paused, false)
        assert.ok(later.time > silent.time && later.audioBytes > silent.audioBytes, `sound goes on: ${JSON.stringify({ silent, later })}`)
        if (where === 'popout') assert.equal(await lib.child().evaluate('getComputedStyle(document.querySelector(".player-source-slot")).visibility'), 'hidden', 'the mirror is not left showing its last frame')
        await sourceChange('退出仅听声音', 201, where, () => audioOnly(201, where))
        if (where === 'popout') await lib.closePopout(201)
      }

      // ── Round-play room 205: native MP4 through the stream protocol (ranges, CORS for the mirror) ─────────────
      await lib.join(205); await ui.click(`${lib.slot(205)} .player-toggle`); await lib.playing(205, 30000)
      await lib.remember(205)
      assert.equal(views.uiState(205).round, true, 'round-play is the MP4 path')
      const native = await ui.evaluate('(()=>{const v=window.__playerProbe.room(205).video;return {src:v.currentSrc.split("?")[0],crossOrigin:v.crossOrigin,duration:v.duration}})()')
      assert.equal(native.crossOrigin, 'anonymous', 'the MP4 is loaded so that it can be captured')
      assert.ok(roundRequests.some(request => request.range), `the MP4 is read with Range requests: ${JSON.stringify(roundRequests.slice(0, 4))}`)
      pass('原生 MP4 的 Range 播放', { ...native, requests: roundRequests.length, withRange: roundRequests.filter(request => request.range).length, protocol: await ui.evaluate('location.protocol') })
      for (const where of ['column', 'popout']) {
        if (where === 'popout') {
          await lib.popout(205)
          const mirror = (await lib.state(205)).mirrorState
          assert.equal(mirror.error, undefined, `MP4 mirror capture: ${mirror.error}`); assert.ok(mirror.live && mirror.frames > 0 && mirror.width === 640)
          pass('原生 MP4 的镜像', mirror)
        }
        // The item ends; the room then plays the next one.
        roundStart.set(205, 10.5)
        await sourceChange('轮播重新同步到片尾', 205, where, () => ui.click(`${lib.slot(205)} [aria-label="刷新直播间连接"]`))
        roundStart.set(205, 0.1); items.set(205, (items.get(205) ?? 1) + 1)
        await sourceChange('轮播换片', 205, where, async () => { await lib.until(() => views.uiState(205)?.phase === 'loading', 'the item ended', 15000) })
        await sourceChange('轮播 MP4 → 直播 FLV', 205, where, async () => setStatus(205, 1))
        assert.equal(views.uiState(205).round, false)
        await sourceChange('直播 FLV → 轮播 MP4', 205, where, async () => setStatus(205, 2))
        assert.equal(views.uiState(205).round, true)
        if (where === 'popout') await lib.closePopout(205)
      }
      await ui.click(`${lib.slot(205)} .player-toggle`)
      await lib.until(() => !views.playbackState().rooms.some(room => room.roomId === 205), 'round room closed')

      // ── Not live → live ──────────────────────────────────────────────────────────────────────────
      await lib.join(204); await ui.click(`${lib.slot(204)} .player-toggle`)
      await lib.until(() => views.uiState(204)?.phase === 'offline', 'offline room waits')
      assert.equal(upstreamActive(), 1, 'an offline room pulls nothing')
      setStatus(204, 1)
      await lib.playing(204)
      pass('未开播转开播')
      await ui.click(`${lib.slot(204)} .player-toggle`)
      await lib.until(() => !views.playbackState().rooms.some(room => room.roomId === 204), 'room 204 closed')

      // ── Limit, modes, which room is heard ───────────────────────────────────────────────────────────
      await ui.evaluate('(async()=>{await window.api.player.setLimit(3);await window.api.player.setMode("multi-single")})()')
      await lib.join(202, true); await lib.join(203, true)
      await lib.join(206); await ui.click(`${lib.slot(206)} .player-toggle`)
      await ui.wait(`/已播放 3 路/.test(document.querySelector('${lib.slot(206)} .player-placeholder')?.textContent ?? '')`)
      assert.equal(upstreamActive(), 3); assert.equal(views.playbackState().rooms.filter(room => room.playing).length, 3)
      await ui.evaluate('window.api.player.setLimit(4).then(()=>true)')
      await ui.button(`${lib.slot(206)} .player-placeholder`, '播放'); await lib.playing(206)
      pass('播放上限', { limit: 3, admittedAfterRaise: views.playbackState().rooms.filter(room => room.playing).length })

      // One room is heard at a time. Every write to `muted` is counted as it happens: never two sources unmuted at once.
      await ui.evaluate(`(()=>{const watch=window.__muteWatch={max:0,writes:0},own=Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'muted')
        Object.defineProperty(HTMLMediaElement.prototype,'muted',{configurable:true,get(){return own.get.call(this)},set(value){own.set.call(this,value);watch.writes++
          const heard=window.__playerProbe.rooms().filter(room=>room.video&&!room.video.muted&&!room.video.paused).length;if(heard>watch.max)watch.max=heard}});void 0})()`)
      const heard = () => ui.evaluate('window.__playerProbe.rooms().filter(room=>room.video&&!room.video.muted).map(room=>room.roomId)')
      assert.deepEqual(await heard(), [201], 'the first room opened is the one heard')
      const listen = async roomId => { await ui.evaluate(`window.api.player.command({roomId:${roomId},action:'mute'}).then(()=>true)`); await lib.until(async () => JSON.stringify(await heard()) === JSON.stringify([roomId]), `room ${roomId} is the one heard`) }
      await listen(202); await listen(203); await listen(201)
      await lib.popout(201)
      await listen(202)
      assert.equal((await lib.state(201)).muted, true, 'the source of the picture window falls silent when another room is heard')
      await lib.until(async () => (await lib.state(201)).mirrorState.frames > 0, 'the muted source still feeds its mirror')
      const mutedMirror = (await lib.state(201)).mirrorState.frames; await lib.delay(600)
      assert.ok((await lib.state(201)).mirrorState.frames > mutedMirror, 'the mirror of a muted source keeps showing new frames')
      await lib.child().click('.popout-bar .listen-toggle')
      await lib.until(async () => JSON.stringify(await heard()) === JSON.stringify([201]), 'the picture window\'s own button takes the sound back')
      await lib.closePopout(201)
      const mute = await ui.evaluate('window.__muteWatch')
      assert.ok(mute.writes > 0 && mute.max <= 1, `never two sources heard at once: ${JSON.stringify(mute)}`)
      pass('切换收听（单声音无重复出声）', mute)

      await ui.evaluate('window.api.player.setMode("single").then(()=>true)')
      await lib.until(() => views.playbackState().rooms.filter(room => room.playing).length === 1 && upstreamActive() === 1, 'single mode keeps one picture')
      const kept = views.playbackState().rooms.find(room => room.playing).roomId
      assert.equal(kept, 201, 'single mode keeps the room that was heard')
      await ui.click(`${lib.slot(202)} [aria-label="播放直播画面"]`); await lib.playing(202)
      assert.deepEqual(views.playbackState().rooms.filter(room => room.playing).map(room => room.roomId), [202], 'single mode: starting a room stops the other')
      assert.deepEqual(await heard(), [202])
      await ui.evaluate('window.api.player.setMode("multi-single").then(()=>true)')
      await ui.click(`${lib.slot(201)} [aria-label="播放直播画面"]`); await lib.playing(201)
      assert.equal(views.playbackState().rooms.filter(room => room.playing).length, 2)
      pass('单画面／多画面', { keptInSingle: kept })
      await listen(201)

      // ── The picture window fails to open: nothing changes; afterwards it opens and closes as usual ────────────
      const failing = async (name, fault, pausedRoom) => {
        // A room that has just started holds and releases its picture once while its start-up buffer fills; that is over first.
        if (!pausedRoom) await settled(201)
        const before = await lib.snapshot(201, 'before failure'), heardBefore = await heard()
        faults[fault] = true
        await ui.click(`${lib.slot(201)} [aria-label="小窗播放"]`)
        await ui.wait(`document.querySelector('${lib.slot(201)} .player-transfer-error')`)
        const message = await ui.evaluate(`document.querySelector('${lib.slot(201)} .player-transfer-error').textContent`)
        faults[fault] = false
        await lib.delay(400)
        assert.equal(context.popout.state().open, false); assert.equal(popoutChild(), undefined, 'no window is left behind')
        const after = await lib.snapshot(201, 'after failure')
        assert.equal(after.owner.variant, 'column'); assert.equal(after.parked, false); assert.equal(after.phase, before.phase)
        assert.deepEqual(await heard(), heardBefore, 'the room heard is unchanged')
        if (pausedRoom) { assert.equal(after.phase, 'paused'); assert.equal(after.attempts, before.attempts) } else lib.continuous(before, await lib.after(201, 'after failure', before))
        pass(name, { message })
      }
      await failing('小窗打开失败（主进程拒绝请求）· 播放中', 'popoutIpc')
      await failing('小窗打开失败（窗口未能建立）· 播放中', 'popoutWindow')
      await ui.click(`${lib.slot(201)} [aria-label="暂停直播画面"]`); await lib.until(() => views.uiState(201)?.phase === 'paused', 'paused')
      await failing('小窗打开失败（窗口未能建立）· 已暂停', 'popoutWindow', true)
      await ui.click(`${lib.slot(201)} [aria-label="播放直播画面"]`); await lib.playing(201)
      await lib.popout(201); await lib.closePopout(201)
      await lib.playing(201)
      pass('失败后正常打开并收回小窗')

      for (const check of context.checks) check()
      report.verdict = 'pass'
    } })
}

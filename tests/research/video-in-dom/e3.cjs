// E3 真实多路负载: with every decoder in the page's process, do the page and the pictures both stay smooth?
// N rooms play in their columns of a visible 1600×1200 window while deterministic chat traffic (stress.cjs's
// generator) arrives: 80 messages per second and room throughout, 500 for 15 s near the end. After 30 s to settle,
// 3 minutes are sampled. One run is one mode and one count (`--mode=a|b --streams=4|6`); the runner does A-B-B-A for
// 4 and for 6, and summary.cjs compares them.
const assert = require('node:assert/strict')
const createTraffic = require('../stress-traffic.cjs')

module.exports = async ({ harness, report, save, option, roomIds, real, realSource }) => {
  const mode = option('mode', 'b'), streams = Number(option('streams', 4)), seed = Number(option('seed', 20261127))
  const settleSeconds = Number(option('settle', 30)), sampleSeconds = Number(option('seconds', 180)), burstSeconds = Math.min(15, Math.floor(sampleSeconds / 4))
  const sustainedRate = Number(option('rate', 80)), burstRate = Number(option('burst', 500))
  const ids = real ? roomIds.slice(0, streams) : [201, 202, 203, 204, 205, 206].slice(0, streams)
  report.setup = { mode, streams, rooms: ids, real, seed, settleSeconds, sampleSeconds, burstSeconds, sustainedRate, burstRate, sampleEveryMs: 2000, hardwareAcceleration: true,
    note: real ? '真实直播，只读拉流' : '本地流演练：流程与真实直播相同，结果不计入验收' }
  await harness({ inDom: mode === 'b', roomIds: real ? roomIds : undefined, sourceFactory: real ? realSource : undefined, fixture: { width: 1280, height: 720, bitrate: 2500000 }, research: async context => {
    const ab = require('./ab.cjs')(context, mode), { ui, views, win, broadcast } = context
    win.setSize(1600, 1200); win.center()
    await ab.delay(300)
    await ui.evaluate('(async()=>{await window.api.player.setLimit(null);await window.api.player.setMode("multi-single")})()')
    for (const roomId of ids) await ab.join(roomId)
    // Every column in view, each with its picture above its chat. The same rule in both modes.
    await ui.evaluate(`(()=>{const rooms=document.querySelector('.rooms'),s=getComputedStyle(rooms),inner=rooms.clientWidth-parseFloat(s.paddingLeft)-parseFloat(s.paddingRight),gap=parseFloat(s.columnGap)||0
      const width=Math.floor((inner-gap*(${streams}-1))/${streams})-2,style=document.createElement('style')
      style.textContent='.rooms{overflow:hidden!important}.room-slot{flex:0 0 '+width+'px!important;width:'+width+'px!important;min-width:0!important}.room-slot .room-column{width:100%!important;min-width:0!important}.room-slot .col-resizer{display:none!important}';document.head.append(style)})()`)
    await ab.delay(400)
    for (const roomId of ids) await ab.playing(roomId)
    await ab.installUiRecorder()
    report.setup.window = { bounds: win.getBounds(), content: win.getContentSize(), devicePixelRatio: await ui.evaluate('devicePixelRatio') }
    report.setup.declaredMode = context.domHost?.host === win.webContents ? 'b' : 'a'
    assert.equal(report.setup.declaredMode, mode, 'the page runs the mode this run is for')
    report.setup.layout = await ui.evaluate(`[...document.querySelectorAll('.room-slot[data-room-id]')].map(slot=>{const stage=slot.querySelector('.live-player-stage')?.getBoundingClientRect(),list=slot.querySelector('.event-list')?.getBoundingClientRect();return {roomId:Number(slot.dataset.roomId),stage:stage&&{x:Math.round(stage.x),width:Math.round(stage.width),height:Math.round(stage.height)},chatHeight:list&&Math.round(list.height),inView:Boolean(stage&&stage.left>=0&&stage.right<=innerWidth)}})`)
    assert.ok(report.setup.layout.every(item => item.inView), `every picture is in view: ${JSON.stringify(report.setup.layout)}`)
    report.setup.quality = Object.fromEntries(await Promise.all(ids.map(async roomId => [roomId, { ...(await ab.quality(roomId)), qn: views.uiState(roomId)?.current }])))

    // Traffic: one batch per room every 100 ms, as RoomManager hands them over.
    const traffic = createTraffic(seed), state = ids.map(id => ({ id, seq: 0, superChats: [], owed: 0 }))
    let rate = sustainedRate, sent = 0, lastTick = performance.now()
    const pump = setInterval(() => {
      const now = performance.now(), elapsed = Math.min(1000, now - lastTick); lastTick = now
      const batches = []
      for (const room of state) {
        room.owed += rate * elapsed / 1000
        const events = []
        while (room.owed >= 1) { room.owed--; events.push(traffic.nextEvent(room)) }
        if (events.length) { sent += events.length; batches.push({ roomId: room.id, events }) }
      }
      if (batches.length) broadcast('room:events', batches)
    }, 100)
    try {
      console.log(`E3 ${mode.toUpperCase()} ${streams} streams: settling ${settleSeconds} s`)
      await ab.delay(settleSeconds * 1000)
      for (const roomId of ids) await ab.countWaiting(roomId)
      report.samples = []
      const started = performance.now(), burstFrom = (sampleSeconds - 2 * burstSeconds) * 1000, burstTo = (sampleSeconds - burstSeconds) * 1000
      console.log(`E3 ${mode.toUpperCase()} ${streams} streams: sampling ${sampleSeconds} s`)
      while (performance.now() - started < sampleSeconds * 1000) {
        const at = performance.now(), t = at - started
        const window = t >= burstFrom && t < burstTo ? 'burst' : t < burstFrom ? 'sustained' : 'after burst'
        rate = window === 'burst' ? burstRate : sustainedRate
        const rooms = Object.fromEntries(await Promise.all(ids.map(async roomId => [roomId, { ...(await ab.quality(roomId).catch(() => null)), waiting: await ab.countWaiting(roomId).catch(() => null), buffer: views.uiState(roomId)?.buffer?.ahead, phase: views.uiState(roomId)?.phase }])))
        const processes = ab.processes()
        const uiSample = await ab.uiSample()
        report.samples.push({ t: Math.round(t), window, sent, rooms, ui: uiSample, totals: ab.totals(processes) })
        await ab.delay(Math.max(0, 2000 - (performance.now() - at)))
      }
    } finally { clearInterval(pump) }
    report.messagesSent = sent

    // Per window: drop rate, waits and lowest buffer per room; the page's frame gaps, long tasks and answers; processes.
    report.windows = {}
    for (const name of ['sustained', 'burst']) {
      const samples = report.samples.filter(sample => sample.window === name)
      if (samples.length < 2) continue
      const first = samples[0], last = samples.at(-1)
      const perRoom = Object.fromEntries(ids.map(roomId => {
        const a = first.rooms[roomId], b = last.rooms[roomId], total = b.total - a.total, dropped = b.dropped - a.dropped
        return [roomId, { frames: total, dropped, dropRate: total > 0 ? dropped / total : null, waiting: b.waiting - a.waiting, minBuffer: Math.min(...samples.map(sample => sample.rooms[roomId].buffer ?? Infinity)), notPlaying: samples.filter(sample => sample.rooms[roomId].phase !== 'playing').length }]
      }))
      const p95s = samples.map(sample => sample.ui.frameP95).filter(value => value !== null)
      const types = Object.keys(first.totals.byType)
      report.windows[name] = {
        seconds: +((last.t - first.t) / 1000).toFixed(0), samples: samples.length, perRoom,
        ui: { frameP95Median: ab.percentile(p95s, 0.5), frameP95Worst: Math.max(...p95s), frameMax: Math.max(...samples.map(sample => sample.ui.frameMax ?? 0)), longTaskMax: Math.max(...samples.map(sample => sample.ui.longTaskMax)),
          answerMsMedian: ab.percentile(samples.map(sample => sample.ui.answerMs), 0.5), answerMsMax: Math.max(...samples.map(sample => sample.ui.answerMs)) },
        cpuMean: +ab.mean(samples.map(sample => sample.totals.cpu)).toFixed(2), workingSetMeanMB: Math.round(ab.mean(samples.map(sample => sample.totals.workingSetKB)) / 1024), workingSetMaxMB: Math.round(Math.max(...samples.map(sample => sample.totals.workingSetKB)) / 1024),
        byType: Object.fromEntries(types.map(type => [type, { cpuMean: +ab.mean(samples.map(sample => sample.totals.byType[type]?.cpu ?? 0)).toFixed(2), workingSetMeanMB: Math.round(ab.mean(samples.map(sample => sample.totals.byType[type]?.workingSetKB ?? 0)) / 1024), processes: first.totals.byType[type].count }])),
      }
    }
    save()
    const w = report.windows.sustained
    console.log(`E3 ${mode.toUpperCase()} ${streams}: sustained frame p95 ${w.ui.frameP95Median} ms, long task max ${w.ui.longTaskMax} ms, cpu ${w.cpuMean}, memory ${w.workingSetMeanMB} MB, drop ${JSON.stringify(Object.values(w.perRoom).map(room => +(room.dropRate * 100).toFixed(2)))} %`)
  } })
}

// What E3, E4 and E7 need from either mode: A (a native view per room) and B (pictures in the page), same procedure.
const { setTimeout: delay } = require('node:timers/promises')
const { app } = require('electron')
const { until, page } = require('../../support/ui.cjs')

const slot = roomId => `.room-slot[data-room-id="${roomId}"]`
const percentile = (values, p) => { const sorted = values.slice().sort((a, b) => a - b); return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] : null }
const mean = values => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null

module.exports = (context, mode) => {
  const { ui, views, win } = context
  const inDom = mode === 'b'
  const api = {
    slot, delay, until, percentile, mean, mode,
    /** Runs `code` (an expression using `video`) where the room's decoding element lives. */
    source: (roomId, code) => inDom ? ui.evaluate(`(video=>video?(${code}):null)(window.__playerProbe.room(${roomId})?.video)`)
      : (views.contentsFor(roomId)?.executeJavaScript(`(video=>video?(${code}):null)(document.querySelector('video'))`) ?? Promise.resolve(null)),
    /** The element a viewer of the picture window looks at: the room's own video (A) or its mirror (B), and its page. */
    shownPage: roomId => inDom ? page(context.popoutChild().webContents) : page(views.contentsFor(roomId)),
    shownVideo: () => inDom ? 'document.querySelector("video.player-mirror")' : 'document.querySelector("video")',
    async join(roomId, play = true) {
      if (!await ui.evaluate(`Boolean(document.querySelector('${slot(roomId)}'))`)) {
        await ui.fill('.join-form input', String(roomId)); await ui.evaluate('document.querySelector(".join-form").requestSubmit()')
        await ui.wait(`document.querySelector('${slot(roomId)} .player-toggle')`)
      }
      if (play && !await ui.evaluate(`Boolean(document.querySelector('${slot(roomId)} .player-surface'))`)) await ui.click(`${slot(roomId)} .player-toggle`)
    },
    playing: (roomId, timeout = 120000) => until(async () => views.uiState(roomId)?.phase === 'playing' && await api.source(roomId, 'video.videoWidth>0&&video.currentTime>0').catch(() => false), `room ${roomId} playing`, timeout),
    quality: roomId => api.source(roomId, '(q=>({total:q.totalVideoFrames,dropped:q.droppedVideoFrames,time:video.currentTime,paused:video.paused,width:video.videoWidth,height:video.videoHeight,muted:video.muted}))(video.getVideoPlaybackQuality())'),
    /** Counts `waiting` events of the room's source from now on. */
    countWaiting: roomId => api.source(roomId, '(video.__waits??=(video.addEventListener("waiting",()=>video.__waits.n++),{n:0})).n'),
    async popout(roomId) {
      await ui.click(`${slot(roomId)} [aria-label="小窗播放"]`)
      await until(() => views.state(roomId).variant === 'popout' && (inDom ? Boolean(context.popoutChild()) : views.state(roomId).visible === true), 'picture window shows the room', 15000)
      if (inDom) await until(async () => (await ui.evaluate(`window.__playerProbe.state(${roomId})`))?.mirrorState?.frames > 0, 'mirror shows frames', 15000)
    },
    processes: () => app.getAppMetrics().map(item => ({ type: item.type, pid: item.pid, name: item.name, cpu: item.cpu?.percentCPUUsage ?? 0, workingSetKB: item.memory?.workingSetSize ?? 0 })),
    /** Sums of one sampling instant, every process counted once. */
    totals(processes) {
      const byType = {}
      for (const item of processes) { const entry = byType[item.type] ??= { cpu: 0, workingSetKB: 0, count: 0 }; entry.cpu += item.cpu; entry.workingSetKB += item.workingSetKB; entry.count++ }
      return { cpu: processes.reduce((sum, item) => sum + item.cpu, 0), workingSetKB: processes.reduce((sum, item) => sum + item.workingSetKB, 0), byType }
    },
    /** stress.cjs's measures of whether the page still answers and draws: one evaluate round trip, one second of frame gaps, long tasks. */
    async installUiRecorder() {
      await ui.evaluate(`(()=>{if(window.__st)return;const st=window.__st={gaps:[],long:[],on:false,last:0,start(){st.on=true;st.last=0;requestAnimationFrame(st.tick)},stop(){st.on=false},
        tick(now){if(!st.on)return;if(st.last)st.gaps.push(now-st.last);st.last=now;requestAnimationFrame(st.tick)}}
        new PerformanceObserver(list=>{for(const e of list.getEntries())st.long.push(e.duration)}).observe({type:'longtask'})})()`)
    },
    async uiSample() {
      const asked = performance.now(); await ui.evaluate('1'); const answerMs = +(performance.now() - asked).toFixed(1)
      await ui.evaluate('window.__st.start();void 0'); await delay(1000)
      const frames = await ui.evaluate(`(()=>{window.__st.stop();const g=window.__st.gaps.splice(0).slice(1).sort((a,b)=>a-b),l=window.__st.long.splice(0),at=p=>g.length?+g[Math.min(g.length-1,Math.floor(g.length*p))].toFixed(1):null
        return{frames:g.length,frameP50:at(.5),frameP95:at(.95),frameP99:at(.99),frameMax:at(1),longTasks:l.length,longTaskMax:Math.round(Math.max(0,...l)),longTaskTotal:Math.round(l.reduce((sum,d)=>sum+d,0)),gaps:g.map(gap=>+gap.toFixed(1))}})()`)
      return { answerMs, ...frames }
    },
    /**
     * Low frames over many samples' frame gaps (ms), pooled: what a frame-time graph would show. `low1` and `low01` are
     * the frame rates of the slowest 1 % and 0.1 % of frames (their mean gap, as games report "1% low"); `stutters`
     * counts gaps longer than `stutterMs`, per second of sampled time.
     */
    lows(gapLists, stutterMs = 25) {
      const gaps = gapLists.flat().sort((a, b) => a - b)
      if (!gaps.length) return null
      const total = gaps.reduce((sum, gap) => sum + gap, 0), slowest = share => { const worst = gaps.slice(-Math.max(1, Math.ceil(gaps.length * share))); return +(1000 / mean(worst)).toFixed(1) }
      return { frames: gaps.length, fps: +(gaps.length * 1000 / total).toFixed(1), p50: percentile(gaps, 0.5), p99: percentile(gaps, 0.99), p999: percentile(gaps, 0.999), max: gaps.at(-1),
        low1: slowest(0.01), low01: slowest(0.001), stutterMs, stuttersPerSecond: +(gaps.filter(gap => gap > stutterMs).length * 1000 / total).toFixed(2) }
    },
    window: win,
  }
  return api
}
module.exports.percentile = percentile
module.exports.mean = mean

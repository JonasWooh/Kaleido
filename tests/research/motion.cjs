// Opt-in offscreen replay. Timing and recording are separate passes.
// Enable the same view transitions as on the desktop. Use only the test page's video and captured frames.
const assert = require('node:assert/strict')
const { mkdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { until } = require('../support/ui.cjs')

module.exports = async ({ ui, views, win, broadcast, roomConnections }, { gpu = false } = {}) => {
  const ids = [201, 202, 203, 204]
  const folder = process.env.KALEIDO_UI_SHOTS
  const reports = []
  const waitVariant = name => ui.wait('document.querySelector(".app")?.classList.contains("is-' + name + '")')
  if (!gpu) win.webContents.setFrameRate(60)
  win.setSize(960, 540)
  await ui.evaluate('delete document.startViewTransition;void 0')
  await ui.evaluate('window.api.player.setLimit(4)')
  for (const id of ids.slice(1)) {
    await ui.fill('.join-form input', String(id))
    await ui.evaluate('document.querySelector(".join-form").requestSubmit()')
    const selector = '.room-slot[data-room-id="' + id + '"] .player-toggle'
    await ui.click(selector)
    await until(() => views.uiState(id)?.phase === 'playing', 'room ' + id)
  }
  await ui.wait('[201,202,203,204].every(id=>document.querySelector(".player-source[data-room-id=\\""+id+"\\"] video")?.currentTime>0)')
  await ui.evaluate(`(()=>{
    window.hits=[]
    window.longTasks=[]
    new PerformanceObserver(list=>longTasks.push(...list.getEntries().map(e=>({start:e.startTime,ms:e.duration})))).observe({type:'longtask'})
    document.addEventListener('click', event=>hits.push(event.target.closest('button')?.className || event.target.localName), true)
    window.probe = {
      videos: [201,202,203,204].map(id=>document.querySelector('.player-source[data-room-id="'+id+'"] video')),
      samples() {return this.videos.map(v=>{const q=v.getVideoPlaybackQuality();return {time:v.currentTime,total:q.totalVideoFrames,dropped:q.droppedVideoFrames,muted:v.muted}})},
      start() {
        this.started=performance.now();this.before=this.samples()
        this.gaps=[];this.missing=0;this.transitions=new Set()
        let last
        const frame=now=>{
          if(last!==undefined)this.gaps.push(+(now-last).toFixed(2))
          last=now
          if(!this.videos.every(v=>v.isConnected))this.missing++
          for(const name of document.documentElement.classList)if(name.endsWith('-morphing'))this.transitions.add(name)
          this.raf=requestAnimationFrame(frame)
        }
        this.raf=requestAnimationFrame(frame)
      },
      stop() {
        cancelAnimationFrame(this.raf)
        const after=this.samples()
        return {longTasks:longTasks.filter(e=>e.start>=this.started),gaps:this.gaps,disconnected:this.missing,transitions:[...this.transitions],rooms:after.map((v,i)=>({
          time:+(v.time-this.before[i].time).toFixed(3),frames:v.total-this.before[i].total,dropped:v.dropped-this.before[i].dropped,muted:v.muted
        }))}
      }
    }
  })()`)
  const initial = ids.map(id=>roomConnections.get(id))
  const reduced = await ui.evaluate('matchMedia("(prefers-reduced-motion: reduce)").matches')
  const rapid = async (selector, count) => {
    const { x, y } = await ui.evaluate('(()=>{const r=document.querySelector('+JSON.stringify(selector)+').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()')
    for (let i=0;i<count;i++) {
      for (const type of ['mouseMove','mouseDown','mouseUp']) win.webContents.sendInputEvent({type,x,y,button:'left',clickCount:1})
      await delay(65)
    }
  }
  const lottery=()=>broadcast('lottery:changed', {roomId:201,lotteries:[{kind:'anchor',id:1,roomId:201,endsAt:Date.now()+3*3600*1000,title:'天选时刻',requirement:'关注主播',icon:''}],icon:true,popup:false})
  const exercise = async record => {
    let recording = record, frames = []
    await ui.evaluate("hits.length=0;void 0")
    const start = performance.now()
    const capture = record && (async()=>{
      while(recording && frames.length < 230) {
        const at = performance.now()
        const image = await win.webContents.capturePage()
        if (!image.isEmpty()) {
          const file='frame-'+String(frames.length).padStart(3,'0')+'.png'
          writeFileSync(join(folder,'frames',file),image.toPNG())
          frames.push({at:Math.round(at-start),file})
        }
        await delay(Math.max(1, 1000/24 - (performance.now()-at)))
      }
    })()
    const stage = async (name, action, after=560) => {
      if (!record) { await ui.evaluate('probe.start()'); await ui.frames() }
      await action()
      await delay(after)
      if (!record) {
        const row = await ui.evaluate('probe.stop()')
        assert.ok(row.gaps.length, 'the renderer drew at least two frames')
        const sorted = [...row.gaps].sort((a,b)=>a-b)
        const p95 = sorted[Math.ceil(sorted.length*.95)-1], longest = sorted.at(-1)
        const result = {name,frames:row.gaps.length, p95, longest, over34:row.gaps.filter(x=>x>34).length, ...row}
        reports.push(result)
        console.log('movement', name, p95, longest, result.over34, row.transitions, row.disconnected, row.rooms.map(r=>r.dropped))
        assert.equal(row.disconnected,0)
        assert.ok(row.rooms.every(r=>r.time>0), 'all four media clocks advanced')
      }
    }
    try {
      await stage('menu', async()=>{
        await rapid('.topbar .playback-menu-trigger',6)
        await ui.wait('!document.querySelector(".playback-panel:popover-open")')
      },240)
      await stage('focus',async()=>{
        await ui.click('.room-slot[data-room-id="201"] .focus-toggle')
        await waitVariant('focus')
      })
      await stage('navigation',async()=>{
        await ui.wait('!document.documentElement.classList.contains("focus-morphing")')
        await rapid('.focus-navigation-toolbar',1)
        await ui.wait('document.querySelector(".focus-navigation")')
        await ui.wait('document.querySelector(\'.focus-navigation button[aria-label="收起直播导航"]\')')
        await delay(230)
        await rapid('.focus-navigation button[aria-label="收起直播导航"]',1)
        await ui.wait('!document.querySelector(".focus-navigation")')
      },130)
      await stage('columns',async()=>{
        await ui.click('.focus-exit')
        await ui.wait('!document.querySelector(".app.is-focus")')
      })
      await stage('wall',async()=>{
        await ui.click('.wall-trigger')
        await waitVariant('wall')
        await ui.wait('document.querySelectorAll(".wall-tile").length===4')
        lottery()
        await ui.wait('document.querySelector(".wall-tile .lottery-details-button")')
      })
      const overlap=await ui.evaluate(`(()=>{
        const wall=document.querySelector('.monitor-wall'),bar=wall.querySelector('.wall-bar').getBoundingClientRect()
        const dimensions = [...wall.querySelectorAll('.wall-tile-tag,.lottery-details-button,.lottery-badge')].map(e=>{
          const r=e.getBoundingClientRect()
          const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)
          return {kind:e.classList[0],bar:Math.round(bar.bottom),top:Math.round(r.top),overlap:r.top<bar.bottom && r.bottom>bar.top,hit:hit?.closest('button')?.className || hit?.className}
        })
        return dimensions
      })()`)
      console.log('wall overlap',JSON.stringify(overlap))
      assert.ok(overlap.length >= 6 && overlap.every(r=>!r.overlap), 'the bar clears both upper room names and the lottery')
      assert.ok(overlap.some(r=>r.kind==='lottery-details-button' && r.hit==='lottery-details-button'))
      if(folder)writeFileSync(join(folder,'wall-overlap.json'),JSON.stringify(overlap,null,2))
      if(record)writeFileSync(join(folder,'wall-intro.png'),(await ui.capture()).toPNG())
      await stage('select',async()=>{
        for(const id of [202,203,204,201]) {
          await ui.click('.wall-tile[data-room-id="'+id+'"]')
          await delay(95)
        }
        await ui.wait('!probe.videos[0].muted && probe.videos.slice(1).every(v=>v.muted)')
      },180)
      await stage('leave',async()=>{
        await ui.click('.wall-exit')
        await ui.wait('!document.querySelector(".app.is-wall")')
      })
    } finally {
      recording=false
      await capture
      const clicks = await ui.evaluate('hits.filter(c => c.includes("playback-menu-trigger")).length')
      assert.equal(clicks, 6, 'all six rapid physical presses reached the trigger')
      if(record && frames.length) {
        writeFileSync(join(folder,'frames.json'),JSON.stringify(frames))
      }
    }
    assert.deepEqual(ids.map(id=>roomConnections.get(id)),initial)
    await ui.wait('probe.videos.every(v=>!v.paused && v.isConnected)')
  }
  if(folder) mkdirSync(gpu ? folder : join(folder, 'frames'), { recursive: true })
  await delay(1300)
  for(let i=0;i<3;i++) await exercise(false)
  if(folder) {
    writeFileSync(join(folder,'motion.json'), JSON.stringify({reduced,initial,reports},null,2))
    if (!gpu) await exercise(true)
  }

  // Distinguish a transition gap from an interruption and a sound change from decoding a stationary wall.
  await ui.click('.wall-trigger')
  await waitVariant('wall')
  await ui.wait('!document.documentElement.classList.contains("wall-morphing")')
  const samples = []
  for (let run=0;run<3;run++) {
    for (const test of ['rest','select','native']) {
      await ui.evaluate('probe.start()')
      for (const id of [202,203,204,201]) {
        if (test==='select') await ui.click('.wall-tile[data-room-id="'+id+'"]')
        if (test==='native') await ui.evaluate('probe.videos.forEach((v,i)=>{v.muted=i!=='+ids.indexOf(id)+'});void 0')
        await delay(95)
      }
      await delay(180)
      const sample = await ui.evaluate('probe.stop()')
      samples.push({run,test,...sample})
      console.log('wall control', run, test, Math.max(...sample.gaps), sample.rooms.map(r=>r.dropped))
      assert.equal(sample.disconnected,0)
      assert.equal(sample.rooms.filter(r=>!r.muted).length,1)
    }
  }
  assert.deepEqual(ids.map(id=>roomConnections.get(id)),initial)
  if (folder) writeFileSync(join(folder,'control.json'), JSON.stringify(samples,null,2))

  if (gpu) return { reduced, initial, reports, samples }

  // A real pointer reaches the targets on entry, including when the bar wraps.
  for (const [width,height] of [[960,540],[430,270],[384,300],[356,300],[640,360]]) {
    await ui.click('.wall-exit')
    await ui.wait('!document.querySelector(".app.is-wall") && !document.documentElement.classList.contains("wall-morphing")')
    win.setSize(width,height)
    await ui.wait('innerWidth==='+width)
    await ui.click('.wall-trigger')
    await ui.wait('document.querySelector(".monitor-wall[data-intro] .wall-tile[data-room-id=\\"201\\"]") && !document.documentElement.classList.contains("wall-morphing")')
    const tile = '.wall-tile[data-room-id="201"]'
    lottery()
    await ui.wait('document.querySelector(".wall-tile .lottery-details-button")')
    if (folder) writeFileSync(join(folder,'wall-entry-'+width+'.png'),(await ui.capture()).toPNG())
    const approach = await ui.evaluate('(()=>{const t=document.querySelector(\''+tile+'\').getBoundingClientRect();return {x:Math.round(t.x+t.width/2),y:Math.round(t.bottom-12)}})()')
    win.webContents.sendInputEvent({ type: 'mouseMove', ...approach })
    await ui.frames()
    const mark = await ui.evaluate('(()=>{const a=document.querySelector(\''+tile+' .wall-tile-action\').getBoundingClientRect();return {x:Math.round(a.x+a.width/2), y:Math.round(a.y+a.height/2)}})()')
    win.webContents.sendInputEvent({ type: 'mouseMove', x: mark.x-50,y:mark.y })
    await ui.frames()
    win.webContents.sendInputEvent({ type: 'mouseMove', ...mark })
    await ui.frames()
    await ui.wait('document.querySelector(\''+tile+' .wall-tile-action:hover\')')
    await ui.settled(tile+' .wall-tile-action')
    if (folder) writeFileSync(join(folder,'wall-hover-'+width+'.png'),(await ui.capture()).toPNG())
    const targets = await ui.evaluate(`(()=>{
      const t=document.querySelector('.wall-tile[data-room-id="201"]')
      const items=['.wall-tile-action','.lottery-details-button','[aria-label="全屏"]'].map(s=>t.querySelector(s))
      return items.map(e=>{
        const b=e.getBoundingClientRect(), hit=document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)
        return e.contains(hit) && e.checkVisibility({opacityProperty:true,visibilityProperty:true})
      })
    })()`)
    assert.deepEqual(targets,[true,true,true], 'remove, details and full screen remain distinct at '+width)
    if (width===960) {
      const details=tile+' .lottery-details-button'
      await ui.pointerClick(details)
      await ui.wait('document.querySelector(".wall-tile .lottery-details:popover-open")')
      await ui.evaluate('document.querySelector(".wall-tile .lottery-details:popover-open").hidePopover();void 0')
      await ui.frames()
    }
    if(width===640) {
      await ui.pointerClick(tile+' .wall-tile-action')
      await ui.wait('document.querySelectorAll(".wall-tile").length===3')
      assert.equal(await ui.evaluate('!!document.fullscreenElement'),false)
    }
  }
}

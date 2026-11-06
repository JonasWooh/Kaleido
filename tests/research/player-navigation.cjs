const assert = require('node:assert/strict')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { until } = require('../support/ui.cjs')
module.exports = async ({ ui, win, views, broadcast, roomConnections }) => {
  await ui.evaluate("window.api.player.setLimit(null)")
  for (const id of [202, 203, 204, 205]) {
    await ui.fill('.join-form input', String(id)); await ui.evaluate('document.querySelector(".join-form").requestSubmit()')
    await ui.wait(`document.querySelector('.room-slot[data-room-id="${id}"] .player-toggle')`)
    await ui.click(`.room-slot[data-room-id="${id}"] .player-toggle`)
  }
  await until(() => [201,202,203,204,205].every(id => views.uiState(id)?.phase === 'playing'), 'five 720p decoders')
  const connections = [...roomConnections.entries()]
  let seq = 0
  const send = (count) => broadcast('room:events', [201,202,203,204,205].map(roomId => ({ roomId, events: Array.from({ length: count }, () => ({kind:'danmaku', id:`perf-${roomId}-${++seq}`, roomId, uid:seq, uname:`观众${seq}`, text:`多房间导航与累计消息负载 ${seq}`, ts:Date.now()})) })))
  send(5000)
  for (const id of [201,202,203,204,205]) {
    await ui.evaluate(`document.querySelector('.room-slot[data-room-id="${id}"]').scrollIntoView({inline:'nearest',behavior:'instant'})`)
    await ui.wait(`document.querySelectorAll('.room-slot[data-room-id="${id}"] .event-list > [data-event-id]').length===1000`)
  }
  await ui.evaluate("document.querySelector('.rooms').scrollLeft=0;void 0")
  await ui.fill('.room-slot[data-room-id="205"] .danmaku-input textarea','导航草稿','HTMLTextAreaElement')
  const timer = setInterval(() => send(2), 100)
  win.webContents.debugger.attach('1.3')
  await win.webContents.debugger.sendCommand('Profiler.enable')
  await win.webContents.debugger.sendCommand('Profiler.start')
  try {
    const result = await ui.evaluate(`(async()=>{
      const root=document.querySelector('.rooms'), samples=[], long=[];
      const observer=new PerformanceObserver(list=>long.push(...list.getEntries().map(e=>e.duration)));observer.observe({type:'longtask'});
      for(const id of [205,201,204,202,205,201]) {
        const times=[];let ticking=true,prev=performance.now();const tick=now=>{times.push(now-prev);prev=now;if(ticking)requestAnimationFrame(tick)};requestAnimationFrame(tick);
        const start=performance.now();document.querySelectorAll('.room-chip')[[201,202,203,204,205].indexOf(id)].click();
        await new Promise(resolve=>{let old=root.scrollLeft,stable=0;const check=()=>{const x=root.scrollLeft;stable=Math.abs(x-old)<.5?stable+1:0;old=x;if(stable>=5 && performance.now()-start>150)resolve();else requestAnimationFrame(check)};requestAnimationFrame(check)});
        ticking=false;const sorted=times.slice(1).sort((a,b)=>a-b);samples.push({id,duration:performance.now()-start,frames:sorted.length,p95:sorted[Math.floor(sorted.length*.95)],max:Math.max(...sorted),over25:sorted.filter(n=>n>25).length});
      }
      observer.disconnect();return {samples,longTasks:long,columns:document.querySelectorAll('.room-slot').length,rows:document.querySelectorAll('.event-list > [data-event-id]').length};
    })()`)
    assert.deepEqual([...roomConnections.entries()], connections, 'navigation keeps all five streams')
    const { profile } = await win.webContents.debugger.sendCommand('Profiler.stop')
    const label = process.env.LAPCHAT_RESEARCH_LABEL || 'current'
    writeFileSync(join(__dirname, '../../test-results/player-research', `navigation-${label}.cpuprofile`), JSON.stringify(profile))
    const top = profile.nodes.filter(n=>n.hitCount).sort((a,b)=>b.hitCount-a.hitCount).slice(0,15).map(n=>({name:n.callFrame.functionName,url:n.callFrame.url.split('/').at(-1),hits:n.hitCount}))
    console.log(JSON.stringify({top}))
    const file = join(__dirname, '../../test-results/player-research', `navigation-${label}.json`)
    writeFileSync(file, JSON.stringify({ ...result, gpu: require('electron').app.getGPUFeatureStatus(), limits: 'Hidden GPU-enabled app, five local 720p decoders, 5000 cached/1000 rendered messages per room, 10 Hz batches. No account/network streams; not a reproduction of prolonged real-source decoding.' }, null, 2))
    console.log(JSON.stringify(result))
    clearInterval(timer)
    assert.equal(await ui.evaluate(`(()=>{const nav=document.querySelector('.room-strip'),buttons=[...nav.children],a=buttons[0].getBoundingClientRect(),b=buttons.at(-1).getBoundingClientRect(),r=nav.getBoundingClientRect();return Math.abs((a.left+b.right-r.left-r.right)/2)<1})()`),true,'room strip is centered when it fits')
    const column='.room-slot[data-room-id="205"]'
    const message=id=>({kind:'danmaku',id,roomId:205,uid:98765,uname:'缓存测试',text:id,ts:Date.now()})
    broadcast('room:events',[{roomId:205,events:[message('navigation-offscreen')]}])
    await ui.evaluate('new Promise(resolve=>setTimeout(resolve,80))')
    if(process.env.LAPCHAT_RESEARCH_BASELINE!=='1')assert.equal(await ui.evaluate('Boolean(document.querySelector("[data-event-id=navigation-offscreen]"))'),false,'offscreen message UI sleeps')
    await ui.evaluate('document.querySelectorAll(".room-chip")[4].click()')
    await ui.wait('document.querySelector("[data-event-id=navigation-offscreen]")')
    await ui.wait('!document.querySelectorAll(".room-chip")[4].querySelector(".room-chip-unread")')
    assert.equal(await ui.evaluate(`document.querySelector('${column} textarea').value`),'导航草稿')
    await ui.evaluate(`(()=>{const el=document.querySelector('${column} .event-list');el.dispatchEvent(new WheelEvent('wheel',{deltaY:-300,bubbles:true}));el.scrollTop=300;el.dispatchEvent(new Event('scroll'))})()`)
    await ui.wait(`document.querySelector('${column} .jump-latest')`)
    const first=await ui.evaluate(`document.querySelector('${column} [data-event-id]').dataset.eventId`)
    await ui.evaluate('document.querySelectorAll(".room-chip")[0].click()')
    await ui.wait('document.querySelectorAll(".room-chip")[0].classList.contains("is-visible")')
    broadcast('room:events',[{roomId:205,events:[message('navigation-while-reading')]}])
    await ui.evaluate('new Promise(resolve=>setTimeout(resolve,80))')
    await ui.evaluate('document.querySelectorAll(".room-chip")[4].click()')
    await ui.wait('document.querySelectorAll(".room-chip")[4].classList.contains("is-visible")')
    assert.equal(await ui.evaluate(`document.querySelector('${column} [data-event-id]').dataset.eventId`),first,'history window survives offscreen updates')
    assert.equal(await ui.evaluate('Boolean(document.querySelector("[data-event-id=navigation-while-reading]"))'),false)
    await ui.click(column+' .jump-latest')
    await ui.wait('document.querySelector("[data-event-id=navigation-while-reading]")')
    assert.deepEqual([...roomConnections.entries()],connections,'draft/history checks keep every decoder connected')
    console.log('PASS navigation: centered strip; offscreen messages caught up; draft, history window and all streams retained.')
  } finally { clearInterval(timer); if (win.webContents.debugger.isAttached()) win.webContents.debugger.detach() }
}

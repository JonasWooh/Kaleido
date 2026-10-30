// Repeatable local stress/layout probe. No real login, network or payments.
const { app, BrowserWindow, ipcMain, session } = require('electron')
const { mkdtempSync, mkdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const root = join(__dirname, '..')
app.setPath('userData', mkdtempSync(join(tmpdir(), 'laplace-performance-')))
app.disableHardwareAcceleration()
let win
const delay = ms => new Promise(r => setTimeout(r, ms))
const handle = (name, fn) => ipcMain.handle(name, async (_, ...args) => ({ ok: true, data: await fn(...args) }))
handle('live:watch', () => [])
handle('auto-send:state', () => null)
handle('auth:status', () => ({ loggedIn: false }))
handle('settings:get', () => ({ saveDanmaku: true, saveIntervalSeconds: 30 }))
handle('room:join', () => ({ roomId: 456, anchorUid: 789, anchorName: '压力测试', title: '离线高弹幕量', liveStatus: 1, historyBefore: 101 }))
handle('room:send-config', () => ({ canSend: false, maxLength: 20 }))
handle('assets:get', () => ({ wealthMedals: {}, bubbles: {}, guardIcons: {}, rankIcons: {} }))
handle('history:page', () => ({ events: Array.from({length:100},(_,i)=>({kind:'system',id:`old-${i}`,roomId:456,ts:Date.now()-100000,text:'历史消息'})),before:1,hasMore:false }))
const evaluate = code => win.webContents.executeJavaScript(code)
async function waitFor(code) { for (let n = 0; n < 400; n++) { if (await evaluate(code)) return; await delay(25) } throw Error(code) }
let seq = 0
function burst(count) {
  win.webContents.send('room:events', [{ roomId: 456, events: Array.from({ length: count }, () => {
    const id = seq++
    return { kind: 'danmaku', id: `stress-${id}`, roomId: 456, ts: Date.now(), uid: id + 1, uname: `观众${id}`, text: '这是一条带有粉丝牌的压力测试弹幕，测试调整列宽时的换行与排版。'.repeat(id % 3 + 1), guardLevel: id % 4, isAdmin: false, wealthLevel: 25,
      medal: { name: '测试牌', level: 25, guardLevel: id % 4, lighted: true, colors: { start: '#8955CC', end: '#AA77EE', border: '#7744AA', level: '#8955CC', text: '#FFFFFF' } } }
  }) }])
}
async function measure(label) {
  return evaluate(`(() => {
    const slot=document.querySelector('.room-slot'), list=document.querySelector('.event-list');
    const samples=[]; const oldWidth=slot.style.width, oldFlex=slot.style.flex;
    for(let i=0;i<24;i++){const t=performance.now();slot.style.flex='0 0 '+(i%2?360:700)+'px';slot.style.width=(i%2?360:700)+'px';void list.scrollHeight;samples.push(performance.now()-t)}
    slot.style.width=oldWidth;slot.style.flex=oldFlex;samples.sort((a,b)=>a-b);
    return {label:${JSON.stringify(label)}, rows:list.querySelectorAll('[data-event-id]').length, nodes:list.querySelectorAll('*').length, resizeMedianMs:samples[12], resizeP95Ms:samples[22], heapBytes:performance.memory?.usedJSHeapSize};
  })()`)
}
async function measureTheme() {
  return evaluate(`new Promise(resolve => {
    const start=performance.now(), target=document.documentElement.dataset.theme==='dark'?'light':'dark';
    const observer=new MutationObserver(() => {
      if(document.documentElement.dataset.theme!==target)return;
      observer.disconnect();void getComputedStyle(document.querySelector('.ev .text')).color;
      const animations=document.getAnimations().filter(a => a instanceof CSSTransition);
      resolve({updateLatencyMs:performance.now()-start, colorTransitions:animations.length,
        properties:[...new Set(animations.map(a => a.transitionProperty))]});
    });
    observer.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
    const order=['system','dark','light'];let preference=localStorage.getItem('themePreference')||'system';
    do {document.querySelector('.theme-toggle').click();preference=order[(order.indexOf(preference)+1)%3]} while(preference!==target);
  })`)
}
const timeout = setTimeout(() => { console.error('performance probe timeout'); app.exit(1) }, 55000)
app.whenReady().then(async () => {
  try {
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*','https://*/*'] }, (_, cb) => cb({ cancel: true }))
    win = new BrowserWindow({ show: false, width: 1100, height: 850, webPreferences: { preload: join(root, 'out/preload/index.js'), contextIsolation: true, sandbox: true, backgroundThrottling: false } })
    await win.loadFile(join(root, 'out/renderer/index.html'))
    await evaluate(`Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(document.querySelector('.join-form input'),'456');document.querySelector('.join-form input').dispatchEvent(new Event('input',{bubbles:true}))`)
    await delay(30)
    await evaluate(`document.querySelector('.join-form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))`)
    await waitFor(`document.querySelector('.event-list') !== null`)
    burst(1000)
    await waitFor(`document.querySelectorAll('[data-event-id]').length === 1000`)
    await delay(250)
    const report = { mode: process.env.LAPLACE_PERF_LABEL || 'current', initial: await measure('live cap') }
    report.theme = await measureTheme()
    await evaluate(`document.querySelector('.history-actions button').click()`)
    await waitFor(`document.querySelector('.history-boundary') !== null`)
    await evaluate(`const el=document.querySelector('.event-list');el.scrollTop=Math.max(0,el.scrollHeight-el.clientHeight-1000);el.dispatchEvent(new Event('scroll'))`)
    await delay(50)
    for(let i=0;i<40;i++){burst(100);await delay(100)}
    await delay(250)
    report.reading = await measure('after 4000 more messages while reading')
    if (report.mode !== 'before') {
      const assert = require('node:assert/strict')
      assert.equal(report.theme.colorTransitions, 0, 'switching themes must not animate the entire message tree')
      assert.ok(report.reading.rows <= 2000, 'reading must not accumulate each new live message in the DOM')
      await evaluate(`const s=document.querySelector('.room-slot');s.style.width='700px';s.style.flex='0 0 700px'`)
      await delay(80)
      const handle = await evaluate(`(() => {const r=document.querySelector('.col-resizer').getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+50)}})()`)
      win.webContents.sendInputEvent({type:'mouseDown',x:handle.x,y:handle.y,button:'left',clickCount:1})
      for(let i=1;i<=8;i++) {
        win.webContents.sendInputEvent({type:'mouseMove',x:handle.x-i*10,y:handle.y,modifiers:['leftButtonDown']})
        win.webContents.invalidate();await win.webContents.capturePage()
      }
      win.webContents.sendInputEvent({type:'mouseUp',x:handle.x-80,y:handle.y,button:'left',clickCount:1})
      await delay(100)
      report.dragWidth = await evaluate(`document.querySelector('.room-slot').getBoundingClientRect().width`)
      assert.ok(Math.abs(report.dragWidth-620)<2, 'real pointer dragging resizes and commits the final width')
    }
    mkdirSync(join(root,'test-results'), { recursive: true })
    writeFileSync(join(root,'test-results',`performance-${report.mode}.json`),JSON.stringify(report,null,2))
    console.log(JSON.stringify(report))
    clearTimeout(timeout);app.exit(0)
  } catch(e) { console.error(e);app.exit(1) }
})


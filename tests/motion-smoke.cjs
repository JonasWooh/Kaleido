// Real Chromium animations, isolated profile and mocked IPC; no login data or external requests.
const { app, BrowserWindow, ipcMain, session } = require('electron')
const { mkdtempSync, mkdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const assert = require('node:assert/strict')
const root = join(__dirname, '..')
app.setPath('userData', mkdtempSync(join(tmpdir(), 'laplace-motion-')))
app.disableHardwareAcceleration()
let win, requests = 0
const handle = (name, fn) => ipcMain.handle(name, async (_, ...args) => ({ ok: true, data: await fn(...args) }))
handle('auth:status', () => ({ loggedIn: true, user: { uid: 123, uname: '动画测试', face: '' } }))
handle('settings:get', () => ({ saveDanmaku: true, saveIntervalSeconds: 30 }))
handle('room:join', () => ({ roomId: 456, anchorUid: 789, anchorName: '离线测试', title: '动效回归', liveStatus: 1 }))
handle('room:send-config', () => ({ canSend: true, maxLength: 20 }))
handle('assets:get', () => ({ wealthMedals: {}, bubbles: {}, guardIcons: {}, rankIcons: {} }))
handle('room:emoticons', () => {
  requests++
  return { roomId: 456, uid: 123, packs: [{ id: 'test', name: '测试表情', cover: '', recentIds: [],
    emoticons: [{ id: 'inline:smile', name: '笑', kind: 'inline', text: '[笑]', image: '', allowed: true }] }] }
})
const evaluate = code => win.webContents.executeJavaScript(code)
async function waitFor(code) {
  const end = Date.now()+8000
  while (Date.now()<end) { if (await evaluate(code)) return; await new Promise(r => setTimeout(r, 20)) }
  throw Error('Timeout: '+code)
}
const toggle = () => evaluate(`(() => {
  const order=['system','dark','light'], target=document.documentElement.dataset.theme==='dark'?'light':'dark';
  let preference=localStorage.getItem('themePreference')||'system';
  do {document.querySelector('.theme-toggle').click();preference=order[(order.indexOf(preference)+1)%3]} while(preference!==target);
  return target;
})()`)
const timeout = setTimeout(() => { console.error('motion probe timeout'); app.exit(1) }, 45000)
app.whenReady().then(async () => {
  try {
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*','https://*/*'] }, (_, cb) => cb({ cancel: true }))
    win = new BrowserWindow({ show: false, width: 1100, height: 850, webPreferences: {
      preload: join(root, 'out/preload/index.js'), contextIsolation: true, sandbox: true, backgroundThrottling: false,
    } })
    await win.loadFile(join(root, 'out/renderer/index.html'))
    win.webContents.debugger.attach('1.3')
    await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name:'prefers-reduced-motion', value:'no-preference' }] })
    await waitFor('document.querySelector(".account-name") !== null && !document.documentElement.classList.contains("theme-changing")')
    await evaluate(`window.motionErrors=[];window.themeCalls=0;window.panelTransitions=[];
      window.addEventListener('unhandledrejection',e=>window.motionErrors.push(String(e.reason)));
      window.nativeTheme=document.startViewTransition.bind(document);
      document.startViewTransition=(update)=>{window.themeCalls++;return window.themeTransition=window.nativeTheme(update)};
      document.addEventListener('transitionrun',e=>{if(e.target.matches('.emoticon-picker'))window.panelTransitions.push(e.propertyName)});
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(document.querySelector('.join-form input'),'456');
      document.querySelector('.join-form input').dispatchEvent(new Event('input',{bubbles:true}));`)
    await waitFor('!document.querySelector(".join-form button").disabled')
    await evaluate('document.querySelector(".join-form").dispatchEvent(new Event("submit",{bubbles:true,cancelable:true}))')
    await waitFor('document.querySelector(".event-list") !== null')
    win.webContents.send('room:events', [{ roomId:456, events:Array.from({length:1000},(_,i)=>({
      kind:'danmaku',id:'motion-'+i,roomId:456,ts:Date.now(),uid:i+1,uname:'测试观众',text:'大量弹幕下切换主题',guardLevel:i%4,isAdmin:false,wealthLevel:25,
    })) }])
    await waitFor('document.querySelectorAll("[data-event-id]").length === 1000')
    await toggle()
    await waitFor('window.themeTransition !== undefined')
    const theme = await evaluate(`window.themeTransition.ready.then(() => {
      const animations=document.getAnimations();
      return {visible:document.visibilityState,rows:document.querySelectorAll('[data-event-id]').length,
        rootAnimations:animations.filter(a=>a.effect?.pseudoElement?.includes('view-transition')).map(a=>({pseudo:a.effect.pseudoElement,properties:Object.keys(a.effect.getKeyframes()[0])})),
        messageTransitions:animations.filter(a=>a instanceof CSSTransition && a.effect?.target?.closest?.('.event-list')).length};
    })`)
    assert.equal(theme.messageTransitions, 0, 'message colors must not animate individually')
    assert.equal(theme.rootAnimations.length, 1, 'one root opacity animation handles the theme fade')
    assert.ok(theme.rootAnimations[0].properties.includes('opacity'))
    await evaluate('window.themeTransition.finished')
    await waitFor('!document.documentElement.classList.contains("theme-changing")')
    await evaluate(`(async()=>{for(let i=0;i<8;i++){document.querySelector('.theme-toggle').click();await new Promise(r=>setTimeout(r,20))}await window.themeTransition.finished})()`)
    await waitFor('!document.documentElement.classList.contains("theme-changing")')
    assert.ok(await evaluate(`document.documentElement.dataset.theme===(localStorage.getItem('themePreference')==='system'?(matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'):localStorage.getItem('themePreference'))`), 'rapid switches finish with the latest preference')
    await evaluate('document.querySelector(".emoticon-toggle").click()')
    await waitFor('window.panelTransitions.includes("opacity") && window.panelTransitions.includes("transform")')
    await waitFor('document.querySelectorAll(".emoticon-tabs [role=tab]").length === 1')
    await evaluate('Promise.all(document.querySelector(".emoticon-picker").getAnimations().map(a=>a.finished))')
    await evaluate('document.querySelector("[aria-label=关闭表情面板]").click()')
    assert.ok(await evaluate('document.querySelector(".emoticon-picker").inert && getComputedStyle(document.querySelector(".emoticon-picker")).pointerEvents === "none"'), 'closing immediately disables the panel')
    await waitFor('getComputedStyle(document.querySelector(".emoticon-picker")).display === "none"')
    await evaluate('window.panelTransitions=[];document.querySelector(".emoticon-toggle").click()')
    await waitFor('window.panelTransitions.includes("opacity") && window.panelTransitions.includes("transform")')
    assert.equal(requests, 1, 'cached reopens animate without refetching')
    await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name:'prefers-reduced-motion', value:'reduce' }] })
    const before = await evaluate('window.themeCalls')
    const reducedTarget = await toggle()
    await waitFor(`document.documentElement.dataset.theme === ${JSON.stringify(reducedTarget)} && !document.documentElement.classList.contains('theme-changing')`)
    assert.equal(await evaluate('window.themeCalls'), before, 'reduced motion skips snapshots')
    await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name:'prefers-reduced-motion', value:'no-preference' }] })
    await evaluate('document.startViewTransition=undefined')
    const fallbackTarget = await toggle()
    await waitFor(`document.documentElement.dataset.theme === ${JSON.stringify(fallbackTarget)} && !document.documentElement.classList.contains('theme-changing')`)
    assert.deepEqual(await evaluate('window.motionErrors'), [])
    const report = { theme, panelTransitions:await evaluate('window.panelTransitions'), requests, rapidSwitches:true, reducedMotion:true, fallback:true }
    mkdirSync(join(root,'test-results'),{recursive:true})
    writeFileSync(join(root,'test-results/motion.json'),JSON.stringify(report,null,2))
    console.log('PASS:',JSON.stringify(report))
    clearTimeout(timeout);win.destroy();app.exit(0)
  } catch(error) { console.error(error);app.exit(1) }
})

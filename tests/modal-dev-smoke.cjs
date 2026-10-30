// Exercise the real development renderer: React StrictMode replays effects here, unlike production smoke tests.
const {app,BrowserWindow,ipcMain,session}=require('electron')
const {join}=require('node:path')
const {mkdtempSync,mkdirSync,writeFileSync}=require('node:fs')
const {tmpdir}=require('node:os')
const assert=require('node:assert/strict')
const root=join(__dirname,'..'),results=join(root,'test-results')
process.env.NODE_ENV='development'
app.setPath('userData',mkdtempSync(join(tmpdir(),'laplace-modal-dev-')))
app.disableHardwareAcceleration()
let win,server,loggedIn=true,historyReads=0
const delay=ms=>new Promise(r=>setTimeout(r,ms))
const handle=(name,fn)=>ipcMain.handle(name,async(_, ...args)=>{try{return{ok:true,data:await fn(...args)}}catch(e){return{ok:false,error:e.message}}})
handle('live:watch',()=>[])
handle('auto-send:state',()=>null)
handle('auth:status',()=>loggedIn?{loggedIn:true,user:{uid:123,uname:'测试账号',face:''}}:{loggedIn:false})
handle('auth:logout',()=>{loggedIn=false})
handle('auth:start-qr',()=>({url:'https://example.invalid/offline-qr',key:'offline'}))
handle('auth:poll-qr',()=>({state:'waiting'}))
handle('settings:get',()=>({saveDanmaku:true,saveIntervalSeconds:30}))
handle('settings:update',patch=>({saveDanmaku:true,saveIntervalSeconds:30,...patch}))
handle('history:rooms',()=>{historyReads++;return[]})
const evaluate=code=>win.webContents.executeJavaScript(code)
async function waitFor(code){const until=Date.now()+8000;while(Date.now()<until){if(await evaluate(code))return;await delay(20)}throw Error('Timeout: '+code)}
const click=selector=>evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`)
const timeout=setTimeout(()=>{console.error('development modal test timeout');app.exit(1)},45000)
app.whenReady().then(async()=>{
  try{
    mkdirSync(results,{recursive:true})
    const {createServer}=await import('vite'),{default:react}=await import('@vitejs/plugin-react')
    server=await createServer({configFile:false,mode:'development',root:join(root,'src/renderer'),plugins:[react()],resolve:{alias:{'@shared':join(root,'src/shared')}},server:{host:'127.0.0.1',port:0}})
    await server.listen()
    session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(details,cb)=>cb({cancel:new URL(details.url).hostname!=='127.0.0.1'}))
    win=new BrowserWindow({show:false,width:1100,height:850,webPreferences:{preload:join(root,'out/preload/index.js'),contextIsolation:true,sandbox:true,backgroundThrottling:false,offscreen:true}})
    const errors=[]
    win.webContents.on('console-message',event=>{if(event.level==='error')errors.push(event.message)})
    await win.loadURL(server.resolvedUrls.local[0])
    await waitFor('document.querySelector("[aria-label=打开设置]") && !document.querySelector("[aria-label=打开设置]").disabled')
    await evaluate(`window.dialogEvents=[];for(const name of ['close','cancel'])document.addEventListener(name,e=>{if(e.target.matches('dialog'))window.dialogEvents.push({name,open:e.target.open})},true);
      for(const name of ['showModal','close']){const native=HTMLDialogElement.prototype[name];HTMLDialogElement.prototype[name]=function(...args){window.dialogEvents.push({call:name,open:this.open});return native.apply(this,args)}};void 0`)
    const before=historyReads
    await click('[aria-label=打开设置]')
    await waitFor('document.querySelector(".settings-modal")!==null')
    await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')
    await delay(650)
    const first={open:await evaluate('Boolean(document.querySelector("dialog.modal-dialog")?.open)'),events:await evaluate('window.dialogEvents'),effectReads:historyReads-before}
    writeFileSync(join(results,'modal-dev-initial.json'),JSON.stringify(first,null,2))
    assert.ok(first.effectReads>=2,'the fixture must run StrictMode development effect replay')
    assert.equal(first.open,true,'settings must stay open after development effects settle')
    await click('.settings-modal .modal-actions button')
    await waitFor('!document.querySelector(".settings-modal")')
    for(let i=0;i<3;i++){
      await click('[aria-label=打开设置]');await waitFor('document.querySelector("dialog.modal-dialog")?.open===true');await delay(260)
      assert.equal(await evaluate('Boolean(document.querySelector("dialog.modal-dialog")?.open)'),true)
      await evaluate('document.querySelector("dialog.modal-dialog").dispatchEvent(new Event("cancel",{cancelable:true}))')
      await waitFor('!document.querySelector(".settings-modal")')
    }
    // A genuine browser close still removes its component after the exit animation.
    await click('[aria-label=打开设置]');await waitFor('document.querySelector("dialog.modal-dialog")?.open===true');await delay(260)
    await evaluate('document.querySelector("dialog.modal-dialog").close()')
    await waitFor('!document.querySelector(".settings-modal")')
    await click('[aria-label=退出登录]');await waitFor('document.querySelector(".account-hint")!==null')
    await evaluate('[...document.querySelectorAll(".account button")].find(b=>b.textContent.includes("扫码登录")).click()')
    await waitFor('document.querySelector("dialog[aria-label=扫码登录]")?.open===true');await delay(650)
    assert.ok(await evaluate('document.querySelector("dialog[aria-label=扫码登录]")?.open'))
    await click('dialog[aria-label=扫码登录] .modal-actions button:last-child')
    await waitFor('!document.querySelector("dialog[aria-label=扫码登录]")')
    assert.deepEqual(errors,[])
    const report={strictEffects:true,settingsStaysOpen:true,reopenAndEscape:true,nativeClose:true,loginStaysOpen:true,errors}
    writeFileSync(join(results,'modal-dev.json'),JSON.stringify(report,null,2));console.log('PASS:',JSON.stringify(report));clearTimeout(timeout)
    win.destroy();await server.close();app.exit(0)
  }catch(e){console.error(e);if(win&&!win.isDestroyed())win.destroy();if(server)await server.close();app.exit(1)}
})

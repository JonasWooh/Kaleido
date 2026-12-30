const assert = require('node:assert/strict')
const shot = require('../support/shots.cjs')

// Chromium keeps the zoom for this origin across the windows of a test run.
exports.run = async fixture => {
  const page = fixture.win.webContents
  const zoom = page.getZoomFactor()
  try { await exercise(fixture) } finally { page.setZoomFactor(zoom) }
}

async function exercise({ win, ui, join, data, send }) {
  const photo = label => process.env.KALEIDO_UI_SHOTS && shot(ui, 'toasts-' + label)
  const settle = async () => {
    await ui.frames()
    // The lifetime bar is meant to keep running.
    await ui.wait(`[...document.querySelectorAll('.room-strip-fold,.room-column,.composer-reveal,.toast')]
      .every(el=>!el.getAnimations().some(a=>a.playState==='running'))`)
    await ui.frames()
  }
  const resize = async (w, h, zoom) => {
    win.setSize(w, h)
    win.webContents.setZoomFactor(zoom)
    await ui.wait(`Math.abs(innerWidth - ${w / zoom})<2 && Math.abs(innerHeight - ${h / zoom})<2`)
    await settle()
  }
  const notify = (text, kind) => ui.evaluate(`(async()=>{
    const { toast } = await import('/src/toasts.tsx')
    toast(${JSON.stringify(text)},'error',{duration:120000,kind:${JSON.stringify(kind)},
      action:{label:'在文件夹中显示',run(){ window.toastAction = ${JSON.stringify(text)} }}})
  })()`)
  const clear = async () => {
    await ui.evaluate(`document.querySelectorAll('.toast [aria-label=关闭通知]').forEach(b=>b.click())`)
    await ui.wait('!document.querySelector(".toast-stack")')
  }
  const check = async () => {
    await settle()
    // Only controls actually in the hit-test stack count. At high zoom
    // the chat column can have scrolled its header or footer out of view.
    const covered = await ui.evaluate(`(()=>{
      const stack=document.querySelector('.toast-stack')
      const blocked=[]
      for(const el of document.querySelectorAll('.room-column button,.room-column textarea,.room-column a,.topbar button')){
        if(!el.offsetWidth||el.closest('[hidden],[inert]'))continue
        const {x,y,width,height}=el.getBoundingClientRect(),hits=document.elementsFromPoint(x+width/2,y+height/2)
        if(stack.contains(hits[0])&&hits.some(n=>el.contains(n)))blocked.push(el.className||el.tagName)
      }
      return blocked
    })()`)
    assert.deepEqual(covered, [])
  }
  const reachable = async count => {
    await settle()
    assert.equal(await ui.evaluate(`document.querySelectorAll('.toast button').length`), count)
    const missed = await ui.evaluate(`(async()=>{
      const controls=[...document.querySelectorAll('.toast button')], failed=[]
      for(const el of [...controls,...controls.toReversed()]){
        el.focus()
        await new Promise(resolve=>requestAnimationFrame(resolve))
        const {x,y,width,height}=el.getBoundingClientRect()
        if(document.activeElement!==el||!el.contains(document.elementFromPoint(x+width/2,y+height/2)))failed.push(controls.indexOf(el))
      }
      return failed
    })()`)
    assert.deepEqual(missed, [], 'all actions and close buttons can be focused and hit, in both directions')
  }

  const warning = '直播间 456 等 8 路还可录不足 1 分钟（不足 1 GB 时停录）'
  const long = '录制已保存 /本地录像/' + '纪念日🎈和朋友们/'.repeat(80) + '20261230.mkv'
  await join(456)
  await notify(warning)
  await ui.wait('document.querySelector(".toast-action")')
  for (const zoom of [1, 1.25, 1.5, 1.75, 2]) {
    await resize(720, 480, zoom)
    await check()
    if ([1, 1.25, 2].includes(zoom)) await photo(String(zoom))
  }
  await resize(1100, 680, 1)
  await join(457); await join(458)
  // Different header heights above neighbouring composers leave less
  // shared space for a notice. Keep the recording switch reachable.
  const resizeFirst = key => ui.evaluate(`document.querySelector('.col-resizer').dispatchEvent(
    new KeyboardEvent('keydown',{key:'${key}',bubbles:true,cancelable:true}))`)
  for (let i = 0; i < 4; i++) await resizeFirst('ArrowLeft')
  await ui.wait('document.querySelector(".col-resizer").ariaValueNow==="340"')
  send('room:status', { roomId: 456, state: 'connected', liveStatus: 1, audience: 1234567890 })
  send('player:playback-changed', { mode: 'multi-single', limit: 8, revision: 2,
    rooms: [{ roomId: 456, playing: true, listening: true, title: '电台' }] })
  data.recorder.recordings = [{ roomId: 456, name: '电台', phase: 'recording', auto: true,
    startedAt: Date.now(), bytes: 3300000000, ms: 36000123, files: 2, file: '/录像/测试.flv' }]
  data.recorderPush()
  await ui.wait('document.querySelector(".room-meta .listen-toggle") && document.querySelector(".video-record-time")')
  for (const [w, h] of [[720, 480], [820, 604], [720, 800]]) {
    await resize(w, h, 2)
    await ui.evaluate('document.querySelector(".rooms").scroll({left:0,behavior:"instant"})')
    await check()
    await photo('recording-' + w + '-' + h)
  }
  await resizeFirst('Home')
  send('player:playback-changed', { mode: 'multi-single', limit: 8, revision: 3, rooms: [] })
  data.recorder.recordings = []
  data.recorderPush()
  await resize(1100, 680, 1)
  const last = '.room-slot[data-room-id="458"]'
  await ui.click(last + ' .composer-toggle')
  for (const left of [0, 5000]) {
    await ui.evaluate(`document.querySelector('.rooms').scroll({left:${left},behavior:'instant'})`)
    await check()
  }
  await ui.click(last + ' .composer-toggle')
  await ui.fill(last + ' textarea', '会一直记得这一幕🎈'.repeat(18), 'HTMLTextAreaElement')
  await check()
  await photo('draft')
  await notify(long)
  await notify('恢复等待中的录像时出错')
  await resize(720, 480, 2)
  await reachable(6)
  await clear()
  await notify(long)
  await reachable(2)
  assert(await ui.evaluate(`(()=>{const el=document.querySelector('.toast-text')
    return el.scrollHeight>el.clientHeight&&el.scrollWidth<=el.clientWidth+1&&el.textContent.endsWith('.mkv')})()`))
  await photo('path')
  await clear()
  for (let i = 0; i < 3; i++) {
    await notify(warning + ' ' + i)
    await notify('开播提醒 ' + i + ' · ' + '夜间电台'.repeat(10), 'live')
  }
  await ui.wait('document.querySelectorAll(".toast").length===6')
  await settle()
  assert(await ui.evaluate(`(()=>{
    const [a,b]=[...document.querySelectorAll('.toast-stack')].map(el=>el.getBoundingClientRect())
    return a.top>=b.bottom||a.bottom<=b.top
  })()`))
  await photo('burst')
  await reachable(12)
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' })
  win.webContents.sendInputEvent({ type: 'char', keyCode: '\r' })
  win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' })
  await ui.wait(`window.toastAction===${JSON.stringify(warning + ' 0')}`)
  await clear()
  // A menu's footer used to sit behind the notice sent by saving a
  // layout. Cover a live corner and a recording warning at the same time.
  const page = win.webContents
  page.debugger.attach()
  try {
    await page.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true })
    await ui.click('.layout-chip')
    await ui.wait('document.querySelector(".layout-save input")')
    await ui.settled('.layout-popover')
    await ui.evaluate('document.querySelector(".layout-save input").focus()')
    for (let i = 0; i < 3; i++) {
      await notify(warning + ' · ' + i)
      await notify('开播 ' + i + ' · ' + '夜间电台'.repeat(10), 'live')
    }
    await ui.wait('document.querySelectorAll(".toast").length===6')
    const hit = `(() => { const el=document.activeElement, r=el.getBoundingClientRect()
      return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)) })()`
    await settle()
    assert(await ui.evaluate(`document.activeElement.matches(".layout-save input") && ${hit}`), 'focused field remains visible below the list')
    assert(await ui.evaluate(`(()=>{
      const p=document.querySelector('.layout-popover').getBoundingClientRect()
      return [...document.querySelectorAll('.toast-stack')].every(el=>{
        const r=el.getBoundingClientRect()
        return r.top>=p.bottom && r.height>=el.querySelector('.toast').offsetHeight-1
      })
    })()`), 'each corner has space for a complete notice below the open menu')
    await photo('layout')
    await ui.evaluate('document.querySelector(".toast-action").focus()')
    await ui.wait('!document.querySelector(".layout-popover")')
    await settle()
    assert(await ui.evaluate(`document.activeElement===document.querySelector('.toast-action') && ${hit}`), 'older focused notice stays visible when the menu closes')
    await resize(720, 480, 1.25)
    await ui.click('.layout-chip')
    await ui.wait('document.querySelector(".layout-popover")')
    await ui.settled('.layout-popover')
    await settle()
    const target = await ui.evaluate(`(()=>{
      const b=[...document.querySelectorAll('.toast-action')].find(el=>{
        const r=el.getBoundingClientRect()
        return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
      })
      if (!b) return null
      const r=b.getBoundingClientRect(), px=x=>Math.round(x*${page.getZoomFactor()})
      window.toastAction=undefined
      return { x:px(r.x+r.width/2), y:px(r.y+r.height/2), label:b.closest('.toast').querySelector('.toast-text').textContent }
    })()`)
    assert(target, 'notice is clickable while the menu is open')
    const { x, y, label } = target
    page.sendInputEvent({ type: 'mouseMove', x, y })
    page.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 })
    try {
      await ui.wait('!document.querySelector(".layout-popover")')
      await ui.frames()
    } finally {
      page.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 })
    }
    await ui.wait(`window.toastAction===${JSON.stringify(label)}`, 'closing the list does not move a pressed button')
    await clear()
  } finally { page.debugger.detach() }
  console.log('PASS: notices clear visible chat actions at 100–200%, three rooms, horizontal scroll, growing draft, long text, all twelve buttons in two crowded corners and the open layout menu. A press survives menu dismissal.')
}

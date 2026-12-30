// Interactions that only go wrong while a room is busy or focus is somewhere unexpected (review of 2026-11-20).
const assert = require('node:assert/strict')
const { ipcMain } = require('electron')
const { setTimeout: delay } = require('node:timers/promises')
const { LIVE_RENDER_LIMIT } = require('../support/limits.cjs')
const { until } = require('../support/ui.cjs')

exports.run = async ({ ui, win, send, data, join }) => {
  const slot = id => `.room-slot[data-room-id="${id}"]`
  const said = (roomId, id, uid = 9, text = '弹幕内容') => ({ roomId, id, ts: Date.now(), kind: 'danmaku', uid, uname: uid === 123 ? '测试账号' : `观众${uid}`, text, guardLevel: 0, isAdmin: false })
  // Rows may sit in chunks of the list (MessageRows): find them as descendants, and the newest as the last of the last chunk.
  const rows = id => `document.querySelectorAll('${slot(id)} .event-list [data-event-id]').length`
  const newest = id => `${slot(id)} :is(.event-list > [data-event-id]:last-child, .event-stream > .event-chunk:last-child [data-event-id]:last-child)`
  const fill = async (roomId, count, prefix) => {
    for (let i = 0; i < count; i += 100) send('room:events', [{ roomId, events: Array.from({ length: Math.min(100, count - i) }, (_, k) => said(roomId, `${prefix}-${i + k}`, 10 + (i + k) % 40, `第 ${i + k} 条，带一点长度的内容`)) }])
    await ui.wait(`document.querySelector('${slot(roomId)} [data-event-id="${prefix}-${count - 1}"]')`)
  }
  const one = async (roomId, id) => { send('room:events', [{ roomId, events: [said(roomId, id)] }]); await ui.wait(`document.querySelector('[data-event-id="${id}"]')`); await ui.frames() }
  const escape = target => ui.evaluate(`(${target}).dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',bubbles:true,cancelable:true}));void 0`)
  const key = (code, extra) => ui.evaluate(`window.dispatchEvent(new KeyboardEvent('keydown',{code:'${code}',bubbles:true,cancelable:true,...${JSON.stringify(extra)}}));void 0`)
  // The app's own modifiers (src/shared/keys.ts): Ctrl and Alt on Windows, ⌘ and ⌥⌘ on a Mac.
  const mac = process.platform === 'darwin'
  const primary = mac ? { metaKey: true } : { ctrlKey: true }, roomKey = { altKey: true, metaKey: mac }
  const focusMode = () => ui.evaluate('!!document.querySelector(".app.is-focus")')
  // Both an audience chip and a navigation row format the count as they render. Break just the chosen number,
  // including React's second attempt. Only suppress our injected exception and require the boundary's own log.
  const failCount = async (count, where, trigger, failed) => {
    await ui.evaluate(`(()=>{
      const format=Number.prototype.toLocaleString, log=console.error, fault=new Error('fixture audience formatting')
      Number.prototype.toLocaleString=function(...args){if(this.valueOf()===${count})throw fault;return format.apply(this,args)}
      let caught=false
      console.error=(...args)=>{
        if(args.includes(fault)){
          if(args[0]==='[${where}] render failed')caught=true
          return
        }
        log(...args)
      }
      window.restoreCount=()=>{Number.prototype.toLocaleString=format;console.error=log;delete window.restoreCount;return caught}
    })()`)
    let caught
    try { await trigger(); await ui.wait(`document.querySelector('${failed}')`) }
    finally { caught = await ui.evaluate('window.restoreCount()') }
    assert.equal(caught, true, where + ' handled the render error locally')
  }

  const reducedMotion = await ui.evaluate("matchMedia('(prefers-reduced-motion: reduce)').matches")
  await join(); await join(457)
  await fill(456, 60, 'a'); await fill(457, 60, 'b'); await ui.settled()
  await ui.wait(`document.querySelector('${slot(456)} textarea:not(:disabled)') && document.querySelector('${slot(457)} textarea:not(:disabled)')`)

  await ui.evaluate(`document.querySelector('${slot(456)} .event-list').focus()`)
  await key('KeyF', primary)
  await ui.wait(`document.activeElement.matches('${slot(456)} .room-find input')`)
  await ui.fill('.room-find input', '观众10')
  await ui.wait('document.querySelector(".room-find [role=status]").textContent === "1 / 2"')
  await ui.click('.room-find [aria-label=下一条匹配]')
  await ui.wait('document.querySelector(".room-find [aria-current]").textContent.includes("第 0 条")')
  await ui.fill('.room-find input', '第 59 条')
  await ui.wait('document.querySelector(".room-find mark")?.textContent === "第 59 条"')
  await escape('document.querySelector(".room-find input")')
  await ui.wait('!document.querySelector(".room-find")')
  assert.equal(await ui.evaluate(rows(456)), 60)
  // Tooltips: a followed chat scrolling elsewhere leaves them alone; the hovered row scrolling away ends its own.
  const tooltip = () => ui.evaluate('document.querySelector(".app-tooltip:popover-open")?.textContent')
  const hover = selector => ui.evaluate(`document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new PointerEvent('pointerover',{bubbles:true,pointerType:'mouse'}));void 0`)
  await hover('[aria-label="打开设置"]'); await ui.wait('document.querySelector(".app-tooltip:popover-open")')
  await one(456, 'tip-1'); await one(457, 'tip-2')
  const settingsLabel = process.platform === 'darwin' ? '设置（⌘,）' : '设置（Ctrl+,）'
  assert.equal(await tooltip(), settingsLabel, 'new messages must not dismiss a tooltip outside the scrolling list')
  await ui.evaluate('document.body.dispatchEvent(new PointerEvent("pointerover",{bubbles:true,pointerType:"mouse"}));void 0'); await ui.wait('!document.querySelector(".app-tooltip:popover-open")')
  send('room:events', [{ roomId: 456, events: [said(456, 'tip-3')] }])
  await hover(`${newest(457)} .user-link`)
  await ui.wait('document.querySelector(".app-tooltip:popover-open")', 'a tooltip still appears while another room keeps receiving')
  await one(457, 'tip-4')
  await ui.wait('!document.querySelector(".app-tooltip:popover-open")')

  // Labels and controls cannot be selected by a drag or a double click; what a viewer would copy still can.
  const selectable = selector => ui.evaluate(`getComputedStyle(document.querySelector(${JSON.stringify(selector)})).userSelect`)
  for (const selector of [`${slot(456)} .room-name`, `${slot(456)} .room-sub`, `${slot(456)} .room-meta .chip`, '[aria-label="打开设置"]', `${newest(457)} .ev-time`])
    assert.equal(await selectable(selector), 'none', `${selector} is not text to select`)
  assert.equal(await selectable(`${newest(457)} .text`), 'text', 'a message can be selected and copied')
  assert.notEqual(await selectable(`${slot(456)} textarea`), 'none', 'a text field keeps its selection')
  await ui.frames()

  // The browser draws its own bubble for any `title` under the pointer. Ours keeps the title held until the pointer
  // leaves: through a press, while the text changes, and when a scroll brings another row under a resting pointer.
  const at = selector => ui.evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`)
  const move = point => win.webContents.sendInputEvent({ type: 'mouseMove', ...point })
  const nativeTitle = point => ui.evaluate(`document.elementFromPoint(${point.x},${point.y})?.closest('[title]')?.getAttribute('title') || null`)
  const rest = { x: 4, y: 300 }, shownText = `document.querySelector('.app-tooltip:popover-open')?.textContent`
  // The short hint closest to the window's right edge stays on one line and is shifted inside the window.
  await ui.evaluate(`(()=>{const edge=[...document.querySelectorAll('[title]')].filter(el=>el.title&&el.title.length<=12&&!el.title.includes('\\n')&&el.getBoundingClientRect().width)
    .sort((a,b)=>b.getBoundingClientRect().right-a.getBoundingClientRect().right)[0];edge.id='edge-hint';window.edgeHint=edge.title})()`)
  move(rest); await ui.frames(); move(await at('#edge-hint')); await ui.wait(`${shownText}===window.edgeHint`)
  const bubble = await ui.evaluate(`(()=>{const r=document.querySelector('.app-tooltip').getBoundingClientRect();return {height:r.height,right:r.right,width:innerWidth}})()`)
  assert(bubble.height < 34 && bubble.right <= bubble.width - 7, `a bubble by the right edge keeps its width: ${JSON.stringify(bubble)}`)

  // The same control has room above for one line, but not three. A changing title must switch sides while held.
  const checkHint = async (text, below) => {
    await ui.wait(`${shownText}===${JSON.stringify(text)}`)
    await ui.settled('.app-tooltip')
    const shape = await ui.evaluate(`(()=>{
      const box=document.querySelector('.app-tooltip'), r=box.getBoundingClientRect(), anchor=document.querySelector('#hint-size').getBoundingClientRect()
      return {gap:${below ? 'r.top-anchor.bottom' : 'anchor.top-r.bottom'}, inset:Math.min(r.left,innerWidth-r.right,r.top,innerHeight-r.bottom),
        fits:box.scrollWidth<=box.clientWidth && box.scrollHeight<=box.clientHeight}
    })()`)
    assert(shape.fits && shape.inset >= 7 && Math.abs(shape.gap - 7) < 1, `tooltip fits ${below ? 'below' : 'above'} its control: ${JSON.stringify(shape)}`)
  }
  await ui.evaluate(`(()=>{
    const b=document.createElement('button');b.id='hint-size';b.type='button';b.title='查看抽奖';b.textContent='抽奖'
    b.style.cssText='position:fixed;left:0;top:60px;z-index:99';document.body.append(b)
  })()`)
  move(await at('#hint-size')); await checkHint('查看抽奖', false)
  const conditions = '跨年特别抽奖\n条件：关注主播并发送指定弹幕\n点击在 B 站直播间参与'
  await ui.evaluate(`document.querySelector('#hint-size').title=${JSON.stringify(conditions)};void 0`)
  await checkHint(conditions, true)
  move(rest); await ui.wait('!document.querySelector("#hint-size[data-tip-title]")')
  // Keyboard focus in the opposite corner. A long unbroken filename inside a path wraps in the bubble.
  const pathHint = 'D:\\Kaleido\\Recordings\\2026-12-29_201700_12345678_NewYearLiveConcertFullSessionOriginalQuality.flv'
  await key('Tab', { key: 'Tab' })
  await ui.evaluate(`(()=>{
    const b=document.querySelector('#hint-size');b.style.inset='auto 0 0 auto';b.title=${JSON.stringify(pathHint)}
    b.dispatchEvent(new FocusEvent('focusin',{bubbles:true}))
  })()`)
  await checkHint(pathHint, false)
  await ui.evaluate(`(()=>{const b=document.querySelector('#hint-size');b.dispatchEvent(new FocusEvent('focusout',{bubbles:true}));b.remove()})()`)
  await ui.wait('!document.querySelector(".app-tooltip:popover-open")')

  const toggle = `${slot(456)} .player-toggle`, togglePoint = await at(toggle), toggleTitle = await ui.evaluate(`document.querySelector('${toggle}').title`)
  move(togglePoint); await ui.wait(`${shownText}===${JSON.stringify(toggleTitle)}`)
  await ui.evaluate(`document.querySelector('${toggle}').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerType:'mouse'}));void 0`)
  await ui.wait('!document.querySelector(".app-tooltip:popover-open")')
  assert.equal(await ui.evaluate('document.querySelector(".app-tooltip").textContent'), toggleTitle, 'the bubble keeps its text while it fades out')
  move({ x: togglePoint.x + 1, y: togglePoint.y }); await delay(450)
  assert.equal(await nativeTitle(togglePoint), null, 'a pressed control must not hand its title back to the browser')
  assert.equal(await ui.evaluate('!!document.querySelector(".app-tooltip:popover-open")'), false, 'a dismissed bubble stays away until the pointer leaves')
  move(rest); await ui.wait(`document.querySelector('${toggle}').title===${JSON.stringify(toggleTitle)}`)

  send('room:status', { roomId: 456, state: 'connected', audience: 5000 })
  // The connecting chip leaves on this same update. Its exit moves the audience chip under a stationary pointer.
  await ui.wait(`!document.querySelector('${slot(456)} .room-meta .conn') && [...document.querySelectorAll('${slot(456)} .room-meta .chip')].some(chip=>chip.title==='房间观众 5,000')`)
  await ui.evaluate(`[...document.querySelectorAll('${slot(456)} .room-meta .chip')].find(chip=>chip.title==='房间观众 5,000').id='watched-chip';void 0`)
  const chipPoint = await at('#watched-chip')
  move(chipPoint); await ui.wait(`${shownText}==='房间观众 5,000'`)
  send('room:status', { roomId: 456, state: 'connected', audience: 5001 })
  await ui.wait(`${shownText}==='房间观众 5,001'`)
  assert.equal(await nativeTitle(chipPoint), null, 'a title that changes while hovered stays with the styled bubble')
  move(rest); await ui.wait(`document.querySelector('#watched-chip').title==='房间观众 5,001'`)

  const namePoint = await at(`${newest(456)} .user-link`)
  move(namePoint); await ui.wait(`${shownText}?.startsWith('查看')`)
  for (const id of ['tip-5', 'tip-6']) {
    await one(456, id); await ui.frames()
    assert.equal(await nativeTitle(namePoint), null, 'a row scrolled under a resting pointer must not show the browser bubble')
  }
  await ui.wait(`${shownText}?.startsWith('查看')`, 'the row that came to rest under the pointer gets the styled bubble')
  move(rest); await ui.wait('!document.querySelector(".app-tooltip:popover-open") && !document.querySelector("[data-tip-title]")')
  // A title the app takes away while it is held is not given back when the pointer leaves. Until 2026-12-17 it was:
  // React's removal of a title we had already removed changed nothing, and 「回到顶部」 came back on 「我的收藏」.
  await ui.evaluate(`(()=>{const b=document.createElement('button');b.id='tip-gone';b.type='button';b.title='回到顶部';b.textContent='我的收藏';b.style.cssText='position:fixed;left:240px;top:240px;z-index:99';document.body.append(b)})()`)
  move(await at('#tip-gone')); await ui.wait(`${shownText}==='回到顶部'`)
  await ui.evaluate(`document.querySelector('#tip-gone').removeAttribute('title');void 0`)
  await ui.wait('!document.querySelector(".app-tooltip:popover-open")', 'a title taken away ends its bubble')
  move(rest); await ui.wait('!document.querySelector("[data-tip-title]")')
  assert.equal(await ui.evaluate(`document.querySelector('#tip-gone').hasAttribute('title')`), false, 'a title taken away while held stays away')
  await ui.evaluate(`document.querySelector('#tip-gone').remove();void 0`)

  // Context menu: survives new messages in its own and other rooms; the user's wheel closes it.
  const menu = () => ui.evaluate('!!document.querySelector(".message-menu:popover-open")')
  await ui.evaluate(`(()=>{const row=document.querySelector('[data-event-id="a-59"]'),r=row.getBoundingClientRect();row.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.x+30,clientY:r.y+8}))})()`)
  await ui.wait('document.querySelector(".message-menu:popover-open")')
  await one(456, 'menu-1'); await one(457, 'menu-2')
  assert.equal(await menu(), true, 'new messages must not close the message menu')
  await ui.evaluate(`document.querySelector('${slot(456)} .event-list').dispatchEvent(new WheelEvent('wheel',{bubbles:true,deltaY:-40}));void 0`)
  await ui.wait('!document.querySelector(".message-menu")')

  // +1 in flight is a state of the list: no row is touched, so none re-renders.
  let releaseRepeat
  data.sendOutcome = new Promise(resolve => { releaseRepeat = resolve })
  // The buttons themselves belong to the list and move to the row pointed at (MessageActions.tsx): that is not a row
  // being rewritten, so what happens inside their place is not counted. Nor is the mark a row gets when its entrance
  // ends (data-entered, MessageRows): that is the row's own clock, and it fell in this window whenever a step ran a few
  // milliseconds longer.
  await ui.evaluate(`(()=>{window.__rowChanges=0;window.__rowObserver=new MutationObserver(list=>{window.__rowChanges+=list.filter(m=>m.target.closest('[data-event-id]')&&!m.target.closest('.message-actions')&&m.attributeName!=='data-entered').length});
    window.__rowObserver.observe(document.querySelector('${slot(456)} .event-list'),{subtree:true,attributes:true,childList:true})})()`)
  await ui.hover(`${slot(456)} [data-event-id="a-59"]`)
  await ui.click(`${slot(456)} [data-event-id="a-59"] [aria-label=加一发送相同弹幕]`)
  await ui.wait(`document.querySelector('${slot(456)} .event-list[data-repeating]')`)
  await ui.wait(`document.querySelector('${slot(456)} [data-event-id="a-59"] [aria-description="正在发送 +1…"] .spin')`)
  await ui.hover(`${slot(456)} [data-event-id="a-58"]`)
  await ui.wait(`document.querySelector('${slot(456)} [data-event-id="a-58"] [aria-label=加一发送相同弹幕]')`)
  // The waiting +1 still takes the pointer, so its title can say why (chat.cjs presses it); it is marked, not disabled.
  assert.equal(await ui.evaluate(`document.querySelector('${slot(456)} [data-event-id="a-58"] [aria-label=加一发送相同弹幕]').getAttribute('aria-disabled')`), 'true')
  releaseRepeat({}); await ui.wait(`!document.querySelector('${slot(456)} .event-list[data-repeating]')`)
  assert.equal(await ui.evaluate('window.__rowObserver.disconnect();window.__rowChanges'), 0, '+1 must not rewrite message rows')
  data.sendOutcome = {}

  // Routine send results take no layout space: the chat list keeps its height from submit to echo.
  const listHeight = () => ui.evaluate(`document.querySelector('${slot(456)} .event-list').clientHeight`)
  send('room:events', [{ roomId: 456, events: [said(456, 'repeat-echo', 123, '第 59 条，带一点长度的内容')] }])
  await ui.wait(`document.querySelector('${slot(456)} .send-row > .send-status.ok')?.textContent==='+1 已出现在直播间'`); await ui.frames()
  const before = await listHeight()
  await ui.fill(`${slot(456)} .danmaku-input textarea`, '回显测试', 'HTMLTextAreaElement')
  await ui.wait(`!document.querySelector('${slot(456)} [aria-label=发送弹幕]').disabled`)
  await ui.evaluate(`document.querySelector('${slot(456)} .danmaku-input').requestSubmit();void 0`)
  await ui.wait(`document.querySelector('${slot(456)} .send-row > .send-status.pending')`); await ui.frames()
  assert.equal(await listHeight(), before, 'waiting for the echo must not resize the chat list')
  send('room:events', [{ roomId: 456, events: [said(456, 'echo', 123, '回显测试')] }])
  await ui.wait(`document.querySelector('${slot(456)} .send-row > .send-status.ok')`); await ui.frames()
  assert.equal(await listHeight(), before, 'the arrived echo must not resize the chat list')

  // Escape closes the topmost pop-up wherever keyboard focus is.
  const pickerOpen = () => ui.evaluate(`document.querySelector('${slot(456)} .emoticon-toggle').getAttribute('aria-expanded')==='true'`)
  await ui.click(`${slot(456)} .emoticon-toggle`); await ui.wait(`document.querySelector('${slot(456)} .emoticon-picker:not([hidden])')`)
  await ui.evaluate(`document.querySelector('${slot(456)} .danmaku-input textarea').focus()`); await escape('document.activeElement')
  await ui.wait(`document.querySelector('${slot(456)} .emoticon-toggle').getAttribute('aria-expanded')==='false'`)
  await ui.click('[aria-label=布局方案]'); await ui.wait('document.querySelector(".layout-popover")')
  await ui.evaluate('document.activeElement.blur()'); await escape('document.body')
  await ui.wait('!document.querySelector(".layout-popover")')

  // Re-opening an open room by link: no placeholder column, no lookup, just the spotlight.
  const joins = data.joins.length, width = await ui.evaluate(`document.querySelector('${slot(456)}').getBoundingClientRect().width`)
  await ui.evaluate(`(()=>{window.__placeholder=false;window.__placeholderObserver=new MutationObserver(()=>{if(document.querySelector('.room-placeholder'))window.__placeholder=true});
    window.__placeholderObserver.observe(document.querySelector('.rooms'),{childList:true})})()`)
  await ui.fill('.join-form input', 'https://live.bilibili.com/456'); await ui.evaluate('document.querySelector(".join-form").requestSubmit()')
  await ui.wait(`document.querySelector('${slot(456)}').classList.contains('is-spotlight')===${!reducedMotion}`); await ui.frames()
  assert.equal(await ui.evaluate('window.__placeholderObserver.disconnect();window.__placeholder'), false, 'an open room asked for by link gets no placeholder column')
  assert.equal(data.joins.length, joins); assert.equal(await ui.evaluate(`document.querySelector('${slot(456)}').getBoundingClientRect().width`), width)
  await ui.settled()

  // A column resized since the last reorder must not slide when a room is added.
  await ui.evaluate(`document.querySelector('${slot(456)} .col-resizer').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true,cancelable:true}));void 0`)
  await ui.settled()
  await ui.evaluate(`(()=>{window.__shift=0;const el=document.querySelector('${slot(457)}'),start=performance.now();
    (function tick(){window.__shift=Math.max(window.__shift,Math.abs(new DOMMatrixReadOnly(getComputedStyle(el).transform).m41));if(performance.now()-start<700)requestAnimationFrame(tick)})()})()`)
  await join(458); await delay(450)
  assert(await ui.evaluate('window.__shift') < 1, 'an unmoved column must not animate from a stale position')
  await fill(458, 20, 'c'); await ui.settled()

  // SC chips drain on the compositor, not through a per-frame style change of the button.
  send('room:events', [{ roomId: 458, events: [{ roomId: 458, id: 'sc-drain', kind: 'superchat', ts: Date.now(), uid: 77, uname: '老板', text: '醒目留言', price: 30 }] }])
  await ui.wait(`document.querySelector('${slot(458)} .sc-chip') && !document.querySelector('${slot(458)} .sc-chip').getAnimations().some(a=>a.playState==='running')`)
  assert.deepEqual(await ui.evaluate(`(()=>{const chip=document.querySelector('${slot(458)} .sc-chip'),a=chip.getAnimations({subtree:true}).find(a=>a.animationName==='sc-drain');
    return [a.effect.pseudoElement,a.effect.getKeyframes().map(k=>Object.keys(k).includes('transform')).every(Boolean)]})()`), ['::before', true])

  // A detail stays open for clicks inside it. Another chip replaces it in one click; other rooms dismiss it.
  send('room:events', [{ roomId: 458, events: [{ roomId: 458, id: 'sc-more', kind: 'superchat', ts: Date.now(), uid: 78, uname: '另一位', text: '另一条留言', price: 50 }] }])
  const sc = id => `${slot(458)} .sc-chip[data-sc-id="${id}"]`
  const detail = id => `document.querySelector('${slot(458)} .sc-detail:not([data-closing]) [data-event-id="${id}"]')`
  await ui.click(sc('sc-drain'))
  await ui.wait(detail('sc-drain'))
  // A chip is a button that says whether its SC is open; Esc closes it from the keyboard, the focus staying on the chip.
  assert.equal(await ui.evaluate(`(()=>{const chip=document.querySelector('${sc('sc-drain')}');return [chip.getAttribute('role'),chip.getAttribute('aria-expanded'),chip.parentElement.getAttribute('role')].join()})()`), ',true,')
  await ui.evaluate(`document.querySelector('${sc('sc-drain')}').focus();window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));void 0`)
  await ui.wait(`!document.querySelector('${slot(458)} .sc-detail')`)
  assert.deepEqual(await ui.evaluate(`[document.activeElement===document.querySelector('${sc('sc-drain')}'),document.querySelector('${sc('sc-drain')}').getAttribute('aria-expanded')]`), [true, 'false'])
  await ui.click(sc('sc-drain'))
  await ui.wait(detail('sc-drain'))
  await ui.click(`${slot(458)} .sc-detail .ev-sc`)
  await ui.frames()
  assert.equal(await ui.evaluate(`!!${detail('sc-drain')}`), true)
  await ui.click(sc('sc-more'))
  await ui.wait(detail('sc-more'))
  await ui.click(sc('sc-more'))
  await ui.wait(`!document.querySelector('${slot(458)} .sc-detail')`)
  // Removed by the room's admins: it leaves the strip, and its card in the message list stays, marked.
  const listCard = `${slot(458)} .event-list .ev-sc[data-event-id="sc-more"]`
  assert.equal(await ui.evaluate(`!!document.querySelector('${listCard}') && !document.querySelector('${listCard}.is-deleted')`), true)
  send('room:events', [{ roomId: 458, events: [{ roomId: 458, id: 'sc-more-gone', kind: 'superchat-delete', ts: Date.now(), ids: ['sc-more'] }] }])
  await ui.wait(`document.querySelector('${listCard}.is-deleted')?.querySelector('.sc-status')?.textContent==='已删除' && !document.querySelector('${sc('sc-more')}:not(.is-leaving)')`)
  await ui.click(sc('sc-drain'))
  await ui.wait(detail('sc-drain'))
  // Focus mode: Alt+digit moves focus to that room and its input instead of expanding a hidden composer behind it.
  await ui.click(`${slot(457)} .composer-toggle`); await ui.wait(`document.querySelector('${slot(457)} .composer.is-collapsed')`)
  await ui.wait(`!document.querySelector('${slot(458)} .sc-detail')`)
  // Rows keep their arrival class while mounted. Once they have animated in, coming back from a hidden column must not
  // start them again: leaving focus mode would otherwise fade in every row of every other room at once.
  for (let i = 0; i < 6; i++) await one(457, `entered-${i}`)
  await ui.wait(`!document.querySelector('${slot(457)} .event-list').getAnimations({subtree:true}).some(a=>a.animationName==='ev-in')`)
  assert.equal(await ui.evaluate(`document.querySelectorAll('${slot(457)} .event-list .ev-new[data-event-id^="entered-"]').length`), 6)
  await ui.evaluate(`(()=>{window.rowEntrances=[];document.addEventListener('animationstart',e=>{if(e.target.matches('.event-list .ev-new[data-event-id]'))window.rowEntrances.push(e.target.dataset.eventId)})})()`)
  await ui.click(`${slot(456)} .focus-toggle`); await ui.wait('document.querySelector(".app.is-focus")')
  // A column renders for its own room only. A hidden one is not subscribed to messages, so anything that rendered it
  // would show: typing a room number and another room's status push must not; its own status still gets through.
  const meta = id => `document.querySelector('${slot(id)} .room-meta').textContent`
  await ui.settled(); await delay(150) // the hidden column's own last render: it has just learned that it is off screen
  send('room:events', [{ roomId: 457, events: [said(457, 'asleep-1')] }]); await delay(150)
  assert.equal(await ui.evaluate('!!document.querySelector("[data-event-id=asleep-1]")'), false, 'a hidden column sleeps')
  // The top bar is out of sight in focus mode, but its input is still there and still reacts.
  const typeRoom = text => ui.evaluate(`(()=>{const el=document.querySelector('.join-form input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(text)});el.dispatchEvent(new Event('input',{bubbles:true}));return document.querySelector('.join-form [type=submit]').disabled})()`)
  assert.deepEqual([await typeRoom('45'), await typeRoom('')], [false, true], 'the join box keeps its own text')
  send('room:status', { roomId: 456, state: 'connected', audience: 5021 }); await ui.wait(`${meta(456)}.includes('5,021')`); await ui.frames()
  assert.equal(await ui.evaluate('!!document.querySelector("[data-event-id=asleep-1]")'), false, 'typing in the top bar and another room\'s status must not render a column')
  send('room:status', { roomId: 457, state: 'connected', audience: 7043 }); await ui.wait(`${meta(457)}.includes('7,043')`, 'a hidden column still follows its own room status')
  // Hidden columns that kept receiving catch up in order and at the bottom when they come back.
  for (let i = 0; i < 600; i += 100) send('room:events', [{ roomId: 458, events: Array.from({ length: 100 }, (_, k) => said(458, `late-${i + k}`, 30, `聚焦期间到达的第 ${i + k} 条`)) }])
  await key('Digit3', roomKey)
  await ui.wait(`document.querySelector('.room-slot.is-focused')?.dataset.roomId==='458' && document.activeElement===document.querySelector('${slot(458)} .danmaku-input textarea')`)
  assert.equal(await ui.evaluate(`!!document.querySelector('${slot(457)} .composer.is-collapsed')`), true, 'a hidden room keeps its collapsed composer')
  await ui.wait(`${rows(458)}===${LIVE_RENDER_LIMIT} && document.querySelector('[data-event-id="late-599"]')`)
  assert.deepEqual(await ui.evaluate(`(()=>{const list=document.querySelector('${slot(458)} .event-list'),ids=[...list.querySelectorAll('[data-event-id]')].map(el=>el.dataset.eventId);
    return [ids.every((id,i)=>id==='late-'+(i+${600 - LIVE_RENDER_LIMIT})),list.scrollHeight-list.scrollTop-list.clientHeight<2]})()`), [true, true])

  // Escape in focus mode: the pop-up first, focus mode only after it. A modal dialog keeps Escape to itself.
  await ui.click(`${slot(458)} .emoticon-toggle`); await ui.wait(`document.querySelector('${slot(458)} .emoticon-picker:not([hidden])')`)
  await ui.evaluate(`document.querySelector('${slot(458)} .danmaku-input textarea').focus()`); await escape('document.activeElement')
  await ui.wait(`document.querySelector('${slot(458)} .emoticon-toggle').getAttribute('aria-expanded')==='false'`)
  assert.equal(await focusMode(), true, 'Escape closes the picker before it leaves focus mode')
  assert.equal(await pickerOpen(), false)
  // With focus on the page, reconnect the visible room, never the first hidden column.
  const refreshed = []
  ipcMain.handle('room:refresh', (_event, id) => { refreshed.push(id); return { ok: true } })
  try {
    await ui.evaluate('document.activeElement.blur();void 0')
    await key('KeyR', roomKey)
    await ui.frames()
    assert.deepEqual(refreshed, [458])
  } finally { ipcMain.removeHandler('room:refresh') }
  await key('Comma', primary); await ui.wait('document.querySelector("dialog[open] .settings-modal")'); await ui.settled('dialog[open]')
  // Native dialog backdrops are pseudo-elements. Reading the panel's own style misses their blur.
  if (mac) assert.equal(await ui.evaluate('getComputedStyle(document.querySelector("dialog[open]"), "::backdrop").backdropFilter'), 'none', 'settings keep video layers separate on macOS')
  await ui.click('[data-settings-tab="filters"]')
  await ui.fill('#blocked-keywords', '还没保存', 'HTMLTextAreaElement')
  await ui.fill('[aria-label=查找设置]', '录制')
  await ui.click('.settings-matches [role=option]')
  await ui.wait('document.activeElement.textContent === "录像"')
  for (const [query, title] of [['睡眠定时', '播放与声音'], ['保存刚才一分钟', '回看'], ['换一路', '监控室']]) {
    await ui.fill('[aria-label=查找设置]', query)
    await ui.wait(`document.querySelector('.settings-matches [role=option]')?.innerText.includes('${query}')`)
    if (process.env.KALEIDO_UI_SHOTS && query === '睡眠定时') await require('../support/shots.cjs')(ui,'find-feature')
    await ui.click('.settings-matches [role=option]')
    await ui.wait(`document.activeElement.matches('.guide-list dt') && document.activeElement.textContent === '${title}'`)
  }
  await ui.fill('[aria-label=查找设置]', '屏蔽抽奖')
  await ui.click('.settings-matches [role=option]')
  await ui.wait('document.activeElement.textContent === "屏蔽"')
  await key('Comma', primary); await ui.frames()
  assert.equal(await ui.evaluate("document.querySelector('#blocked-keywords')?.value"), '还没保存', 'Ctrl+, keeps the open settings draft')
  // With something unsaved, Esc and the backdrop ask in place of 取消 / 保存 instead of dropping it; Esc again goes back
  // to the field. Only 放弃修改 (or 取消) closes.
  const leaveAsked = 'document.querySelector(".settings-leave-confirm")?.textContent==="有未保存的修改"'
  await ui.evaluate("document.querySelector('#blocked-keywords').focus();void 0")
  await ui.evaluate("window.cancels=[];window.closes=0;const d=document.querySelector('dialog[open]');d.addEventListener('cancel',e=>window.cancels.push(e.cancelable));d.addEventListener('close',()=>window.closes++);void 0")
  const pressEscape = () => { for (const type of ['keyDown', 'keyUp']) win.webContents.sendInputEvent({ type, keyCode: 'Escape' }) }
  const settingsOpen = "!!document.querySelector('dialog[open] .settings-modal')"
  // Esc inside the dialog is refused at keydown, before it becomes the browser's close request: the dialog never
  // closes and reopens, not even on the third Esc (no click in between, when the browser's request cannot be refused).
  for (const round of [1, 2]) {
    pressEscape()
    await ui.wait(`${leaveAsked} && document.activeElement?.textContent==="继续编辑" && ${settingsOpen}`)
    if (round === 1) {
      assert.equal(await ui.evaluate(`${settingsOpen} && document.querySelector('#blocked-keywords').value`), '还没保存', 'Esc keeps an unsaved draft')
      assert.equal(await focusMode(), true, 'Escape inside a dialog must not leave focus mode behind it')
    }
    pressEscape()
    await ui.wait(`!document.querySelector(".settings-leave-confirm") && document.activeElement?.id==="blocked-keywords" && ${settingsOpen}`)
  }
  assert.deepEqual(await ui.evaluate('[window.cancels, window.closes]'), [[], 0], 'Esc inside the dialog never closes and reopens it')
  // With focus outside the dialog (on the page body) Esc reaches it as the browser's close request. Without a click
  // since opening that cannot be refused: the dialog closes and comes back as it was, focus on 继续编辑 included.
  // Right after a click it is refused outright.
  await ui.evaluate('document.activeElement.blur();void 0')
  pressEscape()
  await ui.wait(`${leaveAsked} && document.activeElement?.textContent==='继续编辑' && ${settingsOpen}`)
  pressEscape()
  await ui.wait(`!document.querySelector('.settings-leave-confirm') && ${settingsOpen}`)
  const box = await ui.evaluate("(()=>{const r=document.querySelector('#blocked-keywords').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()")
  for (const type of ['mouseDown', 'mouseUp']) win.webContents.sendInputEvent({ type, x: box.x, y: box.y, button: 'left', clickCount: 1 })
  await ui.wait("document.activeElement?.id==='blocked-keywords'")
  await ui.evaluate('document.activeElement.blur();void 0')
  pressEscape()
  await ui.wait(`${leaveAsked} && document.activeElement?.textContent==='继续编辑' && ${settingsOpen}`)
  assert.deepEqual(await ui.evaluate('window.cancels'), [false, true], 'both ways the browser\'s Esc reaches the dialog are covered')
  assert.equal(await ui.evaluate(`document.querySelector('#blocked-keywords').value`), '还没保存')
  pressEscape()
  await ui.wait(`!document.querySelector('.settings-leave-confirm') && ${settingsOpen}`)
  await ui.evaluate('document.activeElement.blur();document.querySelector("dialog[open]").click();void 0')
  await ui.wait(leaveAsked)
  assert.equal(await ui.evaluate('!!document.querySelector("dialog[open] .settings-modal")'), true, 'a click on the backdrop keeps an unsaved draft')
  await ui.button('.settings-modal .confirm-actions', '放弃修改')
  await ui.wait('!document.querySelector(".settings-modal")')
  assert.equal(await focusMode(), true, 'leaving the dialog must not leave focus mode behind it')
  // Nothing changed: Esc closes at once, as before.
  await key('Comma', primary); await ui.wait('document.querySelector("dialog[open] .settings-modal")'); await ui.settled('dialog[open]')
  assert.notEqual(await ui.evaluate("document.querySelector('#blocked-keywords')?.value"), '还没保存', 'a discarded draft does not come back')
  for (const type of ['keyDown', 'keyUp']) win.webContents.sendInputEvent({ type, keyCode: 'Escape' })
  await ui.wait('!document.querySelector(".settings-modal")')
  assert.equal(await focusMode(), true)

  // Real mouse presses grant browser activation. Run after the dialog checks that need an inactive page.
  await ui.settled('.is-focused .composer')
  const sizes = () => ui.evaluate(`(()=>{const room=document.querySelector('.room-slot.is-focused'), row=room.querySelector('.composer .send-row')
    return [room.querySelector('.room-column').offsetWidth,row.offsetHeight,getComputedStyle(row).display]})()`)
  const dragDivider = async (axis, dx, dy) => {
    const start = await at('.focus-divider-' + axis)
    move(start); await ui.frames()
    win.webContents.sendInputEvent({ type: 'mouseDown', ...start, button: 'left', clickCount: 1 })
    const end = { x: start.x + dx, y: start.y + dy }
    win.webContents.sendInputEvent({ type: 'mouseMove', ...end, button: 'left', modifiers: ['leftButtonDown'] })
    await ui.frames()
    win.webContents.sendInputEvent({ type: 'mouseUp', ...end, button: 'left', clickCount: 1 })
    await ui.frames()
  }
  const [initialWidth] = await sizes()
  assert.deepEqual(await sizes(), [initialWidth, 96, 'grid'])
  const draftField = slot(458) + ' .danmaku-input textarea'
  await ui.fill(draftField, '拖动时保留草稿', 'HTMLTextAreaElement')
  await ui.evaluate(`document.querySelector('${draftField}').focus()`)
  await dragDivider('height', 0, 32)
  assert.deepEqual(await sizes(), [initialWidth, 64, 'flex'])
  await dragDivider('height', 0, -78)
  await dragDivider('width', -64, 0)
  assert.deepEqual(await sizes(), [initialWidth + 64, 144, 'grid'])
  assert.equal(await ui.evaluate('document.activeElement.value'), '拖动时保留草稿')
  await ui.fill(draftField, '', 'HTMLTextAreaElement')
  // Constrain the slot without changing the stored preference.
  await ui.evaluate("document.querySelector('.is-focused.room-slot').style.flex='0 0 800px';void 0")
  await ui.wait("document.querySelector('.is-focused .room-column').offsetWidth===320")
  await ui.evaluate("document.querySelector('.is-focused.room-slot').style.removeProperty('flex');void 0")
  await ui.wait(`document.querySelector('.is-focused .room-column').offsetWidth===${initialWidth + 64}`)
  await ui.click(slot(458) + ' .composer-toggle')
  await ui.wait('!document.querySelector(".focus-divider-height").offsetHeight')
  await ui.click(slot(458) + ' .composer-toggle')
  await ui.settled('.is-focused .composer')
  assert.deepEqual(await sizes(), [initialWidth + 64, 144, 'grid'])

  // 窗口全屏 shows the window's own state, which the main process reports (windowFullscreen.ts). Switching the focused
  // room keeps it: until 2026-12-17 the old room's stage left full screen as it unmounted, and the next one said
  // 「窗口全屏」 either way. Leaving focus still ends a full screen entered here (checked where focus is left below).
  const fullscreenAsks = []
  let windowFullscreen = false
  ipcMain.removeHandler('window:fullscreen')
  ipcMain.handle('window:fullscreen', (_event, on) => {
    fullscreenAsks.push(on ?? null)
    if (typeof on === 'boolean' && on !== windowFullscreen) { windowFullscreen = on; send('window:fullscreen-changed', on) }
    return { ok: true, data: windowFullscreen }
  })
  const stageFullscreen = (id, label) => `document.querySelector('.room-slot.is-focused')?.dataset.roomId==='${id}' && document.querySelector('${slot(id)} .focus-bar [aria-label="${label}"]')`
  await ui.click(`${slot(458)} .focus-bar [aria-label="窗口全屏"]`)
  await ui.wait(stageFullscreen(458, '退出窗口全屏'))
  await key('Digit1', roomKey); await ui.wait(stageFullscreen(456, '退出窗口全屏'))
  await key('Digit3', roomKey); await ui.wait(stageFullscreen(458, '退出窗口全屏'))
  assert.deepEqual(await sizes(), [initialWidth + 64, 144, 'grid'], 'focus layout follows the viewer across rooms')
  await ui.evaluate(`document.querySelectorAll('.focus-divider').forEach(el=>el.dispatchEvent(new MouseEvent('dblclick',{bubbles:true})))`)
  assert.deepEqual(await sizes(), [initialWidth, 96, 'grid'])

  assert.deepEqual(fullscreenAsks, [true], 'switching the focused room keeps the window full screen')

  // What leaves stays for its exit, inert and still saying what it said, and is gone right after.
  await ui.evaluate(`(()=>{window.leavers=[];new MutationObserver(list=>{for(const m of list)if(m.target.dataset.leaving!==undefined)window.leavers.push(m.target.className.split(' ').slice(0,2).join('.')+'|'+(m.target.inert?'inert|':'|')+m.target.textContent.slice(0,12))})
    .observe(document.body,{subtree:true,attributes:true,attributeFilter:['data-leaving']})})()`)
  await ui.click('.focus-navigation-trigger'); await ui.wait('document.querySelector(".focus-navigation .focus-navigation-rooms")')
  send('room:status', { roomId: 457, state: 'connected', liveStatus: 1 })
  await ui.wait('document.querySelector(".focus-navigation [data-preview-room=\\"457\\"] [title=\\"房间观众 7,043\\"]")')
  send('room:status', { roomId: 457, state: 'connected', audience: 7044 })
  await ui.wait('document.querySelector(".focus-navigation [data-preview-room=\\"457\\"] [title=\\"房间观众 7,044\\"]")')
  await ui.click('.focus-navigation [aria-label=收起直播导航]'); await ui.wait('!document.querySelector(".focus-navigation")')
  // Only the newly opened navigation formats this already-shown count. The focused column stays mounted.
  await ui.fill(draftField, '导航出错时保留草稿', 'HTMLTextAreaElement')
  await failCount(7044, 'focus-navigation', () => ui.click('.focus-navigation-toolbar'), '.focus-navigation [role=alert]')
  assert.equal(await ui.evaluate(`document.querySelector('${draftField}').value`), '导航出错时保留草稿')
  await ui.button('.focus-navigation', '重试')
  await ui.wait('document.querySelector(".focus-navigation .focus-navigation-rooms")')
  await ui.click('.focus-navigation [aria-label=收起直播导航]'); await ui.wait('!document.querySelector(".focus-navigation")')
  await ui.fill(draftField, '', 'HTMLTextAreaElement')
  send('room:status', { roomId: 458, state: 'reconnecting', message: '连接中断，正在重连' }); await ui.wait(`document.querySelector('${slot(458)} .room-warn') && document.querySelector('${slot(458)} .chip.conn')`)
  send('room:status', { roomId: 458, state: 'connected' }); await ui.wait(`!document.querySelector('${slot(458)} .room-warn') && !document.querySelector('${slot(458)} .chip.conn')`)
  const leavers = await ui.evaluate('window.leavers')
  assert(leavers.some(item => item.startsWith('focus-navigation|inert|')), `the navigation panel slides out before it unmounts: ${leavers}`)
  assert(leavers.includes('room-warn||连接中断，正在重连') && leavers.some(item => item.startsWith('chip.conn||')), `header notices fade out with their text: ${leavers}`)

  await escape('document.body'); await ui.wait('!document.querySelector(".app.is-focus")')
  await require('../support/ui.cjs').until(() => fullscreenAsks.length === 2, 'leaving focus ends the full screen entered there')
  assert.deepEqual([fullscreenAsks, windowFullscreen], [[true, false], false])
  ipcMain.removeHandler('window:fullscreen'); ipcMain.handle('window:fullscreen', () => ({ ok: true, data: false }))
  await ui.wait('document.querySelector("[data-event-id=asleep-1]")'); await ui.frames()
  assert.deepEqual((await ui.evaluate('window.rowEntrances')).filter(id => id.startsWith('entered-')), [],
    'rows that already animated in stay still when their hidden column returns')

  // Entering and leaving focus by hand is one movement: the room's parts are named for the length of the transition
  // and nothing is left behind. The fixture switches view transitions off; this stretch runs with them on.
  await ui.evaluate(`(()=>{delete document.startViewTransition;window.focusParts=new Set();window.focusPartsObserver=new MutationObserver(list=>{for(const m of list)if(m.target.dataset.focusPart)window.focusParts.add(m.target.dataset.focusPart)})
    window.focusPartsObserver.observe(document.documentElement,{subtree:true,attributes:true,attributeFilter:['data-focus-part']})})()`)
  assert.equal(await ui.evaluate('typeof document.startViewTransition'), 'function')
  const morphed = () => ui.evaluate('(()=>{const seen=[...window.focusParts].sort();window.focusParts.clear();return seen})()')
  // The measured values live in a style sheet of their own and never as custom properties on the root element:
  // changing one of those restyles the whole document, every message row included.
  const leftovers = () => ui.evaluate(`(()=>{const root=document.documentElement;return [document.querySelectorAll('[data-focus-part],[data-focus-dest],.focus-still').length,/focus-|view-/.test(root.className),document.querySelector('style[data-focus-morph]')?.textContent??'',[...root.style].filter(name=>/^--(focus|theme)/.test(name)).join()]})()`)
  await ui.click(`${slot(456)} .room-header .focus-toggle`)
  await ui.wait(`document.querySelector('${slot(456)}.is-focused .focus-player .player-surface') && !document.documentElement.classList.contains('focus-morphing')`)
  const expectedFocusParts = reducedMotion ? [] : ['actions', 'avatar', 'bar', 'chat', 'name', 'topbar', 'video']
  assert.deepEqual(await morphed(), expectedFocusParts, 'focus entry respects the system motion preference')
  assert.deepEqual(await leftovers(), [0, false, '', ''], 'the transition leaves no names, frames, classes or styles behind')
  await ui.click(`${slot(456)} .focus-exit`)
  await ui.wait('!document.querySelector(".app.is-focus") && !document.documentElement.classList.contains("focus-morphing")')
  assert.deepEqual(await morphed(), expectedFocusParts, 'focus exit respects the system motion preference')
  assert.deepEqual(await leftovers(), [0, false, '', ''])

  // Opening and closing a column's picture involves that column alone: the rest of the window is neither captured into
  // a fading copy nor stripped of the cut-outs other rooms' pictures show through.
  await ui.evaluate(`window.localSeen=false;window.localObserver=new MutationObserver(()=>{if(document.documentElement.classList.contains('focus-local'))window.localSeen=true});window.localObserver.observe(document.documentElement,{attributes:true,attributeFilter:['class']});void 0`)
  await ui.click(`${slot(456)} .player-toggle`)
  await ui.wait(`document.querySelector('${slot(456)} .room-column .player-surface') && !document.documentElement.classList.contains('focus-morphing')`)
  assert.deepEqual([await morphed(), await ui.evaluate('window.localSeen')], [reducedMotion ? [] : ['chat', 'video'], !reducedMotion],
    'the player transition respects the system motion preference')
  assert.deepEqual(await leftovers(), [0, false, '', ''])
  await ui.click(`${slot(456)} .player-toggle`)
  await ui.wait(`!document.querySelector('${slot(456)} .room-column .player-surface') && !document.documentElement.classList.contains('focus-morphing')`)
  assert.deepEqual(await morphed(), reducedMotion ? [] : ['chat', 'video'], 'the player close respects the system motion preference')
  assert.deepEqual(await leftovers(), [0, false, '', ''])
  await ui.evaluate('window.localObserver.disconnect();window.focusPartsObserver.disconnect();document.startViewTransition=undefined;void 0')

  // A dialog opened from a control grows out of that control: its transform origin is the control's centre.
  await ui.evaluate(`(()=>{const gear=document.querySelector('[aria-label="打开设置"]');gear.focus();gear.click()})()`)
  await ui.wait('document.querySelector("dialog[open] .settings-modal")')
  const grown = await ui.evaluate(`(()=>{const dialog=document.querySelector('dialog[open]'),panel=dialog.firstElementChild,gear=document.querySelector('[aria-label="打开设置"]').getBoundingClientRect(),box=dialog.getBoundingClientRect()
    return {marked:dialog.dataset.origin!==undefined,origin:panel.style.transformOrigin,expected:Math.round(gear.left+gear.width/2-box.left-panel.offsetLeft)+'px '+Math.round(gear.top+gear.height/2-box.top-panel.offsetTop)+'px'}})()`)
  assert.deepEqual([grown.marked, grown.origin], [true, grown.expected], 'the settings dialog grows out of the gear')
  for (const type of ['keyDown', 'keyUp']) win.webContents.sendInputEvent({ type, keyCode: 'Escape' })
  await ui.wait('!document.querySelector(".settings-modal")')

  // A window nobody can see tells its columns once a second, and at once when it shows again.
  const hidden = value => ui.evaluate(`(()=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>${value}});document.dispatchEvent(new Event('visibilitychange'))})()`)
  // The column has only just come back from focus mode. Any render of its own shows what has arrived, so start from a
  // column that is awake again (it shows a new message by itself) and has nothing left to settle.
  await one(457, 'awake-1'); await delay(150); await ui.frames()
  const shownRows = await ui.evaluate(rows(457))
  await hidden(true)
  send('room:events', [{ roomId: 457, events: [said(457, 'hidden-1')] }]); await delay(250)
  assert.equal(await ui.evaluate(rows(457)), shownRows, 'a hidden window does not render every batch')
  await hidden(false); await ui.wait('document.querySelector("[data-event-id=hidden-1]")')
  await ui.evaluate('delete document.hidden;void 0')

  // While a single column is down another still renders and sends. A retry uses the same connection and draft.
  const field = id => slot(id) + ' .danmaku-input textarea'
  const joinsBeforeError = data.joins.slice(), sent = data.sentDanmaku.length
  await ui.fill(field(456), '直播间草稿', 'HTMLTextAreaElement')
  await failCount(9713, 'room-column 456', () => send('room:status', { roomId: 456, state: 'connected', audience: 9713 }), slot(456) + ' [role=alert]')
  await one(457, 'neighbour-still-watching')
  await ui.click(slot(457) + ' .composer-toggle') // collapsed before entering focus
  await ui.fill(field(457), '另一栏正常发送', 'HTMLTextAreaElement')
  await ui.click(slot(457) + ' [aria-label=发送弹幕]')
  await until(() => data.sentDanmaku.length > sent, 'other column sent to the fixture')
  send('room:events', [{ roomId: 457, events: [said(457, 'neighbour-echo', 123, '另一栏正常发送')] }])
  await ui.wait(`document.querySelector('${slot(457)} .send-status.ok')`)
  await ui.button(slot(456), '重试')
  await ui.wait(`document.querySelector('${field(456)}')?.value==='直播间草稿'`)
  assert.deepEqual(data.joins, joinsBeforeError)
  assert.deepEqual(data.sentDanmaku.slice(sent), ['另一栏正常发送'])
  await ui.fill(field(456), '', 'HTMLTextAreaElement')

  // The wall over the three open rooms (the volume slider and the frame that lands when focus is left are checked on a
  // real picture: tests/integration/player.cjs).
  const handle = (channel, fn) => { ipcMain.removeHandler(channel); ipcMain.handle(channel, async (_event, ...args) => ({ ok: true, data: await fn(...args) })) }
  try {
    await ui.evaluate('window.dispatchEvent(new KeyboardEvent("keydown",{key:"w",code:"KeyW",altKey:true,metaKey:window.api.platform==="darwin",bubbles:true,cancelable:true}));void 0')
    await ui.wait('document.querySelector(".app.is-wall") && document.querySelectorAll(".wall-tile").length===3')
    assert.equal(await ui.evaluate('document.querySelectorAll(".wall-tile").length'), 3, 'the wall is made from the three open rooms')
    send('room:events', [{ roomId: 457, events: [said(457, 'wall-asleep')] }])
    await delay(150)
    assert.equal(await ui.evaluate('!!document.querySelector("[data-event-id=wall-asleep]")'), false, 'a room column does not render each message while the wall is visible')
    // In the wall, neither reconnect nor Delete should act on the first hidden column.
    const selected = '.wall-tile[data-room-id="457"]'
    await ui.evaluate(`document.querySelector('${selected}').click();void 0`)
    await ui.wait(`document.querySelector('${selected}.is-selected')`)
    handle('room:refresh', id => { refreshed.push(id) })
    await key('KeyR', roomKey)
    await ui.frames()
    assert.deepEqual(refreshed, [458, 457])
    let allow
    const config = new Promise(resolve => { allow = resolve })
    handle('room:send-config', () => config)
    const press = (key, code) => ui.evaluate(`!document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'${key}',code:'${code}',bubbles:true,cancelable:true}))`)
    assert.equal(await press('t', 'KeyT'), true)
    const pendingField = selected + ' .wall-send.is-floating textarea'
    await ui.wait(`document.activeElement.matches('${pendingField}')`)
    await ui.fill(pendingField, '等权限时输入', 'HTMLTextAreaElement')
    assert.equal(await press('Delete', 'Delete'), false, 'Delete belongs to the editable draft until permissions arrive')
    assert.ok(await ui.evaluate(`document.querySelector('${selected} .wall-send .send-btn').disabled`))
    allow({ canSend: false, maxLength: 20, reason: '登录后才能发送弹幕' })
    await ui.wait('document.activeElement.matches(".wall-send.is-floating[data-blocked]")')
    assert.equal(await press('Delete', 'Delete'), true, 'the guest explanation gives Delete back to the wall')
    await ui.wait(`!document.querySelector('${selected}') && !document.querySelector('.wall-send.is-floating')`)
    assert.equal(await ui.evaluate('document.querySelectorAll(".room-slot").length'), 3, 'only the tile was removed')
    await escape('document.body')
    await ui.wait('!document.querySelector(".app.is-wall")')
    await ui.wait('document.querySelector("[data-event-id=wall-asleep]")', 'a sleeping column catches up after the wall exits')
    await ui.wait(`document.querySelector('${field(457)}').value==='等权限时输入'`)
    assert.deepEqual(data.sentDanmaku.slice(sent), ['另一栏正常发送'])
  } finally {
    // The fixture removes its own channels; `room:refresh` was added here.
    ipcMain.removeHandler('room:refresh')
  }

  // The account (audit 2026-12-17, P01). A stored login whose check failed is not shown as logged out; 重试 asks again.
  const accountButton = text => `[...document.querySelectorAll(".account > button")].find(b=>b.textContent.trim()===${JSON.stringify(text)})`
  send('auth:changed', { loggedIn: false, unconfirmed: true })
  await ui.wait('document.querySelector(".account-hint")?.textContent==="登录状态未确认" && !document.querySelector(".account-name")')
  assert.equal(await ui.evaluate(`!${accountButton('扫码登录')}`), true, 'no 扫码登录 pill for a login that is only unconfirmed')
  assert.equal(await ui.evaluate('!!document.querySelector(".account > .icon-btn[aria-label=扫码登录]")'), true, 'logging in again stays one click away')
  await ui.button('.account', '重试')
  await ui.wait('document.querySelector(".account-name")?.textContent==="测试账号"')
  // With a picture playing, logging out asks in place first; 取消 keeps the account.
  data.playback = { mode: 'multi-single', limit: 3, revision: 1, rooms: [{ roomId: 456, title: '', playing: true, listening: false }] }
  await ui.click('[aria-label="退出登录"]')
  await ui.wait('/停止 1 路画面$/.test(document.querySelector(".account-confirm")?.textContent ?? "")')
  assert.equal(data.logouts ?? 0, 0)
  await ui.button('.account-chip .confirm-actions', '取消')
  await ui.wait('document.querySelector(".account-name") && !document.querySelector(".account-confirm")')
  assert.equal(data.logouts ?? 0, 0)
  await ui.click('[aria-label="退出登录"]')
  await ui.button('.account-chip .confirm-actions', '退出登录')
  await until(() => data.logouts === 1, 'confirmed logout reached the main process')
  await ui.wait(`!!${accountButton('扫码登录')}`)
  // A push from the main process (a login confirmed late, another window) shows the account again.
  data.playback = undefined
  send('auth:changed', { loggedIn: true, user: { uid: 123, uname: '测试账号', face: '' } })
  await ui.wait('document.querySelector(".account-name")?.textContent==="测试账号"')
  // Nothing running (whatever earlier steps left in the scheduler): no question.
  data.autoSendList = []; data.reservationList = []
  try {
    await ui.click('[aria-label="退出登录"]')
    await until(() => data.logouts === 2, 'logout without a question')
    assert.equal(await ui.evaluate('!!document.querySelector(".account-confirm")'), false)
  } finally { data.autoSendList = undefined; data.reservationList = undefined }
  send('auth:changed', { loggedIn: true, user: { uid: 123, uname: '测试账号', face: '' } })
  await ui.wait('document.querySelector(".account-name")')
  await toolbarKeys(ui, win, send, data)
}

async function toolbarKeys(ui, win, send, data) {
  // Offscreen windows update activeElement without delivering focusin/out.
  const logouts = data.logouts
  const page = win.webContents
  page.debugger.attach()
  const focus = selector => ui.evaluate(`document.querySelector('${selector}').focus()`)
  const press = async keyCode => {
    page.sendInputEvent({ type: 'keyDown', keyCode })
    if (keyCode === 'Enter') page.sendInputEvent({ type: 'char', keyCode: '\r' })
    page.sendInputEvent({ type: 'keyUp', keyCode })
    await ui.frames()
  }
  const enter = async selector => { await focus(selector); await press('Enter') }
  const back = async selector => {
    await press('Escape')
    assert(await ui.evaluate(`document.activeElement.matches('${selector}')`), 'Escape returns to ' + selector)
  }
  try {
    await page.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true })
    data.autoSendList = [{ phase: 'paused' }]
    send('auto-send:changed', { roomId: 456, phase: 'paused', mode: 'text', sentCount: 0, totalCount: 1,
      nextIndex: 0, chunkCount: 1, revision: 5, sending: false, nextText: '测试', maxLength: 30, error: '连接中断' })
    send('sc-reservation:changed', [{ id: 'menu', uid: 123, anchorUid: 789, roomId: 456, action: 'danmaku',
      anchorName: '主播', text: '测试', createdAt: Date.now(), phase: 'waiting',
      trigger: { kind: 'time', at: Date.now() + 3600000, requireLive: false } }])
    await ui.wait('document.querySelector(".auto-send-chip") && document.querySelector(".reserve-chip")')
    await enter('.layout-chip')
    await ui.fill('.layout-save input', '晚间')
    await enter('.layout-save button')
    await ui.wait('document.querySelector(".layout-tools")')
    await enter('.layout-tools [aria-label^=重命名]')
    await ui.wait('document.activeElement.matches(".layout-rename input")')
    await ui.fill('.layout-rename input', '晚间临时草稿')
    await ui.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,isComposing:true}))`)
    await ui.frames()
    assert(await ui.evaluate('document.activeElement.matches(".layout-rename input") && document.activeElement.value === "晚间临时草稿"'), 'IME retains the editor')
    await back('.layout-tools [aria-label^=重命名]')
    await enter('.layout-tools [aria-label^=删除]')
    await back('.layout-tools [aria-label^=删除]')
    await back('.layout-chip')
    // Reopen during the exit. Tabbing beyond the last field closes
    // the layout list before the neighbouring task list can open.
    await press('Enter')
    await focus('.layout-save input')
    await press('Tab')
    await ui.wait('document.activeElement.matches(".reserve-chip") && document.querySelector(".layout-chip").ariaExpanded==="false"')
    await ui.wait('document.querySelector(".reserve-chip[aria-describedby]") && document.querySelector(".app-tooltip:popover-open")')
    await press('Enter')
    await ui.wait('!document.querySelector(".app-tooltip:popover-open")', 'opening a menu removes the tooltip even when focus stays put')
    assert(await ui.evaluate(`(() => {
      const trigger = document.activeElement
      const panel = document.getElementById(trigger.getAttribute('aria-controls'))
      return trigger.matches('.reserve-chip[aria-expanded=true]') && panel?.role === trigger.ariaHasPopup && panel.role === 'dialog'
    })()`))
    await press('Tab')
    await ui.wait('document.activeElement.closest(".reserve-popover")')
    await back('.reserve-chip')
    await press('Tab')
    assert(await ui.evaluate('document.activeElement.matches(".auto-send-chip")'))
    await press('Enter')
    await enter('.auto-send-task [aria-label=继续]')
    await back('.auto-send-task [aria-label=继续]')
    await back('.auto-send-chip')
    await enter('.topbar .playback-menu-trigger')
    await ui.wait('document.querySelector(".playback-panel:popover-open") && !document.querySelector(".app-tooltip:popover-open")')
    await press('Tab')
    await ui.wait('document.activeElement.closest(".playback-panel")')
    await back('.playback-menu-trigger')
    await enter('[aria-label=退出登录]')
    await ui.wait('document.querySelector(".account-confirm")')
    await ui.wait('document.querySelector(".app-tooltip:popover-open")?.textContent===document.querySelector(".account-confirm")?.textContent', 'the question describes what signing out would stop')
    await back('[aria-label=退出登录]')
    await enter('[aria-label=退出登录]')
    await ui.wait('document.querySelector(".account-confirm")')
    await focus('.join-form input')
    await ui.wait('!document.querySelector(".account-confirm")')
    assert(await ui.evaluate('document.activeElement.matches(".join-form input")'), 'leaving the question keeps the new focus')
    assert.equal(data.logouts, logouts, 'both cancellations leave the session active')
  } finally {
    data.autoSendList = undefined
    page.debugger.detach()
  }
}

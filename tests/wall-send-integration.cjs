const assert = require('node:assert/strict')
const { ipcMain } = require('electron')
const { until } = require('./support/ui.cjs')

/**
 * A wall tile's own input (WallSend.tsx). Runs inside the player scenario in the columns, rooms 201–206 open, the wall
 * set to 一大多小 (a wide main tile that plays, narrow ones beside it, one of them 未开播), account 123. Checked: the
 * wall's bar comes down for a pointer resting near the top, never over a tile's own buttons. A playing tile
 * whose control bar has the room has a field in it, of one width, mounted only once the pointer comes or a key asks
 * for it, and no button; the same tile with the bar's room taken has the button in the bar, where the field was, and
 * the field and the button do not take turns near the threshold; Alt+N and T give it the keyboard without the wall's
 * shortcuts acting on what is typed, and the keyboard follows the input when it changes form while typed in; it
 * sends to its own room and shows the echo; Esc keeps the wall; its emoticon panel opens unclipped. A tile too narrow
 * for that has the button in its bar, one with no player in its bottom left corner; it opens a card above it (also
 * Alt+N), which closes on Esc or a press elsewhere and leaves a mark when a draft waits; a send that fails after its
 * card has closed is reported. A room has one draft, the same in its tile and its column. Leaves the columns as they were.
 */
module.exports = async ({ win, ui }) => {
  const sent = []
  let release
  const image = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="60" height="60"><rect width="60" height="60" fill="pink"/></svg>').toString('base64')
  const catalog = { roomId: 201, uid: 123, packs: [{ id: 'pack', name: '表情包', cover: image, recentIds: [],
    emoticons: [{ id: 'inline:[笑]', name: '笑', image, kind: 'inline', text: '[笑]', allowed: true, width: 60, height: 60 }] }] }
  ipcMain.handle('room:send-danmaku', async (_event, id, text) => {
    sent.push([id, text])
    // Held until the test lets it go, then refused: a send still under way when its card closes.
    if (text === '关掉也要报') { await new Promise(resolve => { release = resolve }); return { ok: false, error: '发送过于频繁' } }
    return { ok: true, data: {} }
  })
  ipcMain.handle('room:emoticons', async () => ({ ok: true, data: catalog }))
  const altW = () => ui.evaluate('window.dispatchEvent(new KeyboardEvent("keydown",{key:"w",code:"KeyW",altKey:true,metaKey:window.api.platform==="darwin",bubbles:true,cancelable:true}));void 0')
  const key = (selector, init) => ui.evaluate(`(()=>{const event=new KeyboardEvent('keydown',{bubbles:true,cancelable:true,...${JSON.stringify(init)}});document.querySelector(${JSON.stringify(selector)}).dispatchEvent(event);return event.defaultPrevented})()`)
  const altDigit = index => ui.evaluate(`(()=>{const event=new KeyboardEvent('keydown',{key:'${index + 1}',code:'Digit${index + 1}',altKey:true,metaKey:window.api.platform==='darwin',bubbles:true,cancelable:true});window.dispatchEvent(event);return event.defaultPrevented})()`)
  const focused = selector => `document.activeElement===document.querySelector(${JSON.stringify(selector)})`
  const value = selector => ui.evaluate(`document.querySelector(${JSON.stringify(selector)}).value`)
  const inWall = 'document.querySelector(".app.is-wall")'
  // The bar shows with the pointer; a picture of it needs it shown.
  const shot = async name => {
    if (!process.env.KALEIDO_UI_SHOTS) return
    await ui.evaluate(`(()=>{const s=document.createElement('style');s.id='wall-send-shot';s.textContent='.wall-tile .live-player-bar{opacity:1!important}';document.head.append(s)})()`)
    try { await require('./support/shots.cjs')(ui, name) } finally { await ui.evaluate('document.getElementById("wall-send-shot")?.remove();void 0') }
  }
  try {
    await altW()
    await ui.wait(`${inWall} && document.querySelectorAll(".wall-tile").length===6 && document.querySelector('.wall-tile.is-main[data-send="inline"]')`)
    await ui.settled('.wall-tile')
    const tiles = await ui.evaluate(`[...document.querySelectorAll(".wall-tile")].map(t=>({id:Number(t.dataset.roomId),index:Number(t.dataset.index),width:t.getBoundingClientRect().width,
      inline:t.dataset.send==='inline',player:!!t.querySelector('.live-player-bar'),button:!!t.querySelector('.wall-send-toggle')}))`)
    const wide = tiles.find(t => t.inline), narrow = tiles.find(t => t.player && !t.inline), bare = tiles.find(t => !t.player)
    assert.ok(wide && narrow && bare, `一大多小 gives a wide playing tile, a narrow playing one and one without a player: ${JSON.stringify(tiles)}`)
    assert.deepEqual(tiles.map(t => t.button), tiles.map(t => !t.inline), 'a tile has the field in its bar or a button, not both')
    const tile = id => `.wall-tile[data-room-id="${id}"]`
    const inline = `${tile(wide.id)} .live-player-bar .wall-send.is-inline`, field = `${inline} textarea`, toggle = id => `${tile(id)} .wall-send-toggle`
    assert.equal(await ui.evaluate(`document.querySelectorAll('${tile(wide.id)} .wall-send, ${tile(bare.id)} .wall-send').length`), 0, 'no input reads a send config before it is wanted')

    // 发弹幕 is at the bottom, where the field would be: in a narrow playing tile's bar after the sound controls, in
    // the bottom left corner of a tile with no bar; never among the buttons at the top.
    assert.deepEqual(await ui.evaluate(`(()=>{const n=document.querySelector('${tile(narrow.id)}'),b=document.querySelector('${tile(bare.id)}'),
      inBar=n.querySelector('.live-player-bar .player-bar-slot > .wall-send-toggle'),volume=n.querySelector('.player-volume-control').getBoundingClientRect(),
      corner=b.querySelector(':scope > .wall-tile-send.wall-send-toggle');
      return{inBar:!!inBar&&inBar.getBoundingClientRect().left>=volume.right,corner:corner.offsetLeft===8&&b.clientHeight-corner.offsetTop-corner.offsetHeight===8,
        atTop:document.querySelectorAll('.wall-tile-actions .wall-send-toggle').length}})()`),
    { inBar: true, corner: true, atTop: 0 })

    // The wall's bar comes down for a pointer resting near the top, not for one on its way to a tile's buttons
    // there (2026-12-15: going for a top tile's ×, the bar came down over it); it stays while the pointer is over it.
    const move = (x, y, target = '.monitor-wall') => ui.evaluate(`(()=>{const w=document.querySelector('.monitor-wall').getBoundingClientRect(),el=document.querySelector(${JSON.stringify(target)});
      el.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,clientX:w.left+${x},clientY:w.top+${y}}))})()`)
    const near = () => ui.evaluate(`'near' in document.querySelector('.wall-bar').dataset`)
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
    await ui.wait(`!('intro' in document.querySelector('.monitor-wall').dataset)`)
    await move(600, 20, `${tile(wide.id)} .wall-tile-actions`); await pause(300)
    assert.equal(await near(), false, 'over a tile\'s buttons')
    // The letterbox varies with the test window. Place the top row flush against the wall for the overlap case.
    const area = await ui.evaluate(`(()=>{const t=document.querySelector('${tile(wide.id)}'),w=t.closest('.monitor-wall').getBoundingClientRect();
      const style=document.createElement('style');style.id='wall-overlap';style.textContent='.wall-tile.is-main {top:0!important;transition:none!important}';document.head.append(style);
      const a=t.querySelector('.wall-tile-actions').getBoundingClientRect(),n=t.querySelector('.wall-tile-tag').getBoundingClientRect(),
      center=r=>[r.left+r.width/2-w.left,r.top+r.height/2-w.top];
      return {button:center(a),label:center(n),blank:(n.right+a.left)/2-w.left}})()`)
    for (const [x,y] of [area.button, area.label]) {
      assert.ok(y > 6 && y < 48, 'the test covers the expanded trigger zone')
      await move(x, y, tile(wide.id)); await pause(300)
      assert.equal(await near(), false, `a button or name fading in under the pointer at ${x},${y}`)
    }
    await ui.evaluate('document.getElementById("wall-overlap").remove();void 0')
    await move(area.blank, 24, tile(wide.id)); await pause(300)
    assert.equal(await near(), true, 'windowed: rest below the title bar without aiming at a six-pixel strip')
    await move(area.blank, 120, tile(wide.id)); await ui.wait(`!('near' in document.querySelector('.wall-bar').dataset)`)
    await move(area.blank, 24, tile(wide.id))
    await ui.evaluate(`document.querySelector('.monitor-wall').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));void 0`)
    await pause(300)
    assert.equal(await near(), false, 'pressing before the wait ends cancels it')
    await move(area.blank, 24, tile(wide.id))
    await ui.evaluate('window.dispatchEvent(new Event("blur"));void 0')
    await pause(300)
    assert.equal(await near(), false, 'switching windows cancels a pending reveal')
    await move(600, 2, tile(wide.id)); await move(600, 120, tile(wide.id)); await pause(300)
    assert.equal(await near(), false, 'passing the top edge')
    for (let x = 300; x <= 700; x += 40) { await move(x, 2, tile(wide.id)); await pause(60) }
    assert.equal(await near(), false, 'sliding along the top edge')
    await move(600, 120, tile(wide.id))
    await move(600, 2, tile(wide.id))
    assert.equal(await near(), false, 'not at once')
    await ui.wait(`'near' in document.querySelector('.wall-bar').dataset`)
    await move(600, 30, '.wall-bar'); await pause(50)
    assert.equal(await near(), true, 'kept while the pointer is over it')
    await move(600, 78, tile(wide.id)); await pause(160)
    assert.equal(await near(), true, 'briefly crossing the bottom edge should not dismiss the controls')
    await move(600, 26, '.wall-bar'); await pause(480)
    assert.equal(await near(), true, 'returning cancels dismissal')
    await ui.click('.wall-bar .playback-menu-trigger')
    await ui.wait('document.querySelector(".wall-bar .playback-panel:popover-open")')
    // Every tile is a picture of its own: 单画面 would stop all but one of them.
    assert.deepEqual(await ui.evaluate('[...document.querySelectorAll(".wall-bar .playback-panel:popover-open [role=radio]")].map(el=>el.disabled)'), [true, false, false], '单画面 cannot be chosen in the wall')
    await move(600, 210, '.wall-bar .playback-panel'); await pause(540)
    assert.equal(await ui.evaluate('getComputedStyle(document.querySelector(".wall-bar")).opacity'), '1', 'the menu keeps its toolbar visible')
    await ui.click('.wall-bar .playback-menu-trigger')
    await move(600, 26, '.wall-bar')
    await ui.click('.wall-pin')
    await move(600, 210, tile(wide.id)); await pause(540)
    await ui.wait(`document.querySelector('.wall-pin').getAttribute('aria-pressed')==='true' && getComputedStyle(document.querySelector('.wall-bar')).opacity==='1' &&
      document.querySelector('.wall-grid').getBoundingClientRect().top>=document.querySelector('.wall-bar').getBoundingClientRect().bottom`)
    await ui.click('.wall-pin')
    await ui.wait(`!document.querySelector('.monitor-wall[data-pinned]') && document.querySelector('.wall-grid').offsetTop===0`)
    await move(600, 120, tile(wide.id))
    await ui.wait(`!('near' in document.querySelector('.wall-bar').dataset)`)
    await move(600, 2, tile(wide.id)); await ui.wait(`'near' in document.querySelector('.wall-bar').dataset`)
    // Out of the window (React reads leaving from pointerout with nowhere to go).
    await ui.evaluate(`document.querySelector('${tile(wide.id)}').dispatchEvent(new PointerEvent('pointerout',{bubbles:true,relatedTarget:null}));void 0`)
    await ui.wait(`!('near' in document.querySelector('.wall-bar').dataset)`)

    // The pointer comes to a wide playing tile: a field in its control bar, one width, the bar no taller for it.
    const barHeight = await ui.evaluate(`document.querySelector('${tile(wide.id)} .live-player-bar').getBoundingClientRect().height`)
    await ui.hover(tile(wide.id))
    await ui.wait(`document.querySelector('${field}:not(:disabled)')`)
    assert.deepEqual(await ui.evaluate(`(()=>{const bar=document.querySelector('${tile(wide.id)} .live-player-bar'),b=bar.getBoundingClientRect(),f=document.querySelector('${inline} .send-row').getBoundingClientRect(),
      volume=bar.querySelector('.player-volume-control').getBoundingClientRect(),next=bar.querySelector('.live-player-spacer').getBoundingClientRect();
      return{inBar:f.top>=b.top&&f.bottom<=b.bottom&&f.left>=b.left&&f.right<=b.right,width:Math.round(f.width),height:Math.round(f.height),sameBar:Math.abs(b.height-${barHeight})<1,afterSound:f.left>=volume.right,roomLeft:next.width>100}})()`),
    { inBar: true, width: 280, height: 30, sameBar: true, afterSound: true, roomLeft: true }, 'the field is one width beside the sound controls and leaves the rest of the bar alone')
    assert.equal(await ui.evaluate(focused('.monitor-wall')), true, 'appearing does not take the keyboard')

    // Whether the field fits is measured on the bar, not read off the tile's width: with less room free than the
    // field and a margin, the same tile has the button instead; the room back, the field.
    await ui.evaluate(`(()=>{const bar=document.querySelector('${tile(wide.id)} .live-player-bar'),free=bar.querySelector('.live-player-spacer').getBoundingClientRect().width;bar.style.paddingRight=(free+280-200)+'px'})()`)
    await ui.wait(`!document.querySelector('${tile(wide.id)}').dataset.send && !document.querySelector('${inline}') && document.querySelector('${toggle(wide.id)}')`)
    await ui.evaluate(`document.querySelector('${tile(wide.id)} .live-player-bar').style.paddingRight='';void 0`)
    await ui.wait(`document.querySelector('${tile(wide.id)}').dataset.send==='inline' && document.querySelector('${field}:not(:disabled)') && !document.querySelector('${toggle(wide.id)}')`)
    assert.equal(await ui.evaluate(`Math.round(document.querySelector('${inline} .send-row').getBoundingClientRect().width)`), 280, 'a field is its full width or not there')

    // Near the threshold they do not take turns: a field keeps its place while the bar has any room left (a control
    // that comes after it, the buffer's seconds, takes some), and a button does not give way to a field that would
    // leave the bar all but full. `spacer` sets the bar's free room by its padding.
    const wideBar = `${tile(wide.id)} .live-player-bar`
    const spacer = width => ui.evaluate(`(()=>{const bar=document.querySelector('${wideBar}'),now=bar.querySelector('.live-player-spacer').getBoundingClientRect().width;
      bar.style.paddingRight=(Math.max(0,parseFloat(getComputedStyle(bar).paddingRight)+now-${width}))+'px'})()`)
    const isInline = () => ui.evaluate(`document.querySelector('${tile(wide.id)}').dataset.send==='inline'`)
    await spacer(20); await ui.frames(); await pause(100)
    assert.equal(await isInline(), true, 'the field stays with 20 px left')
    await spacer(0); await ui.wait(`document.querySelector('${toggle(wide.id)}')`)
    // The button in the bar takes its own width; with the field and less than 48 px to spare, still the button.
    await ui.evaluate(`(()=>{const bar=document.querySelector('${wideBar}'),button=bar.querySelector('.wall-send-toggle').offsetWidth;
      bar.dataset.target=String(286+30-button-6)})()`)
    await spacer(await ui.evaluate(`Number(document.querySelector('${wideBar}').dataset.target)`)); await ui.frames(); await pause(100)
    assert.equal(await isInline(), false, 'the button stays where the field would leave 30 px')
    await ui.evaluate(`(()=>{const bar=document.querySelector('${wideBar}');bar.style.paddingRight='';delete bar.dataset.target})()`)
    await ui.wait(`document.querySelector('${tile(wide.id)}').dataset.send==='inline' && document.querySelector('${field}:not(:disabled)')`)

    // A field that cannot be typed in (here: the account may not send in this room) takes the keyboard when asked, with
    // the reason in it, and leaves the wall's keys working. The field reads its send config again when it comes back.
    const remount = async () => {
      await spacer(0); await ui.wait(`document.querySelector('${toggle(wide.id)}')`)
      await ui.evaluate(`document.querySelector('${wideBar}').style.paddingRight='';void 0`)
      await ui.wait(`document.querySelector('${field}')`)
    }
    const sendConfig = data => { ipcMain.removeHandler('room:send-config'); ipcMain.handle('room:send-config', async () => ({ ok: true, data })) }
    sendConfig({ canSend: false, reason: '本房间不能发' })
    try {
      await remount(); await ui.wait(`document.querySelector('${field}').placeholder==='本房间不能发'`)
      assert.equal(await altDigit(wide.index), true)
      await ui.wait(`${focused(inline)} && 'blocked' in document.querySelector('${inline}').dataset`)
      assert.equal(await key(inline, { key: 'ArrowRight', code: 'ArrowRight' }), true, 'the wall takes its keys')
      await ui.wait(`${focused('.monitor-wall')} && !document.querySelector('${tile(wide.id)}').classList.contains('is-selected')`)
      const notice = `${tile(narrow.id)} > .wall-send.is-floating`
      await altDigit(narrow.index)
      await ui.wait(`${focused(notice)} && 'blocked' in document.querySelector('${notice}').dataset && document.querySelector('${notice} textarea').placeholder==='本房间不能发'`)
      assert.equal(await key(notice, { key: 'ArrowLeft', code: 'ArrowLeft' }), true, 'a read-only floating explanation leaves navigation to the wall')
      await ui.wait(`${focused('.monitor-wall')} && !document.querySelector('${notice}')`)
      await altDigit(narrow.index)
      await ui.wait(`${focused(notice)} && 'blocked' in document.querySelector('${notice}').dataset`)
      assert.equal(await key(notice, { key: '1', code: 'Digit1' }), true)
      await ui.wait(`${focused('.monitor-wall')} && document.querySelector('${tile(wide.id)}.is-selected') && !document.querySelector('${notice}')`)
    } finally {
      sendConfig({ canSend: true, maxLength: 20 })
    }
    await remount(); await ui.wait(`document.querySelector('${field}:not(:disabled)')`)

    // Typed in when the bar loses the room for the field, the input becomes the card and keeps the keyboard and the
    // text; the room back, the field takes both again. Nothing typed meanwhile goes to the wall's shortcuts.
    await ui.evaluate(`document.querySelector('${field}').focus();void 0`); await ui.wait(focused(field))
    await ui.fill(field, '换了地方还在', 'HTMLTextAreaElement')
    await spacer(0)
    await ui.wait(`document.querySelector('${tile(wide.id)} > .wall-send.is-floating')?.matches(':popover-open') && ${focused(`${tile(wide.id)} > .wall-send.is-floating textarea`)}`)
    assert.equal(await value(`${tile(wide.id)} > .wall-send.is-floating textarea`), '换了地方还在')
    await ui.evaluate(`document.querySelector('${wideBar}').style.paddingRight='';void 0`)
    await ui.wait(`!document.querySelector('.wall-send.is-floating') && ${focused(field)}`)
    assert.equal(await value(field), '换了地方还在')
    await ui.fill(field, '', 'HTMLTextAreaElement')
    await key(field, { key: 'Escape', code: 'Escape' }); await ui.wait(focused('.monitor-wall'))

    // Alt+N gives it the keyboard and selects its tile. What is typed is not the wall's: Delete would take the tile
    // off, a digit would pick another, T would ask again.
    assert.equal(await altDigit(wide.index), true)
    await ui.wait(`${focused(field)} && document.querySelector('${tile(wide.id)}').classList.contains('is-selected')`)
    await ui.fill(field, '墙上发的弹幕', 'HTMLTextAreaElement')
    await shot('wall-send-inline')
    for (const init of [{ key: 'Delete', code: 'Delete' }, { key: '2', code: 'Digit2' }, { key: 't', code: 'KeyT' }, { key: 'ArrowRight', code: 'ArrowRight', shiftKey: true }])
      assert.equal(await key(field, init), false, `${init.key} in the field is left to the field`)
    assert.equal(await ui.evaluate(`document.querySelectorAll('.wall-tile').length===6 && document.querySelector('${tile(wide.id)}').classList.contains('is-selected') && ${focused(field)}`), true)

    // It sends to the room it is drawn on; the echo is reported on the field, and the bar stays for the report.
    await ui.evaluate(`document.querySelector('${inline} .danmaku-input').requestSubmit();void 0`)
    await until(() => sent.length === 1, 'the field sends')
    assert.deepEqual(sent[0], [wide.id, '墙上发的弹幕'])
    await ui.wait(`document.querySelector('${field}').value==='' && document.querySelector('${inline} .send-status.pending') && document.querySelector('${inline}').classList.contains('is-busy')`)
    win.webContents.send('room:events', [{ roomId: wide.id, events: [{ roomId: wide.id, id: 'wall-echo', ts: Date.now(), kind: 'danmaku', uid: 123, uname: '测试账号', text: '墙上发的弹幕', guardLevel: 0, isAdmin: false }] }])
    await ui.wait(`document.querySelector('${inline} .send-status.ok')?.textContent==='已出现在直播间'`)
    await shot('wall-send-echo')

    // Esc leaves the field, not the wall; T comes back to it.
    assert.equal(await key(field, { key: 'Escape', code: 'Escape' }), true)
    await ui.wait(focused('.monitor-wall'))
    assert.equal(await ui.evaluate(`Boolean(${inWall} && document.querySelector('${field}'))`), true, 'Esc in the field keeps the wall and the field')
    assert.equal(await key('.monitor-wall', { key: 't', code: 'KeyT' }), true, 'T is taken, so the letter is not typed')
    await ui.wait(focused(field))
    await shot('wall-send-empty-focus')

    // ↑ shows the line sent before; the input going away while it shows one (here: the bar losing its room) puts back
    // what had been typed, which the card that takes over then holds.
    await ui.fill(field, '原来的字', 'HTMLTextAreaElement')
    await ui.evaluate(`document.querySelector('${field}').setSelectionRange(0,0);void 0`)
    await key(field, { key: 'ArrowUp', code: 'ArrowUp' })
    await ui.wait(`document.querySelector('${field}').value==='墙上发的弹幕'`)
    await spacer(0)
    await ui.wait(focused(`${tile(wide.id)} > .wall-send.is-floating textarea`))
    assert.equal(await value(`${tile(wide.id)} > .wall-send.is-floating textarea`), '原来的字')
    await ui.evaluate(`document.querySelector('${wideBar}').style.paddingRight='';void 0`)
    await ui.wait(`!document.querySelector('.wall-send.is-floating') && ${focused(field)}`)
    await ui.fill(field, '', 'HTMLTextAreaElement')

    // The emoticon panel is in the top layer, so the tile does not clip it; Esc closes it first.
    await ui.click(`${inline} [aria-label=打开直播表情]`)
    await ui.wait('document.querySelector(".emoticon-float:popover-open .emoticon-grid button")')
    // Whether it is covered, not whether the bar takes the pointer: that rests on :focus-within, which a test window
    // without the system's focus (another window in front) does not match.
    await ui.evaluate(`(()=>{const s=document.createElement('style');s.id='wall-send-reach';s.textContent='.wall-tile .live-player-bar{pointer-events:auto!important}';document.head.append(s)})()`)
    assert.deepEqual(await ui.evaluate(`(()=>{const p=document.querySelector('.emoticon-float .emoticon-picker'),r=p.getBoundingClientRect(),item=p.querySelector('.emoticon-grid button').getBoundingClientRect();
      return{onScreen:r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight&&r.width>200&&r.height>100,reachable:p.contains(document.elementFromPoint(item.left+item.width/2,item.top+item.height/2))}})()`),
    { onScreen: true, reachable: true })
    await ui.evaluate('document.getElementById("wall-send-reach").remove();void 0')
    await shot('wall-send-emoticons')
    // Esc where the keyboard is (the panel takes it when it opens): the panel closes and the keyboard stays in the input
    // (its emoticon button), not on the page, so the next Esc still reaches the input.
    assert.equal(await ui.evaluate(`document.querySelector('.emoticon-float').contains(document.activeElement)`), true, 'the panel has the keyboard')
    await ui.evaluate('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",code:"Escape",bubbles:true,cancelable:true}));void 0')
    await ui.wait('!document.querySelector(".emoticon-float:popover-open")')
    await ui.wait(`${inWall} && document.querySelector('${inline}').contains(document.activeElement) && !document.querySelector('.emoticon-float')?.contains(document.activeElement)`)

    // A playing tile too narrow for a field: Alt+N opens a card of its own width, inside the wall, named after the room,
    // above the bar, so the button in it stays in view, and the bar with it.
    const card = `${tile(narrow.id)} > .wall-send.is-floating`, cardField = `${card} textarea`
    assert.equal(await altDigit(narrow.index), true)
    await ui.wait(`document.querySelector('${card}')?.matches(':popover-open') && ${focused(cardField)}`)
    assert.deepEqual(await ui.evaluate(`(()=>{const c=document.querySelector('${card}').getBoundingClientRect(),t=document.querySelector('${tile(narrow.id)}'),b=t.getBoundingClientRect(),w=document.querySelector('.wall-grid').getBoundingClientRect(),
      button=t.querySelector('.wall-send-toggle').getBoundingClientRect();
      return{width:Math.round(c.width),inWall:c.left>=w.left&&c.right<=w.right&&c.top>=w.top&&c.bottom<=w.bottom,aboveBar:Math.abs(b.bottom-c.bottom-40)<1&&c.bottom<=button.top,
        sameName:document.querySelector('${card} .wall-send-room').textContent===t.querySelector('.wall-tile-name').textContent,
        selected:t.classList.contains('is-selected'),pressed:t.querySelector('.wall-send-toggle').getAttribute('aria-pressed'),inBar:!!t.querySelector('.live-player-bar .wall-send')}})()`),
    { width: 360, inWall: true, aboveBar: true, sameName: true, selected: true, pressed: 'true', inBar: false })
    await ui.wait(`getComputedStyle(document.querySelector('${tile(narrow.id)} .live-player-bar')).opacity==='1'`)
    await ui.fill(cardField, '窄格子的草稿', 'HTMLTextAreaElement')
    await shot('wall-send-card')
    await key(cardField, { key: 'Escape', code: 'Escape' })
    await ui.wait(`!document.querySelector('${card}') && ${focused('.monitor-wall')} && ${inWall}`)
    assert.equal(await ui.evaluate(`document.querySelector('${toggle(narrow.id)}').classList.contains('has-draft')`), true, 'a closed tile shows that a draft waits')
    await shot('wall-send-draft-mark')
    await ui.click(toggle(narrow.id))
    await ui.wait(`document.querySelector('${card}')?.matches(':popover-open') && ${focused(cardField)}`)
    assert.equal(await value(cardField), '窄格子的草稿')
    await ui.fill(cardField, '', 'HTMLTextAreaElement')
    await ui.evaluate('document.querySelector(".wall-bar").dispatchEvent(new PointerEvent("pointerdown",{bubbles:true}));void 0')
    await ui.wait(`!document.querySelector('${card}')`)
    assert.equal(await ui.evaluate(`document.querySelector('${toggle(narrow.id)}').classList.contains('has-draft')`), false)

    // From one tile's card straight to another's with Alt+N: the second keeps the keyboard and stays open.
    assert.equal(await altDigit(narrow.index), true)
    await ui.wait(focused(cardField))
    const bareCard = `${tile(bare.id)} > .wall-send.is-floating`
    assert.equal(await altDigit(bare.index), true)
    await ui.wait(`!document.querySelector('${card}') && ${focused(`${bareCard} textarea`)}`)
    await pause(200)
    assert.equal(await ui.evaluate(`Boolean(document.querySelector('${bareCard}')?.matches(':popover-open')) && ${focused(`${bareCard} textarea`)}`), true, 'the second card keeps the keyboard')
    await key(`${bareCard} textarea`, { key: 'Escape', code: 'Escape' })
    await ui.wait(`!document.querySelector('.wall-send.is-floating') && ${focused('.monitor-wall')}`)

    // A tile with no player has no bar to hold a field, however wide: its button opens the same card, and closes it.
    // Closed at once, its field may get its send config (and with it the keyboard) between the close and its removal:
    // the keyboard still ends up with the wall. Closed after it has the keyboard, the same.
    await ui.click(toggle(bare.id))
    await ui.wait(`document.querySelector('${tile(bare.id)} > .wall-send.is-floating')?.matches(':popover-open')`)
    await ui.click(toggle(bare.id))
    await ui.wait(`!document.querySelector('.wall-send.is-floating') && ${focused('.monitor-wall')}`)
    await ui.click(toggle(bare.id))
    await ui.wait(focused(`${tile(bare.id)} > .wall-send.is-floating textarea`))
    assert.equal(await ui.evaluate(`(()=>{const c=document.querySelector('${tile(bare.id)} > .wall-send.is-floating').getBoundingClientRect(),b=document.querySelector('${toggle(bare.id)}').getBoundingClientRect();
      return c.bottom<=b.top&&c.left<=b.left})()`), true, 'the card opens above its corner button')
    await ui.wait(`getComputedStyle(document.querySelector('${toggle(bare.id)}')).opacity==='1'`)
    await shot('wall-send-corner-card')
    await ui.click(toggle(bare.id))
    await ui.wait(`!document.querySelector('.wall-send.is-floating') && ${focused('.monitor-wall')}`)

    // A send under way when its card closes: a refusal has no card left to show it on, so it is a notice, named after
    // the room; the text goes back into the draft, which the button marks.
    assert.equal(await altDigit(narrow.index), true)
    await ui.wait(focused(cardField))
    await ui.fill(cardField, '关掉也要报', 'HTMLTextAreaElement')
    await ui.evaluate(`document.querySelector('${card} .danmaku-input').requestSubmit();void 0`)
    await until(() => sent.length === 2 && release, 'the card sends')
    await ui.evaluate('document.querySelector(".wall-bar").dispatchEvent(new PointerEvent("pointerdown",{bubbles:true}));void 0')
    await ui.wait(`!document.querySelector('${card}')`)
    release()
    const name = await ui.evaluate(`document.querySelector('${tile(narrow.id)} .wall-tile-name').textContent`)
    await ui.wait(`[...document.querySelectorAll('.toast-error')].some(t=>t.textContent.includes(${JSON.stringify(`「${name}」弹幕未发出：发送过于频繁`)}))`)
    await ui.wait(`document.querySelector('${toggle(narrow.id)}').classList.contains('has-draft')`)
    await ui.click(toggle(narrow.id)); await ui.wait(focused(cardField))
    assert.equal(await value(cardField), '关掉也要报')
    await ui.fill(cardField, '', 'HTMLTextAreaElement')
    await key(cardField, { key: 'Escape', code: 'Escape' })
    await ui.wait(`!document.querySelector('${card}') && ${focused('.monitor-wall')}`)

    // One draft a room: written on the wall it is in the column, and the other way round. A draft waiting in a field
    // brings the field back without the pointer, and without taking the keyboard.
    const columnField = `.room-slot[data-room-id="${wide.id}"] .danmaku-input textarea`
    await ui.fill(field, '回到栏里还在', 'HTMLTextAreaElement')
    await altW(); await ui.wait(`!${inWall}`)
    await ui.wait(`document.querySelector(${JSON.stringify(columnField)}).value==='回到栏里还在'`)
    await ui.fill(columnField, '栏里写的', 'HTMLTextAreaElement')
    await altW(); await ui.wait(`${inWall} && document.querySelector('${field}')`)
    await ui.settled('.wall-tile')
    assert.equal(await value(field), '栏里写的')
    assert.equal(await ui.evaluate(focused('.monitor-wall')), true, 'a field with a draft does not take the keyboard')

    // The field is part of the bar: over a playing picture it goes with the bar once the pointer rests, draft or not.
    assert.equal(await ui.evaluate(`Boolean(document.querySelector('${tile(wide.id)} .live-player.phase-playing:not(.audio-only)'))`), true, 'the wide tile plays')
    await ui.wait(`!('intro' in document.querySelector('.monitor-wall').dataset) && !('awake' in document.querySelector('.monitor-wall').dataset) && getComputedStyle(document.querySelector('${tile(wide.id)} .live-player-bar')).opacity==='0'`)

    await ui.fill(field, '', 'HTMLTextAreaElement')
    assert.equal(sent.length, 2)
    await altW(); await ui.wait(`!${inWall}`)
    console.log('PASS: a wall tile sends from a field in its control bar, or from a card where there is no room for one; Esc, T and Alt+N, the emoticon panel and the draft shared with the column hold.')
  } finally {
    ipcMain.removeHandler('room:send-danmaku'); ipcMain.removeHandler('room:emoticons')
  }
}

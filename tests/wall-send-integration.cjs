const assert = require('node:assert/strict')
const { ipcMain } = require('electron')
const { until } = require('./support/ui.cjs')

/**
 * A wall tile's own input (WallSend.tsx). Runs inside the player scenario in the columns, rooms 201–206 open, the wall
 * set to 一大多小 (a wide main tile that plays, narrow ones beside it, one of them 未开播), account 123. Checked: a
 * playing tile whose control bar has the room has a field in it, of one width, mounted only once the pointer comes or
 * a key asks for it, and no button; the same tile with the bar's room taken has the button; Alt+N and T give it the keyboard without the wall's shortcuts acting on what is typed; it sends to its
 * own room and shows the echo; Esc keeps the wall; its emoticon panel opens unclipped. A tile too narrow for that, or
 * with no player, has a button that opens a card (also Alt+N), which closes on Esc or a press elsewhere and leaves a
 * mark when a draft waits. A room has one draft, the same in its tile and its column. Leaves the columns as they were.
 */
module.exports = async ({ win, ui }) => {
  const sent = []
  const image = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="60" height="60"><rect width="60" height="60" fill="pink"/></svg>').toString('base64')
  const catalog = { roomId: 201, uid: 123, packs: [{ id: 'pack', name: '表情包', cover: image, recentIds: [],
    emoticons: [{ id: 'inline:[笑]', name: '笑', image, kind: 'inline', text: '[笑]', allowed: true, width: 60, height: 60 }] }] }
  ipcMain.handle('room:send-danmaku', async (_event, id, text) => { sent.push([id, text]); return { ok: true, data: {} } })
  ipcMain.handle('room:emoticons', async () => ({ ok: true, data: catalog }))
  const altW = () => ui.evaluate('window.dispatchEvent(new KeyboardEvent("keydown",{key:"w",code:"KeyW",altKey:true,bubbles:true,cancelable:true}));void 0')
  const key = (selector, init) => ui.evaluate(`(()=>{const event=new KeyboardEvent('keydown',{bubbles:true,cancelable:true,...${JSON.stringify(init)}});document.querySelector(${JSON.stringify(selector)}).dispatchEvent(event);return event.defaultPrevented})()`)
  const altDigit = index => ui.evaluate(`(()=>{const event=new KeyboardEvent('keydown',{key:'${index + 1}',code:'Digit${index + 1}',altKey:true,bubbles:true,cancelable:true});window.dispatchEvent(event);return event.defaultPrevented})()`)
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
    assert.equal(await value(field), '')
    await shot('wall-send-empty-focus')

    // The emoticon panel is in the top layer, so the tile does not clip it; Esc closes it first.
    await ui.click(`${inline} [aria-label=打开直播表情]`)
    await ui.wait('document.querySelector(".emoticon-float:popover-open .emoticon-grid button")')
    assert.deepEqual(await ui.evaluate(`(()=>{const p=document.querySelector('.emoticon-float .emoticon-picker'),r=p.getBoundingClientRect(),item=p.querySelector('.emoticon-grid button').getBoundingClientRect();
      return{onScreen:r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight&&r.width>200&&r.height>100,reachable:p.contains(document.elementFromPoint(item.left+item.width/2,item.top+item.height/2))}})()`),
    { onScreen: true, reachable: true })
    await shot('wall-send-emoticons')
    await ui.evaluate('window.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",code:"Escape",bubbles:true,cancelable:true}));void 0')
    await ui.wait('!document.querySelector(".emoticon-float:popover-open")')
    assert.equal(await ui.evaluate(`Boolean(${inWall} && document.querySelector('${field}'))`), true, 'Esc closes the emoticon panel only')

    // A playing tile too narrow for a field: Alt+N opens a card of its own width, inside the wall, named after the room.
    const card = `${tile(narrow.id)} > .wall-send.is-floating`, cardField = `${card} textarea`
    assert.equal(await altDigit(narrow.index), true)
    await ui.wait(`document.querySelector('${card}')?.matches(':popover-open') && ${focused(cardField)}`)
    assert.deepEqual(await ui.evaluate(`(()=>{const c=document.querySelector('${card}').getBoundingClientRect(),t=document.querySelector('${tile(narrow.id)}'),b=t.getBoundingClientRect(),w=document.querySelector('.wall-grid').getBoundingClientRect();
      return{width:Math.round(c.width),inWall:c.left>=w.left&&c.right<=w.right&&c.top>=w.top&&c.bottom<=w.bottom,atBottom:Math.abs(b.bottom-c.bottom-8)<1,sameName:document.querySelector('${card} .wall-send-room').textContent===t.querySelector('.wall-tile-name').textContent,
        selected:t.classList.contains('is-selected'),pressed:t.querySelector('.wall-send-toggle').getAttribute('aria-pressed'),inBar:!!t.querySelector('.live-player-bar .wall-send')}})()`),
    { width: 360, inWall: true, atBottom: true, sameName: true, selected: true, pressed: 'true', inBar: false })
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

    // A tile with no player has no bar to hold a field, however wide: its button opens the same card, and closes it.
    // Closed at once, its field may get its send config (and with it the keyboard) between the close and its removal:
    // the keyboard still ends up with the wall. Closed after it has the keyboard, the same.
    await ui.click(toggle(bare.id))
    await ui.wait(`document.querySelector('${tile(bare.id)} > .wall-send.is-floating')?.matches(':popover-open')`)
    await ui.click(toggle(bare.id))
    await ui.wait(`!document.querySelector('.wall-send.is-floating') && ${focused('.monitor-wall')}`)
    await ui.click(toggle(bare.id))
    await ui.wait(focused(`${tile(bare.id)} > .wall-send.is-floating textarea`))
    await ui.click(toggle(bare.id))
    await ui.wait(`!document.querySelector('.wall-send.is-floating') && ${focused('.monitor-wall')}`)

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
    assert.equal(sent.length, 1)
    await altW(); await ui.wait(`!${inWall}`)
    console.log('PASS: a wall tile sends from a field in its control bar, or from a card where there is no room for one; Esc, T and Alt+N, the emoticon panel and the draft shared with the column hold.')
  } finally {
    ipcMain.removeHandler('room:send-danmaku'); ipcMain.removeHandler('room:emoticons')
  }
}

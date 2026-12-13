const assert = require('node:assert/strict')
const { ipcMain } = require('electron')
const { until } = require('./support/ui.cjs')

/**
 * A wall tile's own input (WallSend.tsx). Runs inside the player scenario in the columns, rooms 201–206 open, the wall
 * set to 一大多小 (a wide main tile, narrow ones beside it), account 123. Checked: a wide tile's row opens from its button
 * and from T, takes the keyboard without the wall's shortcuts acting on what is typed, sends to its own room and shows
 * the echo, keeps the wall on Esc, and is remembered; its emoticon panel opens unclipped; a narrow tile's input is a card
 * past the tile's edge (Alt+N) that closes on Esc or a press elsewhere and leaves a mark when a draft waits; a room has
 * one draft, the same in its tile and its column. Leaves the columns as they were, no row open.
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
  const focused = selector => `document.activeElement===document.querySelector(${JSON.stringify(selector)})`
  const value = selector => ui.evaluate(`document.querySelector(${JSON.stringify(selector)}).value`)
  const inWall = 'document.querySelector(".app.is-wall")'
  const shot = async name => { if (process.env.KALEIDO_UI_SHOTS) await require('./support/shots.cjs')(ui, name) }
  try {
    await altW()
    await ui.wait(`${inWall} && document.querySelectorAll(".wall-tile").length===6 && document.querySelector(".wall-tile.is-main")`)
    await ui.settled('.wall-tile')
    const tiles = await ui.evaluate('[...document.querySelectorAll(".wall-tile")].map(t=>({id:Number(t.dataset.roomId),index:Number(t.dataset.index),width:t.getBoundingClientRect().width}))')
    const wide = tiles.find(t => t.width >= 360), narrow = tiles.find(t => t.width < 360)
    assert.ok(wide && narrow, `一大多小 gives a wide tile and a narrow one: ${JSON.stringify(tiles)}`)
    const tile = id => `.wall-tile[data-room-id="${id}"]`
    const row = `${tile(wide.id)} > .wall-send:not(.is-floating)`, field = `${row} textarea`, toggle = id => `${tile(id)} .wall-send-toggle`
    assert.equal(await ui.evaluate('document.querySelectorAll(".wall-send").length'), 0, 'no input is open until asked for')

    // A wide tile: its button opens a row along its bottom edge and hands it the keyboard.
    await ui.click(toggle(wide.id))
    await ui.wait(focused(field))
    assert.deepEqual(await ui.evaluate(`(()=>{const t=document.querySelector('${tile(wide.id)}'),r=document.querySelector('${row}').getBoundingClientRect(),b=t.getBoundingClientRect();
      return{selected:t.classList.contains('is-selected'),pressed:t.querySelector('.wall-send-toggle').getAttribute('aria-pressed'),inside:r.left>=b.left&&r.right<=b.right&&r.top>=b.top,atBottom:Math.abs(b.bottom-r.bottom-8)<1,saved:localStorage.getItem('wall.send.v1')}})()`),
    { selected: true, pressed: 'true', inside: true, atBottom: true, saved: JSON.stringify([wide.id]) })

    // What is typed is not the wall's: Delete would take the tile off, a digit would pick another, T would open again.
    await ui.fill(field, '墙上发的弹幕', 'HTMLTextAreaElement')
    await shot('wall-send-row')
    for (const init of [{ key: 'Delete', code: 'Delete' }, { key: '2', code: 'Digit2' }, { key: 't', code: 'KeyT' }, { key: 'ArrowRight', code: 'ArrowRight', shiftKey: true }])
      assert.equal(await key(field, init), false, `${init.key} in the field is left to the field`)
    assert.equal(await ui.evaluate(`document.querySelectorAll('.wall-tile').length===6 && document.querySelector('${tile(wide.id)}').classList.contains('is-selected') && ${focused(field)}`), true)

    // It sends to the room it is drawn on, and the echo is reported in the row.
    await ui.evaluate(`document.querySelector('${row} .danmaku-input').requestSubmit();void 0`)
    await until(() => sent.length === 1, 'the row sends')
    assert.deepEqual(sent[0], [wide.id, '墙上发的弹幕'])
    await ui.wait(`document.querySelector('${field}').value==='' && document.querySelector('${row} .send-status.pending')`)
    assert.equal(await ui.evaluate(`document.querySelector('${row}').classList.contains('is-busy')`), true, 'a row reporting on a send stays shown')
    win.webContents.send('room:events', [{ roomId: wide.id, events: [{ roomId: wide.id, id: 'wall-echo', ts: Date.now(), kind: 'danmaku', uid: 123, uname: '测试账号', text: '墙上发的弹幕', guardLevel: 0, isAdmin: false }] }])
    await ui.wait(`document.querySelector('${row} .send-status.ok')?.textContent==='已出现在直播间'`)
    await shot('wall-send-echo')

    // Esc leaves the field, not the wall; T comes back to it.
    assert.equal(await key(field, { key: 'Escape', code: 'Escape' }), true)
    await ui.wait(focused('.monitor-wall'))
    assert.equal(await ui.evaluate(`Boolean(${inWall} && document.querySelector('${row}'))`), true, 'Esc in the field keeps the wall and the row')
    assert.equal(await key('.monitor-wall', { key: 't', code: 'KeyT' }), true, 'T is taken, so the letter is not typed')
    await ui.wait(focused(field))
    assert.equal(await value(field), '')

    // The emoticon panel is in the top layer, so the tile does not clip it; Esc closes it first.
    await ui.click(`${row} [aria-label=打开直播表情]`)
    await ui.wait('document.querySelector(".emoticon-float:popover-open .emoticon-grid button")')
    assert.deepEqual(await ui.evaluate(`(()=>{const p=document.querySelector('.emoticon-float .emoticon-picker'),r=p.getBoundingClientRect(),item=p.querySelector('.emoticon-grid button').getBoundingClientRect();
      return{onScreen:r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight&&r.width>200&&r.height>100,reachable:p.contains(document.elementFromPoint(item.left+item.width/2,item.top+item.height/2))}})()`),
    { onScreen: true, reachable: true })
    await shot('wall-send-emoticons')
    await ui.evaluate('window.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",code:"Escape",bubbles:true,cancelable:true}));void 0')
    await ui.wait('!document.querySelector(".emoticon-float:popover-open")')
    assert.equal(await ui.evaluate(`Boolean(${inWall} && document.querySelector('${row}'))`), true, 'Esc closes the emoticon panel only')

    // A narrow tile: Alt+N opens a card wider than the tile, inside the wall, named after the room.
    const card = `${tile(narrow.id)} > .wall-send.is-floating`, cardField = `${card} textarea`
    assert.equal(await ui.evaluate(`(()=>{const event=new KeyboardEvent('keydown',{key:'${narrow.index + 1}',code:'Digit${narrow.index + 1}',altKey:true,bubbles:true,cancelable:true});window.dispatchEvent(event);return event.defaultPrevented})()`), true)
    await ui.wait(`document.querySelector('${card}')?.matches(':popover-open') && ${focused(cardField)}`)
    const placed = await ui.evaluate(`(()=>{const c=document.querySelector('${card}').getBoundingClientRect(),t=document.querySelector('${tile(narrow.id)}'),b=t.getBoundingClientRect(),w=document.querySelector('.wall-grid').getBoundingClientRect();
      return{width:c.width,inWall:c.left>=w.left&&c.right<=w.right&&c.top>=w.top&&c.bottom<=w.bottom,atBottom:Math.abs(b.bottom-c.bottom-8)<1,sameName:document.querySelector('${card} .wall-send-room').textContent===t.querySelector('.wall-tile-name').textContent,
        selected:t.classList.contains('is-selected'),saved:localStorage.getItem('wall.send.v1')}})()`)
    assert.ok(placed.width >= 320 && placed.width > narrow.width, `the card is wider than its ${narrow.width} px tile: ${placed.width}`)
    assert.deepEqual({ ...placed, width: 0 }, { width: 0, inWall: true, atBottom: true, sameName: true, selected: true, saved: JSON.stringify([wide.id]) }, 'a card is not a row kept open')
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

    // One draft a room: written on the wall it is in the column, and the other way round. The row is remembered, and
    // coming back does not take the keyboard for it.
    const columnField = `.room-slot[data-room-id="${wide.id}"] .danmaku-input textarea`
    await ui.fill(field, '回到栏里还在', 'HTMLTextAreaElement')
    await altW(); await ui.wait(`!${inWall}`)
    await ui.wait(`document.querySelector(${JSON.stringify(columnField)}).value==='回到栏里还在'`)
    await ui.fill(columnField, '栏里写的', 'HTMLTextAreaElement')
    await altW(); await ui.wait(`${inWall} && document.querySelector('${field}')`)
    await ui.settled('.wall-tile')
    assert.equal(await value(field), '栏里写的')
    assert.equal(await ui.evaluate(focused('.monitor-wall')), true, 'a remembered row does not take the keyboard')

    // Over a playing picture the row goes with the other controls once the pointer rests, unless it holds a draft.
    await ui.fill(field, '', 'HTMLTextAreaElement')
    assert.equal(await ui.evaluate(`Boolean(document.querySelector('${tile(wide.id)} .live-player.phase-playing:not(.audio-only)'))`), true, 'the wide tile plays')
    const look = `(()=>{const s=getComputedStyle(document.querySelector('${row}'));return s.opacity+' '+s.pointerEvents})()`
    await ui.wait(`!('intro' in document.querySelector('.monitor-wall').dataset) && !('awake' in document.querySelector('.monitor-wall').dataset) && ${look}==='0 none'`)
    await ui.fill(field, '还没发的', 'HTMLTextAreaElement')
    await ui.wait(`${look}==='1 auto'`)

    await ui.fill(field, '', 'HTMLTextAreaElement')
    await ui.click(toggle(wide.id))
    await ui.wait(`!document.querySelector('.wall-send') && localStorage.getItem('wall.send.v1')===null && ${focused('.monitor-wall')}`)
    assert.equal(sent.length, 1)
    await altW(); await ui.wait(`!${inWall}`)
    console.log('PASS: a wall tile sends from its own row or card; Esc, T and Alt+N, the emoticon panel, the draft shared with the column and the resting state hold.')
  } finally {
    ipcMain.removeHandler('room:send-danmaku'); ipcMain.removeHandler('room:emoticons')
  }
}

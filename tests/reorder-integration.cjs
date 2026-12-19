const assert = require('node:assert/strict')
const { until } = require('./support/ui.cjs')

/**
 * Reordering the room columns by dragging and with the keyboard, inside the player scenario (rooms 201 and 202 playing,
 * 203 open). The pictures are in the page (`picture`, tests/integration/player.cjs): each room's player stays in its own
 * column, the same element on the same connection, and the dragged column is drawn over its neighbours. Until 2026-12-18
 * this also counted how often the native views were moved and checked that a neighbour left the dragged view's hole
 * clear; neither exists without native views.
 */
module.exports = async ({ win, ui, connections, picture }) => {
  const beforeStreams = connections()
  const frame = () => ui.evaluate('new Promise(resolve=>requestAnimationFrame(resolve))')
  const order = () => ui.evaluate('[...document.querySelectorAll(".room-slot")].map(el=>Number(el.dataset.roomId))')
  const grip = id => ui.evaluate(`(()=>{const r=document.querySelector('.room-slot[data-room-id="${id}"] .drag-grip').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`)
  const mouse = (type, point) => win.webContents.sendInputEvent({ type, ...point, ...(type === 'mouseMove' ? {} : { button: 'left', clickCount: 1 }) })
  const players = async label => {
    for (const roomId of [201, 202]) {
      assert.equal(await picture.kept(roomId), true, `${label}: room ${roomId} keeps its player`)
      assert.equal(await picture.placeOf(roomId), `column ${roomId}`, `${label}: room ${roomId}'s player is in its own column`)
    }
  }
  try {
    await ui.evaluate(`window.reorderSaves=0;window.originalSetItem=Storage.prototype.setItem;Storage.prototype.setItem=function(key,value){if(key==='openRooms')window.reorderSaves++;return window.originalSetItem.call(this,key,value)};window.originalRoom=document.querySelector('.room-slot[data-room-id="201"]');void 0`)
    await ui.fill('.room-slot[data-room-id="201"] .danmaku-input textarea', '保留草稿', 'HTMLTextAreaElement')
    const start = await grip(201)
    mouse('mouseMove', start); mouse('mouseDown', start)
    await ui.wait('document.querySelector(".rooms.reordering")')
    for (let step = 1; step <= 10; step++) { mouse('mouseMove', { x: Math.round(start.x + (600 - start.x) * step / 10), y: start.y }); await frame() }
    await ui.wait('document.querySelector(".room-slot.is-dragging").getBoundingClientRect().left>500')
    assert.deepEqual(await order(), [201, 202, 203], 'DOM order remains stable during drag')
    assert.equal(await ui.evaluate('window.reorderSaves'), 0, 'no persistence during pointer movement')
    await players('while dragging')
    // Where the dragged column's picture crosses a neighbouring column without a picture, the dragged one is on top.
    const overlap = await ui.evaluate(`(()=>{const video=document.querySelector('.room-slot.is-dragging .live-player-stage').getBoundingClientRect();for(const column of document.querySelectorAll('.room-slot:not(.is-dragging) .room-column')){if(column.querySelector('.player-surface'))continue;const r=column.getBoundingClientRect(),left=Math.max(r.left,video.left),right=Math.min(r.right,video.right),top=Math.max(r.top,video.top),bottom=Math.min(r.bottom,video.bottom);if(right-left>8&&bottom-top>8)return{x:Math.round((left+right)/2),y:Math.round((top+bottom)/2)}}return null})()`)
    assert(overlap, 'drag overlaps a neighbouring chat-only column')
    assert.equal(await ui.evaluate(`Boolean(document.elementFromPoint(${overlap.x},${overlap.y})?.closest('.room-slot.is-dragging'))`), true, 'neighbour chat cannot cover the dragged picture')
    mouse('mouseUp', { x: 600, y: start.y })
    await until(async () => JSON.stringify(await order()) === '[202,201,203]', 'drop commits order')
    assert.equal(await ui.evaluate('window.reorderSaves'), 1)
    assert.equal(await ui.evaluate('document.querySelector(\'.room-slot[data-room-id="201"]\')===window.originalRoom'), true)
    assert.equal(await ui.evaluate('document.querySelector(\'.room-slot[data-room-id="201"] .danmaku-input textarea\').value'), '保留草稿')
    await ui.wait('[...document.querySelectorAll(".room-slot")].every(el=>!el.getAnimations().some(a=>a.playState==="running"))')
    await ui.wait('[...document.querySelectorAll(".room-column")].every(el=>!el.style.clipPath)')
    await players('after the drop')
    const again = await grip(202)
    mouse('mouseMove', again); mouse('mouseDown', again); mouse('mouseMove', { x: again.x + 90, y: again.y }); await frame()
    await ui.wait('document.querySelector(".rooms.reordering")')
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' }); win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
    await ui.wait('!document.querySelector(".rooms.reordering")') // Prove Escape cancelled before releasing the pointer.
    await ui.wait('[...document.querySelectorAll(".room-column")].every(el=>!el.style.clipPath)')
    mouse('mouseUp', { x: again.x + 90, y: again.y })
    assert.deepEqual(await order(), [202, 201, 203]); assert.equal(await ui.evaluate('window.reorderSaves'), 1, 'cancel does not save')
    await ui.settled('.room-slot')
    await ui.evaluate('document.querySelector(".danmaku-input textarea").focus();void 0')
    await ui.pointerClick('.room-slot[data-room-id="202"] .drag-grip')
    await ui.wait('!document.querySelector(".rooms.reordering") && document.activeElement===document.querySelector(\'.room-slot[data-room-id="202"] .drag-grip\')')
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Right' }); win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Right' })
    await until(async () => JSON.stringify(await order()) === '[201,202,203]', 'keyboard reorder')
    assert.equal(await ui.evaluate('window.reorderSaves'), 2)
    win.setSize(820, 820); await ui.wait('innerWidth<900')
    await ui.wait('[...document.querySelectorAll(".room-slot")].every(el=>!el.getAnimations().some(a=>a.playState==="running"))')
    await frame(); await frame()
    const edgeStart = await grip(201), edgeX = await ui.evaluate('innerWidth-2')
    const maxScroll = await ui.evaluate('document.querySelector(".rooms").scrollWidth-document.querySelector(".rooms").clientWidth')
    mouse('mouseMove', edgeStart); mouse('mouseDown', edgeStart)
    await ui.wait('document.querySelector(".rooms.reordering")')
    mouse('mouseMove', { x: edgeX, y: edgeStart.y })
    await ui.wait('document.querySelector(".rooms").scrollLeft>0')
    for (let step = 0; step < 20; step++) await frame()
    assert.ok(await ui.evaluate('document.querySelector(".rooms").scrollLeft') <= maxScroll, 'transformed drag preview cannot grow the auto-scroll range')
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' }); win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
    mouse('mouseUp', { x: edgeX, y: edgeStart.y })
    await ui.wait('!document.querySelector(".rooms.reordering")')
    assert.equal(await ui.evaluate('window.reorderSaves'), 2, 'edge-scroll cancellation does not change saved order')
    await ui.evaluate('document.querySelector(".rooms").scrollLeft=0;void 0')
    win.setSize(1100, 820); await ui.wait('innerWidth>1000')
    assert.equal(connections(), beforeStreams, 'reorder retains streams')
    await ui.wait('[...document.querySelectorAll(".room-slot")].every(el=>!el.getAnimations().some(a=>a.playState==="running"))')
    await frame(); await frame()
    await players('after reordering')
    console.log('PASS: reorder keeps each room\'s player in its own column and its stream, one save per drop; cancellation, keyboard and draft retained.')
  } finally {
    await ui.evaluate('if(window.originalSetItem)Storage.prototype.setItem=window.originalSetItem;void 0')
  }
}

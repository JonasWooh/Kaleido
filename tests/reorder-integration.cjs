const assert = require('node:assert/strict')
const { until } = require('./support/ui.cjs')

module.exports = async ({ win, views, ui, connections }) => {
  const native = id => win.contentView.children.find(v => v.webContents?.id === views.contentsFor(id).id)
  const first = native(201), second = native(202), videoId = views.contentsFor(201).id, beforeStreams = connections()
  const writes = new Map([[201, 0], [202, 0]]), originals = new Map(), batches = []
  for (const [id, view] of [[201, first], [202, second]]) {
    const original = view.setBounds.bind(view); originals.set(view, original)
    view.setBounds = bounds => { writes.set(id, writes.get(id) + 1); original(bounds) }
  }
  const attach = views.attach.bind(views)
  views.attach = (window, specs) => {
    const before = [...writes.values()].reduce((a, b) => a + b, 0)
    const result = attach(window, specs)
    batches.push({ size: specs.length, writes: [...writes.values()].reduce((a, b) => a + b, 0) - before })
    return result
  }
  const frame = () => ui.evaluate('new Promise(resolve=>requestAnimationFrame(resolve))')
  const order = () => ui.evaluate('[...document.querySelectorAll(".room-slot")].map(el=>Number(el.dataset.roomId))')
  const grip = id => ui.evaluate(`(()=>{const r=document.querySelector('.room-slot[data-room-id="${id}"] .drag-grip').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`)
  const mouse = (type, point) => win.webContents.sendInputEvent({ type, ...point, ...(type === 'mouseMove' ? {} : { button: 'left', clickCount: 1 }) })
  try {
    // Repeated geometry is a no-op; updating one room does not reposition a different room.
    const spec = { id: views.state(201).surfaceId, roomId: 201, variant: 'column', bounds: first.getBounds(), visible: true, effect: 'clear' }
    await ui.evaluate(`window.api.player.attach(${JSON.stringify([spec])})`)
    assert.equal(writes.get(201), 0); assert.equal(writes.get(202), 0)
    await ui.evaluate(`window.api.player.attach(${JSON.stringify([{ ...spec, bounds: { ...spec.bounds, x: spec.bounds.x + 1 } }])})`)
    assert.equal(writes.get(201), 1); assert.equal(writes.get(202), 0)
    await ui.evaluate(`window.api.player.attach(${JSON.stringify([spec])})`)
    batches.length = 0
    await ui.evaluate(`window.reorderSaves=0;window.originalSetItem=Storage.prototype.setItem;Storage.prototype.setItem=function(key,value){if(key==='openRooms')window.reorderSaves++;return window.originalSetItem.call(this,key,value)};window.originalRoom=document.querySelector('.room-slot[data-room-id="201"]');void 0`)
    await ui.fill('.room-slot[data-room-id="201"] .danmaku-input textarea', '保留草稿', 'HTMLTextAreaElement')
    const start = await grip(201)
    mouse('mouseMove', start); mouse('mouseDown', start)
    await ui.wait('document.querySelector(".rooms.reordering")')
    for (let step = 1; step <= 10; step++) { mouse('mouseMove', { x: Math.round(start.x + (600 - start.x) * step / 10), y: start.y }); await frame() }
    await ui.wait('document.querySelector(".room-slot.is-dragging").getBoundingClientRect().left>500')
    assert.deepEqual(await order(), [201, 202, 203], 'DOM order remains stable during drag')
    assert.equal(await ui.evaluate('window.reorderSaves'), 0, 'no persistence during pointer movement')
    await until(() => win.contentView.children.at(-2).webContents?.id === videoId, 'dragged video is above neighbour videos')
    const overlap = await ui.evaluate(`(()=>{const video=document.querySelector('.room-slot.is-dragging .live-player-stage').getBoundingClientRect();for(const column of document.querySelectorAll('.room-slot:not(.is-dragging) .room-column')){if(column.querySelector('.player-surface'))continue;const r=column.getBoundingClientRect(),left=Math.max(r.left,video.left),right=Math.min(r.right,video.right),top=Math.max(r.top,video.top),bottom=Math.min(r.bottom,video.bottom);if(right-left>8&&bottom-top>8)return{x:Math.round((left+right)/2),y:Math.round((top+bottom)/2),width:1,height:1}}return null})()`)
    assert(overlap, 'drag overlaps a neighbouring chat-only column')
    assert.equal((await ui.capture(overlap)).toBitmap()[3], 0, 'neighbour chat cannot cover the dragged native video')
    mouse('mouseUp', { x: 600, y: start.y })
    await until(async () => JSON.stringify(await order()) === '[202,201,203]', 'drop commits order')
    assert.equal(await ui.evaluate('window.reorderSaves'), 1)
    assert.equal(await ui.evaluate('document.querySelector(\'.room-slot[data-room-id="201"]\')===window.originalRoom'), true)
    assert.equal(await ui.evaluate('document.querySelector(\'.room-slot[data-room-id="201"] .danmaku-input textarea\').value'), '保留草稿')
    await ui.wait('[...document.querySelectorAll(".room-slot")].every(el=>!el.getAnimations().some(a=>a.playState==="running"))')
    await ui.wait('[...document.querySelectorAll(".room-column")].every(el=>!el.style.clipPath)')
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
    assert.ok(batches.some(batch => batch.size > 1), 'moving rooms share one IPC batch')
    assert.ok(batches.every(batch => batch.writes <= batch.size), 'at most one native bounds write per changed surface')
    assert.equal(connections(), beforeStreams, 'reorder retains streams')
    assert.equal(views.contentsFor(201).id, videoId)
    await ui.wait('[...document.querySelectorAll(".room-slot")].every(el=>!el.getAnimations().some(a=>a.playState==="running"))')
    await frame(); await frame()
    console.log(`PASS: reorder ${batches.length} batches, no repeated native positioning, one save per drop; cancellation, keyboard and draft retained.`)
  } finally {
    views.attach = attach
    for (const [view, original] of originals) view.setBounds = original
    await ui.evaluate('if(window.originalSetItem)Storage.prototype.setItem=window.originalSetItem;void 0')
  }
}

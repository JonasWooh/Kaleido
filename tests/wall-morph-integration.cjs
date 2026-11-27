const assert = require('node:assert/strict')
const { ipcMain } = require('electron')
const { page, until } = require('./support/ui.cjs')

/**
 * Going from the room columns to the wall and back as one movement (wallMorph.ts), with view transitions on and the
 * real native players. Runs inside the player scenario in the columns: rooms 201–206 open, 201's column playing, the
 * window narrower than all six columns. Leaves it as it found it, transitions off again.
 *
 * Checked: which parts travel (each on-screen column into its tile, the playing picture as its own frame, the names,
 * the bars), that the frame lands where the live picture is, that nothing is left behind, that the native pictures end
 * up visible in their places, that pressing again turns the movement around without the other view flashing up, and
 * that reduced motion only cross-fades.
 */
module.exports = async ({ win, views, ui }) => {
  const morphing = 'document.documentElement.classList.contains("wall-morphing")'
  const altW = 'window.dispatchEvent(new KeyboardEvent("keydown",{key:"w",code:"KeyW",altKey:true,metaKey:window.api.platform==="darwin",bubbles:true,cancelable:true}))'
  const escape = () => { for (const type of ['keyDown', 'keyUp']) win.webContents.sendInputEvent({ type, keyCode: 'Escape' }) }
  const leftovers = () => ui.evaluate(`[document.querySelectorAll('[data-wall-dest],.focus-still').length,
    [...document.querySelectorAll('*')].filter(el=>el.style?.getPropertyValue('view-transition-name')).length,
    /wall-/.test(document.documentElement.className), document.querySelector('style[data-wall-morph]')?.textContent??'']`)
  // Every part named during a transition, as name@element, and where the frames are at the moment it ends.
  const record = () => ui.evaluate(`(()=>{
    window.wallMorph?.observer.disconnect()
    const seen={names:new Set(),classes:new Set(),landing:[]}
    const box=el=>{const r=el.getBoundingClientRect();return [r.x,r.y,r.width,r.height].map(n=>Math.round(n))}
    seen.observer=new MutationObserver(list=>{for(const m of list){
      const el=m.target,name=el.style?.getPropertyValue('view-transition-name')
      if(name)seen.names.add(name+'@'+(el.classList[0]??el.localName))
      if(el===document.documentElement){for(const c of el.classList)if(c.startsWith('wall-'))seen.classes.add(c)
        if(m.oldValue?.includes('wall-morphing')&&!el.classList.contains('wall-morphing'))seen.landing=[...document.querySelectorAll('.focus-still')].map(img=>{
          const holder=img.parentElement;return {room:Number(holder.closest('[data-room-id]')?.dataset.roomId),still:box(img),box:box(holder.querySelector('.live-player-stage')??holder)}})}
    }})
    seen.observer.observe(document.documentElement,{subtree:true,attributes:true,attributeFilter:['style','class'],attributeOldValue:true})
    window.wallMorph=seen})()`)
  const taken = () => ui.evaluate('(()=>{const seen=window.wallMorph;return {names:[...seen.names].sort(),classes:[...seen.classes].sort(),landing:seen.landing}})()')
  // A frame sized to the picture inside its box: centred, and touching two opposite sides.
  const fitted = ({ still, box }) => {
    const [x, y, w, h] = still, [bx, by, bw, bh] = box
    return Math.abs(x + w / 2 - (bx + bw / 2)) <= 1 && Math.abs(y + h / 2 - (by + bh / 2)) <= 1 && (Math.abs(w - bw) <= 1 || Math.abs(h - bh) <= 1)
  }
  const tilePixel = roomId => ui.evaluate(`(()=>{const tile=document.querySelector('.wall-tile[data-room-id="${roomId}"]'),r=(tile.querySelector('.live-player-stage')??tile).getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2),width:1,height:1}})()`)

  ipcMain.removeHandler('player:still')
  ipcMain.handle('player:still', async (_event, roomId) => ({ ok: true, data: await views.still(roomId).catch(() => undefined) }))
  try {
    await ui.evaluate('delete document.startViewTransition;void 0')
    assert.equal(await ui.evaluate('typeof document.startViewTransition'), 'function')
    await ui.wait('document.querySelector(\'.room-slot[data-room-id="201"] .room-column .player-surface.is-active .live-player.phase-playing\')')
    await ui.settled()
    const rooms = await ui.evaluate('[...document.querySelectorAll(".rooms .room-slot")].map(slot=>Number(slot.dataset.roomId))')
    const onScreen = () => ui.evaluate(`(()=>{const area=document.querySelector('.rooms').getBoundingClientRect()
      return [...document.querySelectorAll('.rooms .room-slot')].filter(slot=>{const r=slot.querySelector('.room-column').getBoundingClientRect();return r.width>=1&&r.right>area.left+1&&r.left<area.right-1}).map(slot=>Number(slot.dataset.roomId))})()`)
    const shown = await onScreen()
    assert.ok(shown.includes(201) && shown.length >= 2 && shown.length < rooms.length, `some columns are on screen and some scrolled away: ${shown} of ${rooms}`)
    const columnParts = shown.flatMap(id => [`wall-col-${id}@room-column`, `wall-tag-${id}@room-name`, id === 201 ? `wall-tile-${id}@player-surface` : `wall-tile-${id}@room-header`])
    // Only rooms with a column on screen travel; the other tiles are part of the window's cross-fade.
    const tileParts = shown.flatMap(id => [`wall-tile-${id}@wall-tile`, `wall-tag-${id}@wall-tile-tag`])
    assert.ok(rooms.length > shown.length)

    // Into the wall: on-screen columns travel into their tiles, the rest of the tiles appear in place.
    await record()
    await ui.click('.wall-trigger')
    await ui.wait(`document.querySelector(".app.is-wall") && !${morphing}`)
    const entered = await taken()
    assert.deepEqual(entered.names, [...columnParts, ...tileParts, 'wall-pic-201@focus-still', 'wall-topbar@topbar', 'wall-bar@wall-bar'].sort(), 'entering the wall names each room\'s parts')
    assert.deepEqual(entered.classes, ['wall-morphing'])
    assert.deepEqual(entered.landing.map(item => item.room), [201], 'the playing picture\'s frame lands in its tile')
    assert.ok(fitted(entered.landing[0]), `the frame covers the picture inside the tile, not the tile: ${JSON.stringify(entered.landing[0])}`)
    await ui.wait('!document.querySelector(".focus-still")')
    assert.deepEqual(await leftovers(), [0, 0, false, ''], 'entering leaves no names, frames, classes or rules behind')
    await until(() => [201, 202, 203].every(id => views.state(id).variant === 'wall' && views.uiState(id)?.phase === 'playing'), 'the wall plays after the transition')
    await ui.wait('[201,202,203].every(id=>document.querySelector(`.wall-tile[data-room-id="${id}"] .live-player.phase-playing`))')
    await ui.settled('.wall-tile')
    for (const roomId of [201, 202, 203]) {
      const rect = await ui.evaluate(`(()=>{const r=document.querySelector('.wall-tile[data-room-id="${roomId}"]').getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height)}})()`)
      // The hidden window resized earlier in this scenario; its page can report a larger viewport than the window's
      // content, and the native view is kept inside the content.
      const [contentWidth, contentHeight] = win.getContentSize()
      const inside = { ...rect, width: Math.min(rect.width, contentWidth - rect.x), height: Math.min(rect.height, contentHeight - rect.y) }
      assert.deepEqual(views.contentsView(roomId).getBounds(), inside, `room ${roomId}: the native picture is in its tile after the transition`)
      assert.equal((await ui.capture(await tilePixel(roomId))).toBitmap()[3], 0, `room ${roomId}: the cut-outs are back and the picture shows`)
    }

    // And back: the playing tiles' frames travel; only 201 has a column picture to land in. The columns stay asleep
    // until they have landed (a message that came in meanwhile shows only then), and the room strip, there all along,
    // does not open again: either would lay out every column on every frame of the movement.
    win.webContents.send('room:events', [{ roomId: 202, events: [{ roomId: 202, id: 'during-exit', ts: Date.now(), kind: 'danmaku', uid: 11, uname: '观众11', text: '墙上时到达', guardLevel: 0, isAdmin: false }] }])
    // Every column on screen missed a message; once landed they catch up one per frame, not all in one long task.
    for (const roomId of shown) win.webContents.send('room:events', [{ roomId, events: [{ roomId, id: `wake-${roomId}`, ts: Date.now(), kind: 'danmaku', uid: 12, uname: '观众12', text: '醒来时补上', guardLevel: 0, isAdmin: false }] }])
    await new Promise(resolve => setTimeout(resolve, 150))
    // Bounded by time, not frames: the wait in the wall and the movement back come first, and take longer on a busy machine.
    await ui.evaluate(`(()=>{window.wakeFrames=[];const frames=window.wakeFrames,ids=${JSON.stringify(shown)},until=performance.now()+30000
      const tick=()=>{if(window.wakeFrames!==frames||performance.now()>until)return
        const caught=ids.filter(id=>document.querySelector('.room-slot[data-room-id="'+id+'"] [data-event-id="wake-'+id+'"]')).length
        if(!document.documentElement.classList.contains('wall-morphing')&&!document.querySelector('.app.is-wall'))frames.push(caught)
        if(caught<ids.length)requestAnimationFrame(tick)}
      requestAnimationFrame(tick)})()`)
    await ui.evaluate(`(()=>{window.exitFrames=[];const frames=window.exitFrames;let budget=600
      const tick=()=>{if(window.exitFrames!==frames||--budget<0)return
        const morph=document.documentElement.classList.contains('wall-morphing'),strip=document.querySelector('.room-strip-fold')
        if(morph&&!document.querySelector('.app.is-wall'))frames.push([!!document.querySelector('[data-event-id="during-exit"]'),strip?[...strip.getAnimations(),...strip.querySelector('.room-strip-clip').getAnimations()].map(a=>a.transitionProperty??a.animationName).join()||0:-1])
        if(morph||!frames.length)requestAnimationFrame(tick)}
      requestAnimationFrame(tick)})()`)
    await record()
    escape()
    await ui.wait(`!document.querySelector(".app.is-wall") && !${morphing}`)
    const exitFrames = await ui.evaluate('window.exitFrames')
    assert.ok(exitFrames.length > 0, 'the movement back was seen')
    assert.deepEqual(exitFrames.filter(([row]) => row), [], 'the columns stay asleep while they travel back')
    assert.deepEqual(exitFrames.filter(([, strip]) => strip !== 0), [], 'the room strip is there and does not open again')
    await ui.wait('document.querySelector(\'.room-slot[data-room-id="202"] [data-event-id="during-exit"]\')', 'the column catches up once it has landed')
    await ui.wait(`${JSON.stringify(shown)}.every(id=>document.querySelector('.room-slot[data-room-id="'+id+'"] [data-event-id="wake-'+id+'"]'))`)
    // The page can show the last column caught up before the recorder's next frame has noted it.
    await ui.wait(`window.wakeFrames.at(-1)===${shown.length}`, 'the frame recorder saw every column catch up')
    const wakeFrames = await ui.evaluate('window.wakeFrames')
    const steps = wakeFrames.filter((caught, i) => caught > (wakeFrames[i - 1] ?? 0)).length
    assert.ok(steps >= 2, `the columns caught up over several frames, not at once: ${JSON.stringify(wakeFrames)}`)
    const left = await taken()
    const back = await onScreen()
    const arrived = back.flatMap(id => [`wall-col-${id}@room-column`, `wall-tag-${id}@room-name`, id === 201 ? `wall-tile-${id}@player-surface` : `wall-tile-${id}@room-header`])
    // The tiles that travel back are those whose columns were on screen when the wall was entered.
    const pics = [201, 202, 203].filter(id => shown.includes(id)).map(id => `wall-pic-${id}@focus-still`)
    assert.deepEqual(left.names, [...new Set([...tileParts, ...arrived, ...pics, 'wall-topbar@topbar', 'wall-bar@wall-bar'])].sort(), 'leaving the wall names each room\'s parts')
    assert.deepEqual(left.classes, ['wall-leaving', 'wall-morphing'])
    assert.deepEqual(left.landing.map(item => item.room), [201], 'only a picture with a column to go to lands')
    assert.ok(fitted(left.landing[0]), `the frame covers the column's picture: ${JSON.stringify(left.landing[0])}`)
    await ui.wait('!document.querySelector(".focus-still")')
    assert.deepEqual(await leftovers(), [0, 0, false, ''], 'leaving leaves nothing behind')
    await until(() => views.state(201).variant === 'column' && !views.contentsFor(202) && !views.contentsFor(203), 'leaving keeps the column picture and stops the wall-only ones')

    // Pressed again on the way in: the movement runs back from where it is, and the wall never shows on its own.
    await record()
    await ui.evaluate(`(()=>{window.wallFrames=[];const vt=()=>document.getAnimations().filter(a=>a.effect?.pseudoElement?.startsWith('::view-transition'))
      const frames=window.wallFrames,tick=()=>{if(window.wallFrames!==frames)return;const list=vt();frames.push([list.length,list.some(a=>a.playbackRate<0),!!document.querySelector('.app.is-wall')]);if(frames.length<240)requestAnimationFrame(tick)};requestAnimationFrame(tick)})()`)
    const progress = await ui.evaluate(`new Promise((resolve,reject)=>{${altW};const started=performance.now()
      const tick=()=>{const list=document.getAnimations().filter(a=>a.effect?.pseudoElement?.startsWith('::view-transition'))
        const at=Math.max(0,...list.map(a=>Number(a.currentTime)||0));if(at>=150){${altW};resolve(Math.round(at));return}
        if(performance.now()-started>3000){reject(new Error('the transition did not start'));return}
        requestAnimationFrame(tick)};requestAnimationFrame(tick)})`)
    await ui.wait(`!${morphing} && !document.querySelector(".monitor-wall")`)
    const frames = await ui.evaluate('window.wallFrames')
    const turned = frames.findIndex(([, reversed]) => reversed)
    assert.ok(turned >= 0, `the animations ran back after ${progress} ms`)
    assert.deepEqual(frames.slice(turned).filter(([count, , wall]) => count === 0 && wall), [], 'after turning around the wall is never shown without the transition over it')
    await ui.wait('!document.querySelector(".focus-still")')
    assert.deepEqual(await leftovers(), [0, 0, false, ''], 'turning around leaves nothing behind')
    await until(() => views.state(201).variant === 'column' && !views.contentsFor(202) && !views.contentsFor(203), 'turning around returns the picture to its column')

    // Reduced motion: the window only cross-fades; nothing is named and no frame travels.
    await ui.evaluate(`window.savedMatchMedia=window.matchMedia;window.matchMedia=query=>query.includes('reduce')?{matches:true,media:query,addEventListener(){},removeEventListener(){}}:window.savedMatchMedia.call(window,query);void 0`)
    await record()
    await ui.evaluate(`${altW};void 0`)
    await ui.wait(`document.querySelector(".app.is-wall") && !${morphing}`)
    escape()
    await ui.wait(`!document.querySelector(".app.is-wall") && !${morphing}`)
    const plain = await taken()
    assert.deepEqual([plain.names, plain.classes], [[], ['wall-leaving', 'wall-morphing', 'wall-reduced']], 'reduced motion cross-fades the window only')
    assert.deepEqual(await leftovers(), [0, 0, false, ''])
    await until(() => views.state(201).variant === 'column' && !views.contentsFor(202) && !views.contentsFor(203), 'the reduced switch returns the picture to its column')
    await ui.evaluate('window.matchMedia=window.savedMatchMedia;delete window.savedMatchMedia;void 0')

    // Alt+W typed while a picture has the keyboard reaches the window too, both ways.
    const pictureKey = roomId => page(views.contentsFor(roomId)).evaluate(`${altW};void 0`)
    await pictureKey(201)
    await ui.wait(`document.querySelector(".app.is-wall") && !${morphing}`)
    await until(() => views.contentsFor(202) && views.state(202).variant === 'wall', 'the wall started 202')
    await pictureKey(202)
    await ui.wait(`!document.querySelector(".app.is-wall") && !${morphing}`)
    await ui.wait('!document.querySelector(".focus-still")')
    await until(() => views.state(201).variant === 'column' && !views.contentsFor(202) && !views.contentsFor(203), 'Alt+W from a picture leaves the wall')
  } finally {
    await ui.evaluate('window.wallMorph?.observer.disconnect();delete window.wallMorph;delete window.wallFrames;delete window.exitFrames;delete window.wakeFrames;if(window.savedMatchMedia){window.matchMedia=window.savedMatchMedia;delete window.savedMatchMedia};document.startViewTransition=undefined;void 0')
    ipcMain.removeHandler('player:still')
  }
}

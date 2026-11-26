const assert = require('node:assert/strict')
const { until } = require('./support/ui.cjs')

/**
 * Free monitor-wall layout, run inside the player scenario with rooms 201–203 playing, 204 offline, 205 round play and
 * 206 above the playback limit. Uses real pointer input so capture, click suppression and the shared layout frame are
 * exercised the way a user would.
 */
module.exports = async ({ win, views, ui }) => {
  const mouse = (type, point) => win.webContents.sendInputEvent({ type, ...point, ...(type === 'mouseMove' ? {} : { button: 'left', clickCount: 1 }) })
  const key = (keyCode, modifiers = []) => { for (const type of ['keyDown', 'keyUp']) win.webContents.sendInputEvent({ type, keyCode, modifiers }) }
  const frame = () => ui.evaluate('new Promise(resolve=>requestAnimationFrame(resolve))')
  const rectOf = selector => ui.evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height)}})()`)
  const tileRect = roomId => rectOf(`.wall-tile[data-room-id="${roomId}"]`)
  const centre = async selector => { const r = await rectOf(selector); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) } }
  const stored = async () => JSON.parse(await ui.evaluate('localStorage.getItem("wall.tiles.v1")'))
  const leaves = node => node.room ? [node.room] : node.children.flatMap(leaves)
  const saves = () => ui.evaluate('window.wallTileSaves')
  const listening = () => views.playbackState().rooms.find(room => room.listening)?.roomId
  const drag = async (from, to, steps = 8) => {
    mouse('mouseMove', from); mouse('mouseDown', from)
    for (let step = 1; step <= steps; step++) {
      mouse('mouseMove', { x: Math.round(from.x + (to.x - from.x) * step / steps), y: Math.round(from.y + (to.y - from.y) * step / steps) })
      await frame()
    }
  }
  // The hidden test window lays its page out at the outer window size, so tiles touching the right or bottom edge run
  // past the client area. The player service clamps native views to the client area; compare with the same clamp.
  const clamp = rect => {
    const [width, height] = win.getContentSize()
    return { ...rect, width: Math.max(1, Math.min(width - rect.x, rect.width)), height: Math.max(1, Math.min(height - rect.y, rect.height)) }
  }
  const nativeMatches = async label => {
    for (const roomId of [201, 202, 203]) {
      let rect
      try {
        await until(async () => { rect = clamp(await tileRect(roomId)); return JSON.stringify(views.contentsView(roomId).getBounds()) === JSON.stringify(rect) }, 'native picture')
      } catch {
        throw new Error(`${label}: room ${roomId} native picture ${JSON.stringify(views.contentsView(roomId).getBounds())} does not match its tile ${JSON.stringify(rect)}`)
      }
    }
  }
  const renderers = new Map([201, 202, 203].map(roomId => [roomId, views.contentsFor(roomId).id]))

  await ui.evaluate(`window.wallTileSaves=0;window.wallSetItem=Storage.prototype.setItem;Storage.prototype.setItem=function(key,value){if(key==='wall.tiles.v1')window.wallTileSaves++;return window.wallSetItem.call(this,key,value)};void 0`)
  try {
    await ui.fill('.wall-layout-choice select', 'free', 'HTMLSelectElement')
    await ui.wait('localStorage.getItem("wall.layout.v1")==="free" && document.querySelector(".wall-gutter") && localStorage.getItem("wall.tiles.v1")')
    await ui.settled('.wall-tile')
    assert.deepEqual(leaves(await stored()).sort(), [201, 202, 203, 204, 205, 206], 'the free arrangement holds every open room')
    const coverage = await ui.evaluate(`(()=>{const grid=document.querySelector('.wall-grid'),px=v=>parseFloat(v)||0
      const tiles=[...grid.querySelectorAll('.wall-tile')].reduce((sum,el)=>sum+px(el.style.width)*px(el.style.height),0)
      const gaps=[...grid.querySelectorAll('.wall-gutter')].reduce((sum,el)=>sum+px(el.style.width)*px(el.style.height),0)
      return {covered:tiles+gaps,area:grid.clientWidth*grid.clientHeight}})()`)
    assert.equal(coverage.covered, coverage.area, 'free tiles and their gaps cover the whole wall')
    await nativeMatches('free layout')

    // Gutter: tiles and native pictures follow the pointer, one save on release.
    const gutter = await centre('.wall-gutter[data-axis="row"]')
    const widths = () => ui.evaluate('JSON.stringify([...document.querySelectorAll(".wall-tile")].map(el=>Math.round(el.getBoundingClientRect().width)))')
    const beforeWidths = await widths(), beforeSaves = await saves()
    await drag(gutter, { x: gutter.x + 54, y: gutter.y }, 6)
    await ui.wait('document.querySelector(".monitor-wall[data-gesture=\\"resize-row\\"]") && document.querySelector(".wall-gutter[data-active]")')
    await until(async () => await widths() !== beforeWidths, 'gutter drag resizes tiles while moving')
    assert.equal(await saves(), beforeSaves, 'no save while a gutter moves')
    await nativeMatches('gutter drag')
    mouse('mouseUp', { x: gutter.x + 54, y: gutter.y })
    await ui.wait('!document.querySelector(".monitor-wall[data-gesture]") && !document.querySelector(".wall-gutter[data-active]")')
    await until(async () => await saves() === beforeSaves + 1, 'gutter release saves once')
    assert.equal(await widths() !== beforeWidths, true, 'released gutter keeps the new sizes')
    await nativeMatches('after gutter drag')

    // Free-layout window resizing is immediate: one native reposition per picture.
    const writes = new Map(), originals = new Map()
    for (const roomId of [201, 202, 203]) {
      const view = views.contentsView(roomId), original = view.setBounds.bind(view)
      writes.set(roomId, 0); originals.set(roomId, original)
      view.setBounds = bounds => { writes.set(roomId, writes.get(roomId) + 1); original(bounds) }
    }
    const oldWidth = await ui.evaluate('document.querySelector(".wall-grid").clientWidth')
    const [windowWidth, windowHeight] = win.getSize()
    win.setSize(windowWidth + 60, windowHeight)
    await ui.wait('document.querySelector(".wall-grid").clientWidth!==' + oldWidth)
    await ui.frames(); await new Promise(resolve => setTimeout(resolve, 80))
    assert.ok([...writes.values()].every(count => count <= 1), `free layout resize repositions each picture once: ${JSON.stringify([...writes])}`)
    for (const roomId of [201, 202, 203]) views.contentsView(roomId).setBounds = originals.get(roomId)
    const enlarged = await ui.evaluate('document.querySelector(".wall-grid").clientWidth')
    win.setSize(windowWidth, windowHeight)
    await ui.wait('document.querySelector(".wall-grid").clientWidth<' + enlarged)
    await ui.settled('.wall-tile')

    // Centre drop swaps; the release is not a click, so the sound stays where it was.
    const source = [201, 202, 203].find(roomId => roomId !== listening())
    const sound = listening()
    const target = await tileRect(204)
    await drag(await centre(`.wall-tile[data-room-id="${source}"]`), await centre('.wall-tile[data-room-id="204"]'))
    await ui.wait(`document.querySelector('.wall-tile.is-moving[data-room-id="${source}"]') && document.querySelector('.monitor-wall[data-gesture="move"]')`)
    await ui.wait('document.querySelector(".wall-drop-preview:not([hidden])")?.textContent.includes("交换")')
    await ui.settled('.wall-drop-preview')
    mouse('mouseUp', await centre('.wall-tile[data-room-id="204"]'))
    await ui.wait('!document.querySelector(".monitor-wall[data-gesture]") && !document.querySelector(".wall-tile.is-moving") && document.querySelector(".wall-drop-preview").hidden')
    await ui.settled('.wall-tile')
    assert.deepEqual(await tileRect(source), target, 'the dragged tile takes the target place')
    await new Promise(resolve => setTimeout(resolve, 80))
    assert.equal(listening(), sound, 'releasing a dragged tile does not select its sound')
    await nativeMatches('after swap')

    // Edge band of the wall: the room spans the full height on that side.
    const wall = await rectOf('.wall-grid')
    await drag(await centre('.wall-tile[data-room-id="204"]'), { x: wall.x + 6, y: Math.round(wall.y + wall.height / 2) })
    await ui.wait('document.querySelector(".wall-drop-preview:not([hidden])")')
    await ui.frames()
    await ui.settled('.wall-drop-preview')
    const preview = await rectOf('.wall-drop-preview')
    mouse('mouseUp', { x: wall.x + 6, y: Math.round(wall.y + wall.height / 2) })
    await ui.wait('!document.querySelector(".monitor-wall[data-gesture]")')
    await ui.settled('.wall-tile')
    const docked = await tileRect(204)
    assert.equal(docked.x, wall.x, 'docked room starts at the wall edge')
    assert.equal(docked.height, wall.height, 'docked room spans the wall')
    assert.ok(Math.abs(preview.x - docked.x - 4) <= 1 && Math.abs(preview.width - docked.width + 8) <= 1, `preview showed the landing place: ${JSON.stringify({ preview, docked })}`)
    await nativeMatches('after dock')

    // Esc cancels a move inside the wall; the held button's release is still not a click.
    const savedTiles = await ui.evaluate('localStorage.getItem("wall.tiles.v1")'), savesBeforeCancel = await saves()
    const quiet = [201, 202, 203].find(roomId => roomId !== listening())
    const start = await centre(`.wall-tile[data-room-id="${quiet}"]`)
    await drag(start, { x: start.x + 90, y: start.y + 30 }, 3)
    await ui.wait('document.querySelector(".monitor-wall[data-gesture=\\"move\\"]")')
    key('Escape')
    await ui.wait('!document.querySelector(".monitor-wall[data-gesture]") && !document.querySelector(".wall-tile.is-moving")')
    mouse('mouseUp', { x: start.x + 90, y: start.y + 30 })
    await new Promise(resolve => setTimeout(resolve, 80))
    assert.equal(await ui.evaluate('!!document.querySelector(".app.is-wall")'), true, 'Esc during a move stays in the wall')
    assert.equal(await ui.evaluate('localStorage.getItem("wall.tiles.v1")'), savedTiles, 'a cancelled move keeps the arrangement')
    assert.equal(await saves(), savesBeforeCancel)
    assert.notEqual(listening(), quiet, 'releasing after Esc does not select sound')

    // Keyboard: arrows on a focused gutter resize it, Shift+arrows carry the selected tile.
    await ui.evaluate('document.querySelector(".wall-gutter").focus();void 0')
    const gutterValue = await ui.evaluate('Number(document.activeElement.getAttribute("aria-valuenow"))')
    const gutterAxis = await ui.evaluate('document.activeElement.dataset.axis')
    key(gutterAxis === 'row' ? 'Right' : 'Down')
    await ui.wait(`document.activeElement.classList.contains("wall-gutter") && Number(document.activeElement.getAttribute("aria-valuenow"))>${gutterValue}`)
    await ui.settled('.wall-tile')
    await ui.evaluate('document.querySelector(".monitor-wall").focus();void 0')
    const selected = Number(await ui.evaluate('document.querySelector(".wall-tile.is-selected").dataset.roomId'))
    const selectedBefore = await tileRect(selected)
    const direction = await ui.evaluate(`(()=>{const tiles=[...document.querySelectorAll('.wall-tile')].map(el=>el.getBoundingClientRect()),own=document.querySelector('.wall-tile.is-selected').getBoundingClientRect();return tiles.some(r=>r.x+r.width/2>own.x+own.width/2)?'ArrowRight':'ArrowLeft'})()`)
    await ui.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"${direction}",code:"${direction}",shiftKey:true,bubbles:true,cancelable:true}));void 0`)
    await ui.wait(`document.querySelector('.wall-tile.is-selected[data-room-id="${selected}"]')`)
    await until(async () => JSON.stringify(await tileRect(selected)) !== JSON.stringify(selectedBefore), 'Shift+arrow moves the selected tile')

    // Re-arranging returns to equal tiles; switching layouts keeps the free arrangement for later.
    await ui.button('.wall-bar', '重新排列')
    await ui.settled('.wall-tile')
    const sizes = await ui.evaluate('[...document.querySelectorAll(".wall-tile")].map(el=>{const r=el.getBoundingClientRect();return [Math.round(r.width),Math.round(r.height)]})')
    const spread = index => Math.max(...sizes.map(size => size[index])) - Math.min(...sizes.map(size => size[index]))
    assert.ok(spread(0) <= 1 && spread(1) <= 1, `re-arranged tiles are equal: ${JSON.stringify(sizes)}`)
    await nativeMatches('after re-arranging')
    for (const [roomId, id] of renderers) assert.equal(views.contentsFor(roomId).id, id, `room ${roomId} keeps its decoder through free-layout changes`)
    console.log('PASS: free wall layout fills the wall; gutter and tile drags follow the pointer, save once, cancel cleanly and keep decoders.')
  } finally {
    await ui.evaluate('if(window.wallSetItem)Storage.prototype.setItem=window.wallSetItem;delete window.wallSetItem;delete window.wallTileSaves;void 0')
  }
}

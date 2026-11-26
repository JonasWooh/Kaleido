const assert = require('node:assert/strict')
const { until } = require('./support/ui.cjs')

/**
 * 等分宫格 and 一大多小 reordering, and the room names / controls over playing pictures. Runs inside the player scenario
 * (rooms 201–203 playing, 204 offline, 205 round play, 206 above the limit) with real pointer input, so capture, click
 * suppression and hover behave as for a user. Leaves the main room, the order and the selected tile as it found them.
 */
module.exports = async ({ win, views, ui }) => {
  const mouse = (type, point) => win.webContents.sendInputEvent({ type, ...point, ...(type === 'mouseMove' ? {} : { button: 'left', clickCount: 1 }) })
  const frame = () => ui.evaluate('new Promise(resolve=>requestAnimationFrame(resolve))')
  const rectOf = roomId => ui.evaluate(`(()=>{const r=document.querySelector('.wall-tile[data-room-id="${roomId}"]').getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height)}})()`)
  const centre = async roomId => { const r = await rectOf(roomId); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) } }
  const order = () => ui.evaluate('[...document.querySelectorAll(".wall-tile")].map(el=>Number(el.dataset.roomId))')
  const listening = () => views.playbackState().rooms.find(room => room.listening)?.roomId
  const opacity = selector => ui.evaluate(`getComputedStyle(document.querySelector(${JSON.stringify(selector)})).opacity`)
  const drag = async (from, to, steps = 8) => {
    mouse('mouseMove', from); mouse('mouseDown', from)
    for (let step = 1; step <= steps; step++) {
      mouse('mouseMove', { x: Math.round(from.x + (to.x - from.x) * step / steps), y: Math.round(from.y + (to.y - from.y) * step / steps) })
      await frame()
    }
  }
  const release = point => mouse('mouseUp', point)
  const sound = listening()

  // 一大多小: a small tile dropped on the big one becomes the main room; the old main takes its place.
  await ui.wait('localStorage.getItem("wall.layout.v1")==="spotlight" && document.querySelectorAll(".wall-tile").length===6')
  await ui.settled('.wall-tile')
  const main = (await order())[0], small = (await order()).find(id => id !== main && id !== 202 && id <= 203)
  const mainRect = await rectOf(main), smallRect = await rectOf(small)
  await drag(await centre(small), await centre(main))
  await ui.wait('document.querySelector(".wall-drop-preview span")?.textContent==="换到大画面"')
  release(await centre(main))
  await ui.wait(`document.querySelector('.wall-tile.is-main[data-room-id="${small}"]')`)
  await ui.settled('.wall-tile')
  assert.deepEqual(await rectOf(small), mainRect, 'the dropped room fills the big tile')
  assert.deepEqual(await rectOf(main), smallRect, 'the old main takes the place it came from')
  assert.equal(listening(), sound, 'dropping a tile does not change the sound')
  // And back: the old main dragged onto the big tile is main again.
  await drag(await centre(main), await centre(small))
  release(await centre(small))
  await ui.wait(`document.querySelector('.wall-tile.is-main[data-room-id="${main}"]')`)
  await ui.settled('.wall-tile')

  // 等分宫格: any two tiles trade places; the order is the wall's own and survives switching layouts.
  await ui.fill('.wall-layout-choice select', 'grid', 'HTMLSelectElement')
  await ui.wait('localStorage.getItem("wall.layout.v1")==="grid" && !document.querySelector(".wall-tile.is-main")')
  await ui.settled('.wall-tile')
  const before = await order(), a = before[0], b = before[2]
  const aRect = await rectOf(a), bRect = await rectOf(b)
  await drag(await centre(a), await centre(b))
  await ui.wait(`document.querySelector(".wall-drop-preview span")?.textContent.includes("交换")`)
  release(await centre(b))
  await ui.wait(`JSON.parse(localStorage.getItem("wall.order.v1")??"[]")[0]===${b}`)
  await ui.settled('.wall-tile')
  assert.deepEqual(await rectOf(a), bRect, 'the dragged tile takes the target\'s place')
  assert.deepEqual(await rectOf(b), aRect, 'the target takes the dragged tile\'s place')
  assert.equal(listening(), sound, 'a swap does not change the sound')
  assert.equal(await ui.evaluate('!!document.querySelector(".wall-bar [aria-label=重新排列]")'), true, 'a custom order offers 重新排列')
  // Shift+arrow moves the selected tile (its selection follows it).
  const selected = await ui.evaluate('Number(document.querySelector(".wall-tile.is-selected").dataset.roomId)')
  const at = (await order()).indexOf(selected)
  const direction = await ui.evaluate(`(()=>{const own=document.querySelector('.wall-tile.is-selected').getBoundingClientRect();return [...document.querySelectorAll('.wall-tile')].some(el=>{const r=el.getBoundingClientRect();return r.x+r.width/2>own.x+own.width/2})?'ArrowRight':'ArrowLeft'})()`)
  await ui.evaluate(`document.querySelector(".monitor-wall").focus();document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"${direction}",code:"${direction}",shiftKey:true,bubbles:true,cancelable:true}));void 0`)
  await until(async () => (await order()).indexOf(selected) !== at, 'Shift+arrow moves the selected tile in 等分宫格')
  assert.equal(await ui.evaluate('Number(document.querySelector(".wall-tile.is-selected").dataset.roomId)'), selected)
  // 重新排列 goes back to the room columns' order.
  await ui.click('.wall-bar [aria-label=重新排列]')
  await ui.wait('localStorage.getItem("wall.order.v1")===null')
  assert.deepEqual(await order(), [201, 202, 203, 204, 205, 206], 'the order follows the room columns again')
  await ui.settled('.wall-tile')

  // Names sit top-left. Over a playing picture they come with the controls while the pointer moves and fade once it
  // rests; a tile without a picture keeps its name.
  await ui.wait('!document.querySelector(".monitor-wall[data-intro]")')
  await ui.evaluate('delete document.querySelector(".monitor-wall").dataset.awake;void 0')
  const tag = '.wall-tile[data-room-id="201"] .wall-tile-tag', bar = '.wall-tile[data-room-id="201"] .live-player-bar'
  assert.equal(await ui.evaluate(`getComputedStyle(document.querySelector('${tag}')).top`), '8px')
  await until(async () => await opacity(tag) === '0' && await opacity(bar) === '0', 'a resting pointer hides the name and the controls')
  assert.equal(await ui.evaluate(`getComputedStyle(document.querySelector('${bar}')).pointerEvents`), 'none', 'hidden controls cannot be clicked by accident')
  assert.equal(await opacity('.wall-tile[data-room-id="204"] .wall-tile-tag'), '1', 'an offline tile keeps its name')
  const point = await centre(201)
  mouse('mouseMove', point); await frame(); mouse('mouseMove', { x: point.x + 3, y: point.y + 2 })
  await until(async () => await opacity(tag) === '1' && await opacity(bar) === '1', 'moving the pointer shows the name with the controls')
  // 收听 is a labelled headphones pill, not a second speaker next to the volume.
  const listen = await ui.evaluate(`(()=>{const b=document.querySelector('.wall-tile[data-room-id="201"] .listen-toggle');return {label:b.querySelector('.listen-label')?.textContent,pressed:b.getAttribute('aria-pressed'),icon:b.querySelector('svg')?.getAttribute('class')}})()`)
  assert.equal(listen.label, listen.pressed === 'true' ? '收听中' : '收听')
  assert.match(listen.icon, /headphones/, 'the listen toggle uses headphones')
  assert.match(await ui.evaluate(`document.querySelector('.wall-tile[data-room-id="201"] .player-volume-trigger svg').getAttribute('class')`), /volume/, 'the volume control keeps the speaker')
  await until(async () => await opacity(tag) === '0' && await opacity(bar) === '0', 'they fade again once the pointer rests', 6000)

  // Back to where the player scenario expects it.
  await ui.fill('.wall-layout-choice select', 'spotlight', 'HTMLSelectElement')
  await ui.wait(`localStorage.getItem("wall.layout.v1")==="spotlight" && document.querySelector('.wall-tile.is-main[data-room-id="${main}"]')`)
  await ui.settled('.wall-tile')
  console.log('PASS: wall reorders by dragging in 等分宫格 and 一大多小, Shift+arrow and 重新排列; names and controls show while the pointer moves.')
}

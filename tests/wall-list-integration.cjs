const assert = require('node:assert/strict')
const { ipcMain } = require('electron')
const { until } = require('./support/ui.cjs')

/**
 * The wall's own list (App's wallHidden plus useRooms' wall-only rooms). Runs inside the player scenario in the
 * columns, rooms 201–206 open, transitions off. Checked: taking a room off the wall keeps its column and stops its
 * wall-only decoder; a room added in the wall gets no column and is joined as wall-only; the wall keeps its changes
 * across leaving and coming back; 按房间栏重置 restores the columns' rooms and closes wall-only ones; 加入房间栏 gives a
 * wall-only room a column. Leaves rooms 201–206 open as columns, 206 last.
 */
module.exports = async ({ win, views, ui, joinFlags, wallOnlyCalls }) => {
  const altW = () => ui.evaluate('window.dispatchEvent(new KeyboardEvent("keydown",{key:"w",code:"KeyW",altKey:true,bubbles:true,cancelable:true}));void 0')
  const escape = () => { for (const type of ['keyDown', 'keyUp']) win.webContents.sendInputEvent({ type, keyCode: 'Escape' }) }
  const tiles = () => ui.evaluate('[...document.querySelectorAll(".wall-tile")].map(tile=>Number(tile.dataset.roomId)).sort()')
  const columns = () => ui.evaluate('[...document.querySelectorAll(".rooms .room-slot")].map(slot=>Number(slot.dataset.roomId))')
  const following = ids => ({ ok: true, data: { rooms: ids.map(id => ({ roomId: id, uid: id, name: `关注主播 ${id}`, title: '关注直播', liveStatus: 1 })), notLiveCount: 0, fetchedAt: Date.now() } })
  const openDrawer = async () => {
    await ui.button('.wall-bar', '直播列表')
    await ui.wait('document.querySelector(".community-tabs [data-tab=following]")?.getAttribute("aria-pressed")==="true" && !document.querySelector(".community-backdrop").hidden')
    await ui.button('.directory-modes', 'B 站关注')
    await ui.click('[aria-label=刷新直播列表]')
    await ui.wait('[...document.querySelectorAll(".following-card")].some(card=>card.textContent.includes("关注主播 206"))')
  }
  const card = id => `[...document.querySelectorAll(".following-card")].find(card=>card.textContent.includes("关注主播 ${id}"))`
  const closeDrawer = async () => { await ui.click('.community-heading > .icon-btn'); await ui.wait('document.querySelector(".community-backdrop").hidden') }
  const inWall = async (expected, label) => {
    const state = () => ui.evaluate('JSON.stringify({wall:!!document.querySelector(".app.is-wall"),tiles:[...document.querySelectorAll(".wall-tile")].map(t=>Number(t.dataset.roomId)).sort(),columns:[...document.querySelectorAll(".rooms .room-slot")].map(s=>Number(s.dataset.roomId))})')
    try { await until(async () => { const s = JSON.parse(await state()); return s.wall && JSON.stringify(s.tiles) === JSON.stringify(expected) }, label) }
    catch (error) { throw new Error(`${label}: ${await state()}`, { cause: error }) }
  }

  ipcMain.removeHandler('community:following')
  ipcMain.handle('community:following', async () => following([202, 203, 206]))
  try {
    // 206 is closed first, so the wall can open it on its own.
    await ui.click('.room-slot[data-room-id="206"] [aria-label="关闭直播间"]')
    await ui.wait('!document.querySelector(\'.room-slot[data-room-id="206"]\')')
    await altW()
    await inWall([201, 202, 203, 204, 205], 'the wall starts from the columns')

    // Off the wall with its button: the column stays.
    await ui.click('.wall-tile[data-room-id="205"] [aria-label="从监控室移除"]')
    await ui.wait('!document.querySelector(\'.wall-tile[data-room-id="205"]\')')
    assert.deepEqual(await tiles(), [201, 202, 203, 204])
    assert.ok((await columns()).includes(205), 'a room taken off the wall keeps its column')
    // And with Delete: 203 played in the wall only, so its decoder stops; its column stays.
    await until(() => views.uiState(203)?.phase === 'playing', 'the wall plays 203')
    await ui.click('.wall-tile[data-room-id="203"]')
    await ui.wait('document.querySelector(\'.wall-tile.is-selected[data-room-id="203"]\')')
    await ui.evaluate('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"Delete",code:"Delete",bubbles:true,cancelable:true}));void 0')
    await ui.wait('!document.querySelector(\'.wall-tile[data-room-id="203"]\')')
    await until(() => !views.contentsFor(203), 'the picture taken off the wall stops')
    assert.ok((await columns()).includes(203))
    assert.equal(await ui.evaluate('document.activeElement===document.querySelector(".monitor-wall")'), true, 'the keyboard stays with the wall')

    // Added in the wall: 206 joins as wall-only and gets no column; 203, taken off before, simply comes back.
    await openDrawer()
    assert.equal(await ui.evaluate(`${card(203)}.classList.contains('is-opened')`), false, 'over the wall, 已打开 means on the wall')
    await ui.evaluate(`${card(206)}.click();void 0`)
    await ui.wait('document.querySelector(\'.wall-tile[data-room-id="206"] .wall-tile-only\')')
    await ui.evaluate(`${card(203)}.click();void 0`)
    await ui.wait('document.querySelector(\'.wall-tile[data-room-id="203"]\')')
    await closeDrawer()
    assert.deepEqual(joinFlags.filter(([id]) => id === 206).at(-1), [206, true], '206 is opened as wall-only')
    assert.deepEqual(await tiles(), [201, 202, 203, 204, 206])
    assert.equal(await ui.evaluate('!!document.querySelector(\'.room-slot[data-room-id="206"]\')'), false, 'a room added in the wall has no column')
    assert.equal(await ui.evaluate('document.querySelectorAll(".wall-tile [aria-label=加入房间栏]").length'), 1, 'only the wall-only room offers a column')

    // The wall keeps its own list between visits; the columns never changed.
    escape()
    await ui.wait('!document.querySelector(".app.is-wall")')
    assert.deepEqual((await columns()).slice().sort(), [201, 202, 203, 204, 205])
    await altW()
    await inWall([201, 202, 203, 204, 206], 'coming back shows the wall as it was left')

    // 按房间栏重置: the columns' rooms again, the wall-only room closed.
    await ui.button('.wall-bar', '按房间栏重置')
    await ui.wait('document.querySelectorAll(".wall-tile").length===5 && document.querySelector(\'.wall-tile[data-room-id="205"]\')')
    assert.deepEqual(await tiles(), [201, 202, 203, 204, 205])
    await until(() => !views.contentsFor(206), 'the wall-only room is closed')
    assert.equal(await ui.evaluate('[...document.querySelectorAll(".wall-bar button")].some(b=>b.textContent.includes("按房间栏重置"))'), false, 'nothing left to reset')

    // 加入房间栏: a wall-only room becomes an ordinary room, at the end of the row.
    await openDrawer()
    await ui.evaluate(`${card(206)}.click();void 0`)
    await ui.wait('document.querySelector(\'.wall-tile[data-room-id="206"] .wall-tile-only\')')
    await closeDrawer()
    await ui.click('.wall-tile[data-room-id="206"] [aria-label="加入房间栏"]')
    await ui.wait('document.querySelector(\'.wall-tile[data-room-id="206"]\') && !document.querySelector(\'.wall-tile[data-room-id="206"] .wall-tile-only\')')
    assert.deepEqual(wallOnlyCalls.at(-1), [206, false], 'its messages are saved like any column\'s from now on')
    escape()
    await ui.wait('!document.querySelector(".app.is-wall")')
    assert.deepEqual(await columns(), [201, 202, 203, 204, 205, 206], 'it is the last column')

    // Focus needs a column: focusing a wall-only room from the wall gives it one first.
    await ui.click('.room-slot[data-room-id="206"] [aria-label="关闭直播间"]')
    await ui.wait('!document.querySelector(\'.room-slot[data-room-id="206"]\')')
    await altW()
    await inWall([201, 202, 203, 204, 205], 'the wall again without 206')
    await openDrawer()
    await ui.evaluate(`${card(206)}.click();void 0`)
    await ui.wait('document.querySelector(\'.wall-tile[data-room-id="206"] .wall-tile-only\')')
    await closeDrawer()
    await ui.click('.wall-tile[data-room-id="206"]')
    await ui.wait('document.querySelector(\'.wall-tile.is-selected[data-room-id="206"]\')')
    await ui.evaluate('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",code:"Enter",bubbles:true,cancelable:true}));void 0')
    await ui.wait('document.querySelector(\'.room-slot.is-focused[data-room-id="206"]\')')
    assert.deepEqual(wallOnlyCalls.at(-1), [206, false], 'focusing it made it an ordinary room')
    await ui.click('.focus-exit')
    await inWall([201, 202, 203, 204, 205, 206], 'back on the wall, 206 as an ordinary room')
    assert.equal(await ui.evaluate('!!document.querySelector(".wall-tile-only")'), false)
    escape()
    await ui.wait('!document.querySelector(".app.is-wall")')
    assert.deepEqual(await columns(), [201, 202, 203, 204, 205, 206])
  } finally {
    ipcMain.removeHandler('community:following')
    ipcMain.handle('community:following', async () => following([202, 203]))
  }
}

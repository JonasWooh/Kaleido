const assert = require('node:assert/strict')
const { ipcMain } = require('electron')
const { withDebugger } = require('../support/hover.cjs')
const { page, until } = require('../support/ui.cjs')
exports.run = async ({ ui, win, room, data, image, send, overlay, picture, join, settingsStore }) => {
  const column = '.room-slot[data-room-id="456"]'
  const columnWidth = id => `document.querySelector('.room-slot[data-room-id="${id}"]')?.getBoundingClientRect().width`
  const resizeColumn = key => ui.evaluate(`document.querySelector('${column} .col-resizer').dispatchEvent(new KeyboardEvent('keydown',{key:'${key}',bubbles:true,cancelable:true}));void 0`)
  const said = (id, uid = 9, text = '重复内容') => ({ roomId: 456, id, ts: Date.now(), kind: 'danmaku', uid, uname: uid === 123 ? '测试账号' : `观众${uid}`, text, guardLevel: 0, isAdmin: false })
  const gift = (id, extra = {}) => ({ roomId: 456, id, ts: Date.now(), kind: 'gift', uid: 5, uname: '送礼的观众', action: '投喂', giftName: '小花花', num: 1, coinType: 'gold', totalCoin: 100, paidGold: 100, comboId: id, ...extra })
  await join()
  assert.equal(await ui.evaluate(columnWidth(456)), 500, 'a single room starts at the default column width')
  // Alone in a narrow column, where the header is a grid (under about 400 px), the avatar still starts at the header's
  // edge, as in a wide one. (The folded grip's column kept the 10 px gap after it.)
  {
    const slotStyle = await ui.evaluate('document.querySelector(".room-slot").getAttribute("style")')
    await ui.evaluate('(()=>{const slot=document.querySelector(".room-slot");slot.style.flex="0 0 380px";slot.style.width="380px"})()')
    await ui.frames(); await ui.settled(`${column} .room-header`)
    assert.deepEqual(await ui.evaluate(`(()=>{const row=document.querySelector('${column} .room-identity'),face=row.querySelector('.room-avatar').getBoundingClientRect(),name=row.querySelector('.room-name-row').getBoundingClientRect()
      return [getComputedStyle(row).display,Math.round(face.left-row.getBoundingClientRect().left),Math.round(name.left-face.right)]})()`), ['grid', 0, 10], 'alone in a narrow column, the avatar is flush with the header')
    for (const width of [320, 380, 500]) {
      await ui.evaluate(`(()=>{const slot=document.querySelector('.room-slot');slot.style.flex='0 0 ${width}px';slot.style.width='${width}px'})()`)
      await ui.frames()
      assert.deepEqual(await ui.evaluate(`(()=>{const meta=document.querySelector('${column} .room-meta')
        const [a,b]=['.replay-toggle','.video-record-toggle'].map(s=>meta.querySelector(s))
        const first=a.getBoundingClientRect(),last=b.getBoundingClientRect()
        return [a.innerText.trim(),b.innerText.trim(),first.top===last.top,first.right<=last.left,last.right<=meta.getBoundingClientRect().right+1]})()`),
        ['回看','录像',true,true,true], 'named replay and recording controls at '+width)
    }
    await ui.evaluate(`document.querySelector('.room-slot').setAttribute('style',${JSON.stringify(slotStyle)});void 0`)
    await ui.frames(); await ui.settled(`${column} .room-header`)
  }
  const queries = []
  const areaRooms = [456, 457].map((roomId, index) => ({ roomId, name: `分区房间 ${index + 1}`, title: '测试直播', area: '测试分区' }))
  ipcMain.handle('community:discover', (_event, _scope, _intent, query) => {
    queries.push(query)
    if (query.kind === 'search') return { ok: true, data: { kind: 'preview', anchors: [], rooms: [{ ...areaRooms[0], name: '搜索结果主播' }] } }
    if (query.kind === 'areas') return { ok: true, data: { kind: 'areas', areas: [{ id: 9, name: '测试分区', children: [{ id: 744, name: '子分区' }] }] } }
    if (query.areaId === 744) return { ok: false, error: '请稍后重试或先登录' }
    return { ok: true, data: { kind: 'page', page: { page: query.page, cards: [areaRooms[Math.min(query.page, 2) - 1]], hasMore: true } } }
  })
  ipcMain.handle('community:cancel-discovery', () => ({ ok: true }))
  try {
    await ui.click('[aria-label=打开关注直播]'); await ui.button('.directory-modes', '发现')
    await ui.fill('[aria-label=搜索全站直播]', '测试直播'); await ui.button('.discovery-form', '搜索')
    await ui.wait('document.querySelector(".live-discovery .following-card")?.textContent.includes("定位")')
    // Starring a result answers in a toast: a notice put above the results moved every card under the pointer.
    {
      const firstCardTop = 'Math.round(document.querySelector(".live-discovery .following-card").getBoundingClientRect().top)'
      const before = await ui.evaluate(firstCardTop), kept = await ui.evaluate('localStorage.getItem("favoriteRooms.v1")')
      await ui.click('.live-discovery .favorite-star')
      await ui.wait('[...document.querySelectorAll(".toast-ok")].some(t => t.textContent.includes("已收藏"))')
      assert.equal(await ui.evaluate(firstCardTop), before, 'the results stay where they were')
      assert.equal(await ui.evaluate('!!document.querySelector(".discovery-notice")'), false)
      await ui.wait('document.querySelector(".live-discovery .favorite-star").getAttribute("aria-pressed")==="true"')
      // A saved result's star cannot be pressed again here; the stored list is put back, so the rest starts from the
      // favorites it had (the drawer reads it when it opens).
      await ui.evaluate(`${kept === null ? 'localStorage.removeItem("favoriteRooms.v1")' : `localStorage.setItem("favoriteRooms.v1",${JSON.stringify(kept)})`};void 0`)
    }
    await ui.click('.live-discovery .following-card'); await ui.wait('!document.querySelector(".live-discovery .following-card").disabled')
    assert.deepEqual(data.joins, [456], 'locating a discovered room keeps its existing connection')
    // A sliding marker covers its pressed tab exactly: the tab rows went to 4 px padding and gaps, their markers stayed
    // at 3 px (a pixel too big on three sides, drifting from tab to tab).
    const markerOn = (marker, pressed) => ui.evaluate(`(()=>{const m=document.querySelector('${marker}').getBoundingClientRect(),b=document.querySelector('${pressed}').getBoundingClientRect();return ['left','top','right','bottom'].filter(k=>Math.abs(m[k]-b[k])>0.5)})()`)
    await ui.settled('.community-tabs'); await ui.settled('.discovery-tabs')
    assert.deepEqual(await markerOn('.community-tabs-marker', '.community-tabs button[aria-pressed=true]'), [], 'the panel tabs\' marker')
    assert.deepEqual(await markerOn('.discovery-tabs-marker', '.discovery-tabs > button[aria-pressed=true]'), [], 'the 搜索 marker')
    await ui.button('.live-discovery .discovery-options', '分区')
    await ui.wait('document.querySelectorAll("[aria-label=一级直播分区] button").length === 1')
    await ui.settled('.discovery-tabs')
    assert.deepEqual(await markerOn('.discovery-tabs-marker', '.discovery-tabs > button[aria-pressed=true]'), [], 'the 分区 marker')
    await ui.button('[aria-label=一级直播分区]', '测试分区')
    await ui.wait('document.querySelector(".live-discovery .following-card")?.textContent.includes("分区房间 1")')
    await ui.button('.discovery-pagination', '下一页')
    await ui.wait('document.querySelector(".live-discovery .following-card")?.textContent.includes("分区房间 2")')
    await ui.button('.discovery-pagination', '下一页')
    await ui.wait('document.querySelector(".discovery-notice")?.textContent.includes("没有更多结果")')
    assert.equal(await ui.evaluate('!!document.querySelector(".discovery-notice svg")'), false)
    assert.equal(await ui.evaluate('document.querySelector(".discovery-pagination button:last-child").disabled'), true)
    await ui.fill('[aria-label=二级直播分区]', '744', 'HTMLSelectElement')
    await ui.wait('document.querySelector(".live-discovery [role=alert]")?.textContent.includes("请稍后重试或先登录")')
    assert.equal(await ui.evaluate('new URL(document.querySelector(".live-discovery a").href).searchParams.get("parentAreaId")'), '9')
    assert.equal(await ui.evaluate('new URL(document.querySelector(".live-discovery a").href).searchParams.get("areaId")'), '744')
    assert.deepEqual(queries, [
      { kind: 'search', mode: 'all', keyword: '测试直播', page: 1 }, { kind: 'areas' },
      { kind: 'area', parentId: 9, areaId: 0, page: 1 }, { kind: 'area', parentId: 9, areaId: 0, page: 2 },
      { kind: 'area', parentId: 9, areaId: 0, page: 3 },
      { kind: 'area', parentId: 9, areaId: 744, page: 1 },
    ])
    await ui.evaluate('document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));void 0')
    await ui.wait('!document.querySelector(".live-discovery")')
  } finally {
    ipcMain.removeHandler('community:discover')
    ipcMain.removeHandler('community:cancel-discovery')
  }
  send('room:events', [{ roomId: 456, events: [said('keep-layout')] }]); await ui.wait('document.querySelector("[data-event-id=keep-layout]")')
  await ui.click('[aria-label=布局方案]'); await ui.fill('[aria-label=新方案名称]', '只保留原房间')
  await ui.evaluate('document.querySelector(".layout-save").requestSubmit()'); await ui.click('[aria-label=布局方案]')
  const switchLayout = index => ui.evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit${index}', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true })); void 0`)
  const seedLayout = (width, players) => ui.evaluate(`(() => {
    const layouts = JSON.parse(localStorage.getItem('layouts.v1'))
    layouts.push({ ...layouts[0], id: 'wide', name: '宽栏和画面', widths: { 456: ${width} }, players: ${JSON.stringify(players)} })
    localStorage.setItem('layouts.v1', JSON.stringify(layouts))
    window.dispatchEvent(new StorageEvent('storage', { key: 'layouts.v1' }))
  })()`)
  await seedLayout(720, [456])
  await switchLayout(2)
  await ui.wait('document.querySelector(".layout-chip-label")?.textContent === "宽栏和画面" && document.querySelector(".player-surface")')
  assert.equal(await ui.evaluate(`parseFloat(getComputedStyle(document.querySelector('${column}')).width)`), 720)
  await switchLayout(1)
  await ui.wait('document.querySelector(".layout-chip-label")?.textContent === "只保留原房间" && !document.querySelector(".player-surface")')
  assert.deepEqual(data.joins, [456], 'same room keeps its chat connection')
  // Overwriting a layout drops what it held: it asks in place first, as deleting does.
  await ui.click('[aria-label=布局方案]')
  await ui.click('[aria-label="用当前布局覆盖「宽栏和画面」"]')
  await ui.wait('document.querySelector(".layout-tools .confirm-actions")')
  assert.equal(await ui.evaluate('JSON.parse(localStorage.getItem("layouts.v1"))[1].widths[456]'), 720, 'nothing is overwritten before the answer')
  await ui.button('.layout-tools', '取消')
  await ui.wait('!document.querySelector(".layout-tools .confirm-actions")')
  assert.equal(await ui.evaluate('JSON.parse(localStorage.getItem("layouts.v1"))[1].widths[456]'), 720)
  await ui.click('[aria-label=布局方案]'); await ui.wait('!document.querySelector(".layout-popover")')

  await resizeColumn('ArrowRight')
  await ui.wait(`${columnWidth(456)} === 540`)
  await join(457)
  assert.equal(await ui.evaluate(columnWidth(457)), 500, 'a new room uses the default even beside a resized column')
  assert.equal(await ui.evaluate(columnWidth(456)), 540, 'opening a room preserves the existing column width')
  await resizeColumn('Home')
  await ui.wait(`${columnWidth(456)} === 500`)
  await join(458)
  await ui.wait('document.querySelector(\'.room-slot[data-room-id="458"] textarea:not(:disabled)\')')
  await ui.evaluate('document.querySelector(".join-form input").focus(); window.dispatchEvent(new KeyboardEvent("keydown",{code:"Tab",ctrlKey:true,shiftKey:true,bubbles:true,cancelable:true}));void 0')
  await ui.wait('document.activeElement.closest(".room-slot")?.dataset.roomId === "458"')
  data.failLeave = 458
  await switchLayout(2)
  await ui.wait('document.querySelector(".toast-error")?.textContent.includes("已关闭 1 个直播间，切换布局中止")')
  assert.deepEqual([...data.rooms], [456, 458])
  assert.equal(await ui.evaluate(`!document.querySelector(".player-surface") && !JSON.parse(localStorage.getItem("columnWidths"))[456]`), true, 'failed close keeps the surviving rooms’ visual settings')
  data.failLeave = undefined
  await switchLayout(1)
  await ui.wait('document.querySelectorAll(".room-slot").length===1')
  await join(457)
  send('room:events', [{ roomId: 457, events: [{ ...said('remove-layout'), roomId: 457 }, { roomId: 457, id: 'remove-sc', kind: 'superchat', ts: Date.now(), uid: 4, uname: '观众', text: '旧 SC', price: 30 }] }])
  await ui.wait('document.querySelector("[data-event-id=remove-layout]")')
  const memory = () => ui.evaluate('import("/src/useRooms.ts").then(m=>m.liveMemorySample())')
  assert.equal((await memory()).roomCount, 2)
  await ui.click('[aria-label=布局方案]'); await ui.click('.layout-apply')
  await ui.wait('document.querySelectorAll(".room-slot").length===1')
  assert.equal((await memory()).roomCount, 1); assert.equal((await memory()).currentMessages, 1)
  await join(457); assert.equal(await ui.evaluate('!!document.querySelector("[data-event-id=remove-layout],[data-event-id=remove-sc]")'), false)
  await require('../room-strip-integration.cjs')({ ui, win, join })
  // The room strip's chips keep their state under the pointer: the chip of a column in view keeps its accent, and a
  // chip being dragged (under the pointer all the while) stays solid over the chips it passes. The plain hover fill
  // replaced both, and the dragged chip's name showed its neighbour's through it.
  const tone = value => ui.evaluate(`(()=>{const probe=document.createElement('i');probe.style.color=${JSON.stringify(value)};document.body.append(probe);const c=getComputedStyle(probe).color;probe.remove();return c})()`)
  const centre = selector => ui.evaluate(`(()=>{const r=document.querySelector('${selector}').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`)
  {
    const rowStyle = await ui.evaluate('document.querySelector(".rooms").getAttribute("style")')
    await ui.evaluate('(()=>{const rooms=document.querySelector(".rooms");rooms.style.width="520px";rooms.scrollLeft=0})()')
    await ui.wait('document.querySelector(".room-chip.is-visible") && document.querySelector(".room-chip:not(.is-visible)")')
    await ui.settled('.room-strip-fold')
    const chipLook = selector => ui.evaluate(`(()=>{const s=getComputedStyle(document.querySelector('${selector}'));return [s.backgroundColor,s.color]})()`)
    win.webContents.sendInputEvent({ type: 'mouseMove', ...await centre('.room-chip.is-visible') })
    await ui.wait('document.querySelector(".room-chip.is-visible:hover")'); await ui.settled('.room-strip')
    // Its fill stays; the label goes a step toward the text colour, because the tint laid over the fill under the pointer
    // left the accent alone at 4.2–4.3:1 in the green and pink light schemes (5.3 and 5.6 with the step).
    assert.deepEqual(await chipLook('.room-chip.is-visible'), [await tone('var(--accent-soft)'), await tone('color-mix(in srgb, var(--accent) 80%, var(--text))')], 'the chip of a column in view keeps its accent under the pointer')
    const from = await centre('.room-chip:not(.is-visible)')
    win.webContents.sendInputEvent({ type: 'mouseMove', ...from }); win.webContents.sendInputEvent({ type: 'mouseDown', ...from, button: 'left', clickCount: 1 })
    win.webContents.sendInputEvent({ type: 'mouseMove', x: from.x + 20, y: from.y })
    await ui.wait('document.querySelector(".room-strip.reordering .room-chip.is-dragging")')
    assert.equal((await chipLook('.room-chip.is-dragging'))[0], await tone('var(--surface-3)'), 'a dragged chip stays solid')
    win.webContents.sendInputEvent({ type: 'mouseUp', x: from.x + 20, y: from.y, button: 'left', clickCount: 1 })
    await ui.wait('!document.querySelector(".room-strip.reordering")')
    win.webContents.sendInputEvent({ type: 'mouseMove', x: 1, y: 1 })
    await ui.evaluate(`(()=>{const rooms=document.querySelector('.rooms');${rowStyle === null ? 'rooms.removeAttribute("style")' : `rooms.setAttribute('style',${JSON.stringify(rowStyle)})`};rooms.scrollLeft=0})()`)
    await ui.wait('!document.querySelector(".room-strip")')
  }

  // Preserve actual rendering checks; tier arithmetic and catalog permutations are covered by logic tests.
  const lines = `document.querySelectorAll('${column} .gift-ticker-line')`
  send('room:events', [{ roomId: 456, events: [gift('g1', { num: 3 })] }])
  await ui.wait(`${lines}.length===1 && ${lines}[0].textContent.endsWith("×3")`)
  assert.equal(await ui.evaluate(`!!document.querySelector('${column} [data-event-id=g1]')`), false)
  assert.equal((await memory()).currentMessages, 1)
  send('room:events', [{ roomId: 456, events: [gift('combo', { comboId: 'g1', num: 2 })] }]); await ui.wait(`${lines}[0].textContent.endsWith("×5")`)
  send('room:events', [{ roomId: 456, events: [gift('g2'), gift('g3'), gift('g4')] }])
  const burst = "document.querySelector('" + column + " .gift-ticker[data-burst]')"
  await ui.wait(burst)
  await ui.wait(`${lines}.length===3`)
  const staticCounts = "document.querySelectorAll('" + column + " .gift-ticker-count[data-static-count]')"
  await ui.wait(staticCounts + '.length>0')
  await ui.wait('!' + burst + ' && ' + lines + '.length===3')
  const replayingCounts = "[..." + staticCounts + "].some(count=>count.getAnimations().some(a=>a.animationName==='count-bump'))"
  assert.equal(await ui.evaluate(replayingCounts), false, 'ending a burst does not replay counts already on screen')
  send('room:events', [{ roomId: 456, events: [gift('free', { coinType: 'silver', paidGold: 0, giftName: '辣条' }), gift('mine', { uid: 123, uname: '测试账号', coinType: 'silver', totalCoin: 0, paidGold: 0 })] }])
  await ui.wait(`document.querySelector('${column} [data-event-id=mine]')`)
  assert.equal(await ui.evaluate(`[...${lines}].some(el=>el.textContent.includes('辣条'))`), false)
  await ui.click(`${column} .gift-ticker-toggle`); await ui.wait(`!document.querySelector('${column} .gift-ticker')`)
  // The chip is this room's own switch for every gift from other viewers: the corner hints and the rows.
  const hiddenRooms = 'JSON.stringify(JSON.parse(localStorage.getItem("displayPreferences.v2")).giftHiddenRooms)'
  assert.equal(await ui.evaluate(hiddenRooms), '[456]')
  assert.equal(await ui.evaluate('JSON.parse(localStorage.getItem("displayPreferences.v2")).giftTicker'), true, 'the corner hints of the other rooms stay on')
  assert.equal(await ui.evaluate(`document.querySelector('${column} .gift-ticker-toggle').getAttribute('aria-pressed')`), 'false')
  assert.equal(await ui.evaluate(`[...document.querySelectorAll('.room-slot:not([data-room-id="456"]) .gift-ticker-toggle')].every(chip=>chip.getAttribute('aria-pressed')==='true')`), true, 'the other rooms keep their own switch')
  send('room:events', [{ roomId: 456, events: [gift('hid-big', { totalCoin: 5000, paidGold: 5000 }), gift('hid-small'), gift('hid-mine', { uid: 123, uname: '测试账号' })] }])
  await ui.wait(`document.querySelector('${column} [data-event-id=hid-mine]')`)
  assert.equal(await ui.evaluate(`!!document.querySelector('${column} [data-event-id=hid-big]') || !!document.querySelector('${column} .gift-ticker')`), false, 'no gift of another viewer is shown while the room hides them')
  await ui.click(`${column} .gift-ticker-toggle`)
  await ui.wait(`document.querySelector('${column} [data-event-id=hid-big]')`)
  assert.equal(await ui.evaluate(hiddenRooms), '[]')

  const giftRow = id => "document.querySelector('" + column + " [data-event-id=" + id + "]')"
  const tickerHas = name => "[..." + lines + "].some(line=>line.textContent.includes(" + JSON.stringify(name) + "))"
  const giftMode = value => '[name=gift-display-mode][value=' + value + ']'
  const amount = '[aria-label="他人礼物进入弹幕区的最低金额（元）"]'
  const giftSettings = async () => { await ui.click('[aria-label=打开设置]'); await ui.click('[data-settings-tab=chat]') }
  const saveGiftSettings = async () => { await ui.button('.settings-modal', '保存'); await ui.wait('!document.querySelector(".settings-modal")') }

  send('room:events', [{ roomId: 456, events: [
    gift('under', { totalCoin: 999, giftName: '低于阈值' }),
    gift('exact', { totalCoin: 1000, giftName: '刚好一元' }),
    gift('bundle', { num: 3, totalCoin: 1200, giftName: '同次多件' }),
  ] }])
  await ui.wait(giftRow('exact') + '?.querySelector(".price-pill")?.textContent === "¥1"')
  await ui.wait(giftRow('bundle') + '?.querySelector(".gift-count")?.textContent === "×3"')
  await ui.wait(tickerHas('低于阈值'))
  assert.equal(await ui.evaluate('Boolean(' + giftRow('under') + ') || ' + tickerHas('刚好一元')), false)
  assert.equal(await ui.evaluate(giftRow('mine') + '?.dataset.giftSender'), 'self')
  assert.equal(await ui.evaluate(giftRow('exact') + '?.dataset.giftSender'), 'other')
  assert.equal(await ui.evaluate(giftRow('mine') + '?.querySelector("[data-user-uid]")?.dataset.userUid'), '123')
  assert.equal(await ui.evaluate(giftRow('mine') + '?.textContent.includes("我送的")'), false)
  const initialImage = 'data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22%20width=%221%22%20height=%221%22/%3E'
  const changedImage = initialImage.replace('height=%221', 'height=%222')
  const combo = (id, extra) => gift(id, { uid: 701, giftId: 701, comboId: 'artwork-refresh', totalCoin: 1000, ...extra })
  send('room:events', [{ roomId: 456, events: [combo('artwork-start', { giftImage: initialImage })] }])
  const imageSource = giftRow('artwork-start') + '?.querySelector(".gift-thumb")?.getAttribute("src")'
  await ui.wait(imageSource + '===' + JSON.stringify(initialImage))
  send('room:events', [{ roomId: 456, events: [combo('artwork-changed', { giftImage: changedImage })] }])
  send('room:events', [{ roomId: 456, events: [{ ...said('artwork-chat'), text: '连击期间的一条弹幕' }] }])
  send('room:events', [{ roomId: 456, events: [combo('artwork-omitted')] }])
  await ui.wait(giftRow('artwork-chat'))
  await ui.wait(imageSource + '===' + JSON.stringify(changedImage) + ' && ' +
    giftRow('artwork-start') + '?.querySelector(".gift-count")?.textContent==="×3"')
  for (const theme of ['light', 'dark']) {
    await ui.evaluate('document.documentElement.dataset.theme=' + JSON.stringify(theme))
    const lookup = id => 'getComputedStyle(' + giftRow(id) + '.querySelector(".gift-name")).color'
    assert.notEqual(await ui.evaluate(lookup('mine')), await ui.evaluate(lookup('exact')))
  }

  await giftSettings()
  assert.equal(await ui.evaluate('document.querySelector("[name=gift-display-mode]:checked").value'), 'threshold')
  assert.equal(await ui.evaluate('document.querySelector(' + JSON.stringify(amount) + ').value'), '1')
  await ui.fill(amount, '0.50')
  await saveGiftSettings()
  send('room:events', [{ roomId: 456, events: [gift('custom', { totalCoin: 500, giftName: '自定阈值' })] }])
  await ui.wait(giftRow('custom') + '?.querySelector(".price-pill")?.textContent === "¥0.5"')
  assert.equal(await ui.evaluate(tickerHas('自定阈值')), false)
  await giftSettings()
  await ui.click(giftMode('compact'))
  await ui.wait('!document.querySelector(' + JSON.stringify(amount) + ')')
  await saveGiftSettings()
  await ui.wait('!document.querySelector("[data-event-id=exact]")')

  send('room:events', [{ roomId: 456, events: [gift('rose', { totalCoin: 1_000_000 }), gift('gold', { totalCoin: 100_000 }), gift('purple', { totalCoin: 10_000 })] }])
  await ui.wait(`${lines}.length===3 && [...${lines}].every(el=>el.dataset.priceTier!=='cyan')`)
  const colors = {}
  for (const theme of ['light', 'dark']) {
    await ui.evaluate(`document.documentElement.dataset.theme=${JSON.stringify(theme)}`)
    await ui.wait(`[...document.querySelectorAll('${column} .gift-ticker-line')].every(el=>getComputedStyle(el).borderLeftColor===getComputedStyle(el.querySelector('b')).color)`)
    colors[theme] = await ui.evaluate(`[...${lines}].map(el=>({border:getComputedStyle(el).borderLeftColor,text:getComputedStyle(el.querySelector('b')).color}))`)
    assert.equal(new Set(colors[theme].map(style => style.text)).size, 3)
    assert(colors[theme].every(style => style.border === style.text))
  }
  assert.notDeepEqual(colors.light, colors.dark)
  await ui.click(`${column} .gift-ticker-toggle`); await ui.click(`${column} .gift-ticker-toggle`)

  await ui.click('[aria-label=打开设置]'); await ui.click('[data-settings-tab=chat]')
  await ui.fill('[aria-label="礼物提示消隐时间（秒）"]', '99'); await ui.click('[data-settings-tab=about]')
  assert.equal(await ui.evaluate('!!document.querySelector("[data-settings-tab=chat] .settings-nav-alert")'), true)
  assert.equal(await ui.evaluate('[...document.querySelectorAll(".settings-modal .modal-actions button")].find(b=>b.textContent==="保存").disabled'), true)
  await ui.click('[data-settings-tab=appearance]'); await ui.click('[aria-label=浅色]'); await ui.click('[aria-label=丁香紫]')
  await ui.wait('document.documentElement.dataset.palette==="purple"')
  assert.equal(await ui.evaluate('getComputedStyle(document.documentElement).getPropertyValue("--brand").trim()'), '#b49bff')
  // The track of the update download (设置 → 关于) stands off the dialog it is drawn on, in each scheme. It was the
  // dialog's own colour, and only the part already downloaded could be seen.
  const trackContrast = async () => {
    await ui.wait('!document.documentElement.classList.contains("theme-changing")'); await ui.settled('.settings-modal')
    return ui.evaluate(`(${modal => {
      const parse = text => {
        const rgb = text.match(/^rgba?\(([^)]+)\)$/), srgb = text.match(/^color\(srgb ([^)]+)\)$/)
        const parts = (rgb ?? srgb)?.[1].split(/[\s,/]+/).filter(Boolean).map(Number)
        if (!parts) throw Error('unknown colour ' + text)
        return [...parts.slice(0, 3).map(v => srgb ? v * 255 : v), parts[3] ?? 1]
      }
      const over = (top, under) => [0, 1, 2].map(i => top[i] * top[3] + under[i] * (1 - top[3]))
      const luminance = rgb => rgb.map(v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0)
      const bar = Object.assign(document.createElement('progress'), { className: 'about-progress', max: 10, value: 1 })
      modal.append(bar)
      const ground = over(parse(getComputedStyle(modal).backgroundColor), [0, 0, 0]), track = over(parse(getComputedStyle(bar).backgroundColor), ground)
      bar.remove()
      const [light, dark] = [luminance(ground), luminance(track)].sort((a, b) => b - a)
      return (light + 0.05) / (dark + 0.05)
    }})(document.querySelector('.settings-modal'))`)
  }
  const trackScheme = async name => { const ratio = await trackContrast(); assert.ok(ratio >= 1.15, `${name}: the download track stands off the dialog (${ratio.toFixed(2)}:1)`) }
  await trackScheme('light purple')
  await ui.evaluate('document.documentElement.dataset.palette="pink";void 0'); await trackScheme('light pink')
  await ui.evaluate('document.documentElement.dataset.palette="purple";void 0')
  await ui.click('[aria-label=深色]'); await ui.wait('document.documentElement.dataset.theme==="dark"')
  assert.equal(await ui.evaluate('getComputedStyle(document.documentElement).getPropertyValue("--brand").trim()'), '#ff6699')
  await trackScheme('dark')
  // Storing the next light palette in dark mode should leave the current theme and hover transitions alone.
  await ui.wait('!document.documentElement.classList.contains("theme-changing")')
  const changes = await ui.evaluate(`(async () => {
    const root = document.documentElement, writes = []
    const observer = new MutationObserver(records => writes.push(...records.map(r => r.attributeName)))
    observer.observe(root, { attributes: true, attributeFilter: ['class', 'data-theme', 'data-palette'] })
    document.querySelector('[aria-label=嫩绿]').click()
    await new Promise(requestAnimationFrame)
    observer.disconnect()
    return writes
  })()`)
  assert.deepEqual(changes, ['data-palette'])
  await ui.click('[aria-label=浅色]')
  await ui.wait('document.documentElement.dataset.theme==="light" && document.documentElement.dataset.palette==="green"')
  assert.equal(await ui.evaluate('getComputedStyle(document.documentElement).getPropertyValue("--brand").trim()'), '#a3d977')
  await trackScheme('light green')
  await ui.click('[aria-label=深色]')
  await ui.click('[data-settings-tab=chat]')
  assert.equal(await ui.evaluate('document.querySelector("[aria-label=\\"礼物提示消隐时间（秒）\\"]").value'), '99')
  await ui.fill('[aria-label="礼物提示消隐时间（秒）"]', '2')
  await ui.click(giftMode('threshold'))
  assert.equal(await ui.evaluate('document.querySelector(' + JSON.stringify(amount) + ').value'), '0.5')
  await ui.fill(amount, '1')
  await ui.click('[aria-label=合并重复弹幕与表情]'); await ui.fill('[aria-label=重复弹幕合并门槛]', '2'); await ui.fill('[aria-label=重复弹幕允许间隔条数]', '1')
  await ui.click('[aria-label=紧凑模式]')
  await ui.button('.settings-modal', '保存'); await ui.wait('!document.querySelector(".settings-modal")')
  send('room:events', [{ roomId: 456, events: [gift('short')] }]); await ui.wait(`${lines}.length===1`)
  await ui.wait(`!document.querySelector('${column} .gift-ticker')`)
  assert.equal(await ui.evaluate(`document.querySelector('${column} .room-column').classList.contains('density-compact')`), true)
  send('room:events', [{ roomId: 456, events: [said('self1', 123), said('self2', 123), said('other1'), said('between', 88, '穿插内容'), said('other2')] }])
  await ui.wait(`document.querySelector('${column} [data-event-id=other1] .repeat-count')?.textContent==="×2"`)
  assert.equal(await ui.evaluate(`document.querySelectorAll('${column} .ev-danmaku.self').length`), 2)
  assert.equal(await ui.evaluate(`!!document.querySelector('${column} [data-event-id=between]')`), true)

  assert.equal(data.rankReads.length, 0)
  const longName = '🌙 初夏的風與你從另一個時區趕來看今天的演出和安可'
  data.rankLeader = { name: longName }
  await ui.evaluate(`document.querySelector('${column} .room-fold-toggle').click();void 0`)
  await ui.wait(`document.querySelector('${column} .rank-row.is-self .rank-name')?.textContent==="测试账号"`)
  assert.equal(data.rankReads[0], 'online')
  const rankWidth = width => ui.evaluate(`document.querySelector('${column} .session-rank').style.width='${width}'`)
  const leader = `${column} .rank-row:first-child .rank-name`, rankTip = 'document.querySelector(".app-tooltip:popover-open")?.textContent'
  await rankWidth('320px')
  await ui.settled(`${column} .room-folds`)
  await ui.wait(`document.querySelector('${leader}').matches('[title],[data-tip-title]')`)
  assert.equal(await ui.evaluate(`document.querySelector('${column} .rank-row.is-self .rank-name').hasAttribute('title')`), false, 'a short name needs no tooltip')
  await ui.hover(leader)
  await ui.wait(`${rankTip}===${JSON.stringify(longName)}`)
  await rankWidth('')
  await ui.wait(`!document.querySelector('${leader}').hasAttribute('title') && !${rankTip}`)
  // The refresh button is as tall as the tabs beside it, so the row is one height with it and without it (本机累计,
  // below). It was 22 × 30, and the tabs and the list jumped on every switch to and from 本机累计.
  const rankTabsHeight = () => ui.evaluate(`Math.round(document.querySelector('${column} .rank-tabs').getBoundingClientRect().height)`)
  assert.deepEqual(await ui.evaluate(`(()=>{const r=document.querySelector('${column} .rank-refresh').getBoundingClientRect();return [r.width,r.height].map(Math.round)})()`), [22, 22], 'the refresh button is 22 × 22')
  const rankTabsWithRefresh = await rankTabsHeight()
  let failOnline, finishToday
  data.readRank = kind => kind === 'online' ? new Promise((_, reject) => { failOnline = reject })
    : new Promise(resolve => { finishToday = resolve })
  await ui.click(`${column} .rank-refresh`)
  await until(() => failOnline, 'manual refresh stays pending')
  await ui.button(`${column} .rank-tabs`, '今日贡献')
  await until(() => finishToday, 'new tab stays pending')
  failOnline(Error('旧页请求失败'))
  await ui.frames()
  assert.equal(await ui.evaluate(`document.querySelector('${column} .rank-refresh').disabled && !document.querySelector('${column} .session-rank [role=alert]')`), true)
  finishToday()
  data.readRank = undefined
  await ui.wait(`document.querySelectorAll('${column} .rank-row').length===2 && !document.querySelector('${column} .rank-value')`)
  assert.equal(await ui.evaluate(`document.querySelectorAll('${column} .session-rank .hint').length`), 1, 'unavailable scores leave only the contribution explanation')
  assert.equal(await ui.evaluate(`document.querySelector('${column} .room-fold-toggle[aria-expanded=true]')?.textContent.includes('本场排行')`), true, 'inside interactions keep the panel open')
  data.rankLeader = { uid: 0, key: 'n' + longName, name: longName }
  await rankWidth('320px')
  await ui.button(`${column} .rank-tabs`, '本机累计'); await ui.wait(`document.querySelector('${column} .rank-value')?.textContent==="¥30"`)
  assert.equal(await rankTabsHeight(), rankTabsWithRefresh, 'the tabs row keeps its height without the refresh button')
  assert.equal(await ui.evaluate(`document.querySelector('${column} .session-rank .hint').textContent.includes('数据可能不全')`), true)
  const breakdown = '礼物 ¥30 · SC ¥0 · 大航海 ¥0'
  await ui.wait(`document.querySelector('${leader}').matches('span[tabindex="0"]')`)
  // The hidden window updates activeElement without delivering focusin to the document.
  assert.ok(await ui.evaluate(`(()=>{
    window.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',code:'Tab'}))
    const name=document.querySelector('${leader}')
    name.focus()
    if(!document.hasFocus()) name.dispatchEvent(new FocusEvent('focusin',{bubbles:true}))
    return document.activeElement===name
  })()`))
  await ui.wait(`${rankTip}===${JSON.stringify(longName + '\n' + breakdown)}`)
  await ui.settled(`${column} .session-rank`)
  const rankAmount = await ui.evaluate(`(()=>{
    const r=document.querySelector('${column} .rank-value').getBoundingClientRect()
    return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}
  })()`)
  win.webContents.sendInputEvent({ type: 'mouseMove', ...rankAmount })
  await ui.wait(`${rankTip}===${JSON.stringify(breakdown)}`)
  await rankWidth('')
  await ui.wait(`document.querySelector('${leader}').tabIndex===-1`)
  delete data.rankLeader
  await ui.pointerClick(`${column} .danmaku-input textarea`)
  await ui.wait(`!document.querySelector('${column} .room-fold-panel')`)
  assert.equal(await ui.evaluate(`document.activeElement===document.querySelector('${column} .danmaku-input textarea')`), true, 'outside click still reaches its target')
  await ui.pointerClick(`${column} .room-fold-toggle`)
  await ui.wait(`document.querySelector('${column} .session-rank')`)
  await ui.evaluate('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));void 0')
  await ui.wait(`!document.querySelector('${column} .room-fold-panel')`)

  // Local records: the room's own icon switch beside 屏蔽, lit while it saves; other rooms are untouched, and the
  // all-rooms switch in 工具 says how the open rooms stand.
  const record = `${column} .record-toggle`
  assert.equal(await ui.evaluate(`document.querySelector('${record}').getAttribute('aria-pressed')`), 'false')
  assert.equal(await ui.evaluate(`document.querySelector('${record}').textContent`), '存弹幕', 'the room switch names the saved content')
  await ui.click(record)
  await until(() => settingsStore.get().recordRooms?.[456] === true, 'one room starts saving on its own')
  await ui.wait(`document.querySelector('${record}').getAttribute('aria-pressed')==='true'`)
  assert.equal(settingsStore.get().saveDanmaku, false, 'the all-rooms switch stays off')
  await ui.wait('document.querySelector(".tools-trigger.is-recording")')
  await ui.click(record)
  await until(() => settingsStore.get().recordRooms?.[456] === undefined, 'turning it off again drops the exception')
  await ui.wait(`document.querySelector('${record}').getAttribute('aria-pressed')==='false' && !document.querySelector(".tools-trigger.is-recording")`)

  // 录像: the chip beside it starts nothing by itself. It opens a panel that asks what this recording is to be and has
  // the button that starts it; while one runs the panel says what is being saved and has the button that stops it.
  const video = `${column} .video-record-toggle`, shots = process.env.KALEIDO_UI_SHOTS && require('../support/shots.cjs')
  const videoChip = () => ui.evaluate(`(() => { const el = document.querySelector('${video}'); return [el.getAttribute('aria-pressed'), el.getAttribute('aria-label'), el.textContent, el.className.split(' ').filter(name => name.startsWith('is-')).join(' ')] })()`)
  const panelOpen = '.record-panel:popover-open', panelButton = text => `[...document.querySelectorAll('${panelOpen} button')].find(b => b.textContent.trim() === '${text}')`
  const started = () => data.recorder.calls.filter(call => call[0] === 'start').length
  await ui.wait(`document.querySelector('${video}')`)
  assert.deepEqual(await videoChip(), ['false', '录像', '录像', ''])
  const replayButton = column + ' .replay-toggle'
  await ui.pointerClick(replayButton)
  await ui.wait(`document.querySelector('.replay-panel:popover-open [aria-label="临时回看"]')?.disabled`)
  assert.equal(await ui.evaluate(`document.querySelector('${panelOpen} .record-replay-save button').disabled`), true)
  assert.equal(await ui.evaluate(`!!document.querySelector('${panelOpen} .record-panel-actions')`), false)
  if (shots) await shots(ui, 'replay-inactive')
  await ui.pointerClick(video)
  // The app holds the native title while hovered. Leave the trigger before
  // checking the updated recording title below.
  win.webContents.sendInputEvent({ type: 'mouseMove', x: 1, y: 1 })
  await ui.wait(`document.querySelector('${panelOpen} .record-panel-facts') && !document.querySelector('.replay-panel:popover-open')`)
  assert.equal(started(), 0, 'opening the panel records nothing')
  assert.deepEqual(await ui.evaluate(`[document.querySelector('${panelOpen} [aria-label="这次录像的画质"]').value, document.querySelector('${panelOpen} [aria-label="这次录像的分段"]').value, document.querySelector('${panelOpen} .record-panel-folder code').textContent, document.querySelector('${panelOpen} .record-panel-check input').checked]`),
    ['10000', '0', 'C:\\Users\\测试\\Videos\\Kaleido', false], 'it starts from the settings')
  // Before anything is pressed it says whether there is a broadcast to record and room to save it.
  // Each line as it reads: what stands, then (on a line of its own) what to do about it.
  const facts = () => ui.evaluate(`[...document.querySelectorAll('${panelOpen} .record-panel-facts li')].map(li => [li.innerText, li.className])`)
  await ui.wait(`document.querySelectorAll('${panelOpen} .record-panel-facts li').length === 2`)
  assert.deepEqual(await facts(), [['正在直播，可开始', 'is-ok'], ['保存位置剩余 256.00 GB', '']])
  assert.equal(await ui.evaluate(`(() => { const r = document.querySelector('${panelOpen}').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight })()`), true, 'the whole panel is inside the window')
  if (shots) await shots(ui, 'record-video-panel')
  // 取消 closes it and nothing has happened.
  await ui.evaluate(`${panelButton('取消')}.click()`)
  await ui.wait(`!document.querySelector('${panelOpen}')`)
  assert.deepEqual([started(), await videoChip()], [0, ['false', '录像', '录像', '']])
  // Chosen for this recording alone: the settings stay as they were.
  // Not live, and too little room: both are said where the button is, and read anew each time the form opens. Not
  // live is no warning: the button then says that it waits for the broadcast.
  const autoSwitch = `${panelOpen} .record-panel-check input`, switched = on => `document.querySelector('${autoSwitch}').checked === ${on} && !document.querySelector('${autoSwitch}').disabled && document.querySelector('${video}').classList.contains('has-auto') === ${on}`
  data.recorder.preview = { liveStatus: 0, freeBytes: 300 * 1048576 }
  await ui.click(video); await ui.wait(`document.querySelector('${panelOpen} .record-panel-facts li.is-warn') && document.querySelector('${panelOpen}').dataset.positioned === ''`)
  assert.deepEqual(await facts(), [['未开播\n点「开播后录像」预约录制下一场', 'is-early'], ['保存位置只剩 300 MB\n不足 1 GB，开播时仍不足则不录', 'is-warn']])
  assert.deepEqual(await ui.evaluate(`[!!${panelButton('开播后录像')}, !!${panelButton('开始录像')}]`), [true, false], 'the button says what it will do')
  // Too little room now does not stop a wait: the start of the broadcast decides (2026-12-17).
  assert.equal(await ui.evaluate(`${panelButton('开播后录像')}.disabled`), false, 'a wait can still be set up')
  assert.equal(await ui.evaluate(`(() => { const r = document.querySelector('${panelOpen}').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight })()`), true, 'the panel still fits with its warnings')
  if (shots) await shots(ui, 'record-video-panel-warnings')
  // Live with too little room: the start would only come back refused, so it cannot be pressed (2026-12-17).
  await ui.evaluate(`${panelButton('取消')}.click()`); await ui.wait(`!document.querySelector('${panelOpen}')`)
  data.recorder.preview = { liveStatus: 1, freeBytes: 300 * 1048576 }
  await ui.click(video); await ui.wait(`document.querySelector('${panelOpen} .record-panel-facts li.is-warn') && document.querySelector('${panelOpen}').dataset.positioned === ''`)
  assert.deepEqual(await facts(), [['正在直播，可开始', 'is-ok'], ['保存位置只剩 300 MB\n剩余空间不足 1 GB，无法录像，请更换位置', 'is-warn']])
  assert.equal(await ui.evaluate(`${panelButton('开始录像')}.disabled`), true, 'a live start with too little room is not offered')
  // A read that fails says so and blocks nothing.
  await ui.evaluate(`${panelButton('取消')}.click()`); await ui.wait(`!document.querySelector('${panelOpen}')`)
  data.recorder.preview = 'fail'
  await ui.click(video); await ui.wait(`document.querySelector('${panelOpen} .record-panel-facts li')?.textContent === '没有读到直播状态'`)
  assert.equal(await ui.evaluate(`${panelButton('开始录像')}.disabled`), false)
  data.recorder.preview = { liveStatus: 1, freeBytes: 256 * 1073741824 }
  await ui.fill(`${panelOpen} [aria-label="这次录像的画质"]`, '250', 'HTMLSelectElement')
  await ui.fill(`${panelOpen} [aria-label="这次录像的分段"]`, '60', 'HTMLSelectElement')
  // The automatic list is a switch that works at once and by itself: on and off again, with nothing started, the
  // panel still open and what was chosen in it left alone. Asked from here it is "from the next broadcast".
  await ui.click(autoSwitch)
  await until(() => data.recorder.settings.autoRooms.includes(456), 'the switch put the room on the automatic list at once')
  assert.deepEqual(data.recorder.calls.at(-1), ['auto', 456, true, true])
  await ui.wait(switched(true))
  if (shots) await shots(ui, 'record-video-panel-auto-on')
  await ui.click(autoSwitch)
  await until(() => !data.recorder.settings.autoRooms.includes(456), 'and took it off again')
  assert.deepEqual(data.recorder.calls.at(-1), ['auto', 456, false, true])
  await ui.wait(switched(false))
  assert.deepEqual([started(), await ui.evaluate(`document.querySelector('${panelOpen} [aria-label="这次录像的画质"]').value`), await videoChip()], [0, '250', ['false', '录像', '录像', '']], 'the switch starts nothing and changes nothing else')
  data.recorder.refuse = '最多同时录 8 个直播间'
  await ui.evaluate(`${panelButton('开始录像')}.click()`)
  await ui.wait('[...document.querySelectorAll(".toast")].some(t=>t.textContent.includes("最多同时录 8 个直播间"))')
  assert.deepEqual(await videoChip(), ['false', '录像', '录像', ''], 'a refused start changes nothing')
  assert.equal(await ui.evaluate(`!!document.querySelector('${panelOpen}') && document.querySelector('${panelOpen} [aria-label="这次录像的画质"]').value`), '250', 'the panel stays, with what was chosen')
  data.recorder.refuse = ''
  await ui.wait(`!${panelButton('开始录像')}.disabled`)
  await ui.evaluate(`${panelButton('开始录像')}.click()`)
  await ui.wait(`document.querySelector('${video}').getAttribute('aria-pressed')==='true' && !document.querySelector('${panelOpen}')`)
  assert.deepEqual(await videoChip(), ['true', '录像中', '连接中', 'is-connecting'])
  assert.deepEqual(data.recorder.calls.filter(call => call[0] === 'start').at(-1), ['start', 456, { qn: 250, splitMinutes: 60 }])
  assert.deepEqual([data.recorder.settings.qn, data.recorder.settings.splitMinutes], [10000, 0], 'the settings were not changed')
  assert.equal(data.recorder.settings.autoRooms.includes(456), false, 'a start does not put the room on the automatic list')
  // Nothing says "started" while it is only connecting: an offline room or a full disk answers a moment later.
  assert.equal(await ui.evaluate('[...document.querySelectorAll(".toast")].some(t=>t.textContent.includes("开始录像，画质"))'), false)
  // The main process reports the file growing.
  // The room has no 超清: what it gave is said, in the line that says it started and in the panel.
  // Where it is saved is the folder its file is in, not the save location of the settings (a new one not yet looked at).
  Object.assign(data.recorder.recordings[0], { phase: 'recording', bytes: 88 * 1048576, ms: 754_000, files: 1, file: 'D:\\旧位置\\主播456_456\\a.flv', actualQn: 150, actualName: '高清' })
  data.recorderPush()
  await ui.wait('[...document.querySelectorAll(".toast")].some(t=>t.textContent.includes("已开始录像，画质高清（所选超清不可用），保存至 D:\\\\旧位置\\\\主播456_456"))')
  assert.equal(await ui.evaluate('[...document.querySelectorAll(".toast")].some(t=>t.textContent.includes("以后这个直播间开播时自动录"))'), false, 'the automatic list is the switch\'s to speak of, not the start\'s')
  await ui.wait(`document.querySelector('${video}').textContent === '12:34'`)
  assert.deepEqual(await videoChip(), ['true', '录像中', '12:34', 'is-recording'])
  assert.match(await ui.evaluate(`document.querySelector('${video}').title`), /录像中 12:34 · 88\.0 MB，点击管理/)
  if (shots) await shots(ui, 'record-video-chip')
  // While it runs the chip opens what is being saved; it does not stop anything by itself.
  await ui.click(video); await ui.wait(`document.querySelector('${panelOpen}')?.dataset.positioned === ''`)
  assert.equal(data.recorder.calls.some(call => call[0] === 'stop'), false, 'a click on the chip stops nothing')
  assert.deepEqual(await ui.evaluate(`[document.querySelector('${panelOpen} .record-panel-status').textContent, ...[...document.querySelectorAll('${panelOpen} dd')].map(dd => dd.textContent)]`), ['正在录像 12:34 · 88.0 MB', '高清（所选超清不可用）', '每 1 小时', '正在估算…', 'a.flv'])
  if (shots) await shots(ui, 'record-video-panel-running')
  // The automatic list is switched from here too while it records: nothing is stopped by it.
  await ui.click(autoSwitch)
  await until(() => data.recorder.settings.autoRooms.includes(456), 'switched on while recording')
  await ui.wait(switched(true))
  assert.equal(data.recorder.calls.some(call => call[0] === 'stop'), false, 'the switch stops nothing')
  assert.deepEqual(await videoChip(), ['true', '录像中', '12:34', 'is-recording'])
  // The stream being saved turned out to be sound alone, with nothing else at that quality: the panel says so.
  Object.assign(data.recorder.recordings[0], { soundOnly: true }); data.recorderPush()
  await ui.wait(`document.querySelector('${panelOpen} .record-sound-only')?.textContent.includes('当前画质仅有声音')`)
  assert.equal(await ui.evaluate(`(() => { const r = document.querySelector('${panelOpen}').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight })()`), true, 'the panel still fits with the note')
  if (shots) await shots(ui, 'record-video-panel-sound-only')
  delete data.recorder.recordings[0].soundOnly; data.recorderPush()
  await ui.wait(`!document.querySelector('${panelOpen} .record-sound-only')`)
  Object.assign(data.recorder.recordings[0], { phase: 'reconnecting', message: '直播流中断' })
  data.recorderPush()
  await ui.wait(`document.querySelector('${video}').textContent === '重连中' && document.querySelector('${panelOpen} .record-panel-status').textContent.startsWith('直播流中断，正在重新连接')`)
  await ui.evaluate(`${panelButton('在文件夹中显示')}.click()`)
  await until(() => data.recorder.calls.at(-1)?.[0] === 'reveal' && data.recorder.calls.at(-1)[1] === 456, 'the file is shown in its folder')
  await ui.evaluate(`${panelButton('停止录像')}.click()`)
  await ui.wait(`document.querySelector('${video}').getAttribute('aria-pressed')==='false' && !document.querySelector('${panelOpen}')`)
  assert.deepEqual(data.recorder.calls.at(-1), ['stop', 456])
  // Over with picture saved: said once with the way to the file, and kept in the panel until the room is recorded again.
  data.recorder.finished = [{ roomId: 456, name: '主播456', auto: false, endedAt: Date.now(), bytes: 88 * 1048576, ms: 754_000, files: 2, file: 'C:\\x\\a.flv' }]
  data.recorderPush(); data.recorderPush()
  const savedToast = `[...document.querySelectorAll('.toast')].filter(t => t.textContent.includes('主播456 的录像已保存：12:34 · 88.0 MB，2 个文件'))`
  await ui.wait(`${savedToast}.length === 1`)
  if (shots) await shots(ui, 'record-video-saved')
  data.recorder.calls.length = 0
  await ui.evaluate(`${savedToast}[0].querySelector('.toast-action').click()`)
  await until(() => data.recorder.calls.some(call => call[0] === 'reveal' && call[1] === 456), 'the line that says it was saved shows the file')
  await ui.click(video); await ui.wait(`document.querySelector('${panelOpen} .record-panel-last') && document.querySelector('${panelOpen}').dataset.positioned === ''`)
  assert.match(await ui.evaluate(`document.querySelector('${panelOpen} .record-panel-last').innerText`), /^上一次录像已保存\n12:34 · 88\.0 MB，2 个文件\n在文件夹中显示$/)
  if (shots) await shots(ui, 'record-video-panel-last')
  await ui.evaluate(`${panelButton('取消')}.click()`); await ui.wait(`!document.querySelector('${panelOpen}')`)
  // A page that hears of a recording that ended long ago does not announce it.
  data.recorder.finished = [{ roomId: 999, name: '很久以前', auto: true, endedAt: Date.now() - 60_000, bytes: 1048576, ms: 5000, files: 1 }]
  data.recorder.recordings = [{ roomId: 998, name: '标记', phase: 'connecting', auto: false, startedAt: Date.now(), bytes: 0, ms: 0, files: 0 }]
  data.recorderPush()
  data.recorder.recordings = []; data.recorder.finished = []
  data.recorderPush()
  await new Promise(done => setTimeout(done, 150))
  assert.equal(await ui.evaluate('[...document.querySelectorAll(".toast")].some(t=>t.textContent.includes("很久以前"))'), false)
  // A failure the user did not cause: said once, kept on the chip and in the panel until dismissed.
  data.recorder.recordings = [{ roomId: 456, name: '主播456', phase: 'error', auto: false, startedAt: Date.now(), bytes: 0, ms: 0, files: 0, qn: 250, splitMinutes: 60, message: '磁盘已满，录像已停止' }]
  data.recorderPush(); data.recorderPush()
  await ui.wait(`document.querySelector('${video}').textContent === '录像出错'`)
  assert.deepEqual((await videoChip()).slice(0, 2), ['false', '录像'])
  assert.equal(await ui.evaluate('[...document.querySelectorAll(".toast")].filter(t=>t.textContent.includes("主播456 的录像：磁盘已满，录像已停止")).length'), 1)
  await ui.click(video); await ui.wait(`document.querySelector('${panelOpen} .record-panel-error')?.textContent === '上一次录像已停止：磁盘已满，录像已停止'`)
  // After a failure the form starts from what that recording was asked to use, and says so; the switch shows that the room is on the list.
  assert.deepEqual(await ui.evaluate(`[document.querySelector('${panelOpen} [aria-label="这次录像的画质"]').value, document.querySelector('${panelOpen} [aria-label="这次录像的分段"]').value, [...document.querySelectorAll('${panelOpen} .hint')].some(p => p.textContent === '已沿用上次选择的画质和分段。'), document.querySelector('${autoSwitch}').checked]`), ['250', '60', true, true])
  await ui.evaluate(`${panelButton('关闭提示')}.click()`)
  await ui.wait(`document.querySelector('${video}').textContent === '录像' && !document.querySelector('${panelOpen}')`)
  assert.deepEqual(data.recorder.calls.at(-1), ['stop', 456])
  // The note is gone (dismissed here; a change of the settings, a new save location say, clears it too): the next try
  // still starts from what the failed one was asked to use, until the room is recorded again.
  await ui.click(video); await ui.wait(`document.querySelector('${panelOpen}')?.dataset.positioned === ''`)
  assert.deepEqual(await ui.evaluate(`[document.querySelector('${panelOpen} [aria-label="这次录像的画质"]').value, document.querySelector('${panelOpen} [aria-label="这次录像的分段"]').value, [...document.querySelectorAll('${panelOpen} .hint')].some(p => p.textContent === '已沿用上次选择的画质和分段。'), !!document.querySelector('${panelOpen} .record-panel-error')]`), ['250', '60', true, false])
  // A start whose answer is already a failure says only the failure, and nothing is left over to be said for a later
  // recording of the room.
  data.recorder.startAs = { phase: 'error', message: '磁盘剩余空间不足 1 GB，没有开始录像' }
  await ui.evaluate(`${panelButton('开始录像')}.click()`)
  await ui.wait('[...document.querySelectorAll(".toast")].some(t=>t.textContent.includes("主播456 的录像：磁盘剩余空间不足 1 GB，没有开始录像"))')
  delete data.recorder.startAs
  data.recorder.recordings = [{ roomId: 456, name: '主播456', phase: 'recording', auto: false, startedAt: Date.now() + 1, bytes: 1048576, ms: 5000, files: 1, file: 'C:\\x\\d.flv', actualQn: 400, actualName: '蓝光' }]
  data.recorderPush()
  await ui.wait(`document.querySelector('${video}').textContent === '0:05'`)
  await new Promise(done => setTimeout(done, 150))
  assert.equal(await ui.evaluate('[...document.querySelectorAll(".toast")].some(t=>t.textContent.includes("开始录像，画质蓝光"))'), false, 'no late announcement')
  data.recorder.recordings = []; data.recorderPush()
  await ui.wait(`document.querySelector('${video}').textContent === '录像'`)
  // Not live: 开播后录像 is no error. The room waits for its next broadcast, which the chip and the panel say; the
  // main process starts that recording by itself, and the page says so when picture is being saved.
  data.recorder.preview = { liveStatus: 0, freeBytes: 256 * 1073741824 }
  await ui.click(video); await ui.wait(`${panelButton('开播后录像')} && document.querySelector('${panelOpen}').dataset.positioned === ''`)
  assert.deepEqual(await facts(), [['未开播\n已开启自动录像；如需单独指定下一场参数，请点「开播后录像」。', 'is-early'], ['保存位置剩余 256.00 GB', '']], 'a room on the list is recorded anyway: the button is for this one choice')
  assert.deepEqual(await ui.evaluate(`[document.querySelector('${panelOpen} [aria-label="这次录像的画质"]').value, document.querySelector('${panelOpen} [aria-label="这次录像的分段"]').value]`), ['10000', '0'], 'back to the settings once the room was recorded again')
  if (shots) await shots(ui, 'record-video-panel-early')
  const errors = () => ui.evaluate('[...document.querySelectorAll(".toast")].filter(t=>t.textContent.includes("主播456 的录像：")).length'), errorsBefore = await errors()
  data.recorder.startAs = { phase: 'waiting' }
  await ui.evaluate(`${panelButton('开播后录像')}.click()`)
  await ui.wait(`document.querySelector('${video}').textContent === '等开播' && !document.querySelector('${panelOpen}')`)
  delete data.recorder.startAs
  assert.deepEqual(await videoChip(), ['false', '录像：等待开播', '等开播', 'is-waiting'], 'waiting is not recording: the chip is not pressed')
  assert.deepEqual(data.recorder.calls.filter(call => call[0] === 'start').at(-1), ['start', 456, { qn: 10000, splitMinutes: 0 }])
  await ui.wait('[...document.querySelectorAll(".toast")].some(t=>t.textContent.includes("已预约开播后录制本场（原画 · 不分段）"))')
  assert.ok(await errors() <= errorsBefore, 'a start before the broadcast is not said as a failure')
  if (shots) await shots(ui, 'record-video-chip-waiting')
  await ui.click(video); await ui.wait(`document.querySelector('${panelOpen} .record-panel-status')?.textContent === '等待开播' && document.querySelector('${panelOpen}').dataset.positioned === ''`)
  assert.deepEqual(await ui.evaluate(`[[...document.querySelectorAll('${panelOpen} dd')].map(dd => dd.textContent), [...document.querySelectorAll('${panelOpen} .record-panel-actions button')].map(b => b.textContent.trim()), document.querySelector('${autoSwitch}').checked]`), [['原画', '不分段'], ['关闭', '取消等待'], true])
  assert.equal(await ui.evaluate(`(() => { const r = document.querySelector('${panelOpen}').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight })()`), true, 'the waiting panel is inside the window')
  if (shots) await shots(ui, 'record-video-panel-waiting')
  // The broadcast begins with the panel open: it shows the recording, with no word about the automatic list, which
  // did not start this one, and its last button still means "not this one".
  Object.assign(data.recorder.recordings[0], { phase: 'connecting', startedAt: Date.now() + 5 }); data.recorderPush()
  await ui.wait(`document.querySelector('${video}').textContent === '连接中' && !!${panelButton('取消录像')}`)
  assert.deepEqual(await ui.evaluate(`[[...document.querySelectorAll('${panelOpen} .hint')].some(p => p.textContent.includes('已按默认设置自动开始录制本场')), ${panelButton('取消录像')}.disabled]`), [false, false])
  Object.assign(data.recorder.recordings[0], { phase: 'recording', bytes: 1048576, ms: 5000, files: 1, file: 'C:\\x\\e.flv', actualQn: 10000, actualName: '原画' }); data.recorderPush()
  await ui.wait('[...document.querySelectorAll(".toast")].some(t=>t.textContent.includes("主播456 已开播，开始录像，画质原画"))')
  await ui.evaluate(`${panelButton('停止录像')}.click()`)
  await ui.wait(`document.querySelector('${video}').textContent === '录像' && !document.querySelector('${panelOpen}')`)
  // A wait is ended from its panel, and nothing is left on the chip but that the room is on the automatic list.
  data.recorder.startAs = { phase: 'waiting' }
  await ui.click(video); await ui.wait(`${panelButton('开播后录像')} && document.querySelector('${panelOpen}').dataset.positioned === ''`)
  await ui.evaluate(`${panelButton('开播后录像')}.click()`)
  await ui.wait(`document.querySelector('${video}').textContent === '等开播' && !document.querySelector('${panelOpen}')`)
  delete data.recorder.startAs
  await ui.click(video); await ui.wait(`!!${panelButton('取消等待')}`)
  await ui.evaluate(`${panelButton('取消等待')}.click()`)
  await ui.wait(`document.querySelector('${video}').textContent === '录像' && !document.querySelector('${panelOpen}')`)
  assert.deepEqual([data.recorder.calls.at(-1), (await videoChip()).slice(0, 2), await ui.evaluate(`document.querySelector('${video}').classList.contains('has-auto')`)], [['stop', 456], ['false', '录像'], true])
  data.recorder.preview = { liveStatus: 1, freeBytes: 256 * 1073741824 }
  // 设置 → 直播画面 → 录像: folder, quality, splitting and the automatic list, each applied at once.
  data.recorder.recordings = [{ roomId: 456, name: '主播456', phase: 'recording', auto: true, startedAt: Date.now(), bytes: 300 * 1048576, ms: 3_725_000, files: 2, file: 'C:\\x\\b.flv' },
    { roomId: 999, name: '另一个主播', phase: 'recording', auto: false, startedAt: Date.now(), bytes: 5 * 1048576, ms: 65_000, files: 1, file: 'C:\\x\\c.flv', soundOnly: true },
    { roomId: 998, name: '还没开播的主播', phase: 'waiting', auto: false, startedAt: Date.now(), bytes: 0, ms: 0, files: 0, qn: 250 }]
  await ui.click('[aria-label=打开设置]')
  await ui.click('[data-settings-tab=player]')
  await ui.wait('document.querySelector(".settings-recorder .about-path")?.textContent === "C:\\\\Users\\\\测试\\\\Videos\\\\Kaleido（默认）"')
  data.recorderPush()
  await ui.wait('document.querySelector(\'[data-recorder-room="456"] small\')?.textContent === "房间 456 · 录像中 1:02:05 · 300 MB"')
  assert.equal(await ui.evaluate('document.querySelector(\'[aria-label="手动开始的录像"] small\').textContent'), '房间 999 · 录像中 1:05 · 5.0 MB · 仅音频')
  // A room that waits for its broadcast is in the same list, with what it will be recorded at and the way to end the wait.
  assert.deepEqual(await ui.evaluate('(() => { const row = document.querySelector(\'[data-recorder-room="998"]\'); return [row.querySelector("small").textContent, [...row.querySelectorAll("button")].map(b => b.getAttribute("aria-label"))] })()'),
    ['房间 998 · 等待开播（仅录下一场）· 超清 · 不分段', ['取消等待 998']])
  await ui.evaluate('[...document.querySelectorAll(".settings-recorder .about-actions button")].find(b=>b.textContent.includes("更改保存位置")).click()')
  await ui.wait('document.querySelector(".settings-recorder .about-path")?.textContent === "E:\\\\直播录像"')
  if (shots) { await ui.evaluate('document.querySelector(".settings-recorder").scrollIntoView({block:"start"})'); await shots(ui, 'record-video-settings') }
  await ui.evaluate('[...document.querySelectorAll(".settings-recorder .about-actions button")].find(b=>b.textContent==="恢复默认位置").click()')
  await ui.wait('document.querySelector(".settings-recorder .about-path")?.textContent.endsWith("（默认）")')
  const pick = (label, value) => ui.evaluate(`(() => { const el = document.querySelector('[aria-label="${label}"]'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(el, "${value}"); el.dispatchEvent(new Event("change", { bubbles: true })) })()`)
  await pick('录像画质', 400); await until(() => data.recorder.settings.qn === 400, 'quality applies at once')
  await pick('录像分段', 60); await until(() => data.recorder.settings.splitMinutes === 60, 'splitting applies at once')
  await ui.wait('document.querySelector(\'[aria-label="录像分段"]\').selectedOptions[0].textContent === "每 1 小时"')
  // A room number or a link adds a room; anything else leaves the button off.
  await ui.fill('[aria-label="要自动录像的房间号"]', '不是房间号')
  assert.equal(await ui.evaluate('document.querySelector(".recorder-add button").disabled'), true)
  await ui.fill('[aria-label="要自动录像的房间号"]', 'https://live.bilibili.com/7777?spm=1')
  await ui.click('.recorder-add button')
  await ui.wait('document.querySelector(\'[data-recorder-room="7777"] small\')?.textContent === "房间 7777 · 等待开播"')
  assert.equal(await ui.evaluate('document.querySelector(\'[aria-label="要自动录像的房间号"]\').value'), '')
  // A listed room not being recorded: named by the looks, and why it is not recorded; failing looks are said once, above.
  const listedRow = '(() => { const row = document.querySelector(\'[data-recorder-room="7777"]\'); return [row.querySelector("strong").textContent, row.querySelector("small").textContent] })()'
  const liveCheck = 'document.querySelector("[data-recorder-live-check]")?.textContent ?? null'
  assert.equal(await ui.evaluate(liveCheck), null)
  data.recorder.watched = [{ roomId: 7777, name: '新主播', state: 'offline' }]; data.recorderPush()
  await ui.wait('document.querySelector(\'[data-recorder-room="7777"] small\')?.textContent === "房间 7777 · 未开播"')
  assert.deepEqual(await ui.evaluate(listedRow), ['新主播', '房间 7777 · 未开播'])
  data.recorder.watched = [{ roomId: 7777, name: '新主播', state: 'stopped' }]; data.recorder.liveCheck = { resumeAt: Date.now() + 8 * 60_000 }; data.recorderPush()
  await ui.wait('document.querySelector(\'[data-recorder-room="7777"] small\')?.textContent === "房间 7777 · 本场已停止，下一场自动录"')
  assert.match(await ui.evaluate(liveCheck), /^开播检测暂停至 \d{2}:\d{2}（仅未打开的直播间）$/)
  data.recorder.watched = [{ roomId: 7777, name: '新主播', state: 'next' }]; data.recorder.liveCheck = {}; data.recorderPush()
  await ui.wait('document.querySelector(\'[data-recorder-room="7777"] small\')?.textContent === "房间 7777 · 从下一场开始录"')
  assert.equal(await ui.evaluate(liveCheck), '开播检测失败，重试中（仅未打开的直播间）')
  delete data.recorder.watched; delete data.recorder.liveCheck; data.recorderPush()
  await ui.wait('document.querySelector(\'[data-recorder-room="7777"] small\')?.textContent === "房间 7777 · 等待开播" && !document.querySelector("[data-recorder-live-check]")')
  await ui.click('[aria-label="不再自动录像 7777"]')
  await ui.wait('!document.querySelector(\'[data-recorder-room="7777"]\')')
  await ui.click('[aria-label="取消等待 998"]')
  await ui.wait('!document.querySelector(\'[data-recorder-room="998"]\')')
  assert.deepEqual(data.recorder.calls.at(-1), ['stop', 998])
  await ui.click('[aria-label="停止录像 999"]')
  await ui.wait('!document.querySelector(\'[aria-label="手动开始的录像"]\')')
  await ui.click('[aria-label="在文件夹中显示 456 的录像"]')
  await until(() => data.recorder.calls.at(-1)?.[0] === 'reveal' && data.recorder.calls.at(-1)[1] === 456, 'the file is shown in its folder')
  data.recorder.recordings = []; data.recorder.settings.autoRooms = []
  data.recorderPush()
  await ui.button('.settings-modal', '取消')
  await ui.wait('!document.querySelector(".settings-modal")')

  // Contrast as drawn, in the page: an element's colour over what is painted behind it (its own background over its
  // ancestors', down to the page). Serialized into the page with `(${inks})()`.
  const inks = () => {
    const parse = text => {
      if (text === 'transparent') return [0, 0, 0, 0]
      const rgb = text.match(/^rgba?\(([^)]+)\)$/), srgb = text.match(/^color\(srgb ([^)]+)\)$/)
      const parts = (rgb ?? srgb)?.[1].split(/[\s,/]+/).filter(Boolean).map(Number)
      if (!parts) throw Error('unknown colour ' + text)
      return [...parts.slice(0, 3).map(v => srgb ? v * 255 : v), parts[3] ?? 1]
    }
    const over = (top, under) => [0, 1, 2].map(i => top[i] * (top[3] ?? 1) + under[i] * (1 - (top[3] ?? 1)))
    const lum = rgb => rgb.map(v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0)
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return Math.round((x + 0.05) / (y + 0.05) * 100) / 100 }
    const probe = document.createElement('i'); probe.style.cssText = 'position:fixed;width:0;height:0;background:var(--bg)'; document.body.append(probe)
    const page = over(parse(getComputedStyle(probe).backgroundColor), [0, 0, 0]); probe.remove()
    const backdrop = el => {
      const layers = []
      for (let node = el; node && node.nodeType === 1; node = node.parentElement) { const c = parse(getComputedStyle(node).backgroundColor); if (c[3] > 0) layers.push(c); if (c[3] >= 1) break }
      return layers.reduceRight((under, layer) => over(layer, under), page)
    }
    // The colour of a ring drawn as a box-shadow: its first colour.
    const shadow = el => parse(getComputedStyle(el).boxShadow.match(/^(rgba?\([^)]*\)|color\([^)]*\))/)[1])
    return { parse, over, ratio, backdrop, shadow, ink: el => ratio(over(parse(getComputedStyle(el).color), backdrop(el)), backdrop(el)) }
  }
  // As the app switches (theme.ts): under `theme-changing` no colour transitions, so what is read next is the new scheme's
  // and not a colour halfway between two schemes. Every element's style is taken then, rows skipped off screen included,
  // or theirs would be worked out later, with transitions back on.
  const themeTo = async (theme, palette) => {
    await ui.evaluate(`(()=>{const root=document.documentElement;root.classList.add('theme-changing');root.dataset.theme=${JSON.stringify(theme)};if(${JSON.stringify(palette)})root.dataset.palette=${JSON.stringify(palette)};for(const el of document.querySelectorAll('*'))void getComputedStyle(el).backgroundColor})()`)
    await ui.frames(); await ui.evaluate(`document.documentElement.classList.remove('theme-changing')`); await ui.frames()
  }
  const lottery = { kind: 'anchor', id: 77, roomId: 456, endsAt: Date.now() + 90_000, title: '天选时刻', requirement: '关注主播', icon: image }
  send('lottery:changed', { roomId: 456, lotteries: [lottery], icon: true, popup: false })
  await ui.wait(`document.querySelector('${column} .lottery-badge')`)
  assert.equal(await ui.evaluate(`!!document.querySelector('${column} .lottery-popup')`), false)
  assert.equal(await ui.evaluate('document.querySelector(".lottery-details").childElementCount'), 0)
  await ui.click(`${column} .lottery-details-button`)
  await ui.wait(`document.querySelector('${column} .lottery-details:popover-open')?.textContent.includes('关注主播')`)
  await ui.button('.lottery-details:popover-open', '去 B 站参与')
  await until(() => data.openedPages.includes(456), 'lottery details open the official page')
  await ui.evaluate('document.querySelector(".lottery-details:popover-open").hidePopover()')
  await ui.wait('document.querySelector(".lottery-details")?.childElementCount === 0')
  // The details' words read, dark and light (the light schemes share these colours): the kind over the header's tint and
  // the countdown at 4.5:1, the gift drawn when Bilibili sends no picture at 3:1. In the light schemes they were mixed
  // from the fill colours (2.5–3.3:1, the gift 1.6:1).
  for (const [theme, palette] of [['light', 'pink'], ['dark']]) {
    await themeTo(theme, palette)
    for (const kind of ['anchor', 'red']) {
      send('lottery:changed', { roomId: 456, lotteries: [{ ...lottery, kind, id: 60, icon: undefined }], icon: true, popup: false })
      await ui.wait(`document.querySelector('${column} .lottery-badge.kind-${kind}')`)
      await ui.click(`${column} .lottery-details-button`); await ui.wait(`document.querySelector('${column} .lottery-details:popover-open header small')`); await ui.settled('.lottery-details')
      const read = await ui.evaluate(`(()=>{const k=(${inks})(),d=document.querySelector('${column} .lottery-details:popover-open');return {kind:k.ink(d.querySelector('header small')),countdown:k.ink(d.querySelector('.lottery-countdown')),gift:k.ink(d.querySelector('header .lottery-icon'))}})()`)
      assert.ok(read.kind >= 4.5 && read.countdown >= 4.5 && read.gift >= 3, `${theme} ${palette ?? ''} ${kind}: the details read: ${JSON.stringify(read)}`)
      await ui.evaluate(`document.querySelector('${column} .lottery-details:popover-open').hidePopover()`)
    }
  }
  // Without a picture the pills stand in the 本场排行 row above the list, in its flow after the button; what does not fit
  // folds into 「+N」. Over the list's top right corner they lay on the first row's time and buttons (a press meant for +1
  // opened Bilibili); laid over the row from its right end, three or more covered the button or ran out of the column, a
  // 「直播间有新抽奖」 beside a pill covered the next pill, and the open ranking grew a foot that came and went with them.
  // Each button is pressed where it is drawn: the element at its centre is the button itself (or something inside it).
  const lotteryRow = () => ui.evaluate(`(()=>{const col=document.querySelector('${column}'),box=e=>e.getBoundingClientRect()
    const hits=e=>{const r=box(e),at=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return !!at&&(at===e||e.contains(at))}
    const bar=box(col.querySelector('.room-fold-bar')),list=box(col.querySelector('.event-list')),toggle=col.querySelector('.room-fold-toggle'),words=toggle.querySelector('span')
    const rows=[...col.querySelectorAll('.lottery-badges.placement-chat > .lottery-badge-row:not(.is-folded)')],pills=rows.map(row=>row.querySelector('.lottery-pill'))
    const more=col.querySelector('.lottery-badges.placement-chat > .lottery-more:not(.is-folded)'),shown=[...pills,...(more?[more]:[])],rects=shown.map(box)
    const buttons=[...pills.flatMap(pill=>[...pill.querySelectorAll('button')]),...(more?[more]:[])],x=buttons.map(b=>box(b).left)
    const notes=rows.filter(row=>row.querySelector('.lottery-popup')).map(row=>[box(row.querySelector('.lottery-popup')),box(row.querySelector('.lottery-pill'))])
    return {pills:pills.length,more:more?Number(more.textContent.slice(1)):0,notes:notes.length,
      inBar:rects.every(p=>p.top>=bar.top-0.5&&p.bottom<=bar.bottom+0.5&&p.left>=bar.left-0.5&&p.right<=bar.right+0.5),
      clearOfButton:rects.every(p=>p.left>=box(toggle).right-0.5),apart:rects.every((a,i)=>rects.every((b,j)=>j<=i||a.right<=b.left+0.5||b.right<=a.left+0.5)),
      pressed:[toggle,...buttons].every(hits),inOrder:x.every((left,i)=>!i||left>x[i-1]),aboveList:rects.every(p=>p.bottom<=list.top+0.5),wordsWhole:words.scrollWidth<=words.clientWidth,
      notesOnOwnPill:notes.every(([n,p])=>n.left>=p.left-0.5&&n.right<=p.right+0.5&&n.top>=p.top-0.5&&n.bottom<=p.bottom+0.5)}})()`)
  const clean = { inBar: true, clearOfButton: true, apart: true, pressed: true, inOrder: true, aboveList: true, wordsWhole: true, notesOnOwnPill: true }
  const longEnd = Date.now() + (3 * 3600 + 58 * 60 + 52) * 1000
  const several = (count, endsAt, base) => Array.from({ length: count }, (_, i) => ({ ...lottery, kind: i % 2 ? 'red' : 'anchor', id: base + i, title: i % 2 ? '人气红包' : '天选时刻', requirement: undefined, endsAt }))
  const showLotteries = async (lotteries, popup = false) => {
    send('lottery:changed', { roomId: 456, lotteries, icon: true, popup })
    await ui.wait(`document.querySelectorAll('${column} .lottery-badges.placement-chat > .lottery-badge-row').length===${lotteries.length}`); await ui.frames()
  }
  const slotStyle = await ui.evaluate(`document.querySelector('${column}').getAttribute('style')`)
  const widthTo = async px => { await ui.evaluate(`(()=>{const s=document.querySelector('${column}');s.style.flex='0 0 ${px}px';s.style.width='${px}px';s.style.maxWidth='${px}px'})()`); await ui.frames() }
  for (const px of [340, 500]) {
    await widthTo(px)
    for (const [length, endsAt] of [['short', lottery.endsAt], ['long', longEnd]]) {
      for (let count = 1; count <= 4; count++) {
        await showLotteries(several(count, endsAt, 100))
        const { pills, more, notes, ...place } = await lotteryRow(), label = `${count} ${length} @${px}px`
        assert.deepEqual(place, clean, `${label}: the pills and 「+N」 stand in the row, clear of the button and of each other`)
        assert.equal(pills + more, count, `${label}: each lottery is a pill or counted in 「+N」`)
        assert.ok(pills >= 1, `${label}: one pill at least`)
        // One or two always fit, as before; at the default width so do four short countdowns.
        if (count <= 2 || (px === 500 && length === 'short')) assert.equal(more, 0, `${label}: nothing folds`)
      }
      if (process.env.KALEIDO_UI_SHOTS) await require('../support/shots.cjs')(ui, `lottery-row-4-${length}-${px}`)
    }
  }
  if (process.env.KALEIDO_UI_SHOTS) {
    await widthTo(340); await themeTo('light', 'pink')
    await require('../support/shots.cjs')(ui, 'lottery-row-4-long-340-pink')
    await themeTo('dark', 'purple')
  }
  // The 「新抽奖」 note lies on its own pill, over the countdown; the button and the other pills stay pressable.
  await widthTo(340)
  for (const [count, base] of [[2, 200], [4, 300]]) {
    await showLotteries(several(count, longEnd, base), true)
    await ui.wait(`document.querySelector('${column} .lottery-badges.placement-chat > .lottery-badge-row:not(.is-folded) .lottery-popup')`)
    const { pills, more, notes, ...place } = await lotteryRow()
    assert.deepEqual(place, clean, `${count} new lotteries: their notes cover nothing that can be pressed`)
    assert.equal(notes, pills, `${count} new lotteries: each pill in view shows its note`)
    if (process.env.KALEIDO_UI_SHOTS) await require('../support/shots.cjs')(ui, `lottery-row-new-${count}`)
  }
  // 「+N」 lists what it folds; each of those opens Bilibili or its details from there.
  {
    const { more } = await lotteryRow()
    assert.ok(more >= 1, 'four long countdowns in the narrowest column fold some')
    await ui.click(`${column} .lottery-more`); await ui.wait(`document.querySelector('${column} .lottery-more-list:popover-open .lottery-pill')`); await ui.frames()
    assert.deepEqual(await ui.evaluate(`(()=>{const list=document.querySelector('${column} .lottery-more-list'),pills=[...list.querySelectorAll('.lottery-pill')]
      const hits=e=>{const r=e.getBoundingClientRect(),at=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return !!at&&(at===e||e.contains(at))}
      const r=list.getBoundingClientRect();return [pills.length,pills.every(p=>[...p.querySelectorAll('button')].every(hits)),r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight]})()`), [more, true, true], 'the list shows the folded pills, whole and pressable')
    if (process.env.KALEIDO_UI_SHOTS) await require('../support/shots.cjs')(ui, 'lottery-more-list')
    await ui.evaluate(`document.querySelector('${column} .lottery-more-list').hidePopover()`)
  }
  // With the ranking open, lotteries coming and going move neither the ranking nor the list under it.
  await widthTo(500)
  await ui.click(`${column} .room-fold-toggle`); await ui.wait(`document.querySelector('${column} .session-rank .rank-row')`)
  send('lottery:changed', { roomId: 456, lotteries: [], icon: true, popup: false }); await ui.wait(`!document.querySelector('${column} .lottery-badge')`)
  await ui.settled(`${column} .room-folds`)
  const tops = () => ui.evaluate(`[...document.querySelectorAll('${column} :is(.session-rank,.event-list)')].map(e=>Math.round(e.getBoundingClientRect().top*10)/10)`)
  const before = await tops()
  await showLotteries(several(3, longEnd, 100)); assert.deepEqual(await tops(), before, 'lotteries arriving move nothing below the row')
  send('lottery:changed', { roomId: 456, lotteries: [], icon: true, popup: false }); await ui.wait(`!document.querySelector('${column} .lottery-badge')`); await ui.frames()
  assert.deepEqual(await tops(), before, 'lotteries ending move nothing below the row')
  await ui.click(`${column} .room-fold-toggle`); await ui.wait(`!document.querySelector('${column} .room-fold-panel')`); await ui.settled(`${column} .room-folds`)
  await ui.evaluate(`(()=>{const s=document.querySelector('${column}'),style=${JSON.stringify(slotStyle)};if(style===null)s.removeAttribute('style');else s.setAttribute('style',style)})()`); await ui.frames()

  await ui.click(`${column} .display-filter-trigger`); await ui.fill('#highlight-keywords', '关注词', 'HTMLTextAreaElement')
  await ui.button('.settings-modal', '保存'); await ui.wait('!document.querySelector(".settings-modal")')
  send('room:events', [{ roomId: 456, events: [said('hl', 9, '这句有关注词')] }])
  await ui.wait(`document.querySelector('${column} [data-event-id=hl].ev-highlight .text-mark')?.textContent==="关注词"`)
  // A highlight is seen on rows that paint over their own background too: an SC card, a danmaku in a bubble colour.
  // (The tint and bar lay under them; only the class said the row was highlighted.)
  send('room:events', [{ roomId: 456, events: [{ ...said('hl-bubble', 77, '气泡里的关注词'), bubble: { color: '#3355aa' } },
    { roomId: 456, id: 'hl-sc', ts: Date.now() - 120000, kind: 'superchat', uid: 77, uname: '观众77', text: 'SC 里的关注词', price: 30, seconds: 60, endsAt: Date.now() - 60000 }] }])
  await ui.wait(`document.querySelector('${column} .event-list [data-event-id=hl-sc].ev-highlight') && document.querySelector('${column} [data-event-id=hl-bubble].ev-highlight')`)
  const ring = id => ui.evaluate(`(()=>{const s=getComputedStyle(document.querySelector('${column} .event-list [data-event-id=${id}]'));return [s.outlineStyle,s.outlineWidth,s.outlineOffset]})()`)
  assert.deepEqual(await ring('hl-sc'), ['solid', '2px', '-2px'], 'a highlighted SC card is marked')
  assert.deepEqual(await ring('hl-bubble'), ['solid', '2px', '-2px'], 'a highlighted danmaku in a bubble is marked')
  assert.equal((await ring('hl'))[0], 'none', 'a plain highlighted row keeps its tint and bar alone')
  // Under the pointer a highlighted row and a guard card keep their tint, a step deeper. The plain rows' grey replaced it.
  send('room:events', [{ roomId: 456, events: [{ roomId: 456, ts: Date.now(), id: 'hover-guard', kind: 'guard', uid: 3, uname: '上舰的观众', guardLevel: 2, num: 1, unit: '月' }] }])
  await ui.wait(`document.querySelector('${column} [data-event-id=hover-guard]')`); await ui.settled(`${column} .event-list`)
  const hoverTint = async (id, tint) => {
    const row = `document.querySelector('${column} [data-event-id=${id}]')`
    win.webContents.sendInputEvent({ type: 'mouseMove', ...await centre(`${column} [data-event-id=${id}]`) })
    await ui.wait(`${row}.matches(':hover')`); await ui.wait(`${row}.getAnimations().length===0`)
    const probe = await ui.evaluate(`(()=>{const probe=document.createElement('i');probe.style.background=${JSON.stringify(tint)};document.body.append(probe);const c=getComputedStyle(probe).backgroundColor;probe.remove();return c})()`)
    return (await ui.evaluate(`getComputedStyle(${row}).backgroundColor`)) === probe
  }
  assert.equal(await hoverTint('hl', 'color-mix(in srgb, var(--gold) 15%, transparent)'), true, 'a highlighted row keeps its gold under the pointer')
  assert.equal(await hoverTint('hover-guard', 'color-mix(in srgb, var(--guard-2) 20%, transparent)'), true, 'a guard card keeps its colour under the pointer')
  // A guard card without Bilibili's picture shows the level's first character on the level's colour, dark: white was
  // 2.1–3:1 on those colours.
  assert.ok(await ui.evaluate(`(${inks})().ink(document.querySelector('${column} [data-event-id=hover-guard] .guard-glyph'))`) >= 4.5, 'the guard glyph reads')
  // Under the pointer a highlighted row's 房管 tag and 提督 name still read at 4.5:1: the 18% gold it had took them to
  // 4.24 and 4.22 in the dark theme.
  send('room:events', [{ roomId: 456, events: [{ ...said('hl-admin', 12, '房管说关注词'), isAdmin: true, guardLevel: 2 }] }])
  await ui.wait(`document.querySelector('${column} [data-event-id=hl-admin].ev-highlight .tag-admin')`); await ui.settled(`${column} .event-list`)
  win.webContents.sendInputEvent({ type: 'mouseMove', ...await centre(`${column} [data-event-id=hl-admin] .text`) })
  await ui.wait(`document.querySelector('${column} [data-event-id=hl-admin]').matches(':hover')`)
  await ui.wait(`document.querySelector('${column} [data-event-id=hl-admin]').getAnimations({subtree:true}).length===0`)
  const pointed = await ui.evaluate(`(()=>{const k=(${inks})(),row=document.querySelector('${column} [data-event-id=hl-admin]');return {tag:k.ink(row.querySelector('.tag-admin')),name:k.ink(row.querySelector('.uname'))}})()`)
  assert.ok(pointed.tag >= 4.5 && pointed.name >= 4.5, `a highlighted row under the pointer keeps its tag and name readable: ${JSON.stringify(pointed)}`)
  win.webContents.sendInputEvent({ type: 'mouseMove', x: 1, y: 1 })
  // The highlight's line stands out from what it lies on, in each scheme: on an SC card the line just outside the card,
  // against the list; on a danmaku in a bubble colour or the account's own, the line against the row's fill. (Plain gold
  // was 1.06–1.7:1 on SC cards, 1.8:1 on the light schemes' rows.)
  send('room:events', [{ roomId: 456, events: [...[100, 500, 2000].map(price => ({ roomId: 456, id: `hl-sc-${price}`, ts: Date.now() - 120000, kind: 'superchat', uid: 77, uname: '观众77', text: 'SC 里的关注词', price, seconds: 60, endsAt: Date.now() - 60000 })),
    said('hl-self', 123, '自己说的关注词')] }])
  await ui.wait(`document.querySelector('${column} .event-list [data-event-id=hl-sc-2000].ev-highlight') && document.querySelector('${column} [data-event-id=hl-self].self.ev-highlight')`)
  const highlightLines = () => ui.evaluate(`(()=>{const k=(${inks})(),row=id=>document.querySelector('${column} .event-list [data-event-id="'+id+'"]'),out={}
    for(const id of ['hl-sc','hl-sc-100','hl-sc-500','hl-sc-2000']){const r=row(id),ground=k.backdrop(r.parentElement),outside=/ 0px 0px 0px 2px$/.test(getComputedStyle(r).boxShadow)
      out[id]=outside?k.ratio(k.over(k.shadow(r),ground),ground):0}
    for(const id of ['hl-bubble','hl-self']){const r=row(id),ground=k.backdrop(r);out[id]=k.ratio(k.over(k.parse(getComputedStyle(r).outlineColor),ground),ground)}
    return out})()`)
  for (const [theme, palette] of [['dark'], ['light', 'pink'], ['light', 'purple']]) {
    await themeTo(theme, palette)
    const found = await highlightLines()
    assert.ok(Object.values(found).every(value => value >= 3), `${theme} ${palette ?? ''}: each highlight line stands out: ${JSON.stringify(found)}`)
  }
  // A free gift's combo count reads in the light schemes, at rest and under the pointer: the row's fade took it to 3.96:1.
  send('room:events', [{ roomId: 456, events: ['fc-1', 'fc-2'].map(id => gift(id, { uid: 123, uname: '测试账号', coinType: 'silver', totalCoin: 0, paidGold: 0, comboId: 'free-combo', giftName: '辣条' })) }])
  await ui.wait(`document.querySelector('${column} .ev-gift.free.is-combo .gift-count')`); await ui.settled(`${column} .event-list`)
  const freeCount = () => ui.evaluate(`(()=>{const k=(${inks})(),row=document.querySelector('${column} .ev-gift.free.is-combo'),count=row.querySelector('.gift-count'),fade=+getComputedStyle(row).opacity
    const under=k.backdrop(row.parentElement),seen=c=>c.map((v,i)=>v*fade+under[i]*(1-fade))
    return k.ratio(seen(k.over(k.parse(getComputedStyle(count).color),k.backdrop(count))),seen(k.backdrop(row)))})()`)
  for (const palette of ['pink', 'purple']) {
    await themeTo('light', palette)
    const rest = await freeCount()
    win.webContents.sendInputEvent({ type: 'mouseMove', ...await centre(`${column} .ev-gift.free.is-combo .gift-name`) })
    await ui.wait(`document.querySelector('${column} .ev-gift.free.is-combo').matches(':hover')`)
    await ui.wait(`document.querySelector('${column} .ev-gift.free.is-combo').getAnimations().length===0`)
    const pointed = await freeCount()
    win.webContents.sendInputEvent({ type: 'mouseMove', x: 1, y: 1 })
    assert.ok(rest >= 4.5 && pointed >= 4.5, `light ${palette}: a free gift's combo count reads: ${rest} at rest, ${pointed} under the pointer`)
  }
  await themeTo('dark', 'purple')
  const menuAt = async (id, clientX, clientY) => { await ui.frames(); await ui.evaluate(`document.querySelector('[data-event-id=${id}]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:${clientX},clientY:${clientY}}));void 0`); await ui.wait('document.querySelector(".message-menu:popover-open")') }
  const menu = id => menuAt(id, 300, 300)
  // The first focus used to run while the menu was hidden. From that first item, Up can reach the last
  // (a destructive action) immediately, so its own animation must not still be waiting to start.
  const corners = await ui.evaluate('[[20,20],[innerWidth-20,20],[20,innerHeight-20],[innerWidth-20,innerHeight-20]]')
  for (const [x, y] of corners) {
    await menuAt('hl', x, y)
    assert.deepEqual(await ui.evaluate(`(() => {
      const items = [...document.querySelectorAll('.message-menu button:not(:disabled)')]
      const first = document.activeElement === items[0]
      document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }))
      const last = items.at(-1)
      return [first, document.activeElement === last, last.textContent, getComputedStyle(last).animationName, getComputedStyle(last).opacity]
    })()`), [true, true, '屏蔽此人', 'none', '1'], 'ArrowUp reaches a visible final action as soon as the menu opens')
    await ui.settled('.message-menu')
    assert.ok(await ui.evaluate(`(() => {
      const menu = document.querySelector('.message-menu'), r = menu.getBoundingClientRect()
      return r.height > 100 && r.left >= 0 && r.top >= 0 && r.right <= innerWidth && menu.lastElementChild.getBoundingClientRect().bottom <= innerHeight
    })()`), `menu fits at (${x}, ${y})`)
    // Offscreen focus changes activeElement without painting :focus-visible. Force it together with :hover,
    // which used to remove the ring even when the button also had keyboard focus.
    if (x === 20 && y === 20) await withDebugger(win.webContents, ui, async () => {
      const debug = win.webContents.debugger
      const { root } = await debug.sendCommand('DOM.getDocument', { depth: 0 })
      const { nodeId } = await debug.sendCommand('DOM.querySelector', { nodeId: root.nodeId, selector: '.message-menu button:last-child' })
      await debug.sendCommand('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['hover', 'focus-visible'] })
      const outline = () => ui.evaluate('(() => { const s = getComputedStyle(document.activeElement); return [s.outlineStyle,s.outlineWidth,s.outlineOffset] })()')
      assert.deepEqual(await outline(), ['solid', '2px', '-2px'], 'keyboard focus survives hover')
      try {
        await debug.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] })
        assert.deepEqual(await outline(), ['solid', '2px', '-2px'], 'the keyboard ring survives a contrast theme')
      } finally { await debug.sendCommand('Emulation.setEmulatedMedia', { features: [] }) }
    })
    for (const type of ['keyDown', 'keyUp']) win.webContents.sendInputEvent({ type, keyCode: 'Escape' })
    await ui.wait('!document.querySelector(".message-menu")')
  }
  await menu('hl'); await ui.button('.message-menu', '屏蔽此人'); await ui.wait('!document.querySelector("[data-event-id=hl]")')
  await ui.evaluate('window.firstUndo=document.querySelector(".toast-action");void 0')
  const giftsHiddenNow = () => ui.evaluate('JSON.parse(localStorage.getItem("displayPreferences.v2")).giftHiddenRooms.includes(456)')
  const beforeTicker = await giftsHiddenNow()
  await ui.click(`${column} .gift-ticker-toggle`)
  send('room:events', [{ roomId: 456, events: [said('block2', 901, '第二位观众')] }]); await ui.wait('document.querySelector("[data-event-id=block2]")')
  await menu('block2'); await ui.button('.message-menu', '屏蔽此人'); await ui.wait('!document.querySelector("[data-event-id=block2]")')
  await ui.evaluate('window.firstUndo.click();void 0'); await ui.wait('document.querySelector("[data-event-id=hl]")')
  assert.equal(await giftsHiddenNow(), !beforeTicker)
  assert.equal(await ui.evaluate('JSON.parse(localStorage.getItem("displayPreferences.v2")).blockedUsers.some(u=>u.uid===901)'), true)

  await ui.click(`${column} .overlay-toggle`); await until(() => picture() && !picture().isDestroyed(), 'hidden overlay')
  const view = page(picture().webContents); await view.wait('document.querySelector(".overlay-bar")')
  const dragCorner = async (dx, dy) => {
    await view.frames()
    const bounds = picture().getBounds()
    const point = await view.evaluate('(()=>{window.gripDown=undefined;window.gripUp=false;const el=document.querySelector(".overlay-grip");el.addEventListener("pointerdown",e=>{window.gripDown={pointerId:e.pointerId,x:e.screenX,y:e.screenY}},{once:true});el.addEventListener("pointerup",()=>{window.gripUp=true},{once:true});return{x:innerWidth-8,y:innerHeight-8}})()')
    assert.equal(await view.evaluate('document.elementFromPoint(innerWidth-8,innerHeight-8)?.classList.contains("overlay-grip")'), true, 'the bottom-right corner is the resize hit area')
    const mouse = (type, p) => picture().webContents.sendInputEvent({ type, ...p, button: 'left', clickCount: 1 })
    for (const type of ['mouseMove', 'mouseDown']) mouse(type, point)
    await view.wait('window.gripDown!==undefined')
    const end = { x: point.x + dx, y: point.y + dy }
    // Offscreen mouse input reports zero screen coordinates; provide the delta after native hit testing.
    await view.evaluate(`document.querySelector('.overlay-grip').dispatchEvent(new PointerEvent('pointermove',{bubbles:true,pointerId:window.gripDown.pointerId,screenX:window.gripDown.x+${dx},screenY:window.gripDown.y+${dy},buttons:1}));void 0`)
    // Windows can round a DIP size by one pixel at fractional display scaling.
    await until(() => { const b = picture().getBounds(); return Math.abs(b.width - bounds.width - dx) <= 1 && Math.abs(b.height - bounds.height - dy) <= 1 }, 'corner drag changes the right and bottom edges')
    mouse('mouseUp', end)
    await view.wait('window.gripUp===true')
    const { x, y } = picture().getBounds()
    assert.deepEqual({ x, y }, { x: bounds.x, y: bounds.y }, 'corner drag preserves the top-left position')
  }
  await dragCorner(40, 30)
  await dragCorner(-40, -30)
  await view.evaluate('delete window.gripDown;delete window.gripUp;void 0')
  await view.click('[aria-label=消息区背景设为透明]')
  await view.wait('document.querySelector(".overlay").style.getPropertyValue("--ov-bg")==="0"')
  assert.equal((await view.capture({ x: 4, y: 150, width: 1, height: 1 })).toBitmap()[3], 0, 'zero background leaves real transparent pixels')
  await view.fill('[aria-label=背景不透明度]', '0.9')
  await view.wait('document.querySelector(".overlay-background output").textContent==="90%"')
  // 0.9 × 255 is 229.5: the compositor rounds it either way from one run to the next. The number is shown in the same
  // render as the new background; the frame with it can come a little later, so the pixel is read until it does.
  let alpha
  await until(async () => [229, 230].includes(alpha = (await view.capture({ x: 4, y: 150, width: 1, height: 1 })).toBitmap()[3]), 'slider alpha', 3000).catch(() => {})
  assert.ok([229, 230].includes(alpha), `slider changes the rendered alpha (read ${alpha})`)
  const slider = await view.evaluate('(()=>{const r=document.querySelector("[aria-label=背景不透明度]").getBoundingClientRect();return {x:Math.round(r.left+4),y:Math.round(r.top+r.height/2)}})()')
  for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) picture().webContents.sendInputEvent({ type, ...slider, button: 'left', clickCount: 1 })
  await view.wait('document.querySelector(".overlay-background output").textContent==="0%"')
  assert.equal(overlay.state().preferences.background, 0)
  overlay.forward([{ roomId: 456, events: [said('overlay', 1, '你好'), { roomId: 456, ts: Date.now(), id: 'sc-overlay', kind: 'superchat', uid: 2, uname: '观众', text: 'SC', price: 30 }] }])
  await view.wait('document.querySelectorAll(".overlay-line").length===2')
  overlay.forward([{ roomId: 456, events: [{ roomId: 456, kind: 'superchat-delete', id: 'delete', ts: Date.now(), ids: ['sc-overlay'] }] }])
  await view.wait('document.querySelectorAll(".overlay-line").length===1')
  // A dropped connection is shown (locked too), never in the way of a click, and goes once connected again.
  overlay.setLocked(true); await view.wait('!document.querySelector(".overlay-grip")')
  overlay.observe(456, undefined, 'reconnecting')
  await view.wait('document.querySelector(".overlay-conn")?.textContent==="重连中"')
  assert.equal(await view.evaluate('getComputedStyle(document.querySelector(".overlay-conn")).pointerEvents'), 'none')
  overlay.observe(456, undefined, 'connected')
  await view.wait('!document.querySelector(".overlay-conn")')
  overlay.setLocked(false); await view.wait('document.querySelector(".overlay-grip")')
  // The message list's highlight rules mark lines here too: a keyword, and the signed-in account's own name.
  overlay.setDisplay({ blockedUsers: [], blockedKeywords: [], highlightKeywords: ['上舰'], highlightUsers: [], highlightMentions: true })
  overlay.forward([{ roomId: 456, events: [said('mark-word', 3, '今天上舰了'), said('mark-name', 4, '测试账号 你好'), said('mark-none', 5, '路过')] }])
  await view.wait('document.querySelectorAll(".overlay-line").length===4')
  assert.deepEqual(await view.evaluate('[...document.querySelectorAll(".overlay-line.is-highlight .overlay-text")].map(el=>el.textContent)'), ['今天上舰了', '测试账号 你好'])
  // The account's name follows the login pushed by the main process (expired, another account), not only the first read.
  picture().webContents.send('auth:changed', { loggedIn: true, user: { uid: 124, uname: '另一个账号', face: '' } })
  overlay.forward([{ roomId: 456, events: [said('mark-new', 4, '另一个账号 你好'), said('mark-old', 5, '测试账号 再见')] }])
  await view.wait('document.querySelectorAll(".overlay-line").length===6')
  assert.deepEqual(await view.evaluate('[...document.querySelectorAll(".overlay-line.is-highlight .overlay-text")].map(el=>el.textContent)'), ['今天上舰了', '测试账号 你好', '另一个账号 你好'])
  picture().webContents.send('auth:changed', { loggedIn: true, user: { uid: 123, uname: '测试账号', face: '' } })
  overlay.setDisplay({ blockedUsers: [{ uid: 1, name: '' }, { uid: 3, name: '' }, { uid: 4, name: '' }, { uid: 5, name: '' }], blockedKeywords: [] }); await view.wait('!document.querySelector(".overlay-line")')
  overlay.setDisplay({ blockedUsers: [{ uid: 1, name: '' }], blockedKeywords: [] })
  const reducedMotion = await view.evaluate("matchMedia('(prefers-reduced-motion: reduce)').matches")
  for (const mode of ['list', 'scroll']) {
    overlay.update({ mode, showDanmaku: true, showSuperChat: true, showGift: true })
    const renderedMode = mode === 'scroll' && reducedMotion ? 'list' : mode
    await view.wait(`document.querySelector('.overlay.mode-${renderedMode}')`); await view.frames()
    const events = [said(`toggle-${mode}`, 99, '开关测试'),
      { roomId: 456, ts: Date.now(), id: `toggle-sc-${mode}`, kind: 'superchat', uid: 2, uname: '观众', text: 'SC', price: 30 },
      gift(`toggle-gift-${mode}`), { roomId: 456, ts: Date.now(), id: `toggle-guard-${mode}`, kind: 'guard', uid: 3, uname: '观众', guardLevel: 3, num: 1, unit: '月' }]
    overlay.forward([{ roomId: 456, events }]); await view.wait('document.querySelectorAll(".overlay-line").length===4')
    await view.click('[title=显示弹幕]'); await view.wait('!document.querySelector(".kind-danmaku") && document.querySelectorAll(".overlay-line").length===3')
    await view.click('[title=显示SC]'); await view.wait('!document.querySelector(".overlay-sc") && document.querySelectorAll(".overlay-line").length===2')
    await view.click('[title=显示礼物]'); await view.wait('!document.querySelector(".overlay-line,.overlay-empty")')
    overlay.forward([{ roomId: 456, events }])
    picture().webContents.send('overlay:events', events)
    await view.frames()
    assert.equal(await view.evaluate('document.querySelector(".overlay-line,.overlay-empty")===null'), true, 'disabled types clear immediately and ignore in-flight events without an empty hint')
  }
  const overlayContents = picture().webContents
  overlayContents.debugger.attach()
  try {
    const emulate = value => overlayContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value }] })
    await emulate('reduce')
    overlay.update({ mode: 'scroll', showDanmaku: true })
    overlay.forward([{ roomId: 456, events: [said('reduced', 2, '减少动态效果')] }])
    await view.wait('document.querySelector(".overlay-line")')
    await view.frames()
    assert.equal(await view.evaluate(`(() => {
      const line = document.querySelector('.overlay-line'), bounds = line.getBoundingClientRect()
      return bounds.right > 0 && bounds.left < innerWidth && Number(getComputedStyle(line).opacity) === 1
    })()`), true, 'reduced motion keeps the line readable')
    assert.equal(overlay.state().preferences.mode, 'scroll')
    await emulate('no-preference')
    await view.wait('document.querySelector(".overlay.mode-scroll")')
    overlay.forward([{ roomId: 456, events: [said('resumed', 2, '恢复飘屏')] }])
    await view.wait('[...document.querySelectorAll(".overlay-fly")].some(line => line.textContent.includes("恢复飘屏"))')
    const bounds = picture().getBounds()
    overlay.update({ mode: 'list', showDanmaku: true })
    await view.wait('document.querySelector(".overlay.mode-list")')
    overlay.resize(260, 225)
    const [width, height] = picture().getContentSize()
    await view.wait(`Math.abs(innerWidth - ${width}) < 2 && Math.abs(innerHeight - ${height}) < 2`)
    overlay.update({ mode: 'scroll', fontSize: 18 })
    await view.wait('document.querySelector(".overlay.mode-scroll")')
    overlay.forward([{ roomId: 456, events: [said('short-flight', 2, '短')] }])
    const short = await view.evaluate(`new Promise(resolve => {
      const wait = () => {
        const line = document.querySelector('.overlay-fly:not([data-measure])')
        if (!line) return requestAnimationFrame(wait)
        const width = line.getBoundingClientRect().width
        resolve({ width })
      }
      wait()
    })`)
    // Wait for the short line's tail and the inter-message gap to enter the visible area.
    await view.evaluate(`new Promise(resolve => setTimeout(resolve, ${Math.ceil((short.width + 32) / 90 * 1000)}))`)
    overlay.forward([{ roomId: 456, events: [
      said('long-flight', 2, '长句和短句按相同像素速度飞过，后来的长句不会追上短句'),
      { ...said('emote-flight', 2, '表情'), emoteUrl: image },
      ...Array.from({ length: 8 }, (_, i) => said(`lane-${i}`, 2, '轨道样本')),
    ] }])
    await view.wait('[...document.querySelectorAll(".overlay-fly")].some(line => line.textContent.includes("相同像素速度"))')
    const tracks = await view.evaluate(`(() => {
      const el = document.querySelector('.overlay-lines'), viewport = el.getBoundingClientRect()
      const lines = [...el.querySelectorAll('.overlay-fly')].map(line => {
        const r = line.getBoundingClientRect()
        return { text: line.textContent, left: r.left, right: r.right, top: r.top, bottom: r.bottom,
          speed: (line.offsetWidth + parseFloat(line.style.getPropertyValue('--ov-start'))) / parseFloat(line.style.animationDuration) }
      })
      return { lines, top: viewport.top, bottom: viewport.bottom }
    })()`)
    assert.equal(await view.evaluate('Boolean(document.querySelector(".overlay-fly img[alt=表情]"))'), true)
    assert.ok(tracks.lines.every(line => Math.abs(line.speed - 90) < 1 && line.top >= tracks.top && line.bottom <= tracks.bottom + 1))
    const first = tracks.lines.find(line => line.text.endsWith('短'))
    const second = tracks.lines.find(line => line.text.includes('相同像素速度'))
    assert.equal(first.top, second.top, 'long and short messages exercise the same lane')
    assert.ok(second.left > first.right, 'the long message starts behind the short tail')
    picture().setBounds(bounds)
  } finally { overlayContents.debugger.detach() }
  overlay.update({ mode: 'list', showDanmaku: true, showSuperChat: true, showGift: true })
  await view.wait('document.querySelector(".overlay-empty")')
  await view.click('.overlay-lock'); await ui.wait(`document.querySelector('${column} .overlay-toggle').getAttribute('aria-label')==='解锁置顶弹幕窗'`)
  await view.wait('!document.querySelector(".overlay-grip")')
  await ui.click(`${column} .overlay-toggle`); await until(() => !overlay.state().locked, 'column unlocks overlay')
  await ui.click(`${column} [aria-label=置顶弹幕窗选项]`)
  await ui.wait('document.querySelector(".pop-menu:popover-open [aria-label=关闭置顶弹幕窗]")')
  assert.equal(overlay.state().open, true)
  await ui.evaluate('document.querySelector(".pop-menu:popover-open").hidePopover();void 0')

  await ui.pointerClick('.tools-trigger'); await ui.wait('document.querySelector(".pop-menu:popover-open")')
  await ui.pointerClick('.tools-trigger'); await ui.wait('!document.querySelector(".pop-menu:popover-open")')
  await ui.pointerClick('.tools-trigger')
  await ui.evaluate("document.querySelector('.tools-trigger').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));document.querySelector('.pop-menu:popover-open').hidePopover();void 0")
  await ui.click('.tools-trigger'); await ui.wait('document.querySelector(".pop-menu:popover-open")')
  await ui.evaluate('document.querySelector(".pop-menu:popover-open").hidePopover();void 0')
  await ui.evaluate(`window.tipTarget=document.querySelector('${column} .player-toggle');window.tipText=tipTarget.getAttribute('title')||tipTarget.dataset.tipTitle;tipTarget.dispatchEvent(new PointerEvent('pointerover',{bubbles:true,pointerType:'mouse'}));void 0`)
  await ui.wait('document.querySelector("[role=tooltip]").textContent===window.tipText')
  await ui.evaluate('tipTarget.querySelector("svg").dispatchEvent(new PointerEvent("pointerover",{bubbles:true,pointerType:"mouse",relatedTarget:tipTarget}));void 0')
  await ui.frames(); assert.equal(await ui.evaluate('document.querySelector("[role=tooltip]").textContent'), await ui.evaluate('window.tipText'))
  await ui.evaluate('document.body.dispatchEvent(new PointerEvent("pointerover",{bubbles:true,pointerType:"mouse"}));void 0')

  // Native input checks the SC hit area; ordering and amount arithmetic remain in logic tests.
  send('room:events', [{ roomId: 456, events: [{ kind: 'superchat', roomId: 456, id: 'sc-edge', ts: Date.now(), uid: 100, uname: '观众', text: '边缘点击', price: 100, seconds: 600 }] }])
  const chip = `${column} [data-sc-id="sc-edge"]`
  await ui.wait(`document.querySelector('${chip}') && !document.querySelector('${chip}').getAnimations().some(a=>a.playState==='running' && a.animationName!=='sc-drain')`)
  for (const edge of ['left', 'top', 'right']) {
    const point = await ui.evaluate(`(()=>{const r=document.querySelector('${chip}').getBoundingClientRect();return{x:Math.round(${edge === 'left' ? 'r.left+2' : edge === 'right' ? 'r.right-2' : 'r.left+r.width/2'}),y:Math.round(${edge === 'top' ? 'r.top+2' : 'r.top+r.height/2'})}})()`)
    for (const selected of [true, false]) {
      for (const type of ['mouseDown', 'mouseUp']) win.webContents.sendInputEvent({ type, button: 'left', clickCount: 1, ...point })
      await ui.wait(`document.querySelector('${chip}').getAttribute('aria-expanded')==='${selected}'`)
      // The ring is drawn by a layer above the draining fill, still inside the button so the strip cannot clip it.
      await ui.wait(`getComputedStyle(document.querySelector('${chip}'),'::after').boxShadow.includes('4px inset')===${selected}`)
    }
  }
  const ended = (id, price, minutes) => ({ roomId: 456, id, ts: Date.now() - minutes * 60000, kind: 'superchat', uid: 500, uname: '观众', price, seconds: 60, endsAt: Date.now() - minutes * 60000 + 60000, text: id })
  send('room:events', [{ roomId: 456, events: [ended('sort-dear', 500, 30), ended('sort-recent', 30, 5)] }])
  // The history already holds the highlighted SCs above, so the sort row is there before these two arrive: wait for them.
  await ui.click(`${column} .sc-history-toggle`); await ui.wait(`document.querySelector('${column} .sc-sort') && document.querySelectorAll('${column} .sc-history-list [data-event-id^=sort-]').length===2`)
  // Its label and switch stand at the panel's right, a gap between them. (The row once lost its rule to a clean-up.)
  assert.deepEqual(await ui.evaluate(`(()=>{const row=document.querySelector('${column} .sc-sort-row'),s=getComputedStyle(row),a=row.firstElementChild.getBoundingClientRect(),b=row.lastElementChild.getBoundingClientRect();return [s.justifyContent,Math.round(b.left-a.right),Math.round(row.getBoundingClientRect().right-b.right)]})()`),
    ['flex-end', 6, 10], 'the SC history sort row is laid out')
  const order = `[...document.querySelectorAll('${column} .sc-history-list [data-event-id^=sort-]')].map(e=>e.dataset.eventId).join()`
  assert.equal(await ui.evaluate(order), 'sort-dear,sort-recent')
  await ui.click(`${column} .sc-sort button:nth-of-type(2)`); await ui.wait(`${order}==='sort-recent,sort-dear'`)
  await ui.wait('JSON.parse(localStorage.getItem("displayPreferences.v2")).scHistorySort==="time"')
  await ui.click(`${column} .sc-history-toggle`)

  const favorites = Array.from({ length: 30 }, (_, i) => ({ roomId: 98000 + i, name: '收藏' + i }))
  const withOpened = [{roomId: 456, name: '正在看的直播间', dynamics: false}, ...favorites]
  const storedFavorites = () => ui.evaluate('JSON.parse(localStorage.getItem("favoriteRooms.v1"))')
  await ui.evaluate(`localStorage.setItem('favoriteRooms.v1',${JSON.stringify(JSON.stringify(withOpened))});void 0`)
  await ui.click('.follow-trigger'); await ui.wait('document.querySelectorAll(".following-card").length===31')
  // What is typed in the search box is in the text colour, not the placeholder's grey it took from the box's icon.
  assert.deepEqual(await ui.evaluate('(()=>{const input=document.querySelector(".community-search input");return [getComputedStyle(input).color===getComputedStyle(document.body).color,getComputedStyle(input).color!==getComputedStyle(input,"::placeholder").color]})()'),
    [true, true], 'typed words in the search box are not the placeholder\'s grey')
  const removeOpened = '[aria-label="移除收藏 正在看的直播间"]'
  await ui.settled('.community-panel')
  await ui.pointerClick(removeOpened)
  await ui.wait('document.querySelector(".favorite-removal")?.textContent.includes("确认移除") && document.activeElement.textContent==="取消"')
  assert.equal(await ui.evaluate('!!document.querySelector(".favorite-removal :is(svg,.following-card)")'), false, 'no check or close target in the question')
  assert.deepEqual(await storedFavorites(), withOpened, 'asking changes neither the favourite nor its reminder')
  if (process.env.KALEIDO_UI_SHOTS) await require('../support/shots.cjs')(ui, 'directory-remove')
  await ui.evaluate('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}));void 0')
  await ui.wait('!document.querySelector(".favorite-removal") && document.querySelector(".following-card.is-opened")')
  await ui.click(removeOpened)
  await ui.button('.favorite-removal', '取消')
  // An offscreen window changes activeElement without delivering focusout unless focus is emulated.
  const emulation = win.webContents.debugger
  emulation.attach()
  try {
    await emulation.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true })
    await ui.pointerClick(removeOpened)
    await ui.wait('document.activeElement.closest(".favorite-removal")')
    await ui.pointerClick('.community-search input')
    await ui.wait('!document.querySelector(".favorite-removal")')
    await ui.click('[aria-label="移除收藏 收藏0"]')
    await ui.fill('.community-search input', '正在看')
    await ui.fill('.community-search input', '')
    await ui.wait('!document.querySelector(".favorite-removal")')
    assert.deepEqual(await storedFavorites(), withOpened)
    await ui.pointerClick(removeOpened)
    // A press in the first half second after the question comes up does not answer it (ConfirmActions.tsx).
    await ui.pointerClick('.favorite-removal .danger')
    await ui.frames()
    assert.equal(await ui.evaluate('!!document.querySelector(".favorite-removal")'), true, 'a press right after the question appears does not confirm')
    await new Promise(resolve => setTimeout(resolve, 550))
    await ui.pointerClick('.favorite-removal .danger')
  } finally { emulation.detach() }
  await ui.wait('document.querySelectorAll(".following-card").length===30 && !document.querySelector(".favorite-removal")')
  assert.deepEqual(await storedFavorites(), favorites)
  assert.ok(await ui.evaluate(`!!document.querySelector('${column}')`), 'removing a favourite leaves the open room alone')
  if (process.env.KALEIDO_UI_SHOTS) await require('../support/shots.cjs')(ui, 'directory')
  // The directory scrolls the whole drawer. Its 收藏 / B 站关注 row replaces the heading at the top and brings a close
  // button with it; pressing the page you are on goes back to the top, like the footer's button.
  const drawer = 'document.querySelector(".community-panel.scrolls-heading")', scrollDown = () => ui.evaluate(`${drawer}.scrollTop=400;void 0`)
  const pinnedRow = () => ui.evaluate(`(()=>{const panel=${drawer}.getBoundingClientRect(),row=document.querySelector('.directory-modes').getBoundingClientRect();
    return [Math.round(row.top-panel.top),document.querySelector('.community-heading').getBoundingClientRect().bottom<=panel.top+1]})()`)
  await scrollDown()
  await ui.wait('document.querySelector(".directory-footer button")?.disabled===false')
  await ui.wait('document.querySelector(".directory-modes.is-pinned .directory-close")')
  assert.deepEqual(await pinnedRow(), [0, true], 'the mode row sits where the heading was')
  await ui.click('.directory-footer button'); await ui.wait(`${drawer}.scrollTop===0`)
  await ui.wait('!document.querySelector(".directory-modes.is-pinned") && !document.querySelector(".directory-close")')
  await scrollDown(); await ui.wait('document.querySelector(".directory-modes.is-pinned")')
  await ui.click('.directory-modes [aria-pressed=true]'); await ui.wait(`${drawer}.scrollTop===0`)
  assert.equal(await ui.evaluate('document.querySelector(".directory-modes [aria-pressed=true]").textContent.includes("我的收藏")'), true, 'pressing the current page does not leave it')
  // Switching pages while pinned keeps the row pinned and starts the other list from its first card.
  ipcMain.handle('community:following', async () => ({ ok: true, data: { fetchedAt: Date.now(), notLiveCount: 22,
    rooms: Array.from({ length: 30 }, (_, i) => ({ roomId: 97000 + i, name: '关注' + i, title: '标题', liveStatus: i === 1 ? 0 : i === 2 ? 2 : 1, area: '分区' })) } }))
  try {
    await scrollDown()
    await ui.wait(`${drawer}.scrollTop===400 && document.querySelector(".directory-modes.is-pinned")`)
    await ui.click('[aria-label="移除收藏 收藏5"]')
    await ui.wait('document.querySelector(".favorite-removal")')
    await ui.click('.directory-modes [aria-pressed=false]'); await ui.wait('document.querySelector(".following-name")?.textContent==="关注0"')
    assert.equal(await ui.evaluate('!!document.querySelector(".favorite-removal")'), false)
    assert.deepEqual(await pinnedRow(), [0, true], 'the row stays pinned across the switch')
    assert.deepEqual(await ui.evaluate('[...document.querySelectorAll(".following-name")].map(e=>e.textContent).filter((_,i)=>i<2||i>27)'), ['关注0', '关注3', '关注2', '关注1'],
      '直播中 first in the order given, then 轮播中, then 未开播')
    await ui.click('[aria-label="收藏 关注0"]')
    await ui.click('[aria-label="取消收藏 关注0"]')
    assert.equal((await storedFavorites()).at(-1).roomId, 97000, 'the star also asks before removing')
    await ui.button('.favorite-removal', '取消')
    await ui.click('[aria-label="取消收藏 关注0"]')
    await ui.button('.favorite-removal', '确认移除')
    await ui.wait('document.querySelector(".favorite-star")?.getAttribute("aria-pressed")==="false"')
    assert.deepEqual(await storedFavorites(), favorites)
    // 显示未开播 reads the pages of every followed room: the first repeats the live list, so it reads on until 18 new rooms are in.
    const pages = []
    ipcMain.handle('community:following-page', async (_event, page) => { pages.push(page); return { ok: true, data: { page, hasMore: page < 4,
      rooms: Array.from({ length: page === 4 ? 3 : 9 }, (_, i) => page === 1 ? { roomId: 97000 + i, uid: 1, name: '关注' + i, title: '', liveStatus: 1 }
        : { roomId: 96000 + page * 10 + i, uid: 1, name: `没播${page}-${i}`, title: '', liveStatus: 0 }) } } })
    try {
      const names = '[...document.querySelectorAll(".following-name")].map(e=>e.textContent)', press = selector => ui.evaluate(`document.querySelector('${selector}').click();void 0`)
      assert.match(await ui.evaluate('document.querySelector(".directory-caption small").textContent'), /28 个直播中，22 个未开播/)
      const shows = 'document.querySelector(".directory-offline input").checked'
      assert.deepEqual(await ui.evaluate(`[${shows},document.querySelector(".directory-offline").textContent]`), [false, '显示未开播'], 'off until asked for')
      if (process.env.KALEIDO_UI_SHOTS) { await ui.evaluate('document.querySelector(".directory-offline").scrollIntoView({block:"center"});void 0'); await require('../support/shots.cjs')(ui, 'following-offline-off') }
      await press('.directory-offline input'); await ui.wait('document.querySelectorAll(".following-card").length===48')
      assert.deepEqual(pages, [1, 2, 3])
      assert.deepEqual((await ui.evaluate(names)).slice(28, 32), ['关注2', '关注1', '没播2-0', '没播2-1'], 'the rooms that are not live follow the live list')
      assert.deepEqual(await ui.evaluate(`[${shows},document.querySelector(".directory-offline").textContent]`), [true, '显示未开播'], 'the same label, switched on')
      if (process.env.KALEIDO_UI_SHOTS) await require('../support/shots.cjs')(ui, 'following-offline-on')
      await press('.directory-more'); await ui.wait('document.querySelectorAll(".following-card").length===51 && !document.querySelector(".directory-more")')
      assert.deepEqual(pages, [1, 2, 3, 4])
      await press('.directory-offline input'); await ui.wait(`document.querySelectorAll(".following-card").length===30 && !document.querySelector(".directory-more") && !${shows}`)
    } finally { ipcMain.removeHandler('community:following-page') }
    assert.equal(await ui.evaluate(`(()=>{const row=document.querySelector('.directory-modes').getBoundingClientRect(),search=document.querySelector('.community-search').getBoundingClientRect();return Math.round(search.top-row.bottom)})()`), 6,
      'the other list starts right under the pinned row')
    await scrollDown(); await ui.wait('document.querySelector(".directory-modes.is-pinned .directory-close")')
    await ui.click('.directory-close'); await ui.wait('!document.querySelector(".community-backdrop:not([hidden])")')
  } finally { ipcMain.removeHandler('community:following') }
  await ui.click('.follow-trigger'); await ui.wait('document.querySelectorAll(".following-card").length===30')
  await ui.click('.following-card'); await ui.wait('document.querySelector(".following-card.is-opened")')
  await ui.click('.following-card.is-opened'); await ui.wait('!document.querySelector(".room-slot[data-room-id=\\"98000\\"]")')
  // Opening a room does not hold the list back: the next card is pressed while the first is still opening, each card
  // shows its own progress, and the columns come in the order they were pressed although the rooms answer the other way round.
  const gates = new Map(), card = name => `[...document.querySelectorAll(".following-card")].find(card=>card.querySelector(".following-name").textContent==="${name}")`
  const pressCard = name => ui.evaluate(`${card(name)}.click();void 0`)
  const row = () => ui.evaluate('[...document.querySelectorAll(".room-slot,.room-placeholder")].map(e=>e.dataset.roomId??e.getAttribute("aria-label"))')
  const savedRooms = () => ui.evaluate('localStorage.getItem("openRooms")')
  data.joinGate = id => new Promise((resolve, reject) => gates.set(id, { resolve, reject }))
  const shown = await row(), kept = JSON.parse(await savedRooms()), saved = (...ids) => JSON.stringify([...kept, ...ids])
  try {
    await pressCard('收藏1'); await ui.wait(`${card('收藏1')}.textContent.includes("打开中")`)
    assert.equal(await ui.evaluate('[...document.querySelectorAll(".following-card,.directory-modes button,.favorite-tools button")].some(button=>button.disabled)'), false,
      'nothing in the list waits for the room that is opening')
    await pressCard('收藏2'); await ui.wait(`${card('收藏2')}.textContent.includes("打开中")`)
    await pressCard('收藏1')
    await until(() => gates.has(98001) && gates.has(98002), 'both rooms are being opened at once')
    assert.deepEqual(data.joins.slice(-2), [98001, 98002], 'a second press on a room that is still opening asks for nothing')
    assert.deepEqual(await row(), [...shown, '正在打开98001', '正在打开98002'])
    if (process.env.KALEIDO_UI_SHOTS) await require('../support/shots.cjs')(ui, 'directory-opening-two')
    gates.get(98002).resolve(); await ui.wait(`${card('收藏2')}.classList.contains("is-opened")`)
    assert.deepEqual(await row(), [...shown, '正在打开98001', '98002'], 'the room that answered first does not move ahead of the one pressed first')
    assert.equal(await ui.evaluate(`${card('收藏1')}.textContent.includes("打开中")`), true)
    gates.get(98001).resolve(); await ui.wait(`${card('收藏1')}.classList.contains("is-opened")`)
    assert.deepEqual(await row(), [...shown, '98001', '98002'])
    assert.equal(await savedRooms(), saved(98001, 98002))
    // A room that cannot be opened says so by name and gives its place in the row back.
    await pressCard('收藏3'); await until(() => gates.has(98003), 'the third room is asked for')
    assert.equal(await savedRooms(), saved(98001, 98002, 98003), 'its place is kept from the press on')
    gates.get(98003).reject(Error('房间不存在'))
    // In a toast, in sight wherever the card is: it used to be said under the last card of the list.
    await ui.wait('[...document.querySelectorAll(".toast-error")].some(t => t.textContent.includes("收藏3 打开失败：房间不存在"))')
    assert.equal(await ui.evaluate('!!document.querySelector(".community-panel .community-error")'), false)
    await ui.wait('!document.querySelector(".room-placeholder")')
    assert.equal(await savedRooms(), saved(98001, 98002))
    assert.equal(await ui.evaluate(`${card('收藏3')}.textContent.includes("打开中")`), false)
  } finally { data.joinGate = undefined }
  await pressCard('收藏1'); await pressCard('收藏2')
  await ui.wait(`document.querySelectorAll(".room-slot").length===${shown.length}`)
  // A room asked for again before it has answered (pressed in the list, then typed in the top bar) is opened once.
  const drawerClosed = '!document.querySelector(".community-backdrop:not([hidden])")', joinBusy = 'document.querySelector(".join-form [type=submit]").getAttribute("aria-busy")==="true"'
  data.joinGate = id => new Promise((resolve, reject) => gates.set(id, { resolve, reject }))
  try {
    await pressCard('收藏4'); await until(() => gates.has(98004), 'the fourth room is asked for')
    await ui.click('.community-heading .icon-btn'); await ui.wait(drawerClosed)
    const asked = data.joins.length
    await ui.fill('[aria-label=直播间号或链接]', 'https://live.bilibili.com/98004'); await ui.evaluate('document.querySelector(".join-form").requestSubmit();void 0')
    await ui.wait(joinBusy)
    assert.equal(await ui.evaluate('document.querySelector(".join-form input").value'), '', 'the box is free for the next room at once')
    assert.equal(data.joins.length, asked, 'the room that is already opening is not asked for again')
    assert.deepEqual(await row(), [...shown, '正在打开98004'], 'and gets no second placeholder')
    gates.get(98004).resolve(); await ui.wait(`!(${joinBusy})`)
    assert.deepEqual(await row(), [...shown, '98004'])
    assert.equal(data.joins.length, asked)
    // A room that failed to open with a layout keeps its place; pressing its card tries again there, not in a second column.
    await ui.evaluate(`(() => {
      const layouts = JSON.parse(localStorage.getItem('layouts.v1'))
      layouts.push({ ...layouts[0], id: 'with-failure', name: '有一间打不开', widths: {}, players: [],
        rooms: [...${JSON.stringify(shown)}.map(id => ({ roomId: Number(id), label: id })), { roomId: 98005, label: '收藏5' }, { roomId: 98004, label: '收藏4' }] })
      localStorage.setItem('layouts.v1', JSON.stringify(layouts))
      window.dispatchEvent(new StorageEvent('storage', { key: 'layouts.v1' }))
    })()`)
    data.joinGate = () => Promise.reject(Error('房间不存在'))
    await switchLayout(await ui.evaluate('JSON.parse(localStorage.getItem("layouts.v1")).length'))
    await ui.wait('document.querySelector(".room-placeholder.is-error")')
    assert.deepEqual(await row(), [...shown, '打开失败：收藏5', '98004'])
    data.joinGate = id => new Promise((resolve, reject) => gates.set(id, { resolve, reject })); gates.clear()
    await ui.click('.follow-trigger'); await ui.wait('document.querySelectorAll(".following-card").length===30')
    await pressCard('收藏5'); await until(() => gates.has(98005), 'the failed room is asked for again')
    assert.deepEqual(await row(), [...shown, '正在打开收藏5', '98004'], 'in the place it already has')
    gates.get(98005).resolve(); await ui.wait(`${card('收藏5')}.classList.contains("is-opened")`)
    assert.deepEqual(await row(), [...shown, '98005', '98004'])
  } finally { data.joinGate = undefined }
  await pressCard('收藏4'); await pressCard('收藏5')
  await ui.wait(`document.querySelectorAll(".room-slot").length===${shown.length}`)
  await ui.click('.community-heading .icon-btn'); await ui.wait(drawerClosed)
  // 加载更早记录 turns into 正在加载… where it stands, and the loading shimmer starts below it. (Since the row moved into
  // the list the shimmer covered it from the list's top, and the row seemed to vanish when pressed.)
  {
    const readBefore = data.historyRead, older = '.room-slot[data-room-id="4599"]'
    let releaseHistory
    room.historyBefore = 200
    data.historyRead = () => new Promise(resolve => { releaseHistory = resolve })
    try {
      await join(4599)
      await ui.button(`${older} .history-more`, '加载更早记录')
      await ui.wait(`document.querySelector('${older} .history-skeleton')`)
      assert.deepEqual(await ui.evaluate(`(()=>{const more=document.querySelector('${older} .history-more');return [more.textContent,document.querySelector('${older} .history-skeleton').getBoundingClientRect().top>=more.getBoundingClientRect().bottom-0.5]})()`),
        ['正在加载…', true], 'the shimmer starts under the row that says it is loading')
      releaseHistory({ events: [], before: 1, hasMore: false })
      await ui.wait(`!document.querySelector('${older} .history-skeleton')`)
      await ui.click(`${older} [aria-label=关闭直播间]`); await ui.wait(`!document.querySelector('${older}')`)
    } finally { room.historyBefore = 1; data.historyRead = readBefore }
  }
  // Undo during the exit animation. An older close (4599) must not get the shortcut.
  const beforeClose = data.joins.length
  await ui.evaluate(`document.querySelector('${column} [aria-label=关闭直播间]').click()
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyT', ctrlKey: window.api.platform !== 'darwin', metaKey: window.api.platform === 'darwin', shiftKey: true, bubbles: true, cancelable: true }))`)
  await until(() => !overlay.state().open, 'closing its room closes the overlay')
  await until(() => data.joins.length > beforeClose, 'reopening the most recent close')
  assert.deepEqual(data.joins.slice(beforeClose), [456], 'a fast undo waits for the correct room')
  await ui.wait(`document.querySelector('${column}:not(.is-leaving) .event-list')`)
  assert.equal(overlay.state().open, false, 'reopen does not restart the overlay')
  await ui.click(`${column} [aria-label=关闭直播间]`); await ui.wait(`!document.querySelector('${column}')`)
  // Named entry points survive narrowing the bar. Keep the retry and the
  // unconfirmed login state beside them, even with all the labels shown.
  const bounds = win.getBounds()
  try {
    win.setSize(900, bounds.height)
    await ui.wait('innerWidth<=980 && innerWidth>760')
    await ui.settled('.topbar')
    assert.deepEqual(await ui.evaluate(`['.follow-trigger','.playback-label','.wall-trigger','.tools-trigger','.settings-trigger'].map(selector=>{
      const label=document.querySelector('.topbar '+selector), button=label.closest('button'), r=button.getBoundingClientRect()
      return [label.innerText.trim(),Math.round(r.height),button.scrollWidth<=button.clientWidth+1]
    })`), ['直播列表','播放','监控室','工具','设置'].map(s=>[s,36,true]), 'menu names remain visible and fit')
    send('auth:changed', { loggedIn: false, unconfirmed: true }); await ui.wait('document.querySelector(".account-retry")')
    await ui.settled('.topbar')
    assert.deepEqual(await ui.evaluate('(()=>{const hint=document.querySelector(".account-hint"),bar=document.querySelector(".topbar");return [hint?.textContent,hint?.getClientRects().length>0,bar.scrollWidth<=bar.clientWidth]})()'),
      ['登录状态未确认', true, true], 'the unconfirmed login is named beside 重试, and the bar still fits')
  } finally {
    send('auth:changed', { loggedIn: true, user: { uid: 123, uname: '测试账号', face: '' } })
    win.setBounds(bounds)
  }
  await ui.wait('document.querySelector(".account-chip") && innerWidth>1000')
}

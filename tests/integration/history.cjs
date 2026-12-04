const assert = require('node:assert/strict')
const { until } = require('../support/ui.cjs')
exports.run = async ({ ui, data, room, send, join, reload, win, image }) => {
  room.historyBefore = 200; await join()
  await require('../room-timeline-integration.cjs')({ ui, data, send, setHistoryRead: read => { data.historyRead = read } })
  await reload()
  await require('../native-history-scroll-integration.cjs')({ ui, data, send, win })
  await reload()
  await require('../history-scroll-integration.cjs')({ ui, data, send, win, image })
  room.historyBefore = 1
  await reload()
  await require('../timeline-visibility-integration.cjs')({ ui, data, send, win })
  data.archivedRooms = [456, 457].map(roomId => ({ roomId, name: '房间' + roomId, count: 100, contentBytes: 100, lastTs: 0 }))
  await ui.click('.tools-trigger'); await ui.click('.pop-menu:popover-open [aria-label=打开本地记录工具]')
  await ui.fill('[aria-label=搜索内容]', '搜索内容'); await ui.evaluate('document.querySelector(".history-search").requestSubmit()')
  await ui.wait('document.querySelector(".history-hit")')
  await ui.fill('[aria-label=选择直播间]', '457', 'HTMLSelectElement'); await ui.fill('[aria-label=消息类型]', 'superchat', 'HTMLSelectElement')
  assert.equal(await ui.evaluate('!!document.querySelector(".history-hit,.history-tools .community-more")'), false)
  await ui.evaluate('document.querySelector(".history-search").requestSubmit()'); await ui.wait('document.querySelector(".history-hit")')
  assert.deepEqual(data.historySearches[1], { text: '搜索内容', roomId: 457, kinds: ['superchat'] })
  await ui.click('.history-tools .community-more'); await ui.wait('document.querySelectorAll(".history-hit").length===2')
  assert.deepEqual(data.historySearches[2], { text: '搜索内容', roomId: 457, kinds: ['superchat'], before: 98 })
  const contexts = new Map()
  data.historyContext = (roomId, seq) => new Promise(resolve => contexts.set(seq, label => resolve({
    hitId: label, events: [{ id: label, roomId, kind: 'danmaku', uid: 6, uname: '观众', text: label, ts: 1 }],
  })))
  await ui.click('.history-hits li:first-child .history-hit')
  await ui.wait('document.querySelector(".history-hit[aria-expanded=true] + [role=status]")')
  await ui.click('.history-hits li:nth-child(2) .history-hit')
  await until(() => contexts.size === 2, 'two contexts in flight')
  contexts.get(97)('第二项上下文')
  await ui.wait('document.querySelector(".history-context .is-hit")?.textContent.includes("第二项上下文")')
  contexts.get(98)('第一项迟到结果')
  await ui.frames()
  assert.equal(await ui.evaluate('document.querySelectorAll(".history-hit[aria-expanded=true]").length'), 1)
  assert.equal(await ui.evaluate('document.querySelector(".history-context").textContent.includes("第二项上下文")'), true)
  contexts.clear()
  await ui.click('.history-hits li:first-child .history-hit')
  await until(() => contexts.has(98), 'context in flight before collapse')
  await ui.click('.history-hits li:first-child .history-hit')
  contexts.get(98)('已收起的结果')
  await ui.frames()
  assert.equal(await ui.evaluate('document.querySelector(".history-context")'), null)

  let releaseSearch
  data.searchGate = new Promise(resolve => { releaseSearch = resolve })
  try {
    await ui.click('.history-tools .community-more'); await until(() => data.historySearches.length === 4, 'old page held in flight')
    await ui.fill('[aria-label=选择直播间]', '456', 'HTMLSelectElement'); data.searchGate = undefined
    await ui.evaluate('document.querySelector(".history-search").requestSubmit()')
    await ui.wait('document.querySelectorAll(".history-hit").length===1 && document.querySelector(".history-hit").textContent.includes("房间456")')
  } finally { releaseSearch() }
  await ui.frames(); assert.equal(await ui.evaluate('document.querySelectorAll(".history-hit").length'), 1)

  // A hit shown in its column: the list becomes the records around it, with the hit in the middle; paging further up
  // continues from there, and 回到最新 returns to the live list.
  const shown = []
  const saved = n => ({ id: 'saved-' + n, roomId: 456, kind: 'danmaku', uid: 6, uname: '当时的观众', text: '当时的弹幕 ' + n, ts: n })
  data.historyContext = (roomId, seq, around) => {
    shown.push([roomId, seq, around])
    return { hitId: 'saved-' + seq, before: seq - 50, events: Array.from({ length: 101 }, (_, i) => saved(seq - 50 + i)) }
  }
  const pages = []
  data.historyRead = (roomId, query) => { pages.push(query); return { events: Array.from({ length: 20 }, (_, i) => saved(query.before - 20 + i)), before: query.before - 20, hasMore: true } }
  await ui.click('.history-hits li:first-child .history-hit')
  await ui.wait('document.querySelector(".history-show")')
  const hitSeq = shown[0][1]
  assert.equal(JSON.stringify(shown), JSON.stringify([[456, hitSeq, null]]))
  const liveRows = await ui.evaluate('document.querySelectorAll(".event-list [data-event-id]").length')
  await ui.click('.history-show')
  const hitRow = `document.querySelector('.event-list [data-event-id="saved-${hitSeq}"]')`
  await ui.wait(hitRow); await ui.frames()
  assert.deepEqual(shown[1], [456, hitSeq, 50])
  assert.equal(await ui.evaluate('document.querySelectorAll(".event-list [data-event-id^=saved-]").length'), 101)
  assert.equal(await ui.evaluate('document.querySelectorAll(".event-list [data-event-id]").length'), 101, 'only the records around the hit are in the list')
  const placed = await ui.evaluate(`(()=>{const l=document.querySelector(".event-list").getBoundingClientRect(),r=${hitRow}.getBoundingClientRect();return {middle:(r.top+r.bottom)/2-(l.top+l.bottom)/2,height:l.height}})()`)
  assert.ok(Math.abs(placed.middle) < Math.max(24, placed.height * 0.15), `the hit is in the middle of the list (${JSON.stringify(placed)})`)
  // New messages do not move it, and are counted on the button.
  send('room:events', [{ roomId: 456, events: [{ id: 'while-shown', roomId: 456, kind: 'danmaku', uid: 9, uname: '现在的观众', text: '现在的弹幕', ts: Date.now() }] }])
  await ui.wait('[...document.querySelectorAll(".room-column button")].some(b=>b.textContent.includes("1 条新消息"))')
  assert.equal(await ui.evaluate('!!document.querySelector(\'.event-list [data-event-id="while-shown"]\')'), false)
  // Scrolling to the top pages on from the oldest record shown.
  await ui.evaluate('(()=>{const l=document.querySelector(".event-list");l.dispatchEvent(new WheelEvent("wheel",{deltaY:-120,bubbles:true,cancelable:true}));l.scrollTop=0})()')
  await until(() => pages.length >= 1, 'a page before the shown records')
  assert.equal(pages[0].before, hitSeq - 50)
  await ui.wait(`document.querySelector('.event-list [data-event-id="saved-${hitSeq - 70}"]')`)
  await ui.evaluate('[...document.querySelectorAll(".room-column button")].find(b=>b.textContent.includes("条新消息")).click()')
  await ui.wait(`!${hitRow} && document.querySelector('.event-list [data-event-id="while-shown"]')`)
  assert.equal(await ui.evaluate('document.querySelectorAll(".event-list [data-event-id^=saved-]").length'), 0, 'the live list is back, without the shown records')
  assert.ok(await ui.evaluate('document.querySelectorAll(".event-list [data-event-id]").length') >= liveRows)
  await ui.evaluate('document.activeElement?.blur();window.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}));void 0')
  await ui.wait('!document.querySelector(".floating-panel")')
  data.archivedRooms = [456, 457, 458, 459, 460, 461].map(roomId => ({ roomId, name: '房间' + roomId, count: 1, contentBytes: 20, lastTs: 0 }))
  await ui.click('[aria-label=打开设置]')
  await ui.click('[data-settings-tab=storage]')
  await ui.fill('.archive-search', '461')
  await ui.wait('document.querySelectorAll(".archive-room").length === 1')
  data.archivedRooms.pop()
  await ui.click('[aria-label="清理房间 461 的历史"]')
  await ui.click('[aria-label="清理房间 461 的历史"]')
  await ui.wait('document.querySelector(".archive-empty")?.textContent === "没有匹配的直播间"')
  await ui.fill('.archive-search', '')
  await ui.wait('document.querySelectorAll(".archive-room").length === 5')
}

const assert = require('node:assert/strict')
const { until } = require('../support/ui.cjs')
exports.run = async ({ ui, data, room, send, join, reload }) => {
  room.historyBefore = 200; await join()
  await require('../room-timeline-integration.cjs')({ ui, send, setHistoryRead: read => { data.historyRead = read } })
  room.historyBefore = 1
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
  let releaseSearch
  data.searchGate = new Promise(resolve => { releaseSearch = resolve })
  try {
    await ui.click('.history-tools .community-more'); await until(() => data.historySearches.length === 4, 'old page held in flight')
    await ui.fill('[aria-label=选择直播间]', '456', 'HTMLSelectElement'); data.searchGate = undefined
    await ui.evaluate('document.querySelector(".history-search").requestSubmit()')
    await ui.wait('document.querySelectorAll(".history-hit").length===1 && document.querySelector(".history-hit").textContent.includes("房间456")')
  } finally { releaseSearch() }
  await ui.frames(); assert.equal(await ui.evaluate('document.querySelectorAll(".history-hit").length'), 1)
  await ui.evaluate('document.activeElement?.blur();window.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}));void 0')
  await ui.wait('!document.querySelector(".floating-panel:not(.closing)")')
}

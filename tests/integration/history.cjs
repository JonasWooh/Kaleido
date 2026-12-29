const assert = require('node:assert/strict')
const { until } = require('../support/ui.cjs')
const { CHUNK_ROWS } = require('../support/limits.cjs')
const { withDebugger } = require('../support/hover.cjs')
exports.run = async ({ ui, data, room, send, join, reload, win, image, settingsStore }) => {
  room.historyBefore = 200; await join()
  await require('../room-timeline-integration.cjs')({ ui, data, send, setHistoryRead: read => { data.historyRead = read } })
  await reload()
  await require('../native-history-scroll-integration.cjs')({ ui, data, send, win })
  await reload()
  await require('../history-scroll-integration.cjs')({ ui, data, send, win, image })
  await reload()
  await require('../history-marks-integration.cjs')({ ui, data, send })
  room.historyBefore = 1
  const art = { url: image, width: 60, height: 60 }
  data.assets = { wealthMedals: {}, bubbles: { 5: { title: '图片气泡', dark: art, light: art } }, guardIcons: {}, rankIcons: {} }
  await reload()
  await checkChunkGaps(ui, send)
  delete data.assets
  await reload()
  await require('../timeline-visibility-integration.cjs')({ ui, data, send, win })
  const joinedBeforeTools = data.joins.slice()
  data.archivedRooms = [456, 457].map(roomId => ({ roomId, name: '房间' + roomId, count: 100, contentBytes: 100, lastTs: 0 }))
  await ui.click('.tools-trigger'); await ui.click('.pop-menu:popover-open [aria-label=打开本地记录工具]')
  await ui.button('.history-tools [role=tablist]', '管理')
  assert.equal(await ui.evaluate('document.querySelector(".history-tools").textContent.includes("不影响当前弹幕显示")'), false)
  await ui.click('.history-clear')
  await ui.wait('document.querySelector(".history-manage li .confirm-actions")?.textContent.includes("确认清空")')
  // What goes is said on screen, as in 设置 → 记录与缓存, not only to a screen reader.
  assert.equal(await ui.evaluate('document.querySelector(".history-manage li:first-child [role=status]")?.textContent'), '删除全部 100 条记录，无法恢复')
  await ui.evaluate('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}));void 0')
  await ui.wait('document.querySelectorAll(".history-clear").length===2 && !document.querySelector(".history-manage .confirm-actions")')
  await ui.button('.history-tools [role=tablist]', '搜索')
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
  // A request that found nothing goes on by itself a few times; still nothing, the panel says how far it got and offers
  // 继续查找, never 未找到 while older records are left to look through.
  const searched = data.historySearches.length
  data.searchResult = query => ({ hits: [], hasMore: true, before: (query.before ?? 1000) - 100, reached: new Date('2026-11-02T20:00').getTime(), indexing: false })
  await ui.fill('[aria-label=搜索内容]', '少见的词'); await ui.evaluate('document.querySelector(".history-search").requestSubmit()')
  await ui.wait('document.querySelector(".history-tools .community-more")?.textContent === "继续查找"')
  assert.deepEqual(data.historySearches.slice(searched).map(query => query.before ?? null), [null, 900, 800, 700])
  const told = await ui.evaluate('document.querySelector(".history-tools").textContent')
  assert.ok(told.includes('已查到 2026/11/2，暂无结果') && !told.includes('未找到'), told)
  data.searchResult = undefined
  await ui.click('.history-tools .community-more')
  await ui.wait('document.querySelectorAll(".history-hit").length===1 && document.querySelector(".history-tools .community-more")?.textContent === "加载更多"')
  assert.equal(data.historySearches.at(-1).before, 600)
  assert.equal(await ui.evaluate('document.querySelector(".history-tools").textContent.includes("暂无")'), false)

  await checkSearchWindow(ui, data)
  // A hit shown in its column: the list becomes the records around it, with the hit in the middle; paging further up
  // continues from there, and 回到最新 returns to the live list.
  const shown = []
  const saved = n => ({ id: 'saved-' + n, roomId: 456, kind: 'danmaku', uid: 6, uname: '当时的观众', text: '当时的弹幕 ' + n, ts: n })
  data.historyContext = (roomId, seq, around) => {
    shown.push([roomId, seq, around])
    return { hitId: 'saved-' + seq, before: seq - 50, events: Array.from({ length: 101 }, (_, i) => saved(seq - 50 + i)) }
  }
  const pages = []
  // 30 records were saved after the ones around the hit: a page of 20 with more to come, then the last 10.
  let newerLeft = 30
  data.historyRead = (roomId, query) => {
    pages.push(query)
    if (query.afterId) {
      const from = Number(query.afterId.split('-')[1]), count = Math.min(20, newerLeft)
      newerLeft -= count
      return { events: Array.from({ length: count }, (_, i) => saved(from + 1 + i)), before: from, hasMore: newerLeft > 0 }
    }
    return { events: Array.from({ length: 20 }, (_, i) => saved(query.before - 20 + i)), before: query.before - 20, hasMore: true }
  }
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
  // Scrolling to the end reads on: the records saved after the stretch, a page at a time, without moving what is on
  // screen. Past the newest saved record, scrolling on returns to the live list.
  const toEnd = () => ui.evaluate('(()=>{const l=document.querySelector(".event-list");l.dispatchEvent(new WheelEvent("wheel",{deltaY:120,bubbles:true,cancelable:true}));l.scrollTop=l.scrollHeight;return Math.round(l.scrollTop)})()')
  const firstOnScreen = () => ui.evaluate('(()=>{const l=document.querySelector(".event-list"),top=l.getBoundingClientRect().top;const row=[...l.querySelectorAll("[data-event-id]")].find(r=>r.getBoundingClientRect().bottom>top+1);return [row.dataset.eventId,Math.round(row.getBoundingClientRect().top-top),Math.round(l.scrollTop)]})()')
  const endedAt = await toEnd(), held = await firstOnScreen()
  assert.equal(held[2], endedAt)
  await until(() => pages.some(query => query.afterId), 'a page after the shown records')
  assert.equal(pages.find(query => query.afterId).afterId, `saved-${hitSeq + 50}`)
  await ui.wait(`document.querySelector('.event-list [data-event-id="saved-${hitSeq + 70}"]')`); await ui.frames()
  assert.deepEqual(await firstOnScreen(), held, 'the rows on screen stay where they were when newer records are added below')
  assert.equal(await ui.evaluate('document.querySelectorAll(".event-list [data-event-id^=saved-]").length'), 141)
  assert.equal(await ui.evaluate('!!document.querySelector(\'.event-list [data-event-id="while-shown"]\')'), false, 'still reading the records')
  await toEnd()
  await ui.wait(`document.querySelector('.event-list [data-event-id="saved-${hitSeq + 80}"]')`); await ui.frames()
  assert.equal(pages.filter(query => query.afterId).at(-1).afterId, `saved-${hitSeq + 70}`)
  // Paging up still continues from the first row of the window.
  assert.equal(await ui.evaluate(`!!${hitRow}`), true)
  await toEnd()
  await ui.wait(`!${hitRow} && document.querySelector('.event-list [data-event-id="while-shown"]')`)
  assert.equal(pages.filter(query => query.afterId).length, 2, 'the newest saved record was reached: no further page is asked for')
  assert.equal(await ui.evaluate('document.querySelectorAll(".event-list [data-event-id^=saved-]").length'), 0, 'the live list is back, without the shown records')
  assert.ok(await ui.evaluate('document.querySelectorAll(".event-list [data-event-id]").length') >= liveRows)
  if (process.env.KALEIDO_UI_SHOTS) {
    await ui.click('.history-show'); await ui.wait(hitRow); await ui.frames(); await ui.frames()
    await require('../support/shots.cjs')(ui, 'jump-open-room')
    await ui.evaluate('[...document.querySelectorAll(".room-column button")].find(b=>b.textContent.includes("回到最新")||b.textContent.includes("条新消息")).click()')
    await ui.wait(`!${hitRow}`)
  }

  // A hit of a room that is not open: the room is opened first, and its new column shows the record once it is there.
  await ui.fill('[aria-label=选择直播间]', '457', 'HTMLSelectElement'); await ui.fill('[aria-label=消息类型]', '', 'HTMLSelectElement')
  await ui.evaluate('document.querySelector(".history-search").requestSubmit()')
  await ui.wait('document.querySelectorAll(".history-hit").length===1 && document.querySelector(".history-hit").textContent.includes("房间457")')
  shown.length = 0
  data.historyContext = (roomId, seq, around) => {
    shown.push([roomId, seq, around])
    return { hitId: 'other-' + seq, before: seq - 50, events: Array.from({ length: 101 }, (_, i) => ({ ...saved(seq - 50 + i), id: 'other-' + (seq - 50 + i), roomId })) }
  }
  await ui.click('.history-hits li:first-child .history-hit'); await ui.wait('document.querySelector(".history-show")')
  const otherSeq = shown[0][1]
  assert.equal(await ui.evaluate('!!document.querySelector(\'.room-slot[data-room-id="457"]\')'), false)
  await ui.click('.history-show')
  const otherRow = `document.querySelector('.room-slot[data-room-id="457"] .event-list [data-event-id="other-${otherSeq}"]')`
  await ui.wait(otherRow); await ui.frames(); await ui.frames()
  assert.equal(data.joins.filter(id => id === 457).length, 1, 'the room was opened once')
  assert.equal(JSON.stringify(shown), JSON.stringify([[457, otherSeq, null], [457, otherSeq, 50]]))
  assert.equal(await ui.evaluate('document.querySelectorAll(\'.room-slot[data-room-id="457"] .event-list [data-event-id^=other-]\').length'), 101)
  assert.equal(await ui.evaluate('document.querySelectorAll(\'.room-slot[data-room-id="456"] .event-list [data-event-id^=other-]\').length'), 0, 'the other column is left alone')
  const placedOther = await ui.evaluate(`(()=>{const l=document.querySelector('.room-slot[data-room-id="457"] .event-list').getBoundingClientRect(),r=${otherRow}.getBoundingClientRect();return {middle:(r.top+r.bottom)/2-(l.top+l.bottom)/2,height:l.height}})()`)
  assert.ok(Math.abs(placedOther.middle) < Math.max(24, placedOther.height * 0.15), `the hit is in the middle of the new column (${JSON.stringify(placedOther)})`)
  // The search panel was over that column: it has stepped aside, and the record is not under it.
  await ui.wait(`(()=>{const r=${otherRow}.getBoundingClientRect(),at=document.elementFromPoint((r.left+r.right)/2,(r.top+r.bottom)/2);return ${otherRow}.contains(at)})()`)
  if (process.env.KALEIDO_UI_SHOTS) await require('../support/shots.cjs')(ui, 'jump-new-room')
  // 高能时刻: a session's busy stretches are listed under its curve, and one click shows that moment in the column.
  const sessionStart = new Date('2026-11-20T20:00').getTime()
  data.historySessions = roomId => roomId !== 456 ? [] : [{ startedAt: sessionStart, endedAt: sessionStart + 90 * 60_000, danmaku: 5000, senders: 300, gifts: 0, giftGold: 0, superChats: 0, superChatGold: 0, guards: 0, guardGold: 0,
    curve: Array.from({ length: 91 }, (_, i) => i === 30 || i === 31 ? 240 : 40), bucketMinutes: 1, payers: [], words: [],
    moments: [{ at: sessionStart + 30 * 60_000, seq: 4321, minutes: 2, peak: 240 }, { at: sessionStart + 70 * 60_000, seq: 6000, minutes: 1, peak: 130 }] }]
  await ui.button('.history-tools [role=tablist]', '单场统计')
  await ui.wait('document.querySelectorAll(".stats-moment").length===2')
  assert.equal(await ui.evaluate('document.querySelector(".stats-moment").textContent'), '20:30持续 2 分钟 · 最高每分钟 240 条')
  assert.equal(await ui.evaluate('document.querySelectorAll(".stats-curve-moment").length'), 2)
  if (process.env.KALEIDO_UI_SHOTS) await require('../support/shots.cjs')(ui, 'moments')
  shown.length = 0
  await ui.click('.stats-moment')
  await ui.wait('document.querySelector(\'.room-slot[data-room-id="456"] .event-list [data-event-id="other-4321"]\')')
  assert.equal(JSON.stringify(shown), JSON.stringify([[456, 4321, 50]]))
  // Asked for over the monitor wall, which has no message list: the wall is left and the record shows in its column.
  await ui.evaluate('[...document.querySelectorAll(".topbar button")].find(b=>b.textContent.includes("监控室")).click()')
  await ui.wait('document.querySelector(".monitor-wall")')
  shown.length = 0
  await ui.evaluate('document.querySelectorAll(".stats-moment")[1].click()')
  await ui.wait('!document.querySelector(".monitor-wall") && document.querySelector(\'.room-slot[data-room-id="456"] .event-list [data-event-id="other-6000"]\')')
  assert.equal(JSON.stringify(shown), JSON.stringify([[456, 6000, 50]]))
  assert.deepEqual(data.joins, [...joinedBeforeTools, 457], 'only the new room was joined, never the existing one')
  await ui.evaluate('document.activeElement?.blur();window.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}));void 0')
  await ui.wait('!document.querySelector(".floating-panel")')
  data.archivedRooms = [456, 457, 458, 459, 460, 461].map(roomId => ({ roomId, name: '房间' + roomId, count: 1, contentBytes: 20, lastTs: 0 }))
  data.archivedRooms.at(-1).temporary = true
  await ui.click('[aria-label=打开设置]')
  await ui.click('[data-settings-tab=chat]'); await ui.wait('document.querySelector(".chat-preview")')
  // The sample of the chat under 阅读 is a card of its own in the light schemes too: its --surface-1 was the dialog's white.
  assert.deepEqual(await ui.evaluate(`(()=>{const d=document.documentElement.dataset,was={theme:d.theme,palette:d.palette},out={}
    const lum=value=>{const [r,g,b]=value.match(/[\\d.]+/g).slice(0,3).map(v=>{v/=255;return v<=0.03928?v/12.92:((v+0.055)/1.055)**2.4});return 0.2126*r+0.7152*g+0.0722*b}
    const fill=selector=>lum(getComputedStyle(document.querySelector(selector)).backgroundColor)
    try{for(const palette of ['green','pink','purple']){Object.assign(d,{theme:'light',palette});const [a,b]=[fill('.chat-preview'),fill('.settings-modal')].sort((x,y)=>y-x);out[palette]=(a+0.05)/(b+0.05)>=1.05}}
    finally{for(const key of ['theme','palette'])if(was[key]===undefined)delete d[key];else d[key]=was[key]}
    return out})()`), { green: true, pink: true, purple: true }, 'the chat sample stands apart from the dialog')
  // In a Windows contrast theme the chosen category takes the system's Highlight, as a chosen segment does, and both keep
  // it under the pointer: the marker and the tint behind it are fills the system takes away, and the segment's own hover
  // rule outranked its contrast-theme colour. The scheme is emulated; a segmented control is put in for the measure.
  const forced = await withDebugger(win.webContents, ui, async () => {
    const send = (method, params) => win.webContents.debugger.sendCommand(method, params)
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] })
    await ui.evaluate(`(()=>{const probe=document.createElement('div');probe.className='segmented';probe.id='forced-probe';probe.style.cssText='--count:2;--at:0'
      probe.innerHTML='<i></i><button type="button" aria-pressed="true">甲</button><button type="button" aria-pressed="false">乙</button>';document.querySelector('.settings-body').prepend(probe)
      const system=document.createElement('i');system.id='forced-system';system.style.cssText='position:fixed;forced-color-adjust:none;background:Highlight;color:HighlightText';document.body.append(system)})()`)
    try {
      const states = []
      for (const hover of [[], ['hover']]) {
        const { root } = await send('DOM.getDocument', { depth: 0 })
        const nodes = await Promise.all(['.settings-nav [aria-selected=true]', '#forced-probe [aria-pressed=true]'].map(selector => send('DOM.querySelector', { nodeId: root.nodeId, selector })))
        await Promise.all(nodes.map(({ nodeId }) => send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: hover })))
        await ui.frames()
        states.push(await ui.evaluate(`(()=>{const look=selector=>{const s=getComputedStyle(document.querySelector(selector));return [s.backgroundColor,s.color]}
          return {system:look('#forced-system'),tab:look('.settings-nav [aria-selected=true]'),segment:look('#forced-probe [aria-pressed=true]')[1],marker:getComputedStyle(document.querySelector('.settings-nav-marker')).display}})()`))
        await Promise.all(nodes.map(({ nodeId }) => send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] })))
      }
      return states
    } finally {
      await ui.evaluate('document.getElementById("forced-probe")?.remove();document.getElementById("forced-system")?.remove();void 0')
      await send('Emulation.setEmulatedMedia', { features: [] })
    }
  })
  for (const [index, { system: [highlight, highlightText], tab, segment, marker }] of forced.entries()) {
    assert.notEqual(highlight, highlightText)
    assert.deepEqual({ tab, segment, marker }, { tab: [highlight, highlightText], segment: highlightText, marker: 'none' }, index ? 'under the pointer' : 'at rest')
  }
  await ui.click('[data-settings-tab=storage]')
  // A room's own keep-for limit: lengthening applies at once, a change that removes records is asked about first.
  const keepOf = roomId => `[aria-label="房间 ${roomId} 的保留期限"]`
  await ui.wait(`document.querySelector('${keepOf(456)}')?.value === "-1"`)
  assert.match(await ui.evaluate(`document.querySelector('${keepOf(456)}').selectedOptions[0].textContent`), /跟随全局（全部保留）/)
  const choose = (roomId, value) => ui.evaluate(`(() => { const el = document.querySelector('${keepOf(roomId)}'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(el, "${value}"); el.dispatchEvent(new Event("change", { bubbles: true })) })()`)
  await choose(456, 30)
  await ui.wait('document.querySelector(".archive-confirm")?.textContent.includes("房间 456 早于 30 天的记录会被删除")')
  assert.equal(await ui.evaluate('document.querySelector(".archive-confirm").closest("article").dataset.archiveRoom'), '456')
  assert.equal(settingsStore.get().historyKeepRooms, undefined, 'nothing changes before the answer')
  await ui.evaluate('[...document.querySelectorAll(".archive-confirm button")].find(b=>b.textContent==="取消").click()')
  await ui.wait('!document.querySelector(".archive-confirm")')
  assert.equal(await ui.evaluate(`document.querySelector('${keepOf(456)}').value`), '-1')
  await choose(456, 30)
  if (process.env.KALEIDO_UI_SHOTS) { await ui.evaluate('document.querySelector(".archive-room").scrollIntoView({block:"center"})'); await require('../support/shots.cjs')(ui, 'keep-room-ask') }
  await ui.click('.archive-confirm .danger')
  await until(() => settingsStore.get().historyKeepRooms?.[456] === 30, 'the room gets its own limit')
  await ui.wait(`document.querySelector('${keepOf(456)}').value === "30"`)
  await choose(456, 0)
  await until(() => settingsStore.get().historyKeepRooms?.[456] === 0, 'keeping for good needs no question')
  assert.equal(await ui.evaluate('!!document.querySelector(".archive-confirm")'), false)
  await choose(456, -1)
  await until(() => settingsStore.get().historyKeepRooms === undefined, 'back to the limit for every room')
  await ui.fill('.archive-search', '461')
  await ui.wait('document.querySelectorAll(".archive-room").length === 1')
  await ui.click('[aria-label="清理房间 461 的历史"]')
  await ui.wait('document.querySelector(".archive-room .archive-confirm")?.textContent.includes("仅删除房间 461 的临时记录，无法恢复")')
  await ui.fill('.archive-search', '')
  await ui.wait('document.querySelectorAll(".archive-room").length === 6 && !document.querySelector(".archive-confirm")')
  await choose(456, 30)
  await ui.wait('document.querySelector(".archive-confirm")?.textContent.includes("确认更改")')
  await ui.click('[aria-label="清理房间 461 的历史"]')
  assert.equal(await ui.evaluate('document.querySelectorAll(".archive-confirm").length'), 1)
  await ui.button('.archive-confirm', '取消')
  assert.equal(settingsStore.get().historyKeepRooms, undefined, 'asking about another room drops the shorter limit')
  await ui.fill('.archive-search', '461')
  await ui.click('[aria-label="清理房间 461 的历史"]')
  data.archivedRooms.pop()
  await ui.button('.archive-confirm', '确认删除')
  await ui.wait('document.querySelector(".archive-empty")?.textContent === "没有匹配的直播间"')
  await ui.fill('.archive-search', '')
  await ui.wait('document.querySelectorAll(".archive-room").length === 5')

  // The limit for every room: a shorter one is asked about at 保存, in place, with how many records it removes now.
  const keepAll = 'document.querySelector("select[aria-label=弹幕记录保留时间]")'
  const chooseAll = value => ui.evaluate(`(()=>{const s=${keepAll};Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(s,"${value}");s.dispatchEvent(new Event("change",{bubbles:true}))})()`)
  const asked = 'document.querySelector(".settings-keep-confirm")'
  data.expiredCount = Error('读不到')
  await chooseAll(30); await ui.button('.settings-modal .modal-actions', '保存')
  await ui.wait(`${asked}?.textContent === "早于 30 天的记录会被删除，无法恢复"`)
  assert.deepEqual(data.expiredCounts.at(-1), [30])
  assert.equal(settingsStore.get().historyKeepDays ?? 0, 0, 'nothing is saved before the answer')
  await ui.button('.settings-modal .confirm-actions', '取消')
  await ui.wait(`!${asked} && [...document.querySelectorAll(".settings-modal .modal-actions button")].some(b=>b.textContent==="保存")`)
  // With the records' folder not connected there is nothing to count, and the limit still reaches it later.
  data.expiredCount = null
  await ui.button('.settings-modal .modal-actions', '保存')
  await ui.wait(`${asked}?.textContent === "早于 30 天的记录会被删除，无法恢复（原记录盘未连接，连接后也会删除）"`)
  await ui.button('.settings-modal .confirm-actions', '取消'); await ui.wait(`!${asked}`)
  data.expiredCount = 1234
  await ui.button('.settings-modal .modal-actions', '保存')
  await ui.wait(`${asked}?.textContent === "早于 30 天的记录会被删除，无法恢复（现有 1,234 条）"`)
  // Choosing another limit drops the question.
  await chooseAll(90); await ui.wait(`!${asked}`)
  await ui.button('.settings-modal .modal-actions', '保存')
  await ui.wait(`${asked}?.textContent.startsWith("早于 90 天")`)
  if (process.env.KALEIDO_UI_SHOTS) await require('../support/shots.cjs')(ui, 'keep-all-ask')
  assert.equal(settingsStore.get().historyKeepDays ?? 0, 0)
  // 确认保存 comes up where 保存 was, under the pointer: the second press of a double click on 保存 lands on it and
  // must not answer. (It once did, and the records were gone before the question could be read.)
  const buttonAt = point => ui.evaluate(`document.elementFromPoint(${point.x},${point.y})?.closest("button")?.textContent`)
  const confirmAt = await ui.evaluate('(()=>{const r=[...document.querySelectorAll(".settings-modal .confirm-actions button")].at(-1).getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()')
  await ui.button('.settings-modal .confirm-actions', '取消'); await ui.wait(`!${asked}`); await ui.frames()
  assert.equal(await buttonAt(confirmAt), '保存', '保存 is where 确认保存 comes up')
  win.webContents.sendInputEvent({ type: 'mouseMove', ...confirmAt })
  for (const clickCount of [1, 2]) for (const type of ['mouseDown', 'mouseUp']) win.webContents.sendInputEvent({ type, ...confirmAt, button: 'left', clickCount })
  await ui.wait(`${asked}?.textContent.startsWith("早于 90 天")`)
  await new Promise(resolve => setTimeout(resolve, 300))
  assert.equal(await buttonAt(confirmAt), '确认保存', 'the question is still open')
  assert.equal(settingsStore.get().historyKeepDays ?? 0, 0, 'a double click on 保存 does not confirm')
  // The pointer does confirm once the question has been up long enough to be read.
  await new Promise(resolve => setTimeout(resolve, 500))
  await ui.pointerClick('.settings-modal .confirm-actions button:last-child')
  await until(() => settingsStore.get().historyKeepDays === 90, 'saved once confirmed')
  await ui.wait('!document.querySelector(".settings-modal")')

  // A room opened before its saved records answered (room:join waits at most 2 s, then leaves historyBefore out): its
  // empty column reads earlier messages from the newest record, not from before the first one.
  room.historyBefore = undefined
  const unknownEnd = []
  data.historyRead = (roomId, query) => {
    unknownEnd.push([roomId, query.before])
    return { events: [{ ...saved(7), id: 'newest-record', roomId, text: '最新一条记录' }], before: 1, hasMore: false }
  }
  await join(458)
  const olderButton = '.room-slot[data-room-id="458"] .history-more button'
  await ui.wait(`document.querySelector('${olderButton}')?.textContent === "加载更早记录"`)
  await ui.evaluate(`document.querySelector('${olderButton}').click();void 0`)
  await ui.wait('document.querySelector(\'.room-slot[data-room-id="458"] .event-list [data-event-id="newest-record"]\')')
  assert.deepEqual(unknownEnd, [[458, Number.MAX_SAFE_INTEGER]])
}

// Compare the same pair inside a chunk and across its edge. Measure near the live end so both chunks are drawn.
async function checkChunkGaps(ui, send) {
  const plain = {}, colour = { bubble: { color: '#886bd8' } }, own = { ...colour, uid: 123 }, art = { bubble: { id: 5 } }
  const guard = { kind: 'guard', guardLevel: 3, num: 1, unit: '月' }
  const gift = { kind: 'gift', coinType: 'gold', giftName: '礼物', num: 1, totalCoin: 100000, action: '赠送' }
  const sc = { kind: 'superchat', price: 30, seconds: 600 }
  let index = 0
  for (const [before, after, normal, compact] of [
    [colour, own, 4, 4], [plain, colour, 4, 4], [colour, plain, 4, 4], [art, colour, 4, 4],
    [own, art, 4, 4], [plain, plain, 2, 0], [guard, colour, 6, 4], [gift, plain, 4, 0], [sc, own, 8, 8],
  ]) {
    const end = (Math.floor(index / CHUNK_ROWS) + 1) * CHUNK_ROWS
    const events = []
    for (; index < end + 1; index++) {
      const props = index === end - 3 || index === end - 1 ? before : index === end - 2 || index === end ? after : plain
      events.push({ kind: 'danmaku', id: 'spacing-' + index, roomId: 456, uid: index + 200, uname: '观众',
        text: '消息 ' + index, ts: Date.now(), ...props })
    }
    send('room:events', [{ roomId: 456, events }])
    await ui.wait(`document.querySelector('[data-event-id=spacing-${end}]${after === art ? '.has-bubble' : ''}')`)
    if (before === art) await ui.wait(`document.querySelector('[data-event-id=spacing-${end - 1}].has-bubble')`)
    // Wait for the rows, not the board's minutes-long Super Chat countdown.
    await ui.settled('.event-list')
    const gaps = await ui.evaluate(`(() => {
      const row = i => document.querySelector('[data-event-id=spacing-' + i + ']')
      const last = row(${end - 1}), first = row(${end}), column = first.closest('.room-column')
      if (first.parentElement === last.parentElement) throw Error('expected a chunk boundary')
      const gap = (a,b) => b.getBoundingClientRect().top - a.getBoundingClientRect().bottom
      const measure = () => [gap(row(${end - 3}),row(${end - 2})), gap(last,first)]
      const regular = measure()
      column.classList.add('density-compact')
      try { return [regular, measure()] } finally { column.classList.remove('density-compact') }
    })()`)
    assert.deepEqual(gaps, [[normal, normal], [compact, compact]], 'spacing within and across chunks: ' + JSON.stringify({ before, after }))
  }
}

async function checkSearchWindow(ui, data) {
  let high = 1200
  const load = async () => {
    await ui.fill('[aria-label=搜索内容]', '直播')
    await ui.evaluate('document.querySelector(".history-search").requestSubmit()')
  }
  data.searchResult = query => {
    const newer = query.after !== undefined
    const first = newer ? query.after + 50 : (query.before ?? high + 1) - 1
    if (newer) assert.equal(query.before, 1201, 'paging up never includes later writes')
    const hits = Array.from({ length: 50 }, (_, index) => {
      const seq = first - index
      return { roomId: 456, roomName: '直播间', seq, event: { kind: 'danmaku', uname: '观众', id: 'test' + seq, roomId: 456, ts: seq,
        text: '直播 ' + seq + ' 这是段比较长的内容'.repeat(seq % 11) } }
    })
    return { hits, hasMore: newer ? first < 1200 : first > 50, ...(newer ? { after: first } : { before: first - 49 }), indexing: false }
  }
  const list = '.history-hits'
  const verify = async (top, count) => {
    await ui.wait(`document.querySelector('.history-hits > li')?.dataset.seq==='${top}' && document.querySelectorAll('.history-hit').length===${count}`)
    const rows = await ui.evaluate("[...document.querySelectorAll('.history-hits > li')].map(row=>Number(row.dataset.seq))")
    assert.deepEqual(rows, Array.from({ length: count }, (_, i) => top - i))
  }
  const step = async (newer, top, count) => {
    const button = newer ? '.history-newer' : '.history-older'
    const seq = await ui.evaluate(`(()=>{const b=document.querySelector('${button}');b.scrollIntoView({block:'nearest',behavior:'instant'})
      const r=document.querySelector('${list} > li:${newer ? 'first' : 'last'}-child');return [r.dataset.seq,r.getBoundingClientRect().top]})()`)
    await ui.click(button)
    await verify(top, count)
    const y = await ui.evaluate(`document.querySelector('.history-hits > li[data-seq="${seq[0]}"]').getBoundingClientRect().top`)
    assert(Math.abs(y - seq[1]) <= 1, 'search boundary moved while paging ' + (newer ? 'up' : 'down') + ': ' + [seq[0], seq[1], y])
  }
  await load()
  await verify(1200, 50)
  await ui.settled('.floating-panel:has(.history-tools)')
  high += 400
  for (let i = 1; i < 7; i++) await step(false, Math.min(1200, 1350 - i * 50), Math.min(200, 50 * (i + 1)))
  for (let i = 1; i <= 3; i++) await step(true, 1050 + i * 50, 200)
  assert.equal(await ui.evaluate("document.querySelector('.history-newer')"), null)
  data.searchResult = undefined
  await load()
  await ui.wait('document.querySelectorAll(".history-hit").length===1')
}

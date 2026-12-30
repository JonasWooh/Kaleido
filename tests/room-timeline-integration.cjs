const assert = require('node:assert/strict')
const { until } = require('./support/ui.cjs')

module.exports = async ({ ui, data, send, setHistoryRead }) => {
  const event = (id, ts) => ({ kind: 'danmaku', id, roomId: 456, ts, uid: 12, uname: '阅读测试', text: `消息 ${id}`, guardLevel: 0, isAdmin: false })
  const live = Array.from({ length: 45 }, (_, i) => event(`timeline-live-${i}`, 1000 + i))
  const old = Array.from({ length: 60 }, (_, i) => event(`timeline-old-${i}`, i))
  let reads = 0, release
  setHistoryRead(() => {
    reads++
    return reads === 1 ? { events: old, before: 100, hasMore: true }
      : new Promise(resolve => { release = () => resolve({ events: [event('timeline-stale', 0)], before: 1, hasMore: false }) })
  })
  // Joining a room: the danmaku read from the server's recent list, and what was pushed meanwhile, arrive as one batch
  // and come in one row after another instead of all at once.
  const joinedAt = Date.now()
  const texts = ['晚上好', '来了来了', '今天播什么', '这个好看', '哈哈哈哈哈', '主播辛苦了', '第一次来', '前排', '好听', '再来一首']
  const recent = texts.map((text, i) => ({ ...event(`recent-${i}`, joinedAt - 30_000 + i * 2000), uname: `观众${i + 1}`, text, recent: true }))
  const pushedMeanwhile = [{ ...event('pushed-0', joinedAt), uname: '刚到的观众', text: '刚发的一条' }, { ...event('pushed-1', joinedAt), uname: '另一位观众', text: '又一条' }]
  const shots = process.env.KALEIDO_UI_SHOTS
  // For a picture of the middle of it: hold every row's entrance at one moment as soon as the rows exist.
  if (shots) await ui.evaluate(`new MutationObserver((_, observer) => { const rows = document.querySelectorAll('.ev-cascade'); if (!rows.length) return; observer.disconnect()
    window.__held = rows.length; for (const animation of document.getAnimations()) if (animation.animationName === 'ev-in') { animation.pause(); animation.currentTime = 200 } }).observe(document.querySelector('.event-list'), { childList: true, subtree: true });void 0`)
  send('room:events', [{ roomId: 456, events: [...recent, ...pushedMeanwhile] }])
  await ui.wait('document.querySelector("[data-event-id=pushed-1]")')
  const joined = await ui.evaluate(`[...document.querySelectorAll('.event-list [data-event-id]')].map(row => ({ id: row.dataset.eventId, cascade: row.classList.contains('ev-new') && row.classList.contains('ev-cascade'), place: row.style.getPropertyValue('--n'), delay: getComputedStyle(row).animationDelay }))`)
  assert.deepEqual(joined.map(row => row.id), [...recent, ...pushedMeanwhile].map(item => item.id), 'recent danmaku first, in order')
  assert(joined.every((row, index) => row.cascade && Number(row.place) === index), `every row has its place in the cascade: ${JSON.stringify(joined)}`)
  assert.deepEqual(joined.map(row => Math.round(parseFloat(row.delay) * 1000)), joined.map((_, index) => index * 30), 'each row waits 30 ms longer than the one above it')
  if (shots) {
    await ui.wait('window.__held > 0')
    await require('./support/shots.cjs')(ui, 'recent-cascade-middle')
    await ui.evaluate(`for (const animation of document.getAnimations()) if (animation.animationName === 'ev-in') animation.play();void 0`)
  }
  // Each entrance plays once and leaves the row as any other; the list stays on the latest message.
  await ui.wait(`[...document.querySelectorAll('.event-list .ev-cascade')].every(row => row.hasAttribute('data-entered') && getComputedStyle(row).opacity === '1')`)
  await ui.wait(`(()=>{const e=document.querySelector('.event-list');return e.scrollHeight-e.scrollTop-e.clientHeight<2})()`)
  if (shots) await require('./support/shots.cjs')(ui, 'recent-cascade-done')
  // What comes after is an ordinary arrival (with or without its own entrance: within a second of the batch the column counts as busy).
  send('room:events', [{ roomId: 456, events: [event('after-join', joinedAt + 1500)] }])
  await ui.wait('document.querySelector("[data-event-id=after-join]")')
  assert.equal(await ui.evaluate(`(()=>{const row=document.querySelector('[data-event-id=after-join]');return !row.classList.contains('ev-cascade') && !row.style.getPropertyValue('--n')})()`), true, 'a later message does not join the cascade')
  send('room:events', [{ roomId: 456, events: live }])
  await ui.wait('document.querySelector("[data-event-id=timeline-live-44]")')
  // Paging retains the first visible row's position rather than jumping with the newly inserted history.
  const anchor = await ui.evaluate(`(()=>{const list=document.querySelector('.event-list'),top=list.getBoundingClientRect().top;
    const row=[...list.querySelectorAll('[data-event-id]')].find(e=>e.getBoundingClientRect().bottom>top);
    return {id:row.dataset.eventId,top:row.getBoundingClientRect().top}})()`)
  // 加载更早记录 sits at the top of the message list now that the 本地记录 fold is gone.
  await ui.button('.history-more', '加载更早记录')
  await ui.wait('document.querySelector("[data-event-id=timeline-old-0]") && document.querySelector(".jump-latest")')
  const after = await ui.evaluate(`document.querySelector('[data-event-id="${anchor.id}"]').getBoundingClientRect().top`)
  assert(Math.abs(after - anchor.top) < 2, `history keeps the scroll anchor: ${anchor.top} -> ${after}`)
  send('room:events', [{ roomId: 456, events: [event('timeline-unread', 2000)] }])
  await ui.wait('document.querySelector(".jump-latest").textContent.includes("1 条新消息")')
  assert.equal(await ui.evaluate('!!document.querySelector("[data-event-id=timeline-unread]")'), false, 'reading window stays frozen')
  await ui.evaluate('document.querySelector(".event-list").dispatchEvent(new WheelEvent("wheel",{deltaY:-40,bubbles:true}));void 0')
  await ui.click('.composer-toggle'); await ui.settled('.composer')
  await ui.click('.composer-toggle'); await ui.settled('.composer')
  assert.equal(await ui.evaluate('!!document.querySelector(".jump-latest") && !document.querySelector("[data-event-id=timeline-unread]")'), true, 'composer resizing preserves a frozen history window')
  // Leaving history invalidates an in-flight page; its late result must not replace the live list.
  await ui.button('.history-more', '加载更早记录')
  await until(() => !!release, 'history page held in flight')
  // Pressed from the keyboard (the button has the focus): the list takes the focus as the button goes, so PageUp, ↑ and
  // Home go on scrolling this column instead of nothing.
  await ui.evaluate('(()=>{const b=document.querySelector(".jump-latest");b.focus();b.click()})()')
  await ui.wait('document.querySelector("[data-event-id=timeline-unread]") && !document.querySelector(".jump-latest")')
  assert.equal(await ui.evaluate('document.activeElement===document.querySelector(".event-list")'), true, '回到最新 hands the keyboard to the list')
  release()
  await ui.wait('!document.querySelector(".history-more[aria-busy=true]")')
  assert.equal(await ui.evaluate('!!document.querySelector("[data-event-id=timeline-stale]")'), false)
  assert.equal(await ui.evaluate('!!document.querySelector("[data-event-id=timeline-old-0]")'), false)
  await ui.wait(`(()=>{const e=document.querySelector('.event-list');return e.scrollHeight-e.scrollTop-e.clientHeight<2})()`)
  // Clearing moved to 本地记录工具 → 管理: two steps, and the column drops its saved history but keeps live messages.
  data.archivedRooms = [{ roomId: 456, name: '测试主播', count: 60, contentBytes: 100, lastTs: 0 }]
  await ui.click('.tools-trigger'); await ui.click('.pop-menu:popover-open [aria-label=打开本地记录工具]')
  await ui.button('.history-tools .revenue-tabs', '管理')
  await ui.button('.history-manage', '清空')
  await ui.button('.history-manage', '确认清空')
  await ui.wait('!document.querySelector(".history-more")')
  assert.equal(await ui.evaluate('!!document.querySelector("[data-event-id=timeline-unread]")'), true, 'clearing saved history preserves live messages')
  await ui.click('.floating-close'); await ui.wait('!document.querySelector(".history-manage")')
  data.archivedRooms = []
  setHistoryRead(() => ({ events: [], before: 1, hasMore: false }))
  console.log('PASS: timeline scroll anchor, frozen reading, unread arrivals, stale-page cancellation, following and history clear.')
}

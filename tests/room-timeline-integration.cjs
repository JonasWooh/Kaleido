const assert = require('node:assert/strict')
const { until } = require('./support/ui.cjs')

module.exports = async ({ ui, send, setHistoryRead }) => {
  const event = (id, ts) => ({ kind: 'danmaku', id, roomId: 456, ts, uid: 12, uname: '阅读测试', text: `消息 ${id}`, guardLevel: 0, isAdmin: false })
  const live = Array.from({ length: 45 }, (_, i) => event(`timeline-live-${i}`, 1000 + i))
  const old = Array.from({ length: 60 }, (_, i) => event(`timeline-old-${i}`, i))
  let reads = 0, release
  setHistoryRead(() => {
    reads++
    return reads === 1 ? { events: old, before: 100, hasMore: true }
      : new Promise(resolve => { release = () => resolve({ events: [event('timeline-stale', 0)], before: 1, hasMore: false }) })
  })
  send('room:events', [{ roomId: 456, events: live }])
  await ui.wait('document.querySelector("[data-event-id=timeline-live-44]")')
  await ui.click('.room-fold-toggle')
  await ui.wait('document.querySelector(".room-fold-drawer").getAnimations({subtree:true}).every(a=>a.playState!=="running")')
  // Paging retains the first visible row's position rather than jumping with the newly inserted history.
  const anchor = await ui.evaluate(`(()=>{const list=document.querySelector('.event-list'),top=list.getBoundingClientRect().top;
    const row=[...list.querySelectorAll('[data-event-id]')].find(e=>e.getBoundingClientRect().bottom>top);
    return {id:row.dataset.eventId,top:row.getBoundingClientRect().top}})()`)
  await ui.button('.history-actions', '加载更早记录')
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
  await ui.click('.room-fold-toggle'); await ui.wait('document.querySelector(".history-actions")')
  // Leaving history invalidates an in-flight page; its late result must not replace the live list.
  await ui.button('.history-actions', '加载更早记录')
  await until(() => !!release, 'history page held in flight')
  await ui.click('.jump-latest')
  await ui.wait('document.querySelector("[data-event-id=timeline-unread]") && !document.querySelector(".jump-latest")')
  release()
  await ui.wait('!document.querySelector(".history-skeleton")')
  assert.equal(await ui.evaluate('!!document.querySelector("[data-event-id=timeline-stale]")'), false)
  assert.equal(await ui.evaluate('!!document.querySelector("[data-event-id=timeline-old-0]")'), false)
  await ui.wait(`(()=>{const e=document.querySelector('.event-list');return e.scrollHeight-e.scrollTop-e.clientHeight<2})()`)
  // Clicking the live-list jump control now dismisses the records drawer.
  await ui.wait('!document.querySelector(".room-fold-panel")')
  await ui.click('.room-fold-toggle'); await ui.wait('document.querySelector(".history-actions")')
  await ui.button('.history-actions', '清空本房间记录')
  await ui.button('.history-actions', '确认清空')
  await ui.wait('[...document.querySelectorAll(".history-actions button")].some(b=>b.textContent==="加载更早记录"&&b.disabled)')
  assert.equal(await ui.evaluate('!!document.querySelector("[data-event-id=timeline-unread]")'), true, 'clearing saved history preserves live messages')
  await ui.click('.room-fold-toggle')
  setHistoryRead(() => ({ events: [], before: 1, hasMore: false }))
  console.log('PASS: timeline scroll anchor, frozen reading, unread arrivals, stale-page cancellation, following and history clear.')
}

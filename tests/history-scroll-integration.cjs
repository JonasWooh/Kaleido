const assert = require('node:assert/strict')
const { until } = require('./support/ui.cjs')

module.exports = async ({ ui, data, send, win, image }) => {
  const event = i => ({ kind: 'danmaku', id: `scroll-${i}`, roomId: 456, ts: i * 1000, uid: 12,
    uname: '滚动测试', text: i % 3 ? `消息 ${i}` : `长消息 ${i} ` + '多行历史记录 '.repeat(35),
    ...(i % 7 === 0 ? { emoteUrl: image } : {}), guardLevel: 0, isAdmin: false })
  let cursor = 2400, reads = 0, holdPages = false, releasePage
  data.historyRead = () => {
    reads++
    const end = cursor; cursor = Math.max(0, end - 100)
    const result = { events: Array.from({ length: end - cursor }, (_, i) => event(cursor + i)), before: cursor + 1, hasMore: cursor > 0 }
    return holdPages ? new Promise(resolve => { releasePage = () => { releasePage = undefined; resolve(result) } }) : result
  }
  send('room:events', [{ roomId: 456, events: [event(2400)] }])
  await ui.wait('document.querySelector("[data-event-id=scroll-2400]")')
  await ui.button('.history-more', '加载更早记录')
  await ui.wait('document.querySelector("[data-event-id=scroll-2300]")')
  await ui.frames()
  // A real wheel movement must leave the latest position and keep moving upward.
  const point = await ui.evaluate(`(()=>{const list=document.querySelector('.event-list'),r=list.getBoundingClientRect();
    return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2),scroll:list.scrollTop}})()`)
  win.webContents.sendInputEvent({ type: 'mouseWheel', x: point.x, y: point.y, deltaX: 0, deltaY: 120, canScroll: true })
  await ui.wait(`document.querySelector('.event-list').scrollTop<${point.scroll - 20}`)
  await ui.evaluate(`new Promise(resolve=>{const list=document.querySelector('.event-list');let last=list.scrollTop,still=0;
    const check=()=>{still=list.scrollTop===last?still+1:0;last=list.scrollTop;if(still>=8)resolve(true);else requestAnimationFrame(check)};requestAnimationFrame(check)})`)
  holdPages = true
  for (let page = 1; page < 24; page++) {
    // Reach the oldest visible row as a user does, then request the next page.
    const anchor = await ui.evaluate(`(()=>{const list=document.querySelector('.event-list');
      list.dispatchEvent(new WheelEvent('wheel',{deltaY:-40,bubbles:true}));list.scrollTop=0;
      const row=list.querySelector('[data-event-id]');return {id:row.dataset.eventId,top:row.getBoundingClientRect().top}})()`)
    await until(() => !!releasePage, 'upward scroll requests the next history page')
    await ui.wait('document.querySelector(".history-more[aria-busy=true]")')
    await ui.frames()
    assert.equal(await ui.evaluate('!!document.querySelector(".history-skeleton")'), false, 'loading a page leaves existing rows readable')
    const loadingTop = await ui.evaluate(`document.querySelector('[data-event-id="${anchor.id}"]').getBoundingClientRect().top`)
    assert(Math.abs(loadingTop - anchor.top) < 2, 'the loading indicator does not move the message being read')
    releasePage()
    await ui.wait(`document.querySelector('[data-event-id=scroll-${2300 - page * 100}]') && !document.querySelector('.history-more[aria-busy=true]')`)
    await ui.frames()
    const after = await ui.evaluate(`(()=>{const list=document.querySelector('.event-list'),row=document.querySelector('[data-event-id="${anchor.id}"]');
      return {top:row.getBoundingClientRect().top,scroll:list.scrollTop,count:list.querySelectorAll('[data-event-id]').length}})()`)
    assert(Math.abs(after.top - anchor.top) < 2, `page ${page + 1} keeps the reading position: ${JSON.stringify({anchor,after})}`)
    assert(after.count <= 2000)
    assert.equal(reads, page + 1, 'one upward scroll loads one page')
  }
  send('room:events', [{ roomId: 456, events: [event(2401)] }])
  await ui.wait('document.querySelector(".jump-latest").textContent.includes("1 条新消息")')
  assert.equal(await ui.evaluate('!!document.querySelector("[data-event-id=scroll-2401]")'), false, 'live arrivals leave the history window frozen')
  // The button stands on the list's end, over the list and clear of what is below it. (It was once a fixed distance
  // from the column's bottom, and lay across the composer's top edge once the composer had grown.)
  await ui.settled('.room-slot')
  const jumpPlace = await ui.evaluate('(()=>{const b=document.querySelector(".jump-latest").getBoundingClientRect(),l=document.querySelector(".event-list").getBoundingClientRect();return {above:Math.round(l.bottom-b.bottom),inside:b.top>l.top}})()')
  assert.deepEqual(jumpPlace, { above: 12, inside: true }, 'the jump button sits just above the list\'s end')
  await ui.click('.jump-latest')
  await ui.wait('document.querySelector("[data-event-id=scroll-2401]") && !document.querySelector(".jump-latest")')
  console.log('PASS: upward history paging preserves variable-height rows through the bounded window.')
}

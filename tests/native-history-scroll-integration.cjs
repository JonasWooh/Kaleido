const assert = require('node:assert/strict')

module.exports = async ({ ui, data, send, win }) => {
  const event = i => ({ kind: 'danmaku', id: `wheel-${i}`, roomId: 456, ts: i * 1000, uid: 12,
    uname: '自然上滑测试', text: `消息 ${i}`, guardLevel: 0, isAdmin: false })
  let reads = 0, cursor = 200
  data.historyRead = () => {
    reads++
    const end = cursor; cursor = Math.max(0, cursor - 50)
    return { events: Array.from({ length: end - cursor }, (_, i) => event(cursor + i)), before: cursor + 1, hasMore: cursor > 0 }
  }
  send('room:events', [{ roomId: 456, events: Array.from({ length: 5 }, (_, i) => event(200 + i)) }])
  await ui.wait('document.querySelector("[data-event-id=wheel-204]")')
  await ui.settled('.room-slot')
  await ui.evaluate(`(()=>{window.__wheelTrace=[];const list=document.querySelector('.event-list');for(const type of ['wheel','scroll'])
    list.addEventListener(type,event=>window.__wheelTrace.push({type,dy:event.deltaY,top:list.scrollTop,height:list.scrollHeight,client:list.clientHeight,
      reading:!!document.querySelector('.jump-latest'),first:list.querySelector('[data-event-id]')?.dataset.eventId}),{passive:true})})()`)
  const wheel = async delta => {
    const point = await ui.evaluate(`(()=>{const r=document.querySelector('.event-list').getBoundingClientRect();
      return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()`)
    win.webContents.sendInputEvent({ type: 'mouseWheel', ...point, deltaX: 0, deltaY: delta, canScroll: true })
    await ui.evaluate(`new Promise(resolve=>{const list=document.querySelector('.event-list');let last=list.scrollTop,still=0;
      const check=()=>{still=list.scrollTop===last?still+1:0;last=list.scrollTop;if(still>=8)resolve(true);else requestAnimationFrame(check)};requestAnimationFrame(check)})`)
  }
  // No records drawer, buttons, synthetic wheel events or direct scrollTop assignment.
  await wheel(12)
  await ui.wait('document.querySelector("[data-event-id=wheel-150]") && !document.querySelector(".history-more[aria-busy=true]")')
  const before = await ui.evaluate('document.querySelector(".event-list").scrollTop')
  await wheel(12)
  assert.equal(await ui.evaluate('!!document.querySelector("[data-event-id=wheel-150]")'), true,
    'a small upward wheel near the bottom must not discard loaded history')
  const after = await ui.evaluate('document.querySelector(".event-list").scrollTop')
  assert(after < before, `small upward wheel makes reading progress: ${JSON.stringify({ before, after, trace: await ui.evaluate('window.__wheelTrace') })}`)
  send('room:events', [{ roomId: 456, events: [event(205)] }])
  await ui.wait('document.querySelector(".jump-latest")?.textContent.includes("1 条新消息")')
  assert.equal(await ui.evaluate('!!document.querySelector("[data-event-id=wheel-205]")'), false, 'new live messages cannot interrupt a small upward gesture')
  for (let step = 0; step < 30 && cursor > 0; step++) await wheel(700)
  assert.equal(cursor, 0, 'continued native wheel scrolling loads every older page automatically')
  assert.equal(reads, 4, 'history cursor advances without reloading the latest page')
  assert.equal(await ui.evaluate('!!document.querySelector(".room-fold-panel")'), false, 'history is readable with the drawer closed')
  for (let step = 0; step < 10 && (await ui.evaluate('document.querySelector(".event-list").scrollTop')) > 1; step++) await wheel(700)
  assert((await ui.evaluate('document.querySelector(".event-list").scrollTop')) <= 1, 'the oldest saved messages are reachable by native wheel alone')
  // The button fades out for a moment after following resumes; `.is-leaving` is no longer "reading".
  for (let step = 0; step < 24 && (await ui.evaluate('!!document.querySelector(".jump-latest:not(.is-leaving)")')); step++) await wheel(-7000)
  assert.equal(await ui.evaluate('!!document.querySelector("[data-event-id=wheel-205]") && !document.querySelector(".jump-latest:not(.is-leaving)")'), true,
    `downward scrolling returns to the latest: ${JSON.stringify(await ui.evaluate('window.__wheelTrace.slice(-20)'))}`)
  send('room:events', [{ roomId: 456, events: [event(206)] }])
  await ui.wait('document.querySelector("[data-event-id=wheel-206]")')
  assert.equal(await ui.evaluate('!!document.querySelector(".jump-latest:not(.is-leaving)")'), false, 'scrolling down to the latest resumes live following')
  console.log('PASS: native upward wheel scrolling opens and continues history without buttons, including small deltas near the bottom.')
}

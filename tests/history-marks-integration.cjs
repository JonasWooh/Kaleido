// What tells saved records from the live list in a column (src/renderer/src/historyMarks.ts): a rule down their left
// edge, a line where one sitting ends and the next begins, a labelled line where they end, and a note pinned to the top
// of the list while the row there is a saved record. The saved records here are three sittings: three days ago, one that
// ran past midnight the night before last, and two hours ago.
const assert = require('node:assert/strict')
const { until } = require('./support/ui.cjs')

module.exports = async ({ ui, data, send }) => {
  const midnight = daysAgo => { const day = new Date(); day.setHours(0, 0, 0, 0); day.setDate(day.getDate() - daysAgo); return day.getTime() }
  const said = (ts, n) => ({ kind: 'danmaku', id: `mark-${n}`, roomId: 456, ts, uid: 30 + (n % 5), uname: `当时的观众 ${n % 5}`, text: `当时的弹幕 ${n}`, guardLevel: 0, isAdmin: false })
  const times = [
    ...Array.from({ length: 20 }, (_, i) => midnight(3) + 21 * 3_600_000 + i * 5000),
    ...[-20_000, -10_000, 5000, 15_000].map(offset => midnight(1) + offset),
    ...Array.from({ length: 10 }, (_, i) => Date.now() - 2 * 3_600_000 + i * 5000),
  ]
  const saved = times.map(said)
  let reads = 0
  data.historyRead = () => ++reads === 1 ? { events: saved, before: 100, hasMore: true } : { events: [], before: 1, hasMore: false }
  send('room:events', [{ roomId: 456, events: [{ ...said(Date.now(), 999), id: 'mark-live', uname: '现在的观众', text: '现在的弹幕' }] }])
  await ui.wait('document.querySelector("[data-event-id=mark-live]")')
  assert.equal(await ui.evaluate('!!document.querySelector(".history-reading span, .history-boundary, .history-gap, .event-chunk.is-saved")'), false, 'a live list has none of the marks')
  assert.equal(await ui.evaluate('document.querySelector(".history-reading").getBoundingClientRect().height'), 0, 'the note has no room of its own')

  await ui.button('.history-more', '加载更早记录')
  await ui.wait('document.querySelector("[data-event-id=mark-0]")'); await ui.frames()
  // Where the saved records end: said in full, with when the last one is from.
  const boundary = await ui.evaluate('document.querySelector(".history-boundary").textContent')
  assert.match(boundary, /^以上是之前保存的本地记录最后一条：(今天|昨天) \d\d:\d\d · 以下是这次打开后的消息$/)
  assert.equal(await ui.evaluate('document.querySelector(".history-boundary").nextElementSibling.querySelector("[data-event-id]").dataset.eventId'), 'mark-live')
  // One line per sitting that begins, and one for the midnight a sitting ran past.
  const gaps = await ui.evaluate('[...document.querySelectorAll(".history-gap")].map(line => [line.textContent, line.nextElementSibling.dataset.eventId])')
  assert.equal(gaps.length, 3, JSON.stringify(gaps))
  assert.deepEqual(gaps.map(gap => gap[1]), ['mark-20', 'mark-22', 'mark-24'])
  assert.equal(gaps[0][0], '前天 23:59 · 距上一条 1 天 2 小时')
  assert.equal(gaps[1][0], '昨天')
  assert.match(gaps[2][0], /^(今天|昨天) \d\d:\d\d · 距上一条 (\d+ 小时( \d+ 分)?|1 天( \d+ 小时)?)$/)
  // Saved rows carry the rule; live ones do not.
  assert.equal(await ui.evaluate('document.querySelector("[data-event-id=mark-0]").closest(".event-chunk").classList.contains("is-saved")'), true)
  assert.equal(await ui.evaluate('document.querySelector("[data-event-id=mark-live]").closest(".event-chunk").classList.contains("is-saved")'), false)
  assert.equal(await ui.evaluate('getComputedStyle(document.querySelector(".event-chunk.is-saved"), "::before").width'), '2px')

  // At the top of the list the first row on screen is a saved record: the note says so, and from when.
  await ui.evaluate('(()=>{const l=document.querySelector(".event-list");l.dispatchEvent(new WheelEvent("wheel",{deltaY:-120,bubbles:true,cancelable:true}));l.scrollTop=0})()')
  await until(() => reads === 2, 'the next page was asked for')
  await ui.wait('!document.querySelector(".history-more") && document.querySelector(".history-reading span")')
  await ui.wait('!document.querySelector(".history-reading").classList.contains("is-low")')
  assert.match(await ui.evaluate('document.querySelector(".history-reading span").textContent'), /^正在看本地记录 · \d+月\d+日 周[日一二三四五六] 21:00$/)
  assert.equal(await ui.evaluate('document.querySelector(".history-reading").getBoundingClientRect().height'), 0)
  // It lies inside the list's box, and clicks go through it to the rows.
  const placed = await ui.evaluate(`(() => { const note = document.querySelector('.history-reading span').getBoundingClientRect(), list = document.querySelector('.event-list').getBoundingClientRect()
    const under = document.elementFromPoint((note.left + note.right) / 2, (note.top + note.bottom) / 2)
    return { inside: note.top >= list.top && note.bottom <= list.bottom && note.left >= list.left && note.right <= list.right, through: !!under?.closest('.event-list') } })()`)
  assert.deepEqual(placed, { inside: true, through: true })
  // The copy and +1 of the row under the note never lie under it: there they could not be seen and could still be
  // pressed, a +1 of a saved danmaku into the live room. That row shows none while the note is over their place; a row
  // clear of the note still gets its buttons. Again with the note lower, as under the 「加载更早记录」 row (the class is
  // set here: reaching the top loads the next page at once).
  const underNote = () => ui.evaluate(`(()=>{const note=document.querySelector('.history-reading span').getBoundingClientRect()
    return [...document.querySelectorAll('.event-list .ev-danmaku[data-event-id]')].find(r=>{const b=r.getBoundingClientRect();return b.bottom>note.top+1&&b.top<note.bottom-1})?.dataset.eventId})()`)
  const buttonsOf = id => ui.evaluate(`(()=>{const note=document.querySelector('.history-reading span').getBoundingClientRect(),buttons=[...document.querySelectorAll('[data-event-id="${id}"] .message-actions button')]
    return {count:buttons.length,clear:buttons.every(b=>{const r=b.getBoundingClientRect(),at=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return (at===b||b.contains(at))&&(r.right<=note.left||r.left>=note.right||r.bottom<=note.top||r.top>=note.bottom)})}})()`)
  // No real pointer here: a made-up pointerover picks the row, and the focus on its name shows its plate (:focus-within).
  const pointAt = id => ui.evaluate(`(()=>{const row=document.querySelector('[data-event-id="${id}"]');row.dispatchEvent(new PointerEvent('pointerover',{bubbles:true}));row.querySelector('.uname').focus({preventScroll:true})})()`)
  for (const low of [false, true]) {
    if (low) { await ui.evaluate('document.querySelector(".history-reading").classList.add("is-low")'); await ui.wait('document.querySelector(".history-reading span").getAnimations().length===0') }
    const covered = await underNote(), below = await ui.evaluate(`document.querySelector('[data-event-id="${covered}"]').nextElementSibling?.nextElementSibling?.dataset.eventId`)
    assert.ok(covered && below, 'a row lies under the note, and one further down')
    await pointAt(below); await ui.wait(`document.querySelector('[data-event-id="${below}"] .message-actions button')`); await ui.frames()
    assert.deepEqual(await buttonsOf(below), { count: 2, clear: true }, 'a row clear of the note has its buttons')
    await pointAt(covered); await ui.frames()
    assert.deepEqual(await buttonsOf(covered), { count: 0, clear: true }, `${low ? 'lower, ' : ''}the row under the note shows no buttons under it`)
  }
  await ui.evaluate('document.querySelector(".history-reading").classList.remove("is-low");document.activeElement?.blur()')
  if (process.env.KALEIDO_UI_SHOTS) await require('./support/shots.cjs')(ui, 'history-reading')
  // Further down it follows the row at the top: the sitting of two hours ago, then nothing once that row is a live one.
  await ui.evaluate('(()=>{const l=document.querySelector(".event-list"),row=document.querySelector("[data-event-id=mark-26]");l.scrollTop+=row.getBoundingClientRect().top-l.getBoundingClientRect().top})()')
  await ui.wait('/^正在看本地记录 · (今天|昨天) \\d\\d:\\d\\d$/.test(document.querySelector(".history-reading span")?.textContent ?? "")')
  if (process.env.KALEIDO_UI_SHOTS) {
    await ui.evaluate('document.querySelector("[data-event-id=mark-22]").scrollIntoView({ block: "center" })'); await ui.frames()
    await require('./support/shots.cjs')(ui, 'history-gaps')
    // The same in the other theme.
    const theme = await ui.evaluate('document.documentElement.dataset.theme')
    await ui.evaluate(`document.documentElement.dataset.theme = ${JSON.stringify(theme === 'dark' ? 'light' : 'dark')};void 0`); await ui.frames()
    await require('./support/shots.cjs')(ui, 'history-gaps-other-theme')
    await ui.evaluate(`document.documentElement.dataset.theme = ${JSON.stringify(theme)};void 0`); await ui.frames()
    await ui.evaluate('document.querySelector(".history-boundary").scrollIntoView({ block: "center" })'); await ui.frames()
    await require('./support/shots.cjs')(ui, 'history-boundary')
  }
  // Back at the latest message the saved records leave the list, and the note with them.
  await ui.evaluate('[...document.querySelectorAll(".room-column button")].find(b=>b.textContent.includes("回到最新")||b.textContent.includes("条新消息")).click()')
  await ui.wait('!document.querySelector("[data-event-id=mark-0]") && !document.querySelector(".history-reading span")')
  assert.equal(await ui.evaluate('!!document.querySelector(".history-boundary, .history-gap, .event-chunk.is-saved")'), false)
  console.log('PASS: saved records are marked: a rule, a line per sitting and per midnight, a labelled end, and a pinned note of what is being read.')
}

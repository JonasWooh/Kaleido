const assert = require('node:assert/strict')
const { setTimeout: delay } = require('node:timers/promises')
const { session } = require('electron')
const { until } = require('./support/ui.cjs')

// Following the latest message is decided by what the user does, never by layout. The user's actions here are native
// input events (sendInputEvent) or clicks on the app's own controls. The one synthetic wheel stands for a wheel that does
// not move the list, and the one write to the list's scroll position stands for the browser moving it by itself. The
// checks up to the scrollbar drag failed before 2026-11-27 (the list froze at the bottom and scrolling down could not
// bring it back); the three after it failed before 2026-11-28 (the list paused by itself).
module.exports = async ({ ui, send, win, url, join, reads }) => {
  const input = event => win.webContents.sendInputEvent(event)
  const say = id => ({ kind: 'danmaku', id, roomId: 456, ts: Date.now(), uid: 12, uname: '跟随测试', text: `消息 ${id}`, guardLevel: 0, isAdmin: false })
  const many = (prefix, length) => Array.from({ length }, (_, i) => say(`${prefix}-${i}`))
  const forward = events => send('room:events', [{ roomId: 456, events }])
  const shown = id => ui.wait(`document.querySelector('[data-event-id="${id}"]')`)
  const state = () => ui.evaluate(`(()=>{const l=document.querySelector('.event-list'),j=document.querySelector('.jump-latest:not(.is-leaving)');
    return {paused:!!j,label:j?j.textContent.trim():null,fromEnd:Math.round(l.scrollHeight-l.clientHeight-l.scrollTop),jumpSeen:!!window.__jumpSeen}})()`)
  // From here on, notes whether the 「回到最新」 button showed at all.
  const watchJump = () => ui.evaluate(`(()=>{window.__jumpSeen=!!document.querySelector('.jump-latest');window.__jumpObserver?.disconnect();
    window.__jumpObserver=new MutationObserver(()=>{if(document.querySelector('.jump-latest'))window.__jumpSeen=true});
    window.__jumpObserver.observe(document.querySelector('.room-column'),{childList:true})})()`)
  // From here on, records how far each scroll event moved the list.
  const traceScroll = () => ui.evaluate(`(()=>{const l=document.querySelector('.event-list');let prev=l.scrollTop;window.__moves=[];
    if(window.__traceScroll)l.removeEventListener('scroll',window.__traceScroll);
    window.__traceScroll=()=>{window.__moves.push(Math.round(l.scrollTop-prev));prev=l.scrollTop};l.addEventListener('scroll',window.__traceScroll,{passive:true})})()`)
  const biggestDrop = () => ui.evaluate('Math.min(0,...window.__moves)')
  const settle = () => ui.evaluate(`new Promise(resolve=>{const l=document.querySelector('.event-list');let last=l.scrollTop,still=0;
    const check=()=>{still=l.scrollTop===last?still+1:0;last=l.scrollTop;if(still>=8)resolve(true);else requestAnimationFrame(check)};requestAnimationFrame(check)})`)
  const center = () => ui.evaluate(`(()=>{const r=document.querySelector('.event-list').getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()`)
  // Electron's native wheel: a negative deltaY scrolls down (towards the newest message), a positive one up.
  const wheel = async deltaY => { input({ type: 'mouseWheel', ...(await center()), deltaX: 0, deltaY, canScroll: true }); await settle() }
  // A real left click on a message's text (not a button), the way a viewer clicks into the list.
  const clickText = async () => {
    const point = await ui.evaluate(`(()=>{const l=document.querySelector('.event-list'),box=l.getBoundingClientRect();
      window.__pressed=false;l.addEventListener('pointerdown',()=>{window.__pressed=true},{once:true});
      const texts=[...l.querySelectorAll('[data-event-id] .text')].filter(t=>{const r=t.getBoundingClientRect();return r.width>4&&r.top>box.top+4&&r.bottom<box.bottom-4});
      const r=texts[Math.floor(texts.length/2)].getBoundingClientRect();return {x:Math.round(r.left+Math.min(10,r.width/2)),y:Math.round(r.top+r.height/2)}})()`)
    for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) input({ type, ...point, button: 'left', clickCount: 1 })
    await ui.wait('window.__pressed===true')
  }
  const press = async keyCode => { for (const type of ['keyDown', 'keyUp']) input({ type, keyCode }); await settle() }
  const openDrawer = async () => {
    await ui.click('.room-fold-toggle')
    await ui.wait('document.querySelector(".room-fold-drawer[data-open]")'); await delay(350); await settle()
    return ui.evaluate('Math.round(document.querySelector(".room-fold-drawer").getBoundingClientRect().height)')
  }
  const drawerClosed = async () => { await ui.wait('!document.querySelector(".room-fold-drawer[data-open]")'); await delay(350); await settle() }
  // Still following since watchJump: the button never showed, and a new message lands at the bottom.
  const assertFollowing = async (label, id) => {
    const before = await state()
    assert.equal(before.paused || before.jumpSeen, false, `${label}: the list keeps following ${JSON.stringify(before)}`)
    forward([say(id)]); await shown(id); await settle()
    const after = await state()
    assert(!after.paused && after.fromEnd < 2, `${label}: the new message shows at the bottom ${JSON.stringify(after)}`)
  }
  const resumed = async (label, id) => {
    await ui.wait('!document.querySelector(".jump-latest:not(.is-leaving)")'); await shown(id); await settle()
    const s = await state()
    assert(!s.paused && s.fromEnd < 2, `${label}: back on the latest message ${JSON.stringify(s)}`)
  }

  // A short list whose earlier records turn out to be empty: the upward notch asks for them and the list follows on.
  forward(many('short', 5)); await shown('short-4'); await ui.settled('.room-slot'); await settle()
  await watchJump()
  await wheel(120)
  await until(() => reads() === 1, 'an upward wheel on a short list asks for earlier records')
  await delay(300)
  await assertFollowing('a short list with no earlier records', 'short-after')

  // The rank drawer closing because of a click in the list makes the list taller: layout, not the user.
  forward(many('fill', 60)); await shown('fill-59'); await ui.settled('.room-slot'); await settle()
  await openDrawer()
  await watchJump()
  await clickText()
  await drawerClosed()
  await assertFollowing('the drawer closed by a click in the list', 'drawer-after')

  // Paused near the end, the drawer closing clamps the list to the end of its frozen window. Scrolling on (wheel, End)
  // is the way back; the browser has nowhere left to scroll, so no scroll event comes.
  for (const [how, back] of [['wheel', () => wheel(-120)], ['End', async () => { await clickText(); await press('End') }]]) {
    const drawer = await openDrawer()
    await wheel(Math.round(drawer / 2))
    const reading = await state()
    assert(reading.paused && reading.fromEnd > 10, `an upward wheel pauses (${how}) ${JSON.stringify(reading)}`)
    await ui.click('.room-fold-toggle'); await drawerClosed()
    const atEnd = await state()
    assert(atEnd.paused && atEnd.fromEnd < 1, `closing the drawer leaves the frozen window at its end (${how}) ${JSON.stringify(atEnd)}`)
    forward([say(`end-${how}`)])
    await ui.wait('document.querySelector(".jump-latest")?.textContent.includes("1 条新消息")')
    await back()
    await resumed(`${how} past the end of a frozen window`, `end-${how}`)
  }

  // An upward wheel that never moves the list gives its hold back.
  await watchJump()
  await ui.evaluate(`document.querySelector('.event-list').dispatchEvent(new WheelEvent('wheel',{deltaY:-3,bubbles:true,cancelable:true}));void 0`)
  await delay(450)
  await assertFollowing('an upward wheel that does not move the list', 'nudge-after')

  // A picture whose size is unknown until it loads, after its row is already at the bottom, must not leave the list
  // above the bottom. Its request is held until then.
  const requests = session.defaultSession.webRequest, localOnly = (request, done) => done({ cancel: !request.url.startsWith(url) })
  let releasePicture
  requests.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (request, done) => {
    if (request.url.includes('?late=')) releasePicture = () => done({})
    else localOnly(request, done)
  })
  try {
    await watchJump()
    const late = await ui.evaluate(`location.origin+'/src/assets/logo.svg?late='+Date.now()`)
    forward([{ ...say('late-picture'), emoteUrl: late }]); await shown('late-picture')
    await until(() => !!releasePicture, 'the picture is requested')
    await ui.frames(); await settle()
    const rowHeight = () => ui.evaluate('Math.round(document.querySelector("[data-event-id=late-picture]").getBoundingClientRect().height)')
    const before = await rowHeight()
    const release = releasePicture; releasePicture = undefined; release()
    await ui.wait('document.querySelector("[data-event-id=late-picture] img.emote")?.complete && document.querySelector("[data-event-id=late-picture] img.emote").naturalWidth>0')
    await ui.frames(); await settle()
    const after = await rowHeight(), pictured = await state()
    assert(after > before + 10, `the picture made its row taller (${before} → ${after})`)
    assert(!pictured.paused && pictured.fromEnd < 2, `a late picture keeps the list at the bottom ${JSON.stringify(pictured)}`)
  } finally {
    requests.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, localOnly)
    releasePicture?.()
  }

  // Past LIVE_RENDER_LIMIT the window slides, and every 25 messages its first chunk (held at its remembered height while
  // off screen) leaves the top at once, moving the scroll position up by several hundred pixels. Both a click in the
  // list and a downward wheel just before that must leave the list following.
  forward(many('slide-a', 120)); await shown('slide-a-119')
  forward(many('slide-b', 120)); await shown('slide-b-119'); await ui.settled('.room-slot'); await settle()
  const firstChunk = () => ui.evaluate(`document.querySelector('.event-list .event-stream > .event-chunk').querySelectorAll('[data-event-id]').length`)
  const dropFirstChunk = async (prefix, before) => {
    const left = await firstChunk()
    if (left > 3) { forward(many(`${prefix}-trim`, left - 3)); await shown(`${prefix}-trim-${left - 4}`); await delay(300); await settle() }
    assert.equal(await firstChunk(), 3)
    await watchJump(); await traceScroll()
    await before()
    forward(many(prefix, 3)); await shown(`${prefix}-2`); await delay(300); await settle()
    assert((await biggestDrop()) < -300, `the first chunk left the top in one piece: ${await ui.evaluate('JSON.stringify(window.__moves)')}`)
  }
  await dropFirstChunk('drop', clickText)
  await assertFollowing('a chunk leaving the top right after a click in the list', 'drop-after')

  // Scrolling on downwards at the bottom (as people overshoot): the first chunk leaving right after a notch, then two
  // messages every ~0.1 s for a few seconds.
  await dropFirstChunk('notch', () => wheel(-120))
  const notched = await state()
  assert.equal(notched.paused || notched.jumpSeen, false, `a chunk leaving the top right after a downward notch ${JSON.stringify(notched)}`)
  await traceScroll()
  const point = await center()
  for (let i = 0; i < 40; i++) {
    input({ type: 'mouseWheel', ...point, deltaX: 0, deltaY: -120, canScroll: true })
    forward(many(`stream-${i}`, 2))
    await delay(90)
  }
  await shown('stream-39-1'); await settle()
  assert((await biggestDrop()) < -300, 'chunks left the top while the wheel turned')
  await assertFollowing('scrolling down at the bottom while messages arrive', 'stream-after')

  // Dragging the scrollbar: up pauses; held past two seconds (no pointer events reach the page meanwhile), then dragged
  // slowly to the end, it resumes.
  const bar = await ui.evaluate(`(()=>{const l=document.querySelector('.event-list'),r=l.getBoundingClientRect(),w=l.offsetWidth-l.clientWidth;
    const track=l.clientHeight,thumb=Math.max(16,track*l.clientHeight/l.scrollHeight),top=(track-thumb)*l.scrollTop/(l.scrollHeight-l.clientHeight);
    return {width:w,x:Math.round(r.right-w/2),y:Math.round(r.top+top+thumb/2)}})()`)
  assert(bar.width > 0, `the list has a scrollbar to drag ${JSON.stringify(bar)}`)
  input({ type: 'mouseMove', x: bar.x, y: bar.y })
  input({ type: 'mouseDown', x: bar.x, y: bar.y, button: 'left', clickCount: 1 })
  for (let i = 1; i <= 6; i++) { input({ type: 'mouseMove', x: bar.x, y: bar.y - 20 * i, modifiers: ['leftbuttondown'] }); await delay(25) }
  await delay(300)
  const dragged = await state()
  assert(dragged.paused && dragged.fromEnd > 100, `dragging the scrollbar up pauses ${JSON.stringify(dragged)}`)
  forward([say('drag-unread')])
  await ui.wait('document.querySelector(".jump-latest")?.textContent.includes("1 条新消息")')
  await delay(2300)
  for (let i = 1; i <= 10; i++) { input({ type: 'mouseMove', x: bar.x, y: bar.y - 120 + 16 * i, modifiers: ['leftbuttondown'] }); await delay(40) }
  input({ type: 'mouseUp', x: bar.x, y: bar.y + 40, button: 'left', clickCount: 1 })
  await resumed('dragging the scrollbar slowly to the end', 'drag-unread')

  // Only the user pauses it. Something else moving a following list up (the browser keeping its scroll anchor, a
  // position snapping) is put back at the end. Before 2026-11-28 any upward movement without a size change paused it.
  await watchJump()
  await ui.evaluate("document.querySelector('.event-list').scrollTop-=60;void 0")
  await ui.frames(); await settle()
  const putBack = await state()
  assert(!putBack.paused && putBack.fromEnd < 2, `moved up by something other than the user, the list is put back at the end ${JSON.stringify(putBack)}`)
  await assertFollowing('the list moved up by something other than the user', 'moved-after')

  // 「回到最新」 glides back and lands on the newest message on time while messages keep arriving, and the button does not
  // come back. Before 2026-11-28 the glide stopped short of rows that arrived during it and jumped the rest at 0.7 s.
  await wheel(240)
  await ui.wait('document.querySelector(".jump-latest:not(.is-leaving)")')
  forward(many('unread', 3)); await ui.wait('document.querySelector(".jump-latest")?.textContent.includes("3 条新消息")')
  // Each frame from the click on: time, distance from the end, and whether the button is showing.
  await ui.evaluate(`(()=>{const l=document.querySelector('.event-list');window.__glide=[];
    document.addEventListener('click',()=>{const t0=performance.now();const f=()=>{const t=performance.now()-t0;
      window.__glide.push([Math.round(t),+(l.scrollHeight-l.clientHeight-l.scrollTop).toFixed(1),!!document.querySelector('.jump-latest:not(.is-leaving)')]);
      if(t<900)requestAnimationFrame(f)};requestAnimationFrame(f)},{capture:true,once:true})})()`)
  await ui.pointerClick('.jump-latest:not(.is-leaving)')
  const clicked = performance.now()
  for (let i = 0; i < 8; i++) { forward(many(`glide-${i}`, 2)); await delay(40) }
  // And one after the glide's time is up: it lands at the bottom at once, as when the list was following all along.
  await delay(Math.max(0, 500 - (performance.now() - clicked))); forward([say('glide-late')])
  await shown('glide-late'); await delay(500)
  const frames = await ui.evaluate('window.__glide')
  const late = frames.filter(([t]) => t >= 380), early = frames.filter(([t]) => t < 200)
  assert(early.some(([, distance]) => distance > 20), `it glides rather than jumps ${JSON.stringify(frames.slice(0, 12))}`)
  assert(late.length > 5 && late.every(([, distance, button]) => distance < 2 && !button), `on the newest message once the glide is over, following ${JSON.stringify(frames)}`)
  await watchJump()
  await assertFollowing('after gliding back while messages arrived', 'glide-after')

  // Back at the latest message by scrolling, after several chunks' worth of messages arrived while reading: those chunks
  // were never on screen and stand at a placeholder height, far from their real one (their rows wrap over several
  // lines). The last chunk is made just taller than the list, so the first few pixels scrolled up reach the chunk above
  // it. Scrolling up in small steps, each wheel event reaching the page after the list has moved for the one before (a
  // trackpad), must not move the row being read by more than the scrolling itself. Before 2026-12-19 the list was still
  // styled as following for as long as the gesture went on, so that chunk took its real height as the list moved into
  // it and pushed the rows on screen down by the difference at once.
  const tall = id => ({ ...say(id), text: `消息 ${id} ` + '小时候家里经常都是海鲜很少有我喜欢吃的牛肉鸡肉猪肉'.repeat(4) })
  const end = await ui.evaluate(`(()=>{const l=document.querySelector('.event-list'),tops=[...l.querySelectorAll('[data-event-id]')].slice(-2).map(row=>row.getBoundingClientRect().top);
    return {client:l.clientHeight,pitch:tops[1]-tops[0],rows:l.querySelector('.event-stream > .event-chunk:last-child').querySelectorAll('[data-event-id]').length}})()`)
  // A chunk holds 25 places of the room's stream: the tall rows end on such a boundary, the short ones after them are the last chunk.
  const tallRows = 100 + (25 - (end.rows + 100) % 25) % 25, shortRows = Math.floor(end.client / end.pitch) + 1
  assert(end.pitch > 20 && shortRows <= 25, `the last chunk can be made taller than the list ${JSON.stringify(end)}`)
  await wheel(240)
  await ui.wait('document.querySelector(".jump-latest:not(.is-leaving)")')
  forward([...Array.from({ length: tallRows }, (_, i) => tall(`tall-${i}`)), ...many('last', shortRows)])
  await ui.wait('document.querySelector(".jump-latest")?.textContent.includes("99+ 条新消息")')
  for (let i = 0; i < 12 && (await state()).paused; i++) await wheel(-120)
  await resumed('scrolling down to the end after a long read', `last-${shortRows - 1}`)
  const above = await ui.evaluate(`(()=>{const l=document.querySelector('.event-list'),last=l.querySelector('.event-stream > .event-chunk:last-child'),before=last.previousElementSibling;
    return {rows:last.querySelectorAll('[data-event-id]').length,reach:Math.round(l.getBoundingClientRect().top-last.getBoundingClientRect().top),
      drawn:before.querySelector('[data-event-id]').checkVisibility({contentVisibilityAuto:true}),height:Math.round(before.getBoundingClientRect().height)}})()`)
  assert(above.rows === shortRows && above.reach > 0 && above.reach <= 60 && !above.drawn, `the chunk above the last one was never drawn and is a few pixels above the list ${JSON.stringify(above)}`)
  // From here on, each frame: how far the row near the top of the list has moved on screen since the frame before.
  await ui.evaluate(`(()=>{const l=document.querySelector('.event-list');let row,top;window.__rowMoves=[];
    const look=()=>{const box=l.getBoundingClientRect();if(row?.isConnected)window.__rowMoves.push(Math.round(row.getBoundingClientRect().top-top));
      row=document.elementFromPoint(box.left+box.width/2,box.top+30)?.closest('[data-event-id]')??row;top=row?.getBoundingClientRect().top;
      window.__rowFrame=requestAnimationFrame(look)};look()})()`)
  const middle = await center()
  for (let i = 0; i < 150; i++) { input({ type: 'mouseWheel', ...middle, deltaX: 0, deltaY: 20, canScroll: true, hasPreciseScrollingDeltas: true }); await delay(16) }
  await settle()
  const rowMoves = await ui.evaluate('cancelAnimationFrame(window.__rowFrame),window.__rowMoves'), upward = await state()
  assert(upward.paused && upward.fromEnd > 2000, `the small steps scrolled the list up through the chunks ${JSON.stringify(upward)}`)
  assert(Math.max(...rowMoves.map(Math.abs)) < 120, `the row being read moves only as far as the wheel scrolls ${JSON.stringify(rowMoves.filter(move => Math.abs(move) >= 120))}`)
  const grown = await ui.evaluate(`Math.round(document.querySelector('[data-event-id="tall-${tallRows - 1}"]').closest('.event-chunk').getBoundingClientRect().height)`)
  assert(grown > above.height + 300, `the chunk above took its real height, far from the placeholder (${above.height} → ${grown})`)
  await ui.pointerClick('.jump-latest:not(.is-leaving)')
  await resumed('回到最新 after reading up through the chunks', `last-${shortRows - 1}`)
  // The button has finished leaving.
  await ui.wait('!document.querySelector(".jump-latest")')
  await watchJump()
  await assertFollowing('after reading up through the chunks', 'tall-after')

  // A held gesture's pause stands once the list has moved, not when the fingers stop. On a trackpad a wheel event
  // reaches the page after the list has moved for the one before it and before that movement's scroll event. The order
  // is fixed here by hand: the list is moved, the next wheel event is given, and the scroll event follows in the frame.
  // Before 2026-12-19 each wheel event took the list's position as it found it, the scroll listener saw no movement, and
  // 「回到最新」 waited until a quarter of a second after the last wheel event.
  const heldFor = await ui.evaluate(`(async()=>{const l=document.querySelector('.event-list'),wheel=()=>l.dispatchEvent(new WheelEvent('wheel',{deltaY:-20,bubbles:true,cancelable:true}));
    wheel()
    for(let frame=1;frame<=10;frame++){l.scrollTop-=20;wheel();await new Promise(resolve=>requestAnimationFrame(resolve));await new Promise(resolve=>setTimeout(resolve));
      if(document.querySelector('.jump-latest:not(.is-leaving)'))return frame}
    return null})()`)
  assert(heldFor !== null && heldFor <= 3, `「回到最新」 shows once the list has moved up, while wheel events keep coming (frame ${heldFor})`)
  await ui.pointerClick('.jump-latest:not(.is-leaving)')
  await resumed('回到最新 after a held gesture moved the list', 'tall-after')
  await ui.wait('!document.querySelector(".jump-latest")')
  await watchJump()
  await assertFollowing('after a held gesture moved the list', 'held-after')

  // Dragging the column's edge with its picture open, at 125 % scaling (this machine's display). The picture follows
  // 16:9 of the column width, so the list's height changes by fractions of a pixel, often without its rounded
  // clientHeight changing, and the browser snaps the scroll position by a device pixel (0.8 px; in this software-rendered
  // window, not in a visible one with GPU compositing). That is not the user scrolling up; before 2026-11-28 it paused
  // the list. The fixture's pictures are stubs with no stage of their own, so
  // the surface gets a height that follows the column width the same way (half of 16:9, to leave the list room in the
  // test window).
  const zoom = 1.25
  win.webContents.setZoomFactor(zoom)
  await ui.click('.room-slot .player-toggle')
  await ui.wait('document.querySelector(".room-column > .player-surface")')
  await ui.evaluate(`(()=>{const s=document.createElement('style');s.id='test-picture';
    s.textContent='.room-column{container-type:inline-size}.room-column>.player-surface{flex:none;min-height:0!important;height:calc(28.125cqw)!important}';document.head.append(s)})()`)
  await ui.frames(); await ui.settled('.room-slot'); await settle()
  const picture = await ui.evaluate('document.querySelector(".room-column > .player-surface").getBoundingClientRect().height')
  assert(picture > 40 && picture % 1 !== 0, `the picture's height is a fraction of the column width (${picture})`)
  await watchJump()
  // Scroll events that moved the list by under 2 px with neither size changing.
  await ui.evaluate(`(()=>{const l=document.querySelector('.event-list');let p={t:l.scrollTop,h:l.scrollHeight,c:l.clientHeight};window.__snaps=0;
    l.addEventListener('scroll',()=>{const n={t:l.scrollTop,h:l.scrollHeight,c:l.clientHeight};if(n.h===p.h&&n.c===p.c&&n.t!==p.t&&Math.abs(n.t-p.t)<2)window.__snaps++;p=n},{passive:true})})()`)
  const handle = await ui.evaluate(`(()=>{const r=document.querySelector('.col-resizer').getBoundingClientRect();return {x:Math.round((r.left+r.width/2)*${zoom}),y:Math.round((r.top+r.height/2)*${zoom})}})()`)
  input({ type: 'mouseMove', ...handle }); input({ type: 'mouseDown', ...handle, button: 'left', clickCount: 1 })
  for (const [from, to] of [[0, -100], [-100, 0]]) for (let i = 1; i <= 50; i++) {
    input({ type: 'mouseMove', x: handle.x + Math.round(from + (to - from) * i / 50), y: handle.y, modifiers: ['leftbuttondown'] }); await delay(30)
  }
  input({ type: 'mouseUp', ...handle, button: 'left', clickCount: 1 })
  await delay(300); await settle()
  assert((await ui.evaluate('window.__snaps')) > 0, 'the drag snapped the list by a device pixel at least once')
  await assertFollowing('dragging the column edge with a 16:9 picture at 125 %', 'resize-after')
  await ui.evaluate("document.getElementById('test-picture').remove();void 0")
  await ui.click('.room-slot .player-toggle')
  win.webContents.setZoomFactor(1)

  // The focus panel's preview of another room follows by the same rules (useFollowEnd, listScroll.ts). Before
  // 2026-12-19 it went by its distance from the end: within 48 px of it every arrival put the list back, so a touchpad's
  // small steps in a room that keeps talking never got away (the first check failed with the list still at the end).
  await join(457)
  await ui.click('.room-slot[data-room-id="456"] .focus-toggle')
  await ui.wait('document.querySelector(".focus-navigation-toolbar")')
  // The main chat in focus mode, not the navigation preview. After a busy batch, laying out
  // previously skipped chunks must not add their height change to the first upward step.
  await ui.settled('.room-slot.is-focused')
  const mainChat = '.room-slot.is-focused .room-column .event-list'
  // Exercise the case where the browser does not compensate for reflow, independent of
  // compositor timing. Only the app's own anchoring can keep the reading position here.
  await ui.evaluate(`document.querySelector('${mainChat}').style.overflowAnchor='none';void 0`)
  const focusPoint = await ui.evaluate(`(()=>{const b=document.querySelector('${mainChat}').getBoundingClientRect()
    return {x:Math.round(b.left+b.width/2),y:Math.round(b.top+b.height/2)}})()`)
  const precise = deltaY => input({ type: 'mouseWheel', ...focusPoint, deltaX: 0, deltaY, canScroll: true, hasPreciseScrollingDeltas: true })
  const distance = () => ui.evaluate(`(()=>{const l=document.querySelector('${mainChat}');return l.scrollHeight-l.clientHeight-l.scrollTop})()`)
  for (const count of [101, 108, 116, 124]) {
    const prefix = 'focus-main-' + count
    forward(many(prefix, count).map((row, i) => i % 3 ? row : { ...row, text: row.id + '一条会换行的弹幕'.repeat(6) }))
    await shown(prefix + '-' + (count - 1))
    await ui.frames(3)
    assert(Math.abs(await distance()) < 2, 'the main chat starts at the newest row')
    precise(18)
    await ui.wait(`!document.querySelector('${mainChat}').hasAttribute('data-following')`)
    forward(many(prefix + '-incoming', 4))
    await ui.wait('document.querySelector(".room-slot.is-focused .jump-latest")?.textContent.includes("4 条新消息")')
    await ui.frames(3)
    const moved = await distance()
    assert(Math.abs(moved - 18) < 2, `18 px up from the latest row in focus mode moved ${moved} px after ${count} messages`)
    precise(-18)
    await ui.wait(`document.querySelector('${mainChat}').hasAttribute('data-following')`)
    await shown(prefix + '-incoming-3')
  }

  // Keep going past the chunks that were close to the bottom. When an unseen chunk
  // above the reader grows from its estimate, that growth must not count as wheel travel.
  forward(many('deep', 200).map((row, i) => i % 3 ? row : { ...row, text: row.id + '一条会换行的弹幕'.repeat(8) }))
  await shown('deep-199')
  await ui.frames()
  precise(18)
  await ui.wait(`!document.querySelector('${mainChat}').hasAttribute('data-following')`)
  await ui.frames()
  for (let step = 1; step <= 12; step++) {
    const before = await distance()
    precise(400)
    await until(async () => (await distance()) !== before, 'the wheel moved the reading window')
    await ui.frames()
    const moved = await distance()
    assert(Math.abs(moved - (18 + step * 400)) < 2, `step ${step} up through wrapped messages moved ${moved} px in total`)
  }

  // Rewrap earlier rows with native anchoring off. The first visible message stays put.
  const adjust = key => ui.evaluate(`document.querySelector('.focus-divider-width').dispatchEvent(new KeyboardEvent('keydown',{key:'${key}',bubbles:true,cancelable:true}));void 0`)
  const beforeResize = await ui.evaluate(`(()=>{const l=document.querySelector('${mainChat}'),top=l.getBoundingClientRect().top
    const row=[...l.querySelectorAll('[data-event-id]')].find(r=>r.getBoundingClientRect().bottom>top)
    return {id:row.dataset.eventId,y:row.getBoundingClientRect().top,width:l.clientWidth}})()`)
  for (let n=0;n<4;n++) await adjust('ArrowLeft')
  await ui.frames(3)
  assert(await ui.evaluate(`document.querySelector('${mainChat}').clientWidth>${beforeResize.width}`))
  const afterY = await ui.evaluate(`document.querySelector('${mainChat} [data-event-id="${beforeResize.id}"]').getBoundingClientRect().top`)
  assert(Math.abs(afterY-beforeResize.y)<2, 'resizing the chat keeps the reading position')
  await adjust('Home')
  await ui.click('.room-slot.is-focused .jump-latest')
  await ui.wait(`document.querySelector('${mainChat}').hasAttribute('data-following')`)
  await ui.evaluate(`document.querySelector('${mainChat}').style.removeProperty('overflow-anchor');void 0`)
  await ui.click('.focus-navigation-toolbar')
  await ui.wait('document.querySelector(".focus-chat-preview")')
  const preview = '.focus-chat-preview .event-list'
  const told = id => ({ ...say(id), roomId: 457 })
  const tell = events => send('room:events', [{ roomId: 457, events }])
  await tell(Array.from({ length: 120 }, (_, i) => told(`preview-${i}`)))
  await ui.wait(`document.querySelectorAll('${preview} [data-event-id]').length===100`)
  const previewState = () => ui.evaluate(`(()=>{const l=document.querySelector('${preview}');
    return {fromEnd:Math.round(l.scrollHeight-l.clientHeight-l.scrollTop),latest:!!document.querySelector('.focus-preview-latest'),range:l.scrollHeight-l.clientHeight}})()`)
  const previewSettled = () => ui.evaluate(`new Promise(resolve=>{const l=document.querySelector('${preview}');let last=l.scrollTop,still=0;
    const check=()=>{still=l.scrollTop===last?still+1:0;last=l.scrollTop;if(still>=8)resolve(true);else requestAnimationFrame(check)};requestAnimationFrame(check)})`)
  const previewPoint = await ui.evaluate(`(()=>{const r=document.querySelector('${preview}').getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()`)
  const previewWheel = (deltaY, precise) => input({ type: 'mouseWheel', ...previewPoint, deltaX: 0, deltaY, canScroll: true, ...(precise ? { hasPreciseScrollingDeltas: true } : {}) })
  await previewSettled()
  const before = await previewState()
  assert(before.fromEnd <= 1 && !before.latest && before.range > 400, `the preview starts on its newest row with room to scroll (${JSON.stringify(before)})`)
  // Thirty touchpad steps of 6 px up, a new message with each.
  for (let i = 0; i < 30; i++) {
    previewWheel(6, true)
    // Replacing a short row with a wrapped one changes the list height in the same frame as the wheel.
    await tell([{ ...told(`preview-step-${i}`), text: '连续到达的长消息'.repeat(5) }])
    await ui.frames(1)
  }
  await ui.wait(`document.querySelector('${preview} [data-event-id="preview-step-29"]')`)
  await previewSettled()
  const away = await previewState()
  assert(away.fromEnd >= 100 && away.latest, `slow touchpad steps up leave the newest row while messages keep arriving (${JSON.stringify(away)})`)
  // What is being read stays where it is when the next message comes in.
  const reading = () => ui.evaluate(`(()=>{const l=document.querySelector('${preview}'),top=l.getBoundingClientRect().top;
    const row=[...l.querySelectorAll('[data-event-id]')].find(r=>r.getBoundingClientRect().top>=top+4);return {id:row.dataset.eventId,top:Math.round(row.getBoundingClientRect().top)}})()`)
  const readingBefore = await reading()
  await tell([told('preview-while-reading')])
  await ui.wait(`document.querySelector('${preview} [data-event-id="preview-while-reading"]')`)
  await ui.frames(2)
  assert.deepEqual(await reading(), readingBefore, 'an arrival moves nothing that is being read in the preview')
  // Scrolling down to the end follows again.
  for (let i = 0; i < 12 && (await previewState()).latest; i++) { previewWheel(-240); await previewSettled() }
  await tell([told('preview-after-return')])
  await ui.wait(`document.querySelector('${preview} [data-event-id="preview-after-return"]')`)
  await ui.frames(2)
  const back = await previewState()
  assert(back.fromEnd <= 1 && !back.latest, `scrolling down to the end follows again (${JSON.stringify(back)})`)
  // An upward wheel that moves nothing (a delta under a pixel) pauses nothing: the next message is followed.
  await ui.evaluate(`document.querySelector('${preview}').dispatchEvent(new WheelEvent('wheel',{deltaY:-0.25,bubbles:true,cancelable:true}));void 0`)
  await tell([{ ...told('preview-during-nudge'), text: '没有滚动时到达的长消息'.repeat(5) }])
  await ui.wait(`document.querySelector('${preview} [data-event-id="preview-during-nudge"]')`)
  await delay(400)
  await tell([told('preview-after-nudge')])
  await ui.wait(`document.querySelector('${preview} [data-event-id="preview-after-nudge"]')`)
  await ui.frames(2)
  const nudged = await previewState()
  assert(nudged.fromEnd <= 1 && !nudged.latest, `a wheel that moves nothing leaves the preview following (${JSON.stringify(nudged)})`)
  console.log('PASS: following resumes from the end of a frozen window; nothing but the user pauses it (layout, chunks leaving, late pictures, snapping); 回到最新 lands on time; scrolling up from the latest message moves no row by more than the scroll; the focus preview follows by the same rules.')
}

const assert = require('node:assert/strict')
const { setTimeout: delay } = require('node:timers/promises')
const { session } = require('electron')
const { until } = require('./support/ui.cjs')

// Following the latest message is decided by what the user does, never by layout. The user's actions here are native
// input events (sendInputEvent) or clicks on the app's own controls. The one synthetic wheel stands for a wheel that does
// not move the list, and the one write to the list's scroll position stands for the browser moving it by itself. The
// checks up to the scrollbar drag failed before 2026-11-27 (the list froze at the bottom and scrolling down could not
// bring it back); the three after it failed before 2026-11-28 (the list paused by itself).
module.exports = async ({ ui, send, win, url, reads }) => {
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
  const firstChunk = () => ui.evaluate(`document.querySelector('.event-list > .event-chunk').querySelectorAll('[data-event-id]').length`)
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
  console.log('PASS: following resumes from the end of a frozen window; nothing but the user pauses it (layout, chunks leaving, late pictures, snapping); 回到最新 lands on time.')
}

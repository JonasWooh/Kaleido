const assert = require('node:assert/strict')

module.exports = async ({ ui, win, join }) => {
  const bounds = win.getBounds()
  const original = await ui.evaluate('document.querySelector(".rooms").getAttribute("style")')
  await ui.evaluate(`(()=>{
    const style=document.createElement('style');style.id='strip-test-layout';
    style.textContent='.rooms{align-self:flex-start;max-width:100%;scroll-behavior:auto!important}.room-slot{flex:0 0 502px!important;width:502px!important}';
    document.head.append(style);document.querySelector('.rooms').scrollLeft=0;
  })()`)
  try {
    await ui.settled('.room-slot')
    const geometry = await ui.evaluate(`(()=>{const root=document.querySelector('.rooms'),chat=root.querySelector('.room-slot:last-child .event-list'),r=chat.getBoundingClientRect();return{offset:r.left-root.getBoundingClientRect().left,width:r.width}})()`)
    assert.equal(geometry.width, 500, 'use a chat width with an exact 10% pixel boundary')
    const reducedMotion = await ui.evaluate("matchMedia('(prefers-reduced-motion: reduce)').matches")
    const viewport = async (ratio, shown) => {
      await ui.evaluate(`document.querySelector('.rooms').style.width='${geometry.offset + geometry.width * ratio}px';void 0`)
      await ui.frames()
      await ui.wait(`${shown ? '' : '!'}document.querySelector('.room-strip')`)
    }
    // The strip's row grows and closes; it is not switched on and off.
    await ui.evaluate(`(()=>{window.stripMoves=[];window.stripListener=e=>{if(e.target.classList?.contains('room-strip-fold')&&e.propertyName==='grid-template-rows')window.stripMoves.push((e.target.dataset.leaving===undefined?'open':'close')+(e.target.inert?' inert':''))};document.addEventListener('transitionrun',window.stripListener,true)})()`)
    await viewport(0.95, false)
    await viewport(0.9, true)
    await viewport(0.91, false)
    await viewport(0.89, true)
    const stripMoves = await ui.evaluate('window.stripMoves')
    if (reducedMotion) assert(stripMoves.every(move => move === 'open'), 'reduced motion skips the closing transition')
    else assert.deepEqual(stripMoves, ['open', 'close inert', 'open'], 'the strip opens and closes as a movement')
    await ui.settled('.room-strip-fold')
    assert.equal(await ui.evaluate(`(()=>{const fold=document.querySelector('.room-strip-fold'),strip=fold.querySelector('.room-strip');return fold.getBoundingClientRect().height===strip.getBoundingClientRect().height&&strip.getBoundingClientRect().height>20})()`), true, 'an open strip is its full height')

    await ui.evaluate('document.querySelector(".rooms").style.width="502px";document.querySelector(".rooms").scrollLeft=251;void 0')
    await ui.wait('document.querySelector(".room-strip") && !document.querySelector(".room-chip.is-visible")')
    await ui.evaluate(`(()=>{window.navigationColumn=document.querySelector('.room-slot:last-child .room-column');window.navigationEntryAnimations=0;window.navigationAnimationListener=e=>{if(e.target===window.navigationColumn&&e.animationName==='column-in')window.navigationEntryAnimations++};window.navigationColumn.addEventListener('animationstart',window.navigationAnimationListener)})()`)
    await ui.click('.room-chip:last-child')
    await ui.wait('document.querySelector(".room-chip:last-child.is-visible")')
    assert.equal(await ui.evaluate('getComputedStyle(document.querySelector(".room-slot:last-child"),"::after").animationName'),
      reducedMotion ? 'none' : 'room-spotlight', 'navigation preserves its spotlight unless motion is reduced')
    assert.equal(await ui.evaluate('document.activeElement===document.querySelector(".room-slot:last-child textarea")'), true, 'navigation still scrolls to and focuses the selected room')
    await ui.wait('!document.querySelector(".room-slot:last-child").classList.contains("is-spotlight")')
    await ui.frames()
    assert.equal(await ui.evaluate('window.navigationEntryAnimations'), 0, 'finishing the spotlight must not replay the column entrance animation')
    assert.equal(await ui.evaluate('window.navigationColumn===document.querySelector(".room-slot:last-child .room-column")'), true, 'navigation keeps the existing column')

    // Going to the last room leaves its resize handle, which sits in the gap to its right, inside the window and on top.
    await ui.evaluate('document.querySelector(".rooms").style.width="640px";document.querySelector(".rooms").scrollLeft=0;void 0')
    await ui.wait('document.querySelector(".room-strip") && !document.querySelector(".room-chip:last-child.is-visible")')
    const row = 'document.querySelector(".rooms")'
    const wheelAt = async (above, deltaY) => {
      const point = await ui.evaluate(`(()=>{const el=${row},r=el.getBoundingClientRect();return {x:Math.round(r.left+180),y:Math.round(r.top+el.clientHeight-(${above}))}})()`)
      win.webContents.sendInputEvent({ type: 'mouseWheel', ...point, deltaX: 0, deltaY, canScroll: true })
    }
    await wheelAt(7, -120)
    await ui.wait(`${row}.scrollLeft > 0`, 'wheel below the columns scrolls to the right')
    const right = await ui.evaluate(`${row}.scrollLeft`)
    await wheelAt(-3, 120)
    await ui.wait(`${row}.scrollLeft < ${right}`, 'wheel on the scrollbar scrolls to the left')
    assert.deepEqual(await ui.evaluate(`(()=>{const el=${row}, r=el.getBoundingClientRect()
      const dispatch=(target,dy,opts={})=>target.dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,clientY:r.top+el.clientHeight-5,deltaY:dy,...opts}))
      el.scrollLeft=0
      const ignored=[dispatch(el,-60),dispatch(el,60,{ctrlKey:true}),dispatch(el,30,{deltaX:70}),dispatch(el,60,{clientY:r.top+20}),dispatch(el.querySelector('.event-list'),60)]
      const stayed=el.scrollLeft
      const lines=dispatch(el,3,{deltaMode:1}),left=el.scrollLeft
      el.scrollLeft=0
      return [...ignored,stayed,lines,left]})()`), [true,true,true,true,true,0,false,120])
    await ui.click('.room-chip:last-child')
    await ui.wait('document.querySelector(".room-chip:last-child.is-visible")')
    const handle = `(()=>{const root=document.querySelector('.rooms').getBoundingClientRect(),el=document.querySelector('.room-slot:last-child .col-resizer'),r=el.getBoundingClientRect()
      return {inside:r.right<=root.right+0.5&&r.left>=root.left,onTop:document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)===el,past:Math.round(r.right-root.right)}})()`
    await ui.wait(`(${handle}).inside`, 'the last column stops a gap short of the edge')
    assert.deepEqual(await ui.evaluate(handle), { inside: true, onTop: true, past: 0 })

    // Dragging a chip past the other reorders the columns once, on release; the right button offers closing the room.
    {
      const order = "[...document.querySelectorAll('.room-slot')].map(el=>el.dataset.roomId).join()"
      const before = await ui.evaluate(order), swapped = before.split(',').reverse().join()
      const box = n => ui.evaluate(`(()=>{const r=document.querySelectorAll('.room-chip')[${n}].getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2),w:Math.round(r.width)}})()`)
      const a = await box(0), b = await box(1)
      const send = (type, x) => win.webContents.sendInputEvent({ type, x, y: a.y, button: 'left', clickCount: 1 })
      send('mouseMove', a.x); send('mouseDown', a.x); send('mouseMove', a.x + 20)
      await ui.wait('document.querySelector(".room-strip.reordering .room-chip.is-dragging")')
      send('mouseMove', b.x + b.w); await ui.frames()
      assert.equal(await ui.evaluate(order), before, 'the order does not change while a chip is held')
      send('mouseUp', b.x + b.w)
      await ui.wait(`${order}===${JSON.stringify(swapped)}`)
      assert.equal(await ui.evaluate('!document.querySelector(".room-strip.reordering") && [...document.querySelectorAll(".room-chip")].every(chip=>!chip.style.transform)'), true, 'nothing is left transformed after the drop')
      await ui.evaluate(`document.querySelectorAll('.room-chip')[1].dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',shiftKey:true,bubbles:true}));void 0`)
      await ui.wait(`${order}===${JSON.stringify(before)}`, 'Shift+arrow on a chip moves its room')
      // Drop while the strip could still auto-scroll. The last draw must not queue another frame.
      await ui.evaluate(`(()=>{const strip=document.querySelector('.room-strip');strip.style.width='145px';strip.scrollLeft=0;
        for(const chip of strip.children)chip.style.width='160px'})()`)
      const start = await box(0)
      const edge = await ui.evaluate(`Math.floor(document.querySelector('.room-strip').getBoundingClientRect().right)-4`)
      send('mouseMove', start.x); send('mouseDown', start.x); send('mouseMove', edge)
      await ui.wait('document.querySelector(".room-strip.reordering")?.scrollLeft>0')
      send('mouseUp', edge)
      await ui.wait('!document.querySelector(".room-strip.reordering")')
      const left = await ui.evaluate('document.querySelector(".room-strip").scrollLeft')
      await ui.frames(); await ui.frames()
      assert.ok(await ui.evaluate('[...document.querySelectorAll(".room-chip")].every(chip=>!chip.style.transform)'), 'an edge drop leaves the chips in place')
      assert.equal(await ui.evaluate('document.querySelector(".room-strip").scrollLeft'), left, 'auto-scroll stops at the drop')
      await ui.evaluate(`(()=>{const strip=document.querySelector('.room-strip');strip.style.width='';for(const chip of strip.children)chip.style.width=''})()`)
      if (await ui.evaluate(order) !== before) {
        await ui.evaluate(`document.querySelectorAll('.room-chip')[1].dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',shiftKey:true,bubbles:true}));void 0`)
        await ui.wait(`${order}===${JSON.stringify(before)}`)
      }
      await ui.evaluate(`document.querySelectorAll('.room-chip')[1].dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:${b.x},clientY:${b.y}}));void 0`)
      await ui.button('.message-menu:popover-open', '关闭直播间')
      await ui.wait('document.querySelectorAll(".room-slot").length===1')
      await join(Number(before.split(',')[1]))
    }

    await ui.evaluate('document.querySelector(".rooms").style.width="";document.querySelector(".rooms").scrollLeft=0;void 0')
    win.setSize(900, bounds.height)
    await ui.wait('innerWidth<1000 && document.querySelector(".room-strip")')
    win.setBounds(bounds)
    await ui.wait('innerWidth>1000 && !document.querySelector(".room-strip")')

    // A closing column folds to nothing with its chat clipped inside it. That is not a room that needs finding, so the
    // strip stays away while it goes.
    {
      // The fixed test widths are `!important`, which would also hold the closing slot open.
      await ui.evaluate('document.getElementById("strip-test-layout").remove()')
      await ui.settled('.room-slot')
      await ui.evaluate(`(()=>{window.stripSeen=0;window.stripWatch=new MutationObserver(()=>{if(document.querySelector('.room-strip'))window.stripSeen++});window.stripWatch.observe(document.querySelector('.app'),{childList:true})})()`)
      // The room that stays has nothing left to be reordered with: its drag grip folds away while the other column
      // closes (it is not removed in one frame once the column is gone), and the avatar ends flush with the header.
      const grip = `.room-slot[data-room-id="${await ui.evaluate('document.querySelector(".room-slot").dataset.roomId')}"] .drag-grip`
      const gripBox = () => ui.evaluate(`(()=>{const grip=document.querySelector('${grip}'),row=grip.parentElement,face=row.querySelector('.room-avatar');return{width:grip.getBoundingClientRect().width,inert:grip.inert,face:Math.round((face.getBoundingClientRect().left-row.getBoundingClientRect().left)*100)/100}})()`)
      assert.deepEqual(await gripBox(), { width: 22, inert: false, face: 28 }, 'with two rooms the grip stands before the avatar')
      await ui.evaluate(`(()=>{window.gripMoves=[];window.gripListener=e=>{if(e.target.matches?.('${grip}')&&e.propertyName==='width')window.gripMoves.push(document.querySelectorAll('.room-slot.is-leaving').length)};document.addEventListener('transitionrun',window.gripListener,true)})()`)
      await ui.click('.room-slot:last-child [aria-label=关闭直播间]')
      await ui.wait('document.querySelectorAll(".room-slot").length===1')
      await ui.frames(); await ui.frames()
      assert.equal(await ui.evaluate('window.stripSeen'), 0, 'closing a room must not bring the strip out')
      await ui.settled(grip)
      assert.deepEqual(await gripBox(), { width: 0, inert: true, face: 0 }, 'alone, the grip is folded away and leaves no gap before the avatar')
      if (!reducedMotion) assert.deepEqual(await ui.evaluate('window.gripMoves'), [1], 'the grip folds as a movement that starts with the closing column')
      await join(457)
      await ui.wait(`!document.querySelector('${grip}').inert`); await ui.settled(grip)
      assert.deepEqual(await gripBox(), { width: 22, inert: false, face: 28 }, 'a second room brings the grip back')
      if (!reducedMotion) assert.equal(await ui.evaluate('window.gripMoves.length'), 2, 'and it unfolds as a movement too')
    }
  } finally {
    await ui.evaluate('document.removeEventListener("transitionrun",window.gripListener,true);delete window.gripListener;delete window.gripMoves;window.stripWatch?.disconnect();delete window.stripWatch;delete window.stripSeen;document.removeEventListener("transitionrun",window.stripListener,true);delete window.stripListener;delete window.stripMoves;window.navigationColumn?.removeEventListener("animationstart",window.navigationAnimationListener);delete window.navigationColumn;delete window.navigationAnimationListener;delete window.navigationEntryAnimations;void 0')
    win.setBounds(bounds)
    await ui.evaluate(`(()=>{const root=document.querySelector('.rooms');${original === null ? 'root.removeAttribute("style")' : `root.setAttribute('style',${JSON.stringify(original)})`};document.getElementById('strip-test-layout')?.remove();root.scrollLeft=0})()`)
    await ui.frames()
  }
}

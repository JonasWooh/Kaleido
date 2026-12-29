const assert = require('node:assert/strict')
const { LIVE_RENDER_LIMIT, CHUNK_ROWS } = require('./support/limits.cjs')

module.exports = async ({ ui, data, send, win }) => {
  const say = (id, text) => ({ kind: 'danmaku', id, roomId: 456, text, uid: 12, uname: '观众', ts: Date.now() })
  const forward = events => send('room:events', [{ roomId: 456, events }])
  const hideWord = async word => {
    await ui.click('.display-filter-trigger')
    await ui.fill('#blocked-keywords', word, 'HTMLTextAreaElement')
    await ui.button('.settings-modal', '保存')
    await ui.wait('!document.querySelector(".settings-modal")')
  }
  const bottom = '(() => { const list = document.querySelector(".event-list"); return list.scrollHeight - list.clientHeight - list.scrollTop < 2 })()'
  // A theme change with reduced motion can still leave a 1 ms CSS color transition
  // on every chunk. Check for movement, including slides just starting or ending.
  const sliding = `Array.from(document.querySelectorAll(".event-stream > .event-chunk")).some(chunk =>
    chunk.getAnimations().some(animation => animation.effect.getKeyframes().some(frame => 'transform' in frame || 'translate' in frame)))`
  const pause = () => ui.evaluate(`(() => {
    const list = document.querySelector('.event-list')
    list.scrollTop = list.scrollHeight - list.clientHeight - 180
    list.dispatchEvent(new WheelEvent('wheel', { deltaY: -20, bubbles: true, cancelable: true }))
  })()`)
  await hideWord('屏蔽样本')
  // 1000 messages: the live window holds the newest LIVE_RENDER_LIMIT of them, one memory page adds 100 more.
  const first = `full-${1000 - LIVE_RENDER_LIMIT}`, paged = `full-${1000 - LIVE_RENDER_LIMIT - 100}`
  forward(Array.from({ length: 1000 }, (_, i) => say(`full-${i}`, `填满窗口 ${i}`)))
  await ui.wait(`document.querySelectorAll(".event-list [data-event-id]").length === ${LIVE_RENDER_LIMIT}`)
  await ui.frames()
  assert.equal(await ui.evaluate('document.querySelector(".event-list [data-event-id]").dataset.eventId'), first)
  assert.equal(await ui.evaluate('document.querySelector(".tools-trigger").classList.contains("is-recording")'), false)
  const originalRead = data.historyRead
  let diskReads = 0
  data.historyRead = (...args) => { diskReads++; return originalRead(...args) }
  try {
    const top = await ui.evaluate(`(() => {
      const list = document.querySelector('.event-list')
      list.scrollTop = 0
      const top = list.querySelector('[data-event-id="${first}"]').getBoundingClientRect().top
      list.dispatchEvent(new WheelEvent('wheel', { deltaY: -20, bubbles: true, cancelable: true }))
      return top
    })()`)
    await ui.wait(`document.querySelector(".event-list [data-event-id]")?.dataset.eventId === "${paged}"`)
    await ui.frames()
    assert.equal(await ui.evaluate('document.querySelectorAll(".event-list [data-event-id]").length'), LIVE_RENDER_LIMIT + 100)
    const anchored = await ui.evaluate(`document.querySelector("[data-event-id=${first}]").getBoundingClientRect().top`)
    assert(Math.abs(anchored - top) < 2, `paging from memory preserves the row being read (${top} → ${anchored})`)
    assert.equal(diskReads, 0, 'the smaller live window still pages from memory with recording disabled')
    await ui.click('.jump-latest')
    await ui.wait(`${bottom} && document.querySelector(".event-list [data-event-id]")?.dataset.eventId === "${first}"`)
  } finally { data.historyRead = originalRead }
  // A hidden message still counts toward the window, so the oldest row moves out.
  forward([say('blocked-while-following', '屏蔽样本')])
  await ui.wait(`!document.querySelector("[data-event-id=${first}]")`)
  assert.equal(await ui.evaluate('document.querySelector("[data-event-id=full-999]").classList.contains("ev-new")'), false)
  // A column that has just received many messages (more than 10 within a second, useRoomTimeline) shows the next ones at
  // once; a second after it has gone quiet, arrivals animate in again.
  forward(Array.from({ length: 12 }, (_, i) => say(`busy-${i}`, `热闹 ${i}`)))
  await ui.wait('document.querySelector("[data-event-id=busy-11]")')
  forward([say('while-busy', '热闹时到的一条')])
  await ui.wait('document.querySelector("[data-event-id=while-busy]")')
  assert.equal(await ui.evaluate('document.querySelectorAll(".event-list .ev-new").length'), 0, 'rows arriving in a busy column do not animate')
  assert.equal(await ui.evaluate(sliding), false, 'a busy column also skips the slide')
  await new Promise(resolve => setTimeout(resolve, 1100))
  forward([say('mixed-hidden', '屏蔽样本'), say('mixed-visible', '只出现这一条')])
  await ui.wait('document.querySelector("[data-event-id=mixed-visible].ev-new")')
  assert.equal(await ui.evaluate('document.querySelectorAll(".event-list .ev-new").length'), 1)

  // Rows come in chunks (MessageRows) that keep their rows while the window slides: a batch changes the first chunk,
  // which rows leave, and the last, which they join, never the ones between. A chunk boundary looks like any other gap
  // between rows (measured at the bottom, where both chunks are on screen and laid out for real, with the newest row's
  // entrance, which slides it a few pixels, run to its end).
  const chunking = await ui.evaluate(`(()=>{const list=document.querySelector('.event-list'),chunks=[...list.querySelectorAll('.event-stream > .event-chunk')];
    for(const animation of list.getAnimations({subtree:true}))animation.finish();
    window.chunkChanges=new Set();window.chunkObserver=new MutationObserver(records=>{for(const record of records){const chunk=record.target.closest?.('.event-chunk');if(chunk)window.chunkChanges.add(chunks.indexOf(chunk))}});
    window.chunkObserver.observe(list,{subtree:true,childList:true});
    const rowsOf=chunk=>[...chunk.querySelectorAll('[data-event-id]')],upper=rowsOf(chunks.at(-2)),lower=rowsOf(chunks.at(-1));
    const gap=(a,b)=>b.getBoundingClientRect().top-a.getBoundingClientRect().bottom;
    // The newest chunk is drawn at once (messages.css): the newest row ends at the bottom of the list, not above a
    // placeholder's worth of blank space.
    const listBox=list.getBoundingClientRect(),newest=lower.at(-1).getBoundingClientRect();
    return {count:chunks.length,across:gap(upper.at(-1),lower[0]),within:gap(upper.at(-2),upper.at(-1)),newestBottom:Math.round(listBox.bottom-newest.bottom),lastChunkHeight:Math.round(chunks.at(-1).getBoundingClientRect().height)}})()`)
  assert(chunking.newestBottom >= 0 && chunking.newestBottom < 40, `the newest row ends at the bottom of the list: ${JSON.stringify(chunking)}`)
  assert(chunking.count >= Math.ceil(LIVE_RENDER_LIMIT / CHUNK_ROWS), `the rows come in chunks: ${JSON.stringify(chunking)}`)
  assert(Math.abs(chunking.across - chunking.within) < 0.5, `a chunk boundary looks like any other gap between rows: ${JSON.stringify(chunking)}`)
  forward(Array.from({ length: 5 }, (_, i) => say(`slide-${i}`, `窗口滑动 ${i}`)))
  await ui.wait('document.querySelector("[data-event-id=slide-4]")')
  await ui.frames()
  const changed = await ui.evaluate('(()=>{window.chunkObserver.disconnect();return [...window.chunkChanges].sort((a,b)=>a-b)})()')
  // Five rows leaving can empty the first chunk and reach into the second; the others must not change at all.
  assert(changed.every(index => index <= 1 || index === chunking.count - 1), `a batch changes only the chunks at the two ends: ${JSON.stringify({ changed, count: chunking.count })}`)

  await pause()
  await ui.wait('document.querySelector(".jump-latest")')
  forward([say('invisible-unread', '屏蔽样本')])
  await ui.frames()
  assert.equal(await ui.evaluate('document.querySelector(".jump-latest").textContent.includes("条新消息")'), false)
  forward([say('hidden-unread', '屏蔽样本'), say('visible-unread', '新增一条')])
  await ui.wait('document.querySelector(".jump-latest").textContent.includes("1 条新消息")')
  await hideWord('再次屏蔽')
  await ui.wait('document.querySelector(".jump-latest").textContent.includes("3 条新消息")')
  forward([say('next-filtered', '再次屏蔽'), say('next-visible', '再新增一条')])
  await ui.wait('document.querySelector(".jump-latest").textContent.includes("4 条新消息")')
  await hideWord('屏蔽样本\n再次屏蔽')
  await ui.wait('document.querySelector(".jump-latest").textContent.includes("2 条新消息")')

  const emulation = win.webContents.debugger
  emulation.attach()
  const reduced = value => emulation.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value }] })
  try {
    await reduced('no-preference')
    // The way back glides: the list passes through the rows in between over a few frames. Rows arriving meanwhile move
    // its end; they never snap it there before its time (GLIDE_MS, 320 ms).
    await ui.evaluate(`(() => {
      const list = document.querySelector('.event-list'), property = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')
      window.glideProbe = { start: 0, writes: [] }
      document.addEventListener('click', () => { window.glideProbe.start = performance.now() }, { capture: true, once: true })
      Object.defineProperty(list, 'scrollTop', {
        configurable: true,
        get: () => property.get.call(list),
        set: value => {
          const end = list.scrollHeight - list.clientHeight
          window.glideProbe.writes.push([Math.round(performance.now() - window.glideProbe.start), Math.round(end - Math.min(value, end))])
          property.set.call(list, value)
        },
      })
    })()`)
    await ui.click('.jump-latest')
    assert.equal(await ui.evaluate('document.querySelector(".new-divider").nextElementSibling.dataset.eventId'), 'visible-unread')
    forward([say('during-smooth-1', '连续到达一'), say('during-smooth-2', '连续到达二')])
    await ui.wait('document.querySelector("[data-event-id=during-smooth-2]")')
    await ui.evaluate('new Promise(resolve => setTimeout(resolve, 400))')
    // [ms after the click, pixels short of the end the write left the list]
    const writes = await ui.evaluate('delete document.querySelector(".event-list").scrollTop, window.glideProbe.writes')
    // The first 200 ms: an eased glide is still a few pixels short of the end until close to its time.
    const gliding = writes.filter(([t]) => t < 200)
    assert(gliding.length >= 4 && gliding.every(([, short]) => short > 2), `the return glides and incoming rows do not snap it to the bottom early ${JSON.stringify(writes)}`)
    assert.equal(await ui.evaluate(bottom), true, `the glide ends on the newest row ${JSON.stringify(writes)}`)

    // Any upward gesture during the glide stops it, and the list stays paused.
    await pause()
    await ui.wait('document.querySelector(".jump-latest")')
    await ui.evaluate(`new Promise(resolve => {
      const list = document.querySelector('.event-list')
      document.querySelector('.jump-latest').click()
      requestAnimationFrame(() => requestAnimationFrame(() => {
        list.dispatchEvent(new WheelEvent('wheel', { deltaY: -30, bubbles: true }))
        list.scrollTo({ top: list.scrollTop - 200, behavior: 'instant' })
        resolve()
      }))
    })`)
    await ui.wait('document.querySelector(".jump-latest:not(.is-leaving)")')
    forward([say('after-upward-gesture', '向上阅读期间')])
    await ui.wait('document.querySelector(".jump-latest").textContent.includes("1 条新消息")')
    await ui.evaluate('new Promise(resolve => setTimeout(resolve, 760))')
    assert.equal(await ui.evaluate(bottom), false, 'a cancelled return stays cancelled')

    await reduced('reduce')
    await ui.click('.jump-latest')
    await ui.wait(bottom)
    assert.equal(await ui.evaluate('document.querySelector("[data-event-id=after-upward-gesture]") !== null'), true)
    // The divider does not fade: it stays readable until it is taken out, instead of a blank gap the list later closes.
    await ui.evaluate('new Promise(resolve => setTimeout(resolve, 200))')
    assert.equal(await ui.evaluate('(() => { const divider = document.querySelector(".new-divider"); return divider && getComputedStyle(divider).opacity })()'), '1', 'with reduced motion the new-messages divider stays visible')

    await reduced('no-preference')
    const watchAnimation = (key, selector, name) => ui.evaluate(`(() => {
      window.rowAnimations ??= {}
      function started(event) {
        if (event.animationName !== ${JSON.stringify(name)} || !event.target.matches(${JSON.stringify(selector)})) return
        const effect = event.target.getAnimations().find(animation => animation.animationName === event.animationName)
        if (!effect) return
        effect.pause()
        effect.currentTime = 40
        window.rowAnimations[${JSON.stringify(key)}] = effect
        document.removeEventListener('animationstart', started, true)
      }
      document.addEventListener('animationstart', started, true)
    })()`)
    const row = id => `[data-event-id="${id}"]`
    const stillRunning = (key, selector) => ui.evaluate(
      `document.querySelector(${JSON.stringify(selector)}).getAnimations().includes(window.rowAnimations.${key})`)
    const finish = key => ui.evaluate(`(async () => {
      const animation = window.rowAnimations.${key}
      animation.play()
      await animation.finished
      return animation.playState
    })()`)

    // Freeze the real chunk animations in the commit that appended the row. Check their geometry
    // on the same timeline even on a slow runner, without assuming a particular frame rate.
    const watchSlide = id => ui.evaluate(`(() => {
      const list = document.querySelector('.event-list'), probe = document.querySelector('[data-event-id=after-upward-gesture]')
      const top = () => probe.getBoundingClientRect().top
      const before = top()
      window.slide = null
      const observer = new MutationObserver(() => {
        if (!list.querySelector('${row(id)}')) return
        observer.disconnect()
        const chunks = [...list.querySelectorAll('.event-chunk')]
        const moving = chunks.flatMap(chunk => chunk.getAnimations())
        const at = ms => {
          for (const animation of moving) { animation.pause(); animation.currentTime = ms }
          return top()
        }
        window.slide = { before, start: at(0), mid: at(38), count: moving.length, total: chunks.length }
      })
      observer.observe(list, { childList: true, subtree: true })
    })()`)
    const readSlide = async () => {
      await ui.wait('window.slide')
      const state = await ui.evaluate('window.slide')
      assert(state.count > 0 && state.count < state.total, `only nearby chunks slide ${JSON.stringify(state)}`)
      assert(Math.abs(state.before - state.start) < 2 && state.mid < state.start - 2, `no initial jump, then the previous row rises ${JSON.stringify(state)}`)
      assert.equal(await ui.evaluate(bottom), true, 'a translated chunk does not extend the scroll range')
      return state
    }
    await watchSlide('arrival-first')
    await watchAnimation('entrance', row('arrival-first'), 'ev-in')
    forward([say('arrival-first', '第一条入场')])
    await ui.wait('window.rowAnimations.entrance')
    const firstMove = await readSlide()
    await watchSlide('arrival-next')
    forward([say('arrival-next', '下一批到达')])
    await ui.wait('document.querySelector("[data-event-id=arrival-next]")')
    const secondMove = await readSlide()
    assert(Math.abs(firstMove.mid - secondMove.start) < 2, 'a new arrival carries over the unfinished displacement')
    // A wheel event can end the slide but never actually scroll. The row stays put on
    // interruption, and that displacement alone must not leave the list in reading mode.
    const stopped = await ui.evaluate(`(() => {
      const list = document.querySelector('.event-list')
      list.dispatchEvent(new WheelEvent('wheel', { deltaY: -1, bubbles: true, cancelable: true }))
      return list.querySelector('[data-event-id=after-upward-gesture]').getBoundingClientRect().top
    })()`)
    assert(Math.abs(stopped - secondMove.mid) < 2, 'interrupting the slide preserves the reading position')
    assert.equal(await ui.evaluate(sliding), false)
    await ui.wait(`document.querySelector('.event-list[data-following]') && ${bottom}`)
    assert.equal(await stillRunning('entrance', row('arrival-first')), true, 'the next batch keeps the same entrance animation')
    assert.equal(await finish('entrance'), 'finished')
    assert.equal(await stillRunning('entrance', row('arrival-first')), false, 'a completed entrance releases its animation styles')

    const gift = id => ({ ...say(id, ''), uid: 123, kind: 'gift', giftName: '测试礼物', giftId: 1, comboId: 'arrival-combo',
      action: '赠送', num: 1, coinType: 'gold', totalCoin: 100 })
    const count = `${row('arrival-gift')} .gift-count`
    forward([gift('arrival-gift')])
    await ui.wait('document.querySelector("[data-event-id=arrival-gift]")')
    await watchAnimation('bump', count, 'count-bump')
    forward([gift('arrival-gift-2')])
    await ui.wait('window.rowAnimations.bump')
    forward([say('arrival-between', '连击之间')])
    await ui.wait('document.querySelector("[data-event-id=arrival-between]")')
    assert.equal(await stillRunning('bump', count), true, 'an unrelated batch does not stop the gift bump')
    await watchAnimation('nextBump', count, 'count-bump')
    forward([gift('arrival-gift-3')])
    await ui.wait('window.rowAnimations.nextBump')
    assert.equal(await ui.evaluate('window.rowAnimations.nextBump !== window.rowAnimations.bump'), true, 'the next combo count starts its own animation')
    assert.equal(await ui.evaluate(`document.querySelector(${JSON.stringify(count)}).textContent`), '×3')
    assert.equal(await finish('nextBump'), 'finished')

    // Keep the real circular reveal open so that message delivery can be checked before it finishes.
    await ui.evaluate(`(() => {
      const root = document.documentElement, animate = root.animate
      window.themeTest = {}
      document.startViewTransition = update => {
        window.themeTest.animation = undefined
        return window.themeTest.transition = Document.prototype.startViewTransition.call(document, update)
      }
      root.animate = function (frames, options) {
        const animation = animate.call(this, frames, options)
        if (options?.pseudoElement === '::view-transition-new(root)' && frames.clipPath) {
          animation.pause()
          animation.currentTime = 40
          window.themeTest.animation = animation
        }
        return animation
      }
      window.themeTest.click = () => {
        const previous = root.dataset.theme
        localStorage.setItem('themePreference', previous === 'dark' ? 'dark' : 'system')
        document.querySelector('.theme-toggle').click()
        return previous
      }
    })()`)
    const switchTheme = async () => {
      const previous = await ui.evaluate('window.themeTest.click()')
      await ui.wait(`document.documentElement.dataset.theme !== ${JSON.stringify(previous)}`)
    }
    try {
      for (const id of ['during-theme', 'during-replacement-theme']) {
        await switchTheme()
        await ui.wait('window.themeTest.animation?.playState === "paused"')
        assert.equal(await ui.evaluate('window.themeTest.animation.effect.getTiming().duration'), 480)
        const reveal = await ui.evaluate(`(() => {
          const list = document.querySelector('.event-list'), box = list.getBoundingClientRect()
          const chunks = Array.from(list.querySelectorAll('.event-chunk'), chunk => {
            const rect = chunk.getBoundingClientRect()
            const drawn = chunk.querySelector('[data-event-id]').checkVisibility({ contentVisibilityAuto: true })
            return { drawn, visible: rect.bottom > box.top && rect.top < box.bottom }
          })
          return { chunks, start: window.themeTest.animation.effect.getKeyframes()[0].clipPath }
        })()`)
        assert.match(reveal.start, /^circle\([1-9]/, 'the first frame already covers the icon')
        assert(reveal.chunks.some(chunk => !chunk.drawn), 'offscreen messages can stay skipped during capture')
        assert(reveal.chunks.every(chunk => !chunk.visible || chunk.drawn), 'every visible chunk is drawn')
        // A highlight on html forces the old message tree through another style pass at capture.
        // Both themes must still highlight selectable text and inputs through body.
        const [root, body, text, field] = await ui.evaluate(`[document.documentElement, document.body,
          document.querySelector('.ev-danmaku .text'), document.querySelector('.join-form input')]
          .map(el => getComputedStyle(el, '::selection').backgroundColor)`)
        assert.notEqual(root, body)
        assert.equal(text, body)
        assert.equal(field, body)
        assert.equal(await ui.evaluate(`document.getAnimations().some(a =>
          a instanceof CSSTransition && /color|shadow/.test(a.transitionProperty))`), false)
        forward([say(id, '切换期间仍立即显示')])
        await ui.wait(`document.querySelector('${row(id)}') && ${bottom}`)
        assert.equal(await ui.evaluate(`document.querySelector('${row(id)}').classList.contains('ev-new')`), false)
        assert.equal(await ui.evaluate(sliding), false, 'no movement during a theme reveal')
      }
      // The paused animation made the assertions deterministic; skip that reveal to exercise browser cleanup.
      await ui.evaluate('window.themeTest.transition.skipTransition(); void 0')
      await ui.wait('!document.documentElement.classList.contains("theme-changing")')
      forward([say('after-theme', '切换结束后正常入场')])
      await ui.wait(`document.querySelector('${row('after-theme')}.ev-new')`)
      assert.equal(await ui.evaluate('document.querySelectorAll("[data-event-id^=during-theme].ev-new, [data-event-id=during-replacement-theme].ev-new").length'), 0)

      await reduced('reduce')
      await ui.evaluate('window.themeTest.transition = undefined; void 0')
      await switchTheme()
      forward([say('after-instant-theme', '直接换色后正常标记到达')])
      await ui.wait(`document.querySelector('${row('after-instant-theme')}.ev-new')`)
      assert.equal(await ui.evaluate(sliding), false, 'reduced motion keeps the list still')
      assert.equal(await ui.evaluate('window.themeTest.transition === undefined'), true)
    } finally {
      await ui.evaluate('window.themeTest.transition?.skipTransition(); delete document.documentElement.animate; document.startViewTransition = undefined; delete window.themeTest')
    }
  } finally { emulation.detach() }
}

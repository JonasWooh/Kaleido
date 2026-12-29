// Favorites' dynamics in the 直播列表 drawer. The main process is a local fixture: states and notices are pushed
// here as dynamics:changed / dynamics:notice, and the renderer's reads are recorded. Nothing reaches Bilibili.
const assert = require('node:assert/strict')
const { ipcMain } = require('electron')
const { setTimeout: delay } = require('node:timers/promises')
const { until } = require('../support/ui.cjs')
const { hoverAudit } = require('../support/hover.cjs')
exports.options = {}
const dynamic = (id, uid, name, kind, extra = {}) => ({ id: String(id), kind, uid, name, publishedAt: Date.now() - (110 - id) * 60_000,
  text: `动态正文${id}`, images: [], url: `https://t.bilibili.com/${id}`, ...extra })
exports.run = async ({ ui, win, data, send, settingsStore }) => {
  // Which edges of a sliding marker are more than half a pixel off the chosen button's.
  const markerOn = (marker, pressed) => ui.evaluate(`(()=>{const m=document.querySelector(${JSON.stringify(marker)}).getBoundingClientRect(),b=document.querySelector(${JSON.stringify(pressed)}).getBoundingClientRect()
    return ['left','top','right','bottom'].filter(k=>Math.abs(m[k]-b[k])>0.5)})()`)
  await ui.evaluate(`localStorage.setItem('favoriteRooms.v1', ${JSON.stringify(JSON.stringify([{ roomId: 456, name: '收藏甲' }, { roomId: 457, name: '收藏乙' }]))});void 0`)
  const tab = '.community-tabs [data-tab=dynamics]'
  // Off: an explanation card, never a pop-up. 开启 turns the setting on.
  await ui.click('.follow-trigger'); await ui.click(tab)
  await ui.wait('document.querySelector(".dynamic-intro h3")?.textContent==="收藏主播的动态"')
  // On a Mac the drawer dims what is behind it without blurring it (styles/mac.css): with a backdrop filter in the frame
  // Chromium draws the whole window itself for as long as the drawer is open, every picture's every frame included.
  if (process.platform === 'darwin') assert.equal(await ui.evaluate('getComputedStyle(document.querySelector(".community-backdrop")).backdropFilter'), 'none', 'the open drawer has no backdrop filter on a Mac')
  assert.equal(await ui.evaluate('!!document.querySelector(".toast")'), false)
  // The interval said is the one in the settings (two minutes by default).
  assert.equal(await ui.evaluate('document.querySelector(".dynamic-intro li").textContent'), '使用当前账号每 2 分钟检查一次新动态')
  await ui.button('.dynamic-intro-actions', '开启')
  await until(() => settingsStore.get().dynamicReminders.enabled === true, 'enable saves the setting')
  assert.deepEqual(settingsStore.get().dynamicReminders.kinds, { video: true, draw: true, word: true, article: true, forward: false })

  const authors = [{ roomId: 456, uid: 789, name: '收藏甲', followed: true, muted: false, unread: 2 }, { roomId: 457, uid: 790, name: '收藏乙', followed: false, muted: false, unread: 0 }]
  const items = [dynamic(105, 789, '测试主播', 'video', { title: '新视频', video: { bvid: 'BV1xx4xxxxxx', duration: '01:00' },
    stat: { like: 5, liked: false, comment: 3, forward: 0 }, reply: { oid: '5000', type: 1 } }),
    dynamic(104, 789, '测试主播', 'forward', { text: '转发说明', origin: null }), dynamic(103, 790, '乙', 'draw', { text: '图文<b>不是标签</b>' }),
    dynamic(102, 789, '测试主播', 'word', { text: '晚安[doge]', emotes: { '[doge]': { url: 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="gold"/></svg>').toString('base64'), large: true } } })]
  const state = { status: 'ok', checkedAt: Date.now(), authors, resolving: 0, items, readMark: '103', authorRead: {}, unread: 2, hasMore: true }
  // Closed first: the state arrives in the background and the top bar shows it.
  await ui.click('.community-heading > .icon-btn'); await ui.wait('document.querySelector(".community-backdrop").hidden')
  data.dynamics = state; send('dynamics:changed', state.unread)
  await ui.wait('document.querySelector(".dynamics-trigger").hasAttribute("data-unread")')
  assert.equal(await ui.evaluate('document.querySelector(".dynamics-trigger").getAttribute("aria-label")'), '动态，2 条新动态')
  assert.equal(await ui.evaluate('document.querySelector(".dynamics-trigger .dynamics-count").textContent'), '2')
  assert.equal(await ui.evaluate('document.querySelector(".follow-trigger").getAttribute("aria-label")'), '打开关注直播')

  // A notice is one toast at the live-reminder corner; 查看 opens the tab.
  send('dynamics:notice', { items: [items[0]], count: 1, authors: 1, summary: false })
  await ui.wait('document.querySelector(\'.toast-stack[data-position="top-left"] .toast\')?.textContent.includes("测试主播 发布了视频：新视频")')
  await ui.click('.toast-stack[data-position="top-left"] .toast-action')
  await ui.wait(`document.querySelector('${tab}')?.getAttribute('aria-pressed')==='true' && document.querySelectorAll('.dynamic-card').length===4`)
  assert.equal(await ui.evaluate(`document.querySelector('${tab} .community-tab-count').textContent`), '2')
  assert.equal(await ui.evaluate('getComputedStyle(document.querySelector(".community-tabs-marker")).getPropertyValue("--at").trim()'), '1')
  // Text stays text; the divider sits under the new cards; a deleted original says so.
  assert.deepEqual(await ui.evaluate('[...document.querySelectorAll(".dynamic-card")].map(c=>[c.dataset.dynamicId,c.hasAttribute("data-unread")])'), [['105', true], ['104', true], ['103', false], ['102', false]])
  assert.equal(await ui.evaluate('document.querySelector(".dynamic-list > .dynamic-divider")?.previousElementSibling?.dataset.dynamicId'), '104')
  assert.equal(await ui.evaluate('document.querySelector(".dynamic-card[data-dynamic-id=\\"104\\"] .dynamic-missing").textContent'), '原动态已删除')
  // Emotes in the text are pictures (a creator's large one bigger), the rest stays text.
  assert.deepEqual(await ui.evaluate('(()=>{const img=document.querySelector(".dynamic-card[data-dynamic-id=\\"102\\"] .dynamic-text img.dynamic-emote");return img&&[img.alt,img.classList.contains("is-large"),img.parentElement.textContent]})()'), ['[doge]', true, '晚安'])
  // A push equal to what is shown renders no card again (each push is a fresh copy; the cards keep the objects they
  // drew), so the emote card does not build its pattern again. A card whose content changed does.
  await ui.evaluate(`window.__emotePatterns=0;window.__RegExp=RegExp;window.RegExp=new Proxy(RegExp,{construct(target,args){if(String(args[0]).includes('doge'))window.__emotePatterns++;return Reflect.construct(target,args)}});void 0`)
  send('dynamics:changed', state); send('dynamics:changed', state); send('dynamics:changed', { ...state, checking: true })
  await ui.wait('document.querySelector(".dynamic-status small")?.textContent==="正在检查…"')
  await ui.frames()
  assert.equal(await ui.evaluate('window.__emotePatterns'), 0, 'an unchanged push renders no card again')
  send('dynamics:changed', { ...state, items: items.map(i => i.id === '102' ? { ...i, text: '晚安[doge][doge]' } : i) })
  await ui.wait('document.querySelectorAll(".dynamic-card[data-dynamic-id=\\"102\\"] img.dynamic-emote").length===2')
  assert.ok(await ui.evaluate('window.__emotePatterns') >= 1, 'a changed card renders again')
  send('dynamics:changed', state)
  await ui.wait('document.querySelectorAll(".dynamic-card[data-dynamic-id=\\"102\\"] img.dynamic-emote").length===1 && document.querySelector(".dynamic-status small")?.textContent.startsWith("上次检查")')
  await ui.evaluate('window.RegExp=window.__RegExp;delete window.__RegExp;delete window.__emotePatterns;void 0')
  // The cards in view ask for their current counts.
  await until(() => data.statsCalls.some(ids => ids.includes('105')), 'cards on screen ask for fresh counts')
  // One-line texts get no 展开 (measured after layout, cards off screen skip it).
  await ui.frames()
  assert.equal(await ui.evaluate('document.querySelectorAll(".dynamic-expand").length'), 0)
  assert.equal(await ui.evaluate('[...document.querySelectorAll(".dynamic-card a")].every(a=>a.href.startsWith("https://t.bilibili.com/") && a.target==="_blank" && a.rel==="noreferrer")'), true)
  // Staying on the top of the list for 1.5 s marks it read; the divider does not move while it is being read.
  await until(() => data.dynamicsReads.length === 1, 'read after 1.5 s', 5000)
  assert.deepEqual(data.dynamicsReads, [null])
  const read = { ...state, readMark: '105', unread: 0, authors: authors.map(a => ({ ...a, unread: 0 })) }
  data.dynamics = read; send('dynamics:changed', read)
  await ui.wait(`!document.querySelector('${tab} .community-tab-count') && !document.querySelector(".dynamics-trigger").hasAttribute("data-unread")`)
  assert.equal(await ui.evaluate('!!document.querySelector(".dynamic-divider")'), true)

  // Picking one person reads their own feed even with a long local history.
  const history = { ...read, items: [...items, ...Array.from({ length: 28 }, (_, i) => dynamic(90 - i, 789, '测试主播', 'word'))] }
  data.dynamics = history; send('dynamics:changed', history)
  await ui.wait('document.querySelectorAll(".dynamic-card").length===32')
  await ui.click('.dynamic-author[aria-label^="收藏甲"]')
  // The row scrolls sideways, so it clips at its padding: the selected ring and the focus outline reach 4px past an
  // avatar and need that much room at the top and both sides (the first avatar stays 2px in, where it was).
  assert.deepEqual(await ui.evaluate('(()=>{const row=document.querySelector(".dynamic-authors"),r=row.getBoundingClientRect(),a=document.querySelector(".dynamic-author[aria-pressed=true]").getBoundingClientRect();return [a.left-r.left,a.top-r.top,parseFloat(getComputedStyle(row).paddingRight),a.left-document.querySelector(".dynamic-filters").getBoundingClientRect().left].map(Math.round)})()'), [4, 4, 4, 2])
  await until(() => data.dynamicsAuthors.includes(789), 'read author with 31 cached posts')
  await ui.wait('document.querySelectorAll(".dynamic-card").length===31')
  await ui.click('.dynamic-status [aria-label="立即检查"]')
  await until(() => data.dynamicsRefreshUid === 789, 'refresh only the selected author')
  data.dynamics = read; send('dynamics:changed', read)
  await ui.click('.dynamic-author[aria-label^="收藏乙"]')
  await ui.wait('document.querySelectorAll(".dynamic-card").length===1 && document.querySelector(".dynamic-card").dataset.dynamicId==="103"')
  await until(() => data.dynamicsAuthors.includes(790), 'author read')
  await ui.wait('document.querySelector(".dynamic-author-note")?.textContent.includes("未关注「收藏乙」")')
  assert.equal(await ui.evaluate('document.querySelector(".dynamic-card[data-dynamic-id=\\"103\\"] .dynamic-text").textContent'), '图文<b>不是标签</b>')
  await ui.click('.dynamic-author[aria-pressed=true]')
  await ui.button('.dynamic-filters', '视频')
  await ui.wait('[...document.querySelectorAll(".dynamic-card")].map(c=>c.dataset.dynamicId).join()==="105"')
  // The sliding background covers the chosen filter exactly, on the first and on a later one (4 px padding and gaps;
  // at 3 px it stood a pixel off, more on each filter further along).
  await ui.settled('.dynamic-filters')
  assert.deepEqual(await markerOn('.dynamic-filters-marker', '.dynamic-filters button[aria-pressed=true]'), [], 'the 视频 filter\'s marker')
  await ui.button('.dynamic-filters', '全部')
  await ui.wait('document.querySelectorAll(".dynamic-card").length===4')
  await ui.settled('.dynamic-filters')
  assert.deepEqual(await markerOn('.dynamic-filters-marker', '.dynamic-filters button[aria-pressed=true]'), [], 'the 全部 filter\'s marker')

  // Something new while the tab is open plays its entrance once; reopening never replays any card.
  const fresh = { ...read, items: [dynamic(106, 789, '测试主播', 'word', { text: '刚刚的动态' }), ...items], unread: 1 }
  data.dynamics = fresh; send('dynamics:changed', fresh)
  await ui.wait('document.querySelector(".dynamic-card[data-dynamic-id=\\"106\\"]")?.classList.contains("is-arriving")')
  assert.equal(await ui.evaluate('document.querySelectorAll(".dynamic-card.is-arriving").length'), 1)
  // Reopened from its own top-bar button.
  await ui.click('.community-heading > .icon-btn'); await ui.wait('document.querySelector(".community-backdrop").hidden')
  await ui.click('.dynamics-trigger')
  await ui.wait(`document.querySelector('${tab}')?.getAttribute('aria-pressed')==='true' && document.querySelectorAll('.dynamic-card').length===5`)
  assert.equal(await ui.evaluate('document.querySelectorAll(".dynamic-card.is-arriving").length'), 0)
  await ui.settled('.dynamic-list')
  // With the tab open in front, a notice adds no toast: the cards and the unread marks say it. (The test window paints
  // off screen; it is made to read as in front here.)
  await ui.evaluate('Object.defineProperty(document,"visibilityState",{value:"visible",configurable:true});document.hasFocus=()=>true;void 0')
  send('dynamics:notice', { items: [{ ...items[0], title: '标签开着时' }], count: 1, authors: 1, summary: false })
  // Messages arrive in order: once this push shows, the notice has been handled.
  send('dynamics:changed', { ...fresh, checking: true })
  await ui.wait('document.querySelector(".dynamic-status small")?.textContent==="正在检查…"')
  send('dynamics:changed', fresh)
  await ui.wait('document.querySelector(".dynamic-status small")?.textContent.startsWith("上次检查")')
  await ui.frames()
  assert.equal(await ui.evaluate('[...document.querySelectorAll(".toast")].some(t=>t.textContent.includes("标签开着时"))'), false)
  // Only the top of the whole list in view says it: with a filter on, the comments page over the list or the list
  // scrolled down, the new card may be out of sight and the toast shows.
  const notice = title => send('dynamics:notice', { items: [{ ...items[0], title }], count: 1, authors: 1, summary: false })
  const toasted = title => ui.evaluate(`[...document.querySelectorAll(".toast")].some(t=>t.textContent.includes(${JSON.stringify(title)}))`)
  await ui.button('.dynamic-filters', '视频')
  notice('筛选时')
  await until(() => toasted('筛选时'), 'a notice with a filter on shows')
  await ui.button('.dynamic-filters', '全部')
  // Under the comments page nothing is marked read either: it waits until the list is back in view.
  await ui.click('.dynamic-card[data-dynamic-id="105"] .dynamic-action:not(.dynamic-like)')
  await ui.wait('document.querySelector(".dynamic-detail")')
  const reads = data.dynamicsReads.length
  send('dynamics:changed', { ...fresh, unread: 2 })
  notice('评论页开着')
  await until(() => toasted('评论页开着'), 'a notice under the comments page shows')
  await delay(1800)
  assert.equal(data.dynamicsReads.length, reads, 'nothing is read under the comments page')
  await ui.click('.dynamic-detail-back'); await ui.wait('!document.querySelector(".dynamic-detail")')
  await until(() => data.dynamicsReads.length === reads + 1, 'read once the list is back in view', 5000)
  data.interactions = []
  // A long list scrolled down: its top is out of view (the observer says so a frame or two later).
  send('dynamics:changed', { ...fresh, items: [...fresh.items, ...history.items.slice(items.length)] })
  await ui.wait('document.querySelectorAll(".dynamic-card").length===33')
  await ui.evaluate('document.querySelector(".community-body").scrollTop=1e6;void 0')
  await until(async () => { notice('列表滚开时'); await ui.frames(); return toasted('列表滚开时') }, 'a notice with the list scrolled down shows')
  await ui.evaluate('document.querySelector(".community-body").scrollTop=0;void 0')
  send('dynamics:changed', fresh)
  await ui.wait('document.querySelectorAll(".dynamic-card").length===5')
  await ui.evaluate('document.querySelectorAll(\'.toast-stack[data-position="top-left"] [aria-label="关闭通知"]\').forEach(b=>b.click());void 0')
  await ui.wait('!document.querySelector(\'.toast-stack[data-position="top-left"] .toast\')')
  await ui.evaluate('delete document.visibilityState;delete document.hasFocus;void 0')
  // Opening the tab checks at once when the last check is old; a running check says so and spins the button.
  const stale = { ...fresh, checkedAt: Date.now() - 5 * 60_000 }
  data.dynamics = stale; send('dynamics:changed', stale)
  await ui.click('.community-heading > .icon-btn'); await ui.wait('document.querySelector(".community-backdrop").hidden')
  const refreshes = data.dynamicsRefreshes
  await ui.click('.dynamics-trigger')
  await until(() => data.dynamicsRefreshes === refreshes + 1, 'opening the tab with an old check checks now')
  assert.equal(data.dynamicsRefreshUid, undefined)
  send('dynamics:changed', { ...stale, checking: true })
  await ui.wait('document.querySelector(".dynamic-status small")?.textContent==="正在检查…" && document.querySelector("[aria-label=立即检查] svg.spin")')
  data.dynamics = fresh; send('dynamics:changed', fresh)
  await ui.wait('document.querySelector(".dynamic-status small")?.textContent.startsWith("上次检查")')
  // A failed check is said on the status line until one succeeds; before any success the list says it failed instead
  // of loading forever. Between two checks 立即检查 is greyed out with the seconds left.
  send('dynamics:changed', { ...fresh, failedAt: Date.now(), error: '网络连接失败' })
  await ui.wait('/^检查失败 \\d{2}:\\d{2}：网络连接失败$/.test(document.querySelector(".dynamic-status .dynamic-failed")?.textContent ?? "")')
  assert.equal(await ui.evaluate('document.querySelectorAll(".dynamic-card").length'), 5)
  send('dynamics:changed', { ...fresh, items: [], checkedAt: undefined, failedAt: Date.now(), error: '网络连接失败' })
  await ui.wait('document.querySelector(".dynamics-feed .dynamic-empty h3")?.textContent==="读取动态失败" && !document.querySelector(".dynamic-skeleton")')
  send('dynamics:changed', { ...fresh, refreshAt: Date.now() + 5000 })
  await ui.wait('document.querySelector("[aria-label=立即检查]").disabled && /^\\d 秒后可再次检查$/.test(document.querySelector("[aria-label=立即检查]").title)')
  assert.equal(await ui.evaluate('!!document.querySelector(".dynamic-failed")'), false)
  send('dynamics:changed', fresh)
  await ui.wait('!document.querySelector("[aria-label=立即检查]").disabled && document.querySelector("[aria-label=立即检查]").title==="立即检查" && document.querySelectorAll(".dynamic-card").length===5')

  // The global feed can be exhausted while one person's next page is still available.
  const moreMessage = 'document.querySelector(".dynamics-feed .community-caption[role=status]")?.textContent'
  const moreButton = 'document.querySelector(".dynamics-feed .community-more")'
  const pageIds = '[...document.querySelectorAll(".dynamic-card[data-dynamic-id]")].map(c=>c.dataset.dynamicId).join()'
  data.dynamicsMore = { added: 0, hasMore: false }
  await ui.button('.dynamics-feed', '加载更早的动态')
  await ui.wait(`${moreMessage}==="没有更早的动态了"`)
  assert.deepEqual(data.dynamicsMoreCalls, [[undefined, 'all']])
  const firstPage = { ...read, hasMore: false, authors: read.authors.map(a => ({ ...a, hasMore: a.uid === 789 })), items: items.slice(1) }
  send('dynamics:changed', firstPage)
  await ui.wait(`${pageIds}==="104,103,102" && !${moreButton}`)
  await ui.click('.dynamic-author[aria-label^="收藏甲"]')
  await ui.wait(`${pageIds}==="104,102" && ${moreButton} && !${moreButton}.disabled && !${moreMessage}`)
  data.dynamicsMore = { added: 1, hasMore: true }
  await ui.button('.dynamics-feed', '加载更早的动态')
  await until(() => data.dynamicsMoreCalls.length === 2, 'load the selected author')
  assert.deepEqual(data.dynamicsMoreCalls.at(-1), [789, 'all'])
  const nextPage = { ...firstPage, items: [...firstPage.items, dynamic(101, 789, '测试主播', 'word')] }
  send('dynamics:changed', nextPage)
  await ui.wait(`${pageIds}==="104,102,101" && ${moreMessage}==="又加载了 1 条"`)

  // The selected author has no cached video. A page of text leaves the filter empty but still pageable.
  await ui.button('.dynamic-filters', '视频')
  await ui.wait(`${pageIds}==="" && ${moreButton} && !${moreMessage}`)
  data.dynamicsMore = { added: 0, hasMore: true }
  await ui.button('.dynamics-feed', '加载更早的动态')
  await ui.wait(`${moreMessage} && ${moreButton} && !${moreButton}.disabled`)
  assert.deepEqual(data.dynamicsMoreCalls.at(-1), [789, 'video'])
  const textPage = { ...nextPage, items: [...nextPage.items, dynamic(100, 789, '测试主播', 'word')] }
  send('dynamics:changed', textPage)
  await ui.frames()
  assert.equal(await ui.evaluate(pageIds), '')
  assert.doesNotMatch(await ui.evaluate(moreMessage), /又加载了|没有更早/)

  // A reply from the previous filter must not report a new video under 图文.
  let releaseMore
  data.dynamicsMore = new Promise(resolve => { releaseMore = resolve })
  await ui.button('.dynamics-feed', '加载更早的动态')
  await until(() => data.dynamicsMoreCalls.length === 4, 'request another page of videos')
  await ui.button('.dynamic-filters', '图文')
  await ui.wait(`${pageIds}==="102,101,100"`)
  releaseMore({ added: 1, hasMore: false })
  await ui.wait(`${moreButton} && !${moreButton}.disabled`)
  assert.equal(await ui.evaluate(moreMessage), undefined)
  // The last video ends this author's history, even if the global feed still has a continuation.
  send('dynamics:changed', { ...textPage, hasMore: true, authors: read.authors.map(a => ({ ...a, hasMore: false })),
    items: [...textPage.items, dynamic(99, 789, '测试主播', 'video')] })
  await ui.button('.dynamic-filters', '全部')
  await ui.wait(`${pageIds}==="104,102,101,100,99" && !${moreButton} && !${moreMessage}`)
  await ui.click('.dynamic-author[aria-pressed=true]')
  send('dynamics:changed', fresh)
  await ui.wait(`${pageIds}==="106,105,104,103,102" && ${moreButton}`)

  // A like shows at once, is sent once, and the published state settles it without the number jumping back.
  const likeButton = '.dynamic-card[data-dynamic-id="105"] .dynamic-like'
  assert.equal(await ui.evaluate(`document.querySelector('${likeButton}').textContent`), '5')
  let releaseLike; data.likeGate = new Promise(resolve => { releaseLike = resolve })
  await ui.click(likeButton)
  await ui.wait(`document.querySelector('${likeButton}').getAttribute('aria-pressed')==='true' && document.querySelector('${likeButton}').textContent==='6'`)
  assert.deepEqual(data.interactions, [['like', '105', true]])
  releaseLike(); data.likeGate = undefined
  const likedState = { ...fresh, items: fresh.items.map(item => item.id === '105' ? { ...item, stat: { ...item.stat, like: 6, liked: true } } : item) }
  data.dynamics = likedState; send('dynamics:changed', likedState)
  await ui.frames()
  assert.equal(await ui.evaluate(`document.querySelector('${likeButton}').textContent`), '6')

  // Comments slide over the drawer: pinned first, emotes as pictures, replies under a comment on request.
  const person = (id, name, extra = {}) => ({ id: String(id), uid: id, name, text: `评论${id}`, emotes: {}, pictures: [], likes: 1, liked: false, at: Date.now() - 3_600_000, replies: 0, preview: [], ...extra })
  const pinnedReply = person(1, '置顶的人', { pinned: true }), threaded = person(2, '有回复的人', { text: '好看[笑]', emotes: { '[笑]': 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><circle cx="4" cy="4" r="4" fill="gold"/></svg>').toString('base64') }, replies: 3, preview: [person(21, '回复者', { root: '2' })] })
  const picture = colour => 'data:image/svg+xml;base64,' + Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="${colour}"/></svg>`).toString('base64')
  const third = person(3, '第三位', { pictures: [picture('teal'), picture('tomato')] })
  data.replyPage = (_target, sort) => ({ items: sort === 'hot' ? [threaded, third] : [third, threaded], pinned: [pinnedReply], total: 3, page: 1, hasMore: false })
  data.replyChildren = () => ({ items: [person(21, '回复者', { root: '2' }), person(22, '回复者二', { root: '2' }), person(23, '回复者三', { root: '2' })], total: 3, page: 1, hasMore: false })
  data.interactions = []
  await ui.click('.dynamic-card[data-dynamic-id="105"] .dynamic-action:not(.dynamic-like)')
  await ui.wait('document.querySelectorAll(".dynamic-detail .reply-list > .reply").length===3')
  // StrictMode (development builds) runs mount effects twice; each read is still the same one.
  assert.deepEqual([...new Set(data.interactions.map(call => JSON.stringify(call)))].map(call => JSON.parse(call)), [['detail', '105'], ['list', { oid: '5000', type: 1 }, 'hot', 1]])
  assert.equal(await ui.evaluate('document.querySelector(".dynamic-detail-back")===document.activeElement'), true)
  assert.equal(await ui.evaluate('document.querySelector(".dynamics-feed").closest("[inert]")!==null'), true, 'the list underneath is out of reach')
  assert.deepEqual(await ui.evaluate('[...document.querySelectorAll(".dynamic-detail .reply-list > .reply")].map(r=>r.dataset.replyId)'), ['1', '2', '3'])
  assert.equal(await ui.evaluate('!!document.querySelector(".reply[data-reply-id=\\"1\\"] .reply-pinned")'), true)
  assert.equal(await ui.evaluate('document.querySelector(".reply[data-reply-id=\\"2\\"] .reply-emote")?.getAttribute("alt")'), '[笑]')
  assert.equal(await ui.evaluate('document.querySelector(".dynamic-detail .reply-head h4").textContent'), '评论3')
  // Tab stays on the comments page: from the empty composer (发布 off, so it is the last stop) to 返回, and Shift+Tab
  // from 返回 back to the composer, never to the drawer's inert tabs or out of the drawer.
  const tabKey = shift => `document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"Tab",shiftKey:${shift},bubbles:true,cancelable:true}));void 0`
  await ui.evaluate('document.querySelector(".reply-input textarea").focus();void 0')
  await ui.evaluate(tabKey(false))
  assert.equal(await ui.evaluate('document.activeElement?.matches(".dynamic-detail-back")'), true)
  await ui.evaluate(tabKey(true))
  assert.equal(await ui.evaluate('document.activeElement?.matches(".reply-input textarea")'), true)
  await ui.evaluate('document.querySelector(".dynamic-detail-back").focus();void 0')
  // A comment's pictures open as large as the window allows (here 400×300 grows to fill the width between the page
  // arrows), the wheel zooms only with the pointer on the picture, dragging moves an enlarged one, ← / → page, and a
  // click beside the picture closes only the viewer.
  const viewerImg = '.image-viewer-stage img'
  const rect = () => ui.evaluate(`(()=>{const r=document.querySelector('${viewerImg}').getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,iw:innerWidth,ih:innerHeight}})()`)
  const label = () => ui.evaluate('document.querySelector(".image-viewer-zoom").textContent')
  const wheel = (dy, x, y) => ui.evaluate(`document.querySelector('${viewerImg}').dispatchEvent(new WheelEvent("wheel",{deltaY:${dy},clientX:${x},clientY:${y},bubbles:true,cancelable:true}));void 0`)
  await ui.click('.reply[data-reply-id="3"] .reply-pictures button')
  await ui.wait(`document.querySelector(".image-viewer .image-viewer-count")?.textContent==="1 / 2" && document.querySelector('${viewerImg}[data-ready]')`)
  await ui.settled('.image-viewer')
  if (process.platform === 'darwin') assert.equal(await ui.evaluate('getComputedStyle(document.querySelector(".image-viewer-backdrop")).backdropFilter'), 'none', 'the image viewer has no backdrop filter on a Mac')
  await until(async () => { const r = await rect(); return Math.abs(r.w - Math.min(r.iw - 152, (r.ih - 80) * 4 / 3, 1000)) <= 2 }, 'the picture opens fitted to the window')
  const fitted = await label()
  let box = await rect()
  await wheel(100, 6, box.ih - 6)
  assert.equal(await label(), fitted, 'the wheel beside the picture does not zoom')
  await wheel(-100, Math.round(box.x + box.w / 2), Math.round(box.y + box.h / 2))
  await until(async () => parseInt(await label()) > parseInt(fitted), 'the wheel on the picture zooms in')
  for (let notch = 0; notch < 3; notch++) { await ui.settled('.image-viewer'); box = await rect(); await wheel(-100, Math.round(box.x + box.w / 2), Math.round(box.y + box.h / 2)) }
  await ui.settled('.image-viewer')
  box = await rect()
  await ui.evaluate(`(()=>{const img=document.querySelector('${viewerImg}'),o={bubbles:true,cancelable:true,pointerId:7,button:0,isPrimary:true};
    img.dispatchEvent(new PointerEvent("pointerdown",{...o,clientX:300,clientY:300}));img.dispatchEvent(new PointerEvent("pointermove",{...o,clientX:380,clientY:300}));
    img.dispatchEvent(new PointerEvent("pointerup",{...o,clientX:380,clientY:300}));img.dispatchEvent(new MouseEvent("click",{bubbles:true,clientX:380,clientY:300}))})();void 0`)
  assert.ok((await rect()).x > box.x + 40, 'dragging moves an enlarged picture (and its end is not a click that closes)')
  assert.equal(await ui.evaluate('!!document.querySelector(".image-viewer:not([data-leaving])")'), true)
  await ui.click('.image-viewer-zoom')
  await until(async () => await label() === fitted, 'the zoom label returns to the fitted size')
  await ui.evaluate('window.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowRight",bubbles:true,cancelable:true}));void 0')
  await ui.wait(`document.querySelector(".image-viewer-count")?.textContent==="2 / 2" && document.querySelector('${viewerImg}[data-ready]')`)
  // Hold above centre through the press animation. When the global button scale replaced the centring transform,
  // the arrow moved down half its height and the release landed on the backdrop.
  for (const [side, pageNumber] of [['prev', 1], ['next', 2]]) {
    const arrow = '.image-viewer-nav.is-' + side
    const bounds = () => ui.evaluate(`document.querySelector('${arrow}').getBoundingClientRect().toJSON()`)
    await ui.settled(arrow)
    const before = await bounds()
    const mouse = type => win.webContents.sendInputEvent({ type, button: 'left', clickCount: 1,
      x: Math.round(before.left + before.width / 2), y: Math.round(before.top + before.height / 4) })
    mouse('mouseMove'); mouse('mouseDown')
    try {
      await ui.wait(`document.querySelector('${arrow}').matches(':active')`)
      await ui.settled(arrow)
      assert.deepEqual(await bounds(), before, `${side} keeps its whole hit area during a press`)
    } finally { mouse('mouseUp') }
    await ui.wait(`document.querySelector(".image-viewer-count")?.textContent==="${pageNumber} / 2" && document.querySelector('${viewerImg}[data-ready]')`)
  }
  // The viewer's controls are white on a dark scrim in every colour scheme, and stay so with the pointer on them; the
  // comments under it are checked the same way once it has closed (support/hover.cjs).
  const pointer = hoverAudit(win.webContents, ui)
  await pointer.run(() => pointer.check('image viewer', '.image-viewer'))
  await ui.evaluate('document.querySelector(".image-viewer-stage").dispatchEvent(new MouseEvent("click",{bubbles:true,clientX:8,clientY:400}));void 0')
  await ui.wait('!document.querySelector(".image-viewer") && document.querySelector(".dynamic-detail")')
  await pointer.run(() => pointer.check('dynamic comments', '.dynamic-detail'))
  await ui.button('.reply[data-reply-id="2"] .reply-thread', '展开 3 条回复')
  await ui.wait('document.querySelectorAll(".reply[data-reply-id=\\"2\\"] .reply-children > .reply").length===3')
  assert.deepEqual(data.interactions.at(-1), ['children', { oid: '5000', type: 1 }, '2', 1])
  await ui.button('.reply-sorts', '最新')
  await ui.wait('[...document.querySelectorAll(".dynamic-detail .reply-list > .reply")].map(r=>r.dataset.replyId).join()==="1,3,2"')
  assert.deepEqual(data.interactions.at(-1), ['list', { oid: '5000', type: 1 }, 'new', 1])
  await ui.click('.reply[data-reply-id="3"] .reply-like')
  await ui.wait('document.querySelector(".reply[data-reply-id=\\"3\\"] .reply-like").getAttribute("aria-pressed")==="true"')
  assert.deepEqual(data.interactions.at(-1), ['reply-like', { oid: '5000', type: 1 }, '3', true])

  // Answering a comment names it in the composer; Ctrl+Enter posts it under that comment.
  await ui.click('.reply[data-reply-id="2"] .reply-answer')
  await ui.wait('document.querySelector(".reply-answering")?.textContent.includes("@有回复的人") && document.activeElement?.matches(".reply-input textarea")')
  data.replyPosted = (message, reply) => person(reply ? 24 : 4, '测试账号', { text: message, ...(reply ? { root: reply.root } : {}) })
  await ui.fill('.reply-input textarea', '我也觉得', 'HTMLTextAreaElement')
  await ui.evaluate('document.querySelector(".reply-input textarea").dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",ctrlKey:true,bubbles:true,cancelable:true}));void 0')
  await ui.wait('document.querySelector(".reply[data-reply-id=\\"24\\"]")?.closest(".reply-children") && !document.querySelector(".reply-answering")')
  assert.deepEqual(data.interactions.at(-1), ['post', { oid: '5000', type: 1 }, '我也觉得', { root: '2', parent: '2' }])
  assert.equal(await ui.evaluate('document.querySelector(".reply-input textarea").value'), '')
  // Replied under a thread not read yet: 更多回复 reads its first page (Bilibili lists the oldest first), and the reply
  // stays after it until the page that holds it comes, then shows once, in its place.
  const listed = data.replyPage, childPages = data.replyChildren, answering = data.replyPosted
  const crowded = person(5, '很多回复', { replies: 12, preview: [person(51, '早', { root: '5' })] })
  data.replyPage = (target, sort, page) => { const result = listed(target, sort, page); return { ...result, items: [...result.items, crowded] } }
  await ui.button('.reply-sorts', '最热')
  await ui.wait('document.querySelector(".reply[data-reply-id=\\"5\\"] .reply-thread")')
  data.replyChildren = (_target, _root, page) => page === 1
    ? { items: [person(51, '早', { root: '5' }), person(52, '早二', { root: '5' })], total: 13, page, hasMore: true }
    : { items: [person(53, '晚', { root: '5' }), person(59, '测试账号', { root: '5' })], total: 13, page, hasMore: false }
  data.replyPosted = (message, reply) => person(59, '测试账号', { text: message, root: reply.root })
  await ui.click('.reply[data-reply-id="5"] .reply-answer')
  await ui.fill('.reply-input textarea', '排在最后', 'HTMLTextAreaElement')
  await ui.button('.reply-composer', '发布')
  const threadIds = '[...document.querySelectorAll(".reply[data-reply-id=\\"5\\"] .reply-children > .reply")].map(r=>r.dataset.replyId).join()'
  await ui.wait(`${threadIds}==="51,59"`)
  await ui.button('.reply[data-reply-id="5"] .reply-thread', '更多回复')
  await ui.wait(`${threadIds}==="51,52,59" && !document.querySelector(".reply[data-reply-id=\\"5\\"] .reply-thread [role=status]")`)
  await ui.button('.reply[data-reply-id="5"] .reply-thread', '更多回复')
  await ui.wait(`${threadIds}==="51,52,53,59" && !document.querySelector(".reply[data-reply-id=\\"5\\"] .reply-thread [role=status]")`)
  data.replyPage = listed; data.replyChildren = childPages; data.replyPosted = answering
  // Emotes: the panel opens above the composer, a pick goes in at the caret, locked ones are not offered, Esc closes
  // only the panel. A plain comment goes on top of the list, its emote drawn as a picture.
  const pixel = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="gold"/></svg>').toString('base64')
  data.replyEmotes = { packs: [
    { id: 1, name: '小黄脸', icon: pixel, large: false, emotes: [{ code: '[doge]', url: pixel, name: 'doge' }, { code: '[笑哭]', url: pixel, name: '笑哭', locked: true }] },
    { id: 4, name: '颜文字', large: false, emotes: [{ code: '_(:з」∠)_' }] },
  ] }
  await ui.fill('.reply-input textarea', '第一次来', 'HTMLTextAreaElement')
  await ui.evaluate('const t=document.querySelector(".reply-input textarea");t.focus();t.setSelectionRange(3,3);void 0')
  await ui.click('.reply-emote-toggle')
  await ui.wait('!document.querySelector(".reply-emote-picker").hidden && document.querySelectorAll(".reply-emote-picker .emoticon-item").length===2')
  assert.equal(await ui.evaluate('document.querySelector(".reply-emote-picker .emoticon-item.locked").disabled'), true, 'a locked emote is shown but not offered')
  await ui.click('.reply-emote-picker .emoticon-item[aria-label="doge"]')
  await ui.wait('document.querySelector(".reply-input textarea").value==="第一次[doge]来" && document.activeElement?.matches(".reply-input textarea")')
  await ui.click('.reply-emote-picker [role=tab][aria-label="颜文字"]')
  await ui.wait('document.querySelector(".reply-emote-picker .emoticon-item.is-text")?.textContent==="_(:з」∠)_"')
  await ui.evaluate('document.querySelector(".reply-emote-picker [role=tab]").dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));void 0')
  await ui.wait('document.querySelector(".reply-emote-picker").hidden && document.querySelector(".dynamic-detail")')
  await ui.click('.reply-emote-toggle')
  await ui.wait('document.querySelector(".reply-emote-picker [role=tab][aria-label=\\"最近使用\\"]")')
  assert.deepEqual(data.interactions.filter(call => call[0] === 'emotes'), [['emotes']], 'the panel is read once per window, from the cache')
  // 充电表情 of the UP whose post this is: second group, asked for by the author's uid; a locked one says what unlocks it.
  const author = await ui.evaluate('Number(document.querySelector(".reply-emote-picker [role=tab][aria-label=\\"充电表情\\"]") ? 0 : 1)')
  assert.equal(author, 1, 'no 充电表情 group while the UP has none')
  const asked = data.interactions.filter(call => call[0] === 'charge-emotes')
  assert.ok(asked.length >= 1 && asked.every(call => Number.isSafeInteger(call[1]) && call[1] > 0), 'the UP is the author of the post')
  data.replyChargeEmotes = up => ({ id: -up, name: '充电表情', icon: pixel, large: true, emotes: [
    { code: `[UPOWER_${up}_开心]`, url: pixel, name: '开心' }, { code: `[UPOWER_${up}_高档]`, url: pixel, name: '高档', locked: true, unlock: '需要开通「高档充电」' }] })
  await ui.click('.reply-emote-toggle')
  await ui.click('.reply-emote-toggle')
  await ui.wait('document.querySelectorAll(".reply-emote-picker [role=tab]")[2]?.getAttribute("aria-label")==="充电表情"')
  await ui.click('.reply-emote-picker [role=tab][aria-label="充电表情"]')
  await ui.wait('document.querySelector(".reply-emote-picker .emoticon-item[aria-label=\\"高档\\"]")?.title==="高档 · 需要开通「高档充电」"')
  assert.equal(await ui.evaluate('document.querySelector(".reply-emote-picker .emoticon-item[aria-label=\\"高档\\"]").disabled'), true)
  await ui.click('.reply-emote-picker .emoticon-item[aria-label="开心"]')
  await ui.wait(`document.querySelector(".reply-input textarea").value.includes("[UPOWER_${asked[0][1]}_开心]")`)
  assert.ok(data.interactions.every(call => call.at(-1) !== 'refresh'), 'opening the panel uses the caches')
  // 刷新 reads both past the caches. 最近使用 follows what is read: 开心 locked now (the 充电 lapsed) is locked there
  // too, and once the UP's pack no longer lists it, it is not offered at all.
  data.replyChargeEmotes = up => ({ id: -up, name: '充电表情', icon: pixel, large: true, emotes: [
    { code: `[UPOWER_${up}_开心]`, url: pixel, name: '开心', locked: true, unlock: '需要为 UP 充电' }] })
  let from = data.interactions.length
  await ui.click('.reply-emote-picker [aria-label=刷新表情]')
  await until(() => data.interactions.slice(from).some(call => call[0] === 'emotes' && call[1] === 'refresh')
    && data.interactions.slice(from).some(call => call[0] === 'charge-emotes' && call[1] === asked[0][1] && call[2] === 'refresh'), '刷新 reads past the caches')
  await ui.click('.reply-emote-picker [role=tab][aria-label="最近使用"]')
  await ui.wait('document.querySelector(".reply-emote-picker .emoticon-item[aria-label=\\"开心\\"]")?.title==="开心 · 需要为 UP 充电"')
  assert.equal(await ui.evaluate('document.querySelector(".reply-emote-picker .emoticon-item[aria-label=\\"开心\\"]").disabled'), true, 'a recent emote locked now is not offered')
  assert.equal(await ui.evaluate('!!document.querySelector(".reply-emote-picker .emoticon-item[aria-label=\\"doge\\"]:not(:disabled)")'), true)
  data.replyChargeEmotes = () => null
  from = data.interactions.length
  await ui.click('.reply-emote-picker [aria-label=刷新表情]')
  await until(() => data.interactions.slice(from).some(call => call[0] === 'charge-emotes'), '刷新 asks again')
  await ui.wait('!document.querySelector(".reply-emote-picker .emoticon-item[aria-label=\\"开心\\"]") && document.querySelector(".reply-emote-picker .emoticon-item[aria-label=\\"doge\\"]")')
  await ui.fill('.reply-input textarea', '第一次[doge]来', 'HTMLTextAreaElement')
  await ui.click('.reply-emote-toggle')
  // In a comment a large emote (a creator's pack, a 充电表情) is drawn about 2.5 times a 小黄脸, which is taller than its line of text.
  const big = person(30, '充电的人', { text: `来了[UPOWER_${asked[0][1]}_开心]`, emotes: { [`[UPOWER_${asked[0][1]}_开心]`]: { url: pixel, large: true } } })
  const posted = data.replyPosted
  data.replyPosted = () => big
  await ui.fill('.reply-input textarea', '来了', 'HTMLTextAreaElement')
  await ui.button('.reply-composer', '发布')
  await ui.wait('document.querySelector(".reply[data-reply-id=\\"30\\"] .reply-emote.is-large")')
  const sizes = await ui.evaluate('(()=>{const h=s=>document.querySelector(s).getBoundingClientRect().height;return{large:h(".reply[data-reply-id=\\"30\\"] .reply-emote"),small:h(".reply[data-reply-id=\\"2\\"] .reply-emote"),line:parseFloat(getComputedStyle(document.querySelector(".reply[data-reply-id=\\"2\\"] .reply-text")).lineHeight)}})()')
  assert.ok(sizes.small > sizes.line && sizes.small < 28 && sizes.large >= 48 && sizes.large <= 54, `comment emote sizes ${JSON.stringify(sizes)}`)
  data.replyPosted = posted
  await ui.fill('.reply-input textarea', '第一次[doge]来', 'HTMLTextAreaElement')
  await ui.button('.reply-composer', '发布')
  await ui.wait('document.querySelector(".dynamic-detail .reply-list > .reply:nth-child(2)")?.dataset.replyId==="4"')
  assert.deepEqual(data.interactions.at(-1), ['post', { oid: '5000', type: 1 }, '第一次[doge]来', null])
  assert.equal(await ui.evaluate('document.querySelector(".reply[data-reply-id=\\"4\\"] .reply-emote")?.getAttribute("alt")'), '[doge]', 'the new comment shows its emote right away')
  // Esc goes back to the list (not out of the drawer) and hands focus back to the comment button.
  await ui.evaluate('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));void 0')
  await ui.wait('!document.querySelector(".dynamic-detail") && !document.querySelector(".community-backdrop").hidden')
  await ui.wait('document.activeElement?.matches(".dynamic-card[data-dynamic-id=\\"105\\"] .dynamic-action:not(.dynamic-like)")')
  assert.equal(await ui.evaluate('document.querySelector(".dynamics-feed").closest("[inert]")'), null)
  // What was typed and not sent, with the comment it answers, is there again when the same comments open (Esc from the
  // composer leaves the page); emptied by hand, nothing comes back.
  const openComments = async () => {
    await ui.click('.dynamic-card[data-dynamic-id="105"] .dynamic-action:not(.dynamic-like)')
    await ui.wait('document.querySelectorAll(".dynamic-detail .reply-list > .reply").length>0 && document.querySelector(".dynamic-detail .reply-input textarea")')
  }
  const leaveComments = async () => {
    await ui.click('.dynamic-detail-back')
    await ui.wait('!document.querySelector(".dynamic-detail")')
  }
  await openComments()
  await ui.fill('.reply-input textarea', '还没写完', 'HTMLTextAreaElement')
  await ui.evaluate('document.querySelector(".reply-input textarea").dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));void 0')
  await ui.wait('!document.querySelector(".dynamic-detail")')
  await openComments()
  await ui.wait('document.querySelector(".reply-input textarea").value==="还没写完" && !document.querySelector(".reply-answering")')
  await ui.click('.reply[data-reply-id="3"] .reply-answer')
  await ui.wait('document.querySelector(".reply-answering")?.textContent.includes("@第三位")')
  await leaveComments()
  await openComments()
  await ui.wait('document.querySelector(".reply-input textarea").value==="还没写完" && document.querySelector(".reply-answering")?.textContent.includes("@第三位")')
  await ui.fill('.reply-input textarea', '', 'HTMLTextAreaElement')
  await leaveComments()
  await openComments()
  assert.equal(await ui.evaluate('document.querySelector(".reply-input textarea").value'), '')
  assert.equal(await ui.evaluate('!!document.querySelector(".reply-answering")'), false)
  // Left while its comment is being sent and opened again: shown as sending (发布 stays off, so it cannot go twice),
  // emptied once it is published.
  let publish
  data.replyPosted = () => new Promise(resolve => { publish = resolve })
  await ui.fill('.reply-input textarea', '路上', 'HTMLTextAreaElement')
  await ui.button('.reply-composer', '发布')
  await until(() => publish, 'the comment is being sent')
  await leaveComments()
  await openComments()
  await ui.wait('document.querySelector(".reply-input textarea").value==="路上" && document.querySelector(".reply-composer button[type=submit]").disabled')
  publish(null)
  await ui.wait('document.querySelector(".reply-input textarea").value==="" && !document.querySelector(".reply-composer .spin")')
  assert.equal(data.interactions.filter(call => call[0] === 'post' && call[2] === '路上').length, 1)
  data.replyPosted = posted
  await leaveComments()
  await openComments()
  assert.equal(await ui.evaluate('document.querySelector(".reply-input textarea").value'), '')
  // Typed on while it was being sent, on the same page or on one opened again: once published, what was added stays
  // (and is the draft kept for next time).
  const composerValue = 'document.querySelector(".reply-input textarea").value'
  data.replyPosted = () => new Promise(resolve => { publish = resolve })
  publish = undefined
  await ui.fill('.reply-input textarea', '第一句', 'HTMLTextAreaElement')
  await ui.button('.reply-composer', '发布')
  await until(() => publish, 'the comment is being sent')
  await ui.fill('.reply-input textarea', '第一句，第二句还没写完', 'HTMLTextAreaElement')
  publish(null)
  await ui.wait('!document.querySelector(".reply-composer .spin")')
  assert.equal(await ui.evaluate(composerValue), '第一句，第二句还没写完')
  publish = undefined
  await ui.fill('.reply-input textarea', '第三句', 'HTMLTextAreaElement')
  await ui.button('.reply-composer', '发布')
  await until(() => publish, 'the comment is being sent')
  await leaveComments()
  await openComments()
  await ui.wait(`${composerValue}==="第三句" && document.querySelector(".reply-composer .spin")`)
  await ui.fill('.reply-input textarea', '第三句，再补一句', 'HTMLTextAreaElement')
  publish(null)
  await ui.wait('!document.querySelector(".reply-composer .spin")')
  assert.equal(await ui.evaluate(composerValue), '第三句，再补一句')
  data.replyPosted = posted
  await leaveComments()
  await openComments()
  assert.equal(await ui.evaluate(composerValue), '第三句，再补一句')
  await ui.fill('.reply-input textarea', '', 'HTMLTextAreaElement')
  await leaveComments()

  // The author is live: 进入直播间 opens the column and closes the drawer.
  send('live:rooms', [{ roomId: 456, anchorName: '测试主播', title: '直播中', liveStatus: 1, updatedAt: Date.now() }])
  await ui.wait('document.querySelector(".dynamic-card[data-dynamic-id=\\"105\\"] .dynamic-live")')
  const liveActions = '.dynamic-card[data-dynamic-id="105"] .dynamic-actions-end'
  await ui.evaluate(`document.querySelector('${liveActions}').scrollIntoView({block:'nearest',behavior:'instant'})`)
  await pointer.run(() => pointer.check('live dynamic actions', liveActions))
  pointer.finish('surfaces of a dynamic')
  await ui.click('.dynamic-card[data-dynamic-id="105"] .dynamic-live')
  await until(() => data.joins.includes(456), 'the room opens')
  await ui.wait('document.querySelector(".community-backdrop").hidden && document.querySelector(\'.room-slot[data-room-id="456"]\')')

  // A 直播推荐 cover opens its room here too, whether or not the live monitor knows the room (a forwarded one: the
  // original streamer's room). Never the web page: 在 B 站打开 is the way there.
  const cover = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="9"><rect width="16" height="9" fill="pink"/></svg>').toString('base64')
  const liveCards = { ...fresh, items: [dynamic(108, 790, '乙', 'live', { title: '在播', live: { roomId: 457, title: '在播', cover } }),
    dynamic(107, 789, '测试主播', 'forward', { text: '来看', origin: { ...dynamic(90, 1, '别人', 'live', { title: '别人的直播' }), live: { roomId: 459, cover } } }), ...fresh.items] }
  data.dynamics = liveCards; send('dynamics:changed', liveCards)
  await ui.click('.dynamics-trigger')
  await ui.wait('document.querySelector(".dynamic-card[data-dynamic-id=\\"108\\"] button.dynamic-video.is-live")')
  assert.equal(await ui.evaluate('document.querySelector(".dynamic-card[data-dynamic-id=\\"108\\"] .dynamic-video").getAttribute("aria-label")'), '打开 乙 的直播间')
  assert.equal(await ui.evaluate('!!document.querySelector(".dynamic-card[data-dynamic-id=\\"107\\"] .dynamic-origin button.dynamic-video.is-live")'), true)
  assert.equal(await ui.evaluate('!!document.querySelector(".dynamic-card a.dynamic-video.is-live")'), false)
  // 直播推荐 sits on the cover like the duration: readable (4.5:1) over any picture, from white to black, in the dark
  // scheme and the three light ones.
  assert.deepEqual(await ui.evaluate(`(()=>{
    const root=document.documentElement,was=[root.dataset.theme,root.dataset.palette],label=document.querySelector('.dynamic-card[data-dynamic-id="108"] .dynamic-video small')
    const canvas=document.createElement('canvas');canvas.width=canvas.height=1;const g=canvas.getContext('2d',{willReadFrequently:true})
    const paint=(...fills)=>{g.clearRect(0,0,1,1);for(const fill of fills){g.fillStyle=fill;g.fillRect(0,0,1,1)}return [...g.getImageData(0,0,1,1).data].slice(0,3)}
    const luminance=rgb=>rgb.map(v=>{v/=255;return v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4}).reduce((sum,v,i)=>sum+v*[0.2126,0.7152,0.0722][i],0)
    const ratio=(a,b)=>{const [hi,lo]=[luminance(a),luminance(b)].sort((x,y)=>y-x);return (hi+0.05)/(lo+0.05)}
    try{return [['dark','pink'],['light','green'],['light','pink'],['light','purple']].map(([theme,palette])=>{
      root.dataset.theme=theme;root.dataset.palette=palette;const s=getComputedStyle(label)
      return [theme+'/'+palette,['#fff','#000'].every(under=>ratio(paint(under,s.color),paint(under,s.backgroundColor))>=4.5)]})}
    finally{for(const [key,value] of [['theme',was[0]],['palette',was[1]]]){if(value===undefined)delete root.dataset[key];else root.dataset[key]=value}}})()`),
  [['dark/pink', true], ['light/green', true], ['light/pink', true], ['light/purple', true]])
  // Drawn like the video cover: full width, no button frame.
  assert.deepEqual(await ui.evaluate('(()=>{const b=document.querySelector(".dynamic-card[data-dynamic-id=\\"108\\"] .dynamic-video"),s=getComputedStyle(b);return [Math.round(b.getBoundingClientRect().width)===Math.round(b.parentElement.clientWidth-parseFloat(getComputedStyle(b.parentElement).paddingLeft)-parseFloat(getComputedStyle(b.parentElement).paddingRight)),s.borderTopWidth,s.paddingTop]})()'), [true, '0px', '0px'])
  await ui.click('.dynamic-card[data-dynamic-id="107"] .dynamic-origin .dynamic-video')
  await until(() => data.joins.includes(459), 'the forwarded live room opens')
  await ui.wait('document.querySelector(".community-backdrop").hidden && document.querySelector(\'.room-slot[data-room-id="459"]\')')

  // Paused by risk control: said at the top of the tab, not in a toast.
  const paused = { ...fresh, status: 'paused', pausedUntil: Date.now() + 10 * 60_000 }
  data.dynamics = paused; send('dynamics:changed', paused.unread)
  // Alt+D opens the tab and closes it again.
  const altD = () => ui.evaluate('window.dispatchEvent(new KeyboardEvent("keydown",{key:"d",code:"KeyD",altKey:window.api.platform!=="darwin",metaKey:window.api.platform==="darwin",shiftKey:window.api.platform==="darwin",bubbles:true,cancelable:true}));void 0')
  await altD()
  await ui.wait('/^B 站暂时限制了查询，\\d{2}:\\d{2} 后重试$/.test(document.querySelector(".dynamic-paused")?.textContent ?? "")')
  assert.equal(await ui.evaluate('document.querySelector("[aria-label=立即检查]").disabled'), true)
  await altD(); await ui.wait('document.querySelector(".community-backdrop").hidden')
  await altD(); await ui.wait(`document.querySelector('${tab}')?.getAttribute('aria-pressed')==='true'`)

  // Keep the menu open for a second edit, make every change local to this favorite, and return
  // keyboard focus to the bell without dismissing the surrounding drawer.
  await ui.click('.community-tabs [data-tab=following]')
  const bell = '.favorite-reminders[aria-label="收藏乙 的提醒"]'
  const option = '.favorite-tools .pop-menu:popover-open [role=menuitemcheckbox]'
  const favorite = 'JSON.parse(localStorage.getItem("favoriteRooms.v1")).find(f=>f.roomId===457)'
  const menuKey = key => ui.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"${key}",bubbles:true,cancelable:true}));void 0`)
  await ui.wait('document.querySelectorAll(".favorite-reminders").length===2')
  assert.equal(await ui.evaluate('document.querySelectorAll(".favorite-tools [role=menuitemcheckbox]").length'), 0)
  await ui.click(bell)
  await ui.wait(`document.querySelectorAll("${option}").length===3 && document.activeElement===document.querySelector("${option}")`)
  await menuKey('ArrowUp')
  assert.equal(await ui.evaluate('document.activeElement.textContent'), '仅在应用内提醒')
  await ui.evaluate('document.activeElement.click()')
  await ui.click(option + ':nth-child(2)')
  await ui.wait(`${favorite}.dynamics===false && ${favorite}.appOnly===true && !("live" in ${favorite})`)
  if (process.env.KALEIDO_UI_SHOTS) await require('../support/shots.cjs')(ui, 'favorite-reminders')
  await ui.click(option)
  await ui.wait(`${favorite}.live===false && ${favorite}.dynamics===false`)
  assert.deepEqual(await ui.evaluate('JSON.parse(localStorage.getItem("favoriteRooms.v1"))[0]'), { roomId: 456, name: '收藏甲' })
  await menuKey('Escape')
  await ui.wait(`document.activeElement===document.querySelector('${bell}') && !document.querySelector("${option}")`)
  await ui.pointerClick(bell)
  await ui.wait(`document.querySelectorAll("${option}").length===3`)
  for (const i of [1, 2, 3]) await ui.click(option + ':nth-child(' + i + ')')
  await ui.wait(`!("dynamics" in ${favorite}) && !("appOnly" in ${favorite}) && !("live" in ${favorite})`)
  await ui.pointerClick(bell)
  await ui.wait(`!document.querySelector("${option}")`)
  await ui.click('.community-heading > .icon-btn'); await ui.wait('document.querySelector(".community-backdrop").hidden')

  // Settings → 提醒: the same switch, the interval and the kinds.
  await ui.click('[aria-label=打开设置]'); await ui.click('[data-settings-tab=reminders]')
  await ui.wait('document.querySelector("[aria-label=启用动态提醒]")?.checked===true')
  await ui.click('[aria-label=转发动态提醒]')
  await ui.fill('[aria-label="动态检查间隔（秒）"]', '30')
  await ui.wait('document.querySelector(".settings-dynamics .error")?.textContent.includes("60–600")')
  await ui.fill('[aria-label="动态检查间隔（秒）"]', '300')
  await ui.button('.settings-modal', '保存')
  await until(() => settingsStore.get().dynamicReminders.pollSeconds === 300 && settingsStore.get().dynamicReminders.kinds.forward === true, 'settings saved')
  await ui.wait('!document.querySelector(".settings-modal")')

  // Failures said where they are seen, and notices kept off an open drawer.
  const extra = []
  const handle = (channel, fn) => {
    if (!extra.includes(channel)) extra.push(channel)
    ipcMain.removeHandler(channel)
    ipcMain.handle(channel, async (_event, ...args) => { try { return { ok: true, data: await fn(...args) } } catch (error) { return { ok: false, error: error.message } } })
  }
  const toastWith = text => `[...document.querySelectorAll(".toast-error")].find(t=>t.textContent.includes(${JSON.stringify(text)}))`
  const closeToasts = async () => {
    await ui.evaluate('document.querySelectorAll(\'.toast [aria-label="关闭通知"]\').forEach(b=>b.click());void 0')
    await ui.wait('!document.querySelector(".toast")')
  }
  // Every corner's stack, beside the open drawer: none overlaps it and the drawer's own controls under where the
  // notices were are the ones a click there reaches (elementFromPoint at their centres).
  const besideDrawer = controls => ui.evaluate(`(()=>{
    const stack=document.querySelector('.toast-stack'),panel=document.querySelector('.community-backdrop:not([hidden]) .drawer-panel').getBoundingClientRect(),was=stack.dataset.position,out={}
    for(const position of ['bottom-right','bottom-left','top-right','top-left']){
      stack.dataset.position=position
      const s=stack.getBoundingClientRect()
      out[position]=[s.right<=panel.left||s.left>=panel.right,s.left>=0&&s.right<=innerWidth&&parseFloat(getComputedStyle(stack).maxWidth)>=200,...${JSON.stringify(controls)}.map(selector=>{
        const el=[...document.querySelectorAll(selector)].at(-1),r=el.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)
        return el===hit||el.contains(hit)})]
    }
    stack.dataset.position=was
    return out})()`)
  const bounds = win.getBounds()
  try {
    // 粉丝牌, opened on the right from 工具. A row anywhere down the list: a failed wear is a notice, and 重试 wears
    // that medal again (it used to be said under the list, and its 重试 reloaded the list).
    const medal = i => ({ id: i, name: '牌子' + i, level: 1 + i % 20, anchorUid: 700 + i, anchorName: '主播' + i, roomId: 900 + i, wearing: false, color: '#5199ee' })
    const page = (number, wearing) => ({ page: number, hasMore: number === 1, total: 40, items: Array.from({ length: 20 }, (_, i) => ({ ...medal((number - 1) * 20 + i + 1), wearing: (number - 1) * 20 + i + 1 === wearing })) })
    const wears = []
    let wearFails = true, readFails = false
    handle('community:medals', (_room, number) => { if (readFails || number > 1) throw Error('模拟读取失败'); return page(1, 1) })
    handle('community:wear', (_room, id) => { wears.push(id); if (wearFails) throw Error('模拟佩戴失败'); return page(1, id) })
    win.setSize(780, 820)
    // Whatever is left from above (the saved settings say so in a notice).
    await closeToasts()
    await ui.click('.tools-trigger'); await ui.click('[aria-label=管理粉丝牌]')
    await ui.wait('document.querySelectorAll(".medal-row").length===20 && document.querySelector(".community-backdrop.side-right:not([hidden])")')
    await ui.settled('.community-panel')
    // 加载更多 fails: said under that button, where the press was.
    await ui.evaluate('document.querySelector(".community-body").scrollTop=1e6;void 0')
    await ui.click('.community-more')
    await ui.wait('document.querySelector(".community-more + .community-error")?.textContent==="模拟读取失败"')
    assert.equal(await ui.evaluate(`!!${toastWith('模拟读取失败')}`), false)
    // The last row: the notice is in sight and offers 重试; nothing is said under the list.
    await ui.click('.medal-row:last-of-type')
    await ui.wait(`${toastWith('佩戴失败：模拟佩戴失败')}?.querySelector(".toast-action")?.textContent==="重试"`)
    assert.equal(await ui.evaluate('[...document.querySelectorAll(".community-error")].some(e=>e.textContent.includes("佩戴"))'), false)
    assert.deepEqual(await besideDrawer(['.medal-row', '.community-more', '.community-heading > .icon-btn']),
      Object.fromEntries(['bottom-right', 'bottom-left', 'top-right', 'top-left'].map(position => [position, [true, true, true, true, true]])))
    if (process.env.KALEIDO_UI_SHOTS) await require('../support/shots.cjs')(ui, 'toast-beside-right-drawer')
    wearFails = false
    await ui.evaluate(`${toastWith('佩戴失败')}.querySelector(".toast-action").click();void 0`)
    await ui.wait('document.querySelector(".wearing-medal .community-medal span")?.textContent==="牌子20" && document.querySelector(".medal-row[aria-pressed=true]")?.textContent.includes("主播20")')
    assert.deepEqual(wears, [20, 20])
    // A failed refresh: above the list it would have filled, in sight from the button at the top.
    await ui.evaluate('document.querySelector(".community-body").scrollTop=0;void 0')
    readFails = true
    await ui.click('[aria-label=刷新粉丝牌]')
    await ui.wait('document.querySelector(".community-error")?.textContent.startsWith("模拟读取失败")')
    assert.equal(await ui.evaluate('!!(document.querySelector(".community-error").compareDocumentPosition(document.querySelector(".medal-list")) & Node.DOCUMENT_POSITION_FOLLOWING)'), true)
    assert.equal(await ui.evaluate('(()=>{const r=document.querySelector(".community-error").getBoundingClientRect(),b=document.querySelector(".community-body").getBoundingClientRect();return r.top>=b.top&&r.bottom<=b.bottom})()'), true)
    readFails = false
    await closeToasts()
    await ui.click('.community-heading > .icon-btn'); await ui.wait('document.querySelector(".community-backdrop").hidden')

    // 直播列表 on the left in a narrow window: a notice at the bottom right stood over its right edge (the last row's
    // buttons and 回到顶部).
    await ui.click('.follow-trigger')
    await ui.wait('document.querySelector(".community-backdrop.side-left:not([hidden]) .directory-footer button")')
    await ui.settled('.community-panel')
    // Its 收藏 / 关注 / 发现 switch: the slider covers the chosen one exactly (4 px inset, as the switch's padding).
    assert.deepEqual(await markerOn('.community-backdrop:not([hidden]) .segmented > i', '.community-backdrop:not([hidden]) .segmented button[aria-pressed=true]'), [], 'the segmented slider')
    await ui.evaluate(`(async () => { const { toast } = await import('/src/toasts.tsx'); toast('抽屉旁的通知：一条足够长的说明文字，好占满通知的宽度') })()`)
    await ui.wait(toastWith('抽屉旁的通知'))
    assert.deepEqual(await besideDrawer(['.directory-footer button', '.favorite-tools .icon-btn.danger']),
      Object.fromEntries(['bottom-right', 'bottom-left', 'top-right', 'top-left'].map(position => [position, [true, true, true, true]])))
    if (process.env.KALEIDO_UI_SHOTS) await require('../support/shots.cjs')(ui, 'toast-beside-left-drawer')
    // Where the drawer leaves no 200 px beside it (the smallest window at 125 % is 576 px wide), the notice keeps its
    // corner and its width: made to stand clear there, it was 84 px wide, and nothing at all a little narrower.
    win.webContents.setZoomFactor(1.25); win.setSize(720, 820)
    await ui.wait('innerWidth<600 && document.querySelector(".toast-stack .toast")')
    assert.deepEqual(await ui.evaluate(`(()=>{const stack=document.querySelector('.toast-stack'),r=document.querySelector('.toast-stack .toast').getBoundingClientRect()
      return [parseFloat(getComputedStyle(stack).maxWidth)>=200,r.width>=200,r.left>=0&&r.right<=innerWidth,Math.round(innerWidth-stack.getBoundingClientRect().right)]})()`), [true, true, true, 16], 'a notice in a narrow window with a drawer open')
    win.webContents.setZoomFactor(1); win.setSize(780, 820)
    await ui.wait('innerWidth>700')
    // Closed: back in its corner.
    await ui.click('.community-heading > .icon-btn')
    await ui.wait('document.querySelector(".community-backdrop").hidden')
    assert.equal(await ui.evaluate('Math.round(innerWidth-document.querySelector(".toast-stack").getBoundingClientRect().right)'), 16)
    await closeToasts()

    // 动态: a person's own read or check, started at the top, fails in a notice (it was said under the list).
    handle('dynamics:author', () => { throw Error('模拟读取失败') })
    handle('dynamics:refresh', () => { throw Error('模拟检查失败') })
    data.dynamics = fresh; send('dynamics:changed', fresh)
    await ui.click('.dynamics-trigger')
    await ui.wait('document.querySelectorAll(".dynamic-card").length===5')
    await ui.click('.dynamic-author[aria-label^="收藏甲"]')
    await ui.wait(toastWith('读取动态失败：模拟读取失败'))
    await ui.click('.dynamic-status [aria-label="立即检查"]')
    await ui.wait(toastWith('检查失败：模拟检查失败'))
    assert.equal(await ui.evaluate('!!document.querySelector(".dynamics-feed .community-error")'), false)
    await ui.click('.dynamic-author[aria-pressed=true]')
    await closeToasts()
    await ui.click('.community-heading > .icon-btn'); await ui.wait('document.querySelector(".community-backdrop").hidden')
  } finally {
    win.setBounds(bounds)
    for (const channel of extra) ipcMain.removeHandler(channel)
    // The fixture's own answers, as tests/support/app.cjs gives them.
    const own = { 'dynamics:author': uid => { data.dynamicsAuthors.push(uid) }, 'dynamics:refresh': uid => { data.dynamicsRefreshes++; data.dynamicsRefreshUid = uid } }
    for (const [channel, fn] of Object.entries(own)) if (extra.includes(channel)) ipcMain.handle(channel, async (_event, ...args) => ({ ok: true, data: await fn(...args) }))
  }
}

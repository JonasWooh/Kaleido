const assert = require('node:assert/strict')
const { until } = require('../support/ui.cjs')
exports.options = { guide: true, shell: true }
exports.run = async ({ ui, win, url, reveals, mountRequested, releaseMount, entryFailure, reload }) => {
  await until(mountRequested, 'deferred React entry requested')
  await ui.wait('performance.getEntriesByName("startup-shell").length===1')
  assert.equal(reveals(), 1)
  assert.equal(await ui.evaluate('!document.querySelector(".startup-shell").hidden && !document.querySelector(".join-form")'), true)
  assert.equal(await ui.evaluate('performance.getEntriesByType("resource").some(e=>/react-dom|icons\\.js/.test(e.name))'), false)
  releaseMount()
  await ui.wait('document.querySelector(".account-name")?.textContent==="测试账号"')
  assert.equal(await ui.evaluate('performance.getEntriesByName("startup-ready").length'), 1)
  const icons = await ui.evaluate('performance.getEntriesByType("resource").filter(e=>/icons\\.js|lucide-react/.test(e.name)).map(e=>({decodedBodySize:e.decodedBodySize}))')
  assert.equal(icons.length, 1); assert(icons[0].decodedBodySize > 0 && icons[0].decodedBodySize < 300_000)

  const title = 'document.querySelector(".tour-card h2")?.textContent'
  await ui.wait(`${title}==="打开直播间"`)
  assert.equal(await ui.evaluate('document.querySelector(".tour-progress").textContent'), '第 1 / 3 步')
  assert.equal(await ui.evaluate('localStorage.getItem("onboarding.seen.v1")'), '1')
  assert.equal(await ui.evaluate('(()=>{const r=document.querySelector(".join-form").getBoundingClientRect();return !!document.elementFromPoint(r.x+r.width/2,r.y+r.height/2).closest(".tour")})()'), true)
  await ui.evaluate('window.dispatchEvent(new KeyboardEvent("keydown",{key:"l",code:"KeyL",ctrlKey:window.api.platform!=="darwin",metaKey:window.api.platform==="darwin",bubbles:true}));void 0')
  assert.equal(await ui.evaluate('document.activeElement===document.querySelector(".join-form input")'), false)
  await ui.click('.tour-skip'); await ui.wait('!document.querySelector(".tour")')
  await ui.click('[aria-label=打开设置]'); await ui.click('[data-settings-tab=guide]')
  await ui.wait('document.querySelector(".guide-list")')
  assert.deepEqual(await ui.evaluate('[...document.querySelector(".guide-list").querySelectorAll("dt")].map(el=>el.textContent)'),
    ['打开直播间', '直播列表', '扫码登录', '设置', '布局方案', '工具'])
  await ui.button('.guide-replay', '重新查看引导')
  for (const value of ['打开直播间', '直播列表', '设置']) {
    await ui.wait(`${title}===${JSON.stringify(value)}`)
    assert.equal(await ui.evaluate('document.querySelector(".tour-skip").textContent'), value === '设置' ? '完成' : '跳过全部')
    await ui.click('.tour')
  }
  await ui.wait('!document.querySelector(".tour")')
  await reload(); assert.equal(await ui.evaluate('!!document.querySelector(".tour")'), false)
  assert.equal(reveals(), 1, 'reload never shows or refocuses the window')

  entryFailure(true); await win.loadURL(url)
  await ui.wait('document.querySelector(".startup-error button")')
  assert.equal(await ui.evaluate('!!document.querySelector(".startup-shell")'), false)
  entryFailure(false); await ui.click('.startup-error button')
  await ui.wait('document.querySelector(".account-name") && !document.querySelector(".startup-error,.startup-shell")')
  assert.equal(reveals(), 1)

  const emulation = win.webContents.debugger
  emulation.attach()
  await emulation.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true })
  const clock = await require('../support/clock.cjs')(ui)
  try {
    await ui.evaluate(`(async () => {
      const { toast } = await import('/src/toasts.tsx')
      toast('键盘操作期间保留通知', 'info', { duration: 5000, action: { label: '撤销', run() {} } })
    })()`)
    await ui.wait('document.querySelector(".toast-action")')
    await clock.advance(2000)
    await ui.evaluate('document.querySelector(".toast-action").focus();void 0')
    await clock.advance(8000)
    assert.equal(await ui.evaluate('document.activeElement.className'), 'toast-action')
    await ui.evaluate('document.querySelector(".tools-trigger").focus({preventScroll:true});void 0')
    await ui.wait('document.querySelector(".app-tooltip:popover-open")')
    assert.equal(await ui.evaluate('document.getElementById(document.activeElement.getAttribute("aria-describedby"))?.getAttribute("role")'), 'tooltip')
    await ui.evaluate('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}));void 0')
    await ui.wait('!document.querySelector(".app-tooltip:popover-open")')
    await clock.advance(2999)
    assert.equal(await ui.evaluate('!!document.querySelector(".toast-action")'), true)
    await clock.advance(1)
    await ui.wait('!document.querySelector(".toast-action")')
  } finally { await clock.restore(); emulation.detach() }

  const bounds = win.getBounds()
  win.webContents.setZoomFactor(1.6); win.setSize(680, 300)
  await ui.click('.tools-trigger')
  await ui.wait('document.querySelector(".anchored-pop-menu[data-positioned]:popover-open")')
  await ui.settled('.anchored-pop-menu')
  assert.equal(await ui.evaluate(`(() => {
    const menu = document.querySelector('.anchored-pop-menu'), r = menu.getBoundingClientRect()
    return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth && menu.scrollHeight > menu.clientHeight
  })()`), true)
  await ui.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true,cancelable:true}));void 0`)
  assert.equal(await ui.evaluate('document.activeElement === document.querySelector(".anchored-pop-menu button:last-child")'), true)
  win.webContents.setZoomFactor(1); win.setBounds(bounds)

  // Electron reports a navigation as started before asking will-navigate, also one will-navigate refuses (app-window.ts:
  // a file dropped on the window). So app-lifecycle.ts and index.ts ask replacesPage() before ending anything; this
  // pins the order on the Electron in use (both reports, in this order, and the page unchanged).
  const shown = win.webContents.getURL(), order = []
  const started = details => { if (details.isMainFrame && !details.isSameDocument) order.push(`start ${details.url}`) }
  const refuse = (event, target) => { order.push(`will ${target}`); event.preventDefault() }
  win.webContents.on('did-start-navigation', started); win.webContents.on('will-navigate', refuse)
  try {
    await ui.evaluate('location.href="https://example.com/";void 0')
    await until(() => order.length >= 2, 'refused navigation reported')
    await new Promise(resolve => setTimeout(resolve, 300))
  } finally { win.webContents.off('did-start-navigation', started); win.webContents.off('will-navigate', refuse) }
  assert.deepEqual(order, ['start https://example.com/', 'will https://example.com/'])
  assert.equal(win.webContents.getURL(), shown)
  assert.equal(await ui.evaluate('!!document.querySelector(".account-name")'), true)
}

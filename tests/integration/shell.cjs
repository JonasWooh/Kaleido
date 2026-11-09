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
  assert.equal(await ui.evaluate('document.querySelector(".tour-progress").textContent'), '第 1 / 5 步')
  assert.equal(await ui.evaluate('localStorage.getItem("onboarding.seen.v1")'), '1')
  assert.equal(await ui.evaluate('(()=>{const r=document.querySelector(".join-form").getBoundingClientRect();return !!document.elementFromPoint(r.x+r.width/2,r.y+r.height/2).closest(".tour")})()'), true)
  await ui.evaluate('window.dispatchEvent(new KeyboardEvent("keydown",{key:"l",code:"KeyL",ctrlKey:true,bubbles:true}));void 0')
  assert.equal(await ui.evaluate('document.activeElement===document.querySelector(".join-form input")'), false)
  await ui.click('.tour-skip'); await ui.wait('!document.querySelector(".tour")')
  await ui.click('[aria-label=打开设置]'); await ui.click('[data-settings-tab=guide]')
  await ui.wait('document.querySelector(".guide-list")')
  await ui.button('.guide-replay', '重新查看引导')
  for (const value of ['打开直播间', '直播列表', '布局方案', '工具', '设置']) {
    await ui.wait(`${title}===${JSON.stringify(value)}`); await ui.click('.tour')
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
}

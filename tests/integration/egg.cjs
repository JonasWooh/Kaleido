// The follow card: pops out of the account chip once the guide is over, once per install.
const assert = require('node:assert/strict')
const { mkdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
exports.options = { egg: true }
exports.run = async ({ ui, win, reload, data }) => {
  const egg = 'document.querySelector(".follow-egg")'
  await ui.wait(egg)
  assert.equal(await ui.evaluate('localStorage.getItem("followEgg.seen.v1")'), '1')
  // Its own entrance only: the pig inside keeps swaying.
  await ui.wait(`${egg}.getAnimations().every(a=>a.playState!=="running")`); await ui.frames()

  const box = await ui.evaluate(`(()=>{const r=${egg}.getBoundingClientRect(),c=document.querySelector(".account-chip").getBoundingClientRect(),p=${egg}.querySelector("img").getBoundingClientRect();
    return {top:r.top,right:r.right,left:r.left,bottom:r.bottom,chipBottom:c.bottom,chipRight:c.right,width:innerWidth,height:innerHeight,pigLeft:p.left,pigTop:p.top}})()`)
  assert(box.top > box.chipBottom && box.top - box.chipBottom < 24, 'the card sits just under the account chip')
  assert(Math.abs(box.right - box.chipRight) < 1 && box.left >= 0 && box.bottom <= box.height, 'right-aligned with the chip and inside the window')
  // The pig reaches out of the card over its top-left corner, and stays inside the window.
  assert(box.pigLeft < box.left - 20 && box.pigTop < box.top && box.pigLeft >= 0 && box.pigTop >= 0)
  // It neither takes the focus nor covers the rest of the window.
  assert.equal(await ui.evaluate(`${egg}.contains(document.activeElement)`), false)
  assert.equal(await ui.evaluate('(()=>{const r=document.querySelector(".join-form input").getBoundingClientRect();return !!document.elementFromPoint(r.x+r.width/2,r.y+r.height/2).closest(".join-form")})()'), true)
  assert.deepEqual(await ui.evaluate(`[...${egg}.querySelectorAll("a")].map(a=>[a.href,a.target])`),
    [['https://space.bilibili.com/1150976664/', '_blank'], ['https://live.bilibili.com/1727076670', '_blank']])
  assert.equal(await ui.evaluate(`${egg}.querySelector("img").naturalWidth>0`), true)

  // Design previews, on request only: KALEIDO_EGG_SHOTS=<folder>.
  if (process.env.KALEIDO_EGG_SHOTS) {
    mkdirSync(process.env.KALEIDO_EGG_SHOTS, { recursive: true })
    const shot = async name => writeFileSync(join(process.env.KALEIDO_EGG_SHOTS, name + '.png'), (await ui.capture()).toPNG())
    for (const [theme, palette] of [['dark', 'pink'], ['light', 'pink'], ['light', 'green'], ['light', 'violet']]) {
      await ui.evaluate(`document.documentElement.dataset.theme=${JSON.stringify(theme)};document.documentElement.dataset.palette=${JSON.stringify(palette)};void 0`)
      await ui.frames(); await shot(`${theme}-${palette}`)
    }
  }

  // Pointing at it rests the countdown.
  await ui.hover('.follow-egg'); await ui.wait(`${egg}.dataset.resting==="true"`)
  await ui.button('.follow-egg', '我已关注'); await ui.wait(`!${egg}`)

  // 设置 → 记录与缓存 → 磁盘占用: sizes by kind, clearing the cache, and a folder for the records that waits for a restart.
  await ui.click('[aria-label=打开设置]'); await ui.click('[data-settings-tab=storage]')
  const disk = 'document.querySelector(".settings-disk")', facts = `[...${disk}.querySelectorAll("dd")].map(dd=>dd.firstChild.textContent)`
  await ui.wait(`${disk}?.querySelector("dl")`)
  assert.deepEqual((await ui.evaluate(facts)).slice(0, 3), ['341 MB', '174 MB', '0.6 MB'])
  assert.equal(await ui.evaluate(`${disk}.querySelector(".about-path").textContent.endsWith("（默认）")`), true)
  await ui.button('.settings-disk', '清理缓存'); await ui.wait(`(${facts})[0]==="0.0 MB"`)
  assert.equal(data.cacheClears, 1)
  // Compacting reports what it gave back; the keep-for choice sits with the other record settings and is saved with them.
  await ui.button('.settings-disk', '压缩记录文件'); await ui.wait(`(${facts})[1]==="114 MB"`)
  await ui.wait('[...document.querySelectorAll(".toast")].some(t=>t.textContent.includes("已压缩，腾出 60 MB"))')
  const keep = 'document.querySelector("select[aria-label=弹幕记录保留时间]")'
  assert.deepEqual(await ui.evaluate(`[${keep}.value,[...${keep}.options].map(o=>o.textContent).join()]`), ['0', '全部保留,最近 30 天,最近 90 天,最近 180 天,最近 365 天'])
  assert.equal(await ui.evaluate(`${keep}.closest("section").textContent.includes("默认全部保留")`), true)
  await ui.evaluate(`(()=>{const s=${keep};Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(s,"90");s.dispatchEvent(new Event("change",{bubbles:true}))})()`)
  await ui.wait(`${keep}.closest("section").textContent.includes("早于 90 天的记录会在后台分批删除")`)
  // A cancelled folder dialog changes nothing.
  await ui.button('.settings-disk', '更改记录位置…'); await ui.frames()
  assert.equal(await ui.evaluate(`Boolean(${disk}.querySelector(".about-pending"))`), false)
  data.pickedRecords = 'D:\\Kaleido 记录'
  await ui.button('.settings-disk', '更改记录位置…')
  await ui.wait(`${disk}.querySelector(".about-pending")?.textContent.includes("D:\\\\Kaleido 记录")`)
  assert.equal(await ui.evaluate(`[...${disk}.querySelectorAll(".about-pending button")].map(b=>b.textContent).join()`), '立即重启')
  await ui.button('.settings-disk', '恢复默认位置'); await ui.wait(`!${disk}.querySelector(".about-pending")`)
  if (process.env.KALEIDO_UI_SHOTS) { data.pickedRecords = 'D:\\Kaleido 记录'; await ui.button('.settings-disk', '更改记录位置…'); await ui.wait(`${disk}.querySelector(".about-pending")`); await require('../support/shots.cjs')(ui, 'storage') }

  // 设置 → 关于 → 版本更新: the daily check is off until switched on, and opening the page then asks for nothing at all;
  // the button asks GitHub now, says what it found or why it failed, and the switch is saved at once.
  await ui.click('[data-settings-tab=about]')
  const about = 'document.querySelector(".about-update")'
  const auto = `${about}.querySelector("input[aria-label=自动检查新版本]")`
  await ui.wait(`${about}?.querySelector("[role=status]")?.textContent.includes("还没有检查过") && ${auto}.disabled===false`)
  assert.equal(await ui.evaluate(`${auto}.checked`), false, 'the daily check is off by default')
  assert.deepEqual(data.updateChecks ?? [], [], 'nothing is asked while it is off')
  data.updateFailure = '检查更新失败：GitHub 返回 503'
  await ui.button('.about-update', '检查更新'); await ui.wait(`${about}.querySelector("[role=alert]")?.textContent.includes("GitHub 返回 503")`)
  data.updateFailure = undefined
  data.update = { current: '1.0.0', latest: '1.2.0', url: 'https://github.com/JonasWooh/Kaleido/releases/tag/v1.2.0', checkedAt: Date.now() }
  await ui.button('.about-update', '检查更新'); await ui.wait(`${about}.querySelector("[role=status]").textContent.includes("有新版本 1.2.0（当前 1.0.0）")`)
  assert.deepEqual(data.updateChecks.at(-1), ['https://github.com/JonasWooh/Kaleido', true])
  assert.equal(await ui.evaluate(`!${about}.querySelector("[role=alert]")`), true)
  assert.deepEqual(await ui.evaluate(`(()=>{const a=${about}.querySelector("a");return [a.href,a.target]})()`), ['https://github.com/JonasWooh/Kaleido/releases/tag/v1.2.0', '_blank'])
  await ui.evaluate(`${auto}.click()`); await ui.wait("window.api.settings.get().then(s=>s.checkUpdates===true)")
  if (process.env.KALEIDO_UI_SHOTS) await require('../support/shots.cjs')(ui, 'about')

  // Never again by itself.
  await reload(); await delay(1500)
  assert.equal(await ui.evaluate(`!${egg}`), true)
}

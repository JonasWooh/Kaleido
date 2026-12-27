// The follow card: pops out of the account chip once the guide is over, once per install.
const assert = require('node:assert/strict')
const { mkdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { until } = require('../support/ui.cjs')
exports.options = { egg: true }
exports.run = async ({ ui, win, reload, data, send }) => {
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
  // While it runs the button says so.
  let compacted; data.compactHold = new Promise(resolve => { compacted = resolve })
  await ui.button('.settings-disk', '压缩记录文件')
  await ui.wait(`[...${disk}.querySelectorAll("button")].some(b=>b.disabled&&b.textContent==="压缩中…"&&b.querySelector(".spin"))`)
  compacted(); data.compactHold = undefined
  await ui.wait(`(${facts})[1]==="114 MB"`)
  assert.equal(await ui.evaluate(`[...${disk}.querySelectorAll("button")].some(b=>b.textContent==="压缩记录文件")`), true)
  await ui.wait('[...document.querySelectorAll(".toast")].some(t=>t.textContent.includes("已压缩，腾出 60 MB"))')
  const keep = 'document.querySelector("select[aria-label=弹幕记录保留时间]")'
  assert.deepEqual(await ui.evaluate(`[${keep}.value,[...${keep}.options].map(o=>o.textContent).join()]`), ['0', '全部保留,最近 30 天,最近 90 天,最近 180 天,最近 365 天'])
  assert.equal(await ui.evaluate(`${keep}.closest("section").textContent.includes("默认全部保留")`), true)
  await ui.evaluate(`(()=>{const s=${keep};Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set.call(s,"90");s.dispatchEvent(new Event("change",{bubbles:true}))})()`)
  await ui.wait(`${keep}.closest("section").textContent.includes("永久删除 90 天前的记录")`)
  // A cancelled folder dialog changes nothing.
  await ui.button('.settings-disk', '更改记录位置…'); await ui.frames()
  assert.equal(await ui.evaluate(`Boolean(${disk}.querySelector(".about-pending"))`), false)
  data.pickedRecords = 'D:\\Kaleido 记录'
  await ui.button('.settings-disk', '更改记录位置…')
  await ui.wait(`${disk}.querySelector(".about-pending")?.textContent.includes("D:\\\\Kaleido 记录")`)
  assert.equal(await ui.evaluate(`[...${disk}.querySelectorAll(".about-pending button")].map(b=>b.textContent).join()`), '立即重启')
  await ui.button('.settings-disk', '恢复默认位置'); await ui.wait(`!${disk}.querySelector(".about-pending")`)
  if (process.env.KALEIDO_UI_SHOTS) { data.pickedRecords = 'D:\\Kaleido 记录'; await ui.button('.settings-disk', '更改记录位置…'); await ui.wait(`${disk}.querySelector(".about-pending")`); await require('../support/shots.cjs')(ui, 'storage') }

  // About reads only local state. A failed background attempt leaves no error, unlike an explicit check.
  data.update = { current: '1.0.0', checkedAt: 0, attemptedAt: Date.now() }
  await ui.click('[data-settings-tab=about]')
  const about = 'document.querySelector(".about-update")'
  const auto = `${about}.querySelector("input[aria-label=自动检查新版本]")`
  await ui.wait(`${about}?.querySelector("[role=status]")?.textContent.includes("暂未确认最新版本") && ${auto}.disabled===false`)
  assert.equal(await ui.evaluate(`${auto}.checked`), true, 'scheduled checks are on by default')
  // (The development page mounts twice, so the read may be there twice.)
  await until(() => data.updateChecks?.length > 0, 'read the cached update result')
  await ui.frames()
  assert(data.updateChecks.some(([, mode]) => mode === 'cached') && data.updateChecks.every(([repository, mode]) =>
    repository === 'https://github.com/JonasWooh/Kaleido' && (mode === 'cached' || mode === null)), 'About never forces a check')
  assert.equal(await ui.evaluate(`/失败|网络/.test(${about}.textContent) || !!${about}.querySelector('[role=alert]')`), false)
  await ui.evaluate(`${auto}.click()`); await ui.wait(`!${auto}.disabled && !${auto}.checked`)
  assert.equal(await ui.evaluate('window.api.settings.get().then(s=>s.checkUpdates)'), false)
  const source = `${about}.querySelector("select[aria-label=更新源]")`
  const beforeSources = data.updateChecks.length
  // The mirror holds the Windows releases only: a Mac asks GitHub and is given nothing to choose (SettingsAbout.tsx).
  if (process.platform === 'darwin') assert.equal(await ui.evaluate(`${source} === null && !/CNB/.test(${about}.textContent)`), true, 'no source to choose on a Mac')
  else {
    assert.equal(await ui.evaluate(`${source}.value`), 'auto')
    for (const mode of ['cnb', 'github', 'auto']) {
      await ui.evaluate(`(()=>{const select=${source}; select.value='${mode}'; select.dispatchEvent(new Event("change",{bubbles:true}))})()`)
      await ui.wait(`!${source}.disabled && ${source}.value==='${mode}' && !${auto}.checked`)
      assert.equal(await ui.evaluate('window.api.settings.get().then(s=>s.updateSource)'), mode)
    }
  }
  assert(data.updateChecks.slice(beforeSources).every(([, mode]) => mode === 'cached'), 'changing source does not check or download')
  data.updateFailure = '检查更新失败：GitHub 返回 503'
  await ui.button('.about-update', '检查更新'); await ui.wait(`${about}.querySelector("[role=alert]")?.textContent.includes("GitHub 返回 503")`)
  data.updateFailure = undefined
  data.update = { current: '1.0.0', latest: '1.2.0', url: 'https://github.com/JonasWooh/Kaleido/releases/tag/v1.2.0', checkedAt: Date.now() }
  await ui.button('.about-update', '检查更新'); await ui.wait(`${about}.querySelector("[role=status]").textContent.includes("有新版本 1.2.0（当前 1.0.0）")`)
  assert.deepEqual(data.updateChecks.at(-1), ['https://github.com/JonasWooh/Kaleido', true])
  assert.equal(await ui.evaluate(`!${about}.querySelector("[role=alert]")`), true)
  assert.deepEqual(await ui.evaluate(`(()=>{const a=${about}.querySelector("a");return [a.href,a.target]})()`), ['https://github.com/JonasWooh/Kaleido/releases/tag/v1.2.0', '_blank'])
  assert.equal(await ui.evaluate(`${about}.querySelector("[role=status]").textContent.includes("需前往发布页重新安装") && ![...${about}.querySelectorAll("button")].some(b=>b.textContent.includes("下载并更新"))`), true, 'a release that is not a code bundle for this installation is only a link')

  // A release that only changed the app's own code: offered here with its size, downloaded only on the click, with
  // progress and a way out; then it waits for a restart.
  const status = `${about}.querySelector("[role=status]").textContent`, buttons = `[...${about}.querySelectorAll(".about-actions button")].map(b=>b.textContent).join()`
  data.update = { current: '1.0.0', latest: '1.2.1', url: 'https://github.com/JonasWooh/Kaleido/releases/tag/v1.2.1', checkedAt: Date.now(), code: { size: 2411724, tag: 'v1.2.1' } }
  await ui.button('.about-update', '检查更新'); await ui.wait(`${status}.includes("有新版本 1.2.1（当前 1.0.0），可直接更新，约 2.3 MB。")`)
  assert.equal(await ui.evaluate(buttons), '下载并更新,检查更新')
  assert.equal(await ui.evaluate('!!document.querySelector(".update-notice, .update-mark")'), false, 'manual checks with reminders off stay in About')
  assert.equal(data.updateDownloads, undefined, 'nothing is downloaded by a check')
  let releaseDownload; data.downloadGate = new Promise(resolve => { releaseDownload = resolve })
  await ui.button('.about-update', '下载并更新'); await ui.wait(`${status}.includes("正在下载 1.2.1：0.0 MB / 2.3 MB")`)
  if (process.platform !== 'darwin') assert.equal(await ui.evaluate(`${source}.disabled`), true)
  assert.deepEqual(data.updateDownloads, [['https://github.com/JonasWooh/Kaleido', 'v1.2.1']])
  send('app:update-progress', { received: 1258292, total: 2411724 })
  await ui.wait(`${status}.includes("正在下载 1.2.1：1.2 MB / 2.3 MB") && ${about}.querySelector("progress").value===1258292`)
  assert.equal(await ui.evaluate(`${buttons}+'|'+${about}.querySelector(".about-actions button:nth-of-type(2)").disabled`), '取消下载,检查更新|true', 'no second check while it downloads')
  if (process.env.KALEIDO_UI_SHOTS) await require('../support/shots.cjs')(ui, 'about-downloading')
  await ui.button('.about-update', '取消下载'); await until(() => data.updateCancels === 1, 'the page asks the main process to cancel')
  // The main process ends a cancelled download with this refusal; it is not shown as a failure.
  data.downloadFailure = '已取消下载'; releaseDownload()
  await ui.wait(`${status}.includes("可直接更新") && !${about}.querySelector("[role=alert]") && !${about}.querySelector("progress")`)
  // A refused download says why and leaves the offer in place.
  data.downloadGate = undefined; data.downloadFailure = '更新包校验失败，已清理，请重试。'
  await ui.button('.about-update', '下载并更新'); await ui.wait(`${about}.querySelector("[role=alert]")?.textContent.includes("更新包校验失败") && ${buttons}==='下载并更新,检查更新'`)
  data.downloadFailure = undefined
  await ui.button('.about-update', '下载并更新'); await ui.wait(`${status}.includes("1.2.1 已下载，重启后生效（当前 1.0.0）。") && !${about}.querySelector("[role=alert]")`)
  assert.equal(await ui.evaluate(buttons), '立即重启,检查更新')
  if (process.env.KALEIDO_UI_SHOTS) await require('../support/shots.cjs')(ui, 'about-staged')
  await ui.button('.about-update', '立即重启'); await until(() => data.relaunches === 1, 'restart is asked of the main process')
  // Leaving 关于 does not lose a download: back on it, it is still going; ended while away, a notice says how.
  const offered = data.update, toastSays = text => `[...document.querySelectorAll(".toast")].some(t=>t.textContent.includes(${JSON.stringify(text)}))`
  data.update = { current: '1.0.0', latest: '1.2.2', url: 'https://github.com/JonasWooh/Kaleido/releases/tag/v1.2.2', checkedAt: Date.now(), code: { size: 2411724, tag: 'v1.2.2' } }
  await ui.button('.about-update', '检查更新'); await ui.wait(`${status}.includes("有新版本 1.2.2")`)
  let finishDownload; data.downloadGate = new Promise(resolve => { finishDownload = resolve })
  await ui.button('.about-update', '下载并更新'); await ui.wait(`${status}.includes("正在下载 1.2.2")`)
  await ui.click('[data-settings-tab=storage]'); await ui.wait(`!${about}`)
  send('app:update-progress', { received: 2000000, total: 2411724 })
  await ui.click('[data-settings-tab=about]')
  await ui.wait(`${about} && ${status}.includes("正在下载 1.2.2：1.9 MB / 2.3 MB") && ${buttons}==='取消下载,检查更新'`)
  await ui.click('[data-settings-tab=storage]'); await ui.wait(`!${about}`)
  finishDownload(); await ui.wait(`${toastSays('1.2.2 已下载，重启后生效')} && ${toastSays('立即重启')}`)
  await ui.wait('document.querySelector(".update-notice")?.textContent.includes("1.2.2 已下载")')
  await ui.click('[data-settings-tab=about]'); await ui.wait(`${about} && ${buttons}==='立即重启,检查更新'`)
  data.update = { ...data.update, latest: '1.2.3', code: { size: 2411724, tag: 'v1.2.3' }, checkedAt: Date.now() }
  await ui.button('.about-update', '检查更新'); await ui.wait(`${status}.includes("有新版本 1.2.3")`)
  data.downloadGate = new Promise(resolve => { finishDownload = resolve })
  await ui.button('.about-update', '下载并更新'); await ui.wait(`${status}.includes("正在下载 1.2.3")`)
  await ui.click('[data-settings-tab=storage]'); await ui.wait(`!${about}`)
  data.downloadFailure = '下载更新失败：长时间没有收到数据'; finishDownload()
  await ui.wait(toastSays('长时间没有收到数据'))
  await ui.click('[data-settings-tab=about]'); await ui.wait(`${about}?.querySelector("[role=alert]")?.textContent.includes("长时间没有收到数据")`)
  data.downloadGate = undefined; data.downloadFailure = undefined; data.update = offered
  // An update that could not start: said here, with the version the app went back to, and it can be tried again.
  data.update = { ...data.update, failed: '1.2.1', checkedAt: Date.now() }
  await ui.button('.about-update', '检查更新'); await ui.wait(`${about}.querySelector(".about-pending")?.textContent.includes("1.2.1 启动失败，已回退到 1.0.0")`)
  assert.equal(await ui.evaluate(buttons), '下载并更新,检查更新')
  if (process.env.KALEIDO_UI_SHOTS) await require('../support/shots.cjs')(ui, 'about-failed')
  await ui.evaluate(`${auto}.click()`); await ui.wait(`!${auto}.disabled && ${auto}.checked`)
  assert.equal(await ui.evaluate('window.api.settings.get().then(s=>s.checkUpdates)'), true)
  if (process.env.KALEIDO_UI_SHOTS) await require('../support/shots.cjs')(ui, 'about')

  // A previously missed six-second notice must not hide a still-outstanding update.
  const notice = 'document.querySelector(".update-notice")'
  const mark = 'document.querySelector(".settings-trigger .update-mark")'
  const offer = version => ({ current: '1.3.9', latest: version, url: 'https://github.com/JonasWooh/Kaleido/releases/tag/v' + version,
    code: { tag: 'v' + version, size: 2411724 }, checkedAt: Date.now() })
  data.update = { ...offer('1.3.12'), attemptedAt: Date.now() }
  const downloads = data.updateDownloads.length
  await ui.evaluate('localStorage.setItem("update.seen.v1","1.3.12")')
  await reload(); await delay(1500)
  assert.equal(await ui.evaluate(`!${egg}`), true)
  await ui.wait(`${mark} && ${notice}?.textContent.includes("当前版本 1.3.9") && ${notice}.textContent.includes("1.3.12 可更新")`)
  if (process.env.KALEIDO_UI_SHOTS) await require('../support/shots.cjs')(ui, 'update-notice')
  send('window:fullscreen-changed', true)
  await ui.wait(`!${notice} && ${mark}`)
  send('window:fullscreen-changed', false)
  await ui.wait(notice)
  await ui.button('.update-notice', '查看更新')
  await ui.wait(`${about} && ${status}.includes("1.3.12") && document.querySelector("[data-settings-tab=about] .update-mark")`)
  await ui.button('.settings-modal', '取消'); await ui.wait('!document.querySelector(".settings-modal")')
  await ui.button('.update-notice', '明天提醒')
  await ui.wait(`!${notice} && ${mark}`)
  await reload(); await ui.wait(mark)
  assert(await ui.evaluate(`!${notice}`), 'the same offer remains snoozed across a restart')
  data.update = offer('1.3.13')
  await until(() => data.updateAlerts?.includes('1.3.13'), 'a newer release reaches the background window')
  await ui.wait(`${notice}?.textContent.includes("1.3.13 可更新")`)
  send('app:update-open')
  await ui.wait(`${about} && ${status}.includes("1.3.13")`)
  assert.equal(data.updateDownloads.length, downloads, 'viewing a reminder never downloads or installs')
  data.update = { current: '1.3.13', checkedAt: Date.now() }
  await reload(); await ui.wait('document.querySelector(".settings-trigger:not(:disabled)")')
  await ui.frames()
  assert.equal(await ui.evaluate(`!!(${notice} || ${mark})`), false, 'no reminder after updating')
}

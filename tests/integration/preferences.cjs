// Native picker selection is simulated; React, preload, file IO and settings persistence are real.
const { readFile, writeFile } = require('node:fs/promises')
const { join } = require('node:path')
const assert = require('node:assert/strict')
exports.run = async ({ ui, win, dir, preferenceExportPath, preferenceBackupPath, settingsStore, data, join: joinRoom }) => {
  await joinRoom()
  await ui.click('[aria-label=打开设置]'); await ui.click('[data-settings-tab=appearance]'); await ui.click('[aria-label=深色]')
  await ui.button('.settings-modal', '取消'); await ui.wait('!document.querySelector(".settings-modal")')
  const chooseFile = path => { data.importPath = path }
  const holdBackup = () => { let release; data.backupGate = new Promise(resolve => { release = resolve }); return () => { release(); data.backupGate = undefined } }
  const incomingPath = join(dir, 'incoming-settings.json')
  const open = async () => { await ui.click('[aria-label=打开设置]'); await ui.wait('document.querySelector(".settings-modal")'); await ui.click('[data-settings-tab=transfer]'); await ui.wait('document.querySelector(".settings-transfer")') }
  const pick = () => ui.button('.settings-transfer', '选择设置文件…')
  await ui.evaluate(`localStorage.setItem('SESSDATA','private-ui-credential');localStorage.setItem('autoSendDraft.v1:unrelated','private-ui-draft');void 0`)
  await open()
  const columns = await ui.evaluate('document.querySelectorAll(".room-column").length')
  await ui.button('.settings-transfer', '导出到文件…')
  await ui.wait('!document.querySelector("[data-settings-tab=transfer]").disabled')
  const exported = JSON.parse(await readFile(preferenceExportPath, 'utf8'))
  assert.equal(exported.format, 'kaleido-preferences')
  assert.equal(exported.version, 1)
  assert.equal(Object.keys(exported.groups).length, 6)
  assert.equal(exported.groups.filters.blockLotteryDanmaku, true)
  assert.ok(!JSON.stringify(exported).includes('private-ui-'))

  chooseFile(null)
  await pick(); await ui.wait('!document.querySelector("[data-settings-tab=transfer]").disabled')
  assert.equal(await ui.evaluate('!!document.querySelector(".transfer-preview")'), false, 'cancelled picker changes no preferences')
  await writeFile(incomingPath, JSON.stringify({ ...exported, version: 99 }))
  chooseFile(incomingPath)
  await pick(); await ui.wait('document.querySelector(".settings-transfer .error")?.textContent.includes("版本")')
  assert.equal(await ui.evaluate('!!document.querySelector(".transfer-preview")'), false)

  const file = { ...exported, groups: { display: { theme: 'light', preferences: { chatFontSize: 16, chatCompact: true } },
    filters: { ...exported.groups.filters, blockLotteryDanmaku: false },
    favorites: [{ roomId: 987654, name: '搬运收藏' }], layouts: [{ id: 'import-layout', name: '搬运布局', rooms: [{ roomId: 987654, label: '搬运收藏' }], widths: { '987654': 400 }, players: [987654], updatedAt: Date.now() }] } }
  await writeFile(incomingPath, JSON.stringify(file))
  await pick(); await ui.wait('document.querySelector(".transfer-preview") && !document.querySelector("[data-settings-tab=transfer]").disabled')
  assert.equal(await ui.evaluate('document.querySelectorAll(".transfer-preview input[type=checkbox]:checked").length'), 4)
  const beforeTheme = await ui.evaluate('localStorage.getItem("themePreference")')
  assert.notEqual(beforeTheme, 'light', 'preview has not applied the imported theme')
  await ui.evaluate(`(()=>{const labels=[...document.querySelectorAll('.transfer-mode label')];labels.find(v=>v.textContent.includes('替换')).querySelector('input').click()})()`)
  // An existing rule may merge after an import; layout import must refresh the mounted menu, not switch rooms.
  const finishBackup = holdBackup()
  await ui.button('.transfer-preview', '导入并关闭设置')
  await ui.wait('document.querySelector(".settings-layout").getAttribute("aria-busy")==="true"')
  await ui.evaluate('window.dispatchEvent(new KeyboardEvent("keydown",{key:",",code:"Comma",ctrlKey:window.api.platform!=="darwin",metaKey:window.api.platform==="darwin",bubbles:true}));void 0')
  assert.equal(await ui.evaluate('document.querySelector(".settings-layout").getAttribute("aria-busy")'), 'true', 'shortcut cannot reopen the dialog during an import')
  assert.equal(await ui.evaluate('document.querySelector("[data-settings-tab=appearance]").disabled'), true)
  finishBackup()
  await ui.wait('!document.querySelector(".settings-modal") && document.documentElement.dataset.theme==="light"')
  assert.equal(await ui.evaluate('JSON.parse(localStorage.getItem("displayPreferences.v2")).chatFontSize'), 16)
  assert.equal(await ui.evaluate('document.querySelectorAll(".room-column").length'), columns)
  assert.equal(await ui.evaluate('localStorage.getItem("SESSDATA")'), 'private-ui-credential')
  assert.equal(await ui.evaluate('localStorage.getItem("autoSendDraft.v1:unrelated")'), 'private-ui-draft')
  assert.equal(await ui.evaluate('localStorage.getItem("settingsTransfer.pending.v1")'), null)
  const backup = JSON.parse(await readFile(preferenceBackupPath, 'utf8'))
  assert.equal(backup.groups.display.theme, beforeTheme)
  assert.equal(backup.groups.filters.blockLotteryDanmaku, true)
  assert.equal(settingsStore.get().blockLotteryDanmaku, false)
  assert.ok(!JSON.stringify(backup).includes('private-ui-'))
  // The always-mounted layout hook must see the committed import rather than overwrite it with its old state.
  await ui.frames()
  assert.equal(await ui.evaluate('JSON.parse(localStorage.getItem("layouts.v1")).some(v=>v.id==="import-layout")'), true)
  await ui.click('.follow-trigger'); await ui.wait('document.querySelector(".following-card")?.textContent.includes("搬运收藏")')
  await ui.click('.community-heading .icon-btn'); await ui.wait('!document.querySelector(".community-backdrop:not([hidden])")')

  // Restore a prior backup through the same preview flow. Only the checked groups should change.
  await open(); await ui.button('.settings-transfer', '读取导入前备份')
  await ui.wait('document.querySelector(".transfer-preview") && !document.querySelector("[data-settings-tab=transfer]").disabled')
  await ui.evaluate(`document.querySelectorAll('.transfer-preview input[type=checkbox]').forEach(el=>{if(el.getAttribute('aria-label')!=='导入外观与弹幕显示'&&el.checked)el.click()})`)
  await ui.button('.transfer-preview', '导入并关闭设置')
  await ui.wait('!document.querySelector(".settings-modal") && document.documentElement.dataset.theme==="dark"')
  assert.equal(await ui.evaluate('JSON.parse(localStorage.getItem("favoriteRooms.v1"))[0].roomId'), 987654)
  assert.equal(await ui.evaluate('document.querySelectorAll(".room-column").length'), columns)

  // A capped backup must not be described as complete before replacing room playback preferences.
  await ui.evaluate(`for(let i=0;i<1005;i++)localStorage.setItem('player.volume.v1.'+(9000000+i),'0.5');void 0`)
  await writeFile(incomingPath, JSON.stringify({ ...exported, groups: { player: { ...exported.groups.player, rooms: [] } } }))
  chooseFile(incomingPath)
  await open(); await pick()
  await ui.wait('document.querySelector(".transfer-omitted-rooms")?.textContent.includes("替换移除") && !document.querySelector("[data-settings-tab=transfer]").disabled')
  assert.ok(await ui.evaluate('document.querySelector(".transfer-omitted-rooms").textContent.includes("不在备份中")'))
  await ui.button('.settings-modal .modal-actions', '关闭'); await ui.wait('!document.querySelector(".settings-modal")')
  await ui.evaluate(`for(let i=0;i<1005;i++)localStorage.removeItem('player.volume.v1.'+(9000000+i));void 0`)

  // Open settings over the wall with Ctrl+Comma on Windows or Command+Comma on Mac. Never apply a single-picture mode behind it.
  const beforePlayer = settingsStore.get().playbackMode
  await writeFile(incomingPath, JSON.stringify({ ...exported, groups: {
    player: { ...exported.groups.player, playbackMode: 'single' }, filters: exported.groups.filters,
  } }))
  await ui.click('.wall-trigger'); await ui.wait('document.querySelector(".monitor-wall")')
  await ui.evaluate('window.dispatchEvent(new KeyboardEvent("keydown",{key:",",code:"Comma",ctrlKey:window.api.platform!=="darwin",metaKey:window.api.platform==="darwin",bubbles:true}));void 0')
  await ui.click('[data-settings-tab=transfer]'); await pick()
  await ui.wait('document.querySelector(".transfer-preview") && !document.querySelector("[data-settings-tab=transfer]").disabled')
  assert.equal(await ui.evaluate('document.querySelector(".transfer-preview button.primary").disabled'), true)
  assert.match(await ui.evaluate('document.querySelector(".transfer-preview [role=alert]").textContent'), /监控室.*播放偏好/)
  await ui.click('[aria-label=导入播放偏好]')
  await ui.button('.transfer-preview', '导入并关闭设置')
  await ui.wait('!document.querySelector(".settings-modal") && document.querySelector(".app.is-wall")')
  assert.equal(settingsStore.get().playbackMode, beforePlayer)
  assert.equal(settingsStore.get().blockLotteryDanmaku, true, 'other groups still apply')
  await ui.click('.wall-exit'); await ui.wait('!document.querySelector(".monitor-wall")')

  // Interrupt a persisted import and reload: recovery runs before normal hooks can write old state back.
  const oldInterval = settingsStore.get().saveIntervalSeconds
  const journal = { version: 1, before: { themePreference: 'dark' }, settings: { saveIntervalSeconds: oldInterval, blockLotteryDanmaku: false } }
  await settingsStore.update({ saveIntervalSeconds: 100, blockLotteryDanmaku: true })
  await ui.evaluate(`localStorage.setItem('settingsTransfer.pending.v1',${JSON.stringify(JSON.stringify(journal))});localStorage.setItem('themePreference','light');void 0`)
  await win.webContents.reload()
  await ui.wait('document.querySelector(".account-name") && document.documentElement.dataset.theme==="dark" && !localStorage.getItem("settingsTransfer.pending.v1")')
  assert.equal(settingsStore.get().saveIntervalSeconds, oldInterval)
  assert.equal(settingsStore.get().blockLotteryDanmaku, false)
  assert.equal(await ui.evaluate('localStorage.getItem("SESSDATA")'), 'private-ui-credential')

  // A damaged recovery record must not lock the user out: the app stays unmounted until they choose to continue.
  await ui.evaluate(`localStorage.setItem('settingsTransfer.pending.v1','not json');void 0`)
  await win.webContents.reload()
  await ui.wait('document.querySelector(".startup-error")?.textContent.includes("损坏")')
  assert.equal(await ui.evaluate('document.querySelectorAll(".startup-error button").length'), 1, 'retrying cannot fix a damaged record')
  assert.equal(await ui.evaluate('!!document.querySelector(".account-name")'), false)
  await ui.click('.startup-error button')
  await ui.wait('document.querySelector(".account-name") && !localStorage.getItem("settingsTransfer.pending.v1")')
  assert.equal(await ui.evaluate('!!document.querySelector(".startup-error")'), false)

  // Dev hot updates can pair today's renderer with a main process that has no lottery setting.
  data.legacySettings = true
  await win.webContents.reload()
  await ui.wait('document.querySelector(".account-name")')
  await ui.click('[aria-label=打开设置]'); await ui.click('[data-settings-tab=filters]')
  await ui.wait('document.querySelector("[aria-describedby=lottery-filter-hint]")?.disabled')
  assert.match(await ui.evaluate('document.querySelector("#lottery-filter-hint").textContent'), /重启客户端/)
  await ui.fill('[aria-label=屏蔽关键词]', '旧主进程仍可保存', 'HTMLTextAreaElement')
  await ui.button('.settings-modal', '保存'); await ui.wait('!document.querySelector(".settings-modal")')
  assert.deepEqual(await ui.evaluate('JSON.parse(localStorage.getItem("displayPreferences.v2")).blockedKeywords'), ['旧主进程仍可保存'])
}

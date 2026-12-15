// Isolated login and read-only Bilibili dynamics API probe. Every request is a GET; nothing is posted.
// Redacted samples go to test-results/dynamics-probe/samples (ignored by Git). The committed fixtures in
// tests/fixtures/dynamics are never overwritten: copy a sample there by hand after reviewing it.
const { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } = require('node:fs')
const { join, resolve, sep } = require('node:path')
const root = resolve(__dirname, '../..')
const outputDir = resolve(root, 'test-results/dynamics-probe')
const profile = resolve(outputDir, 'profile')
const reportPath = join(outputDir, 'report.json')
const samplesDir = join(outputDir, 'samples')

function ensureInside(parent, target) {
  if (target !== parent && !target.startsWith(parent + sep)) throw new Error(`Path escaped its intended test directory: ${target}`)
}

function redactText(value) {
  return [...value].map(char => /\s/u.test(char) ? char : '字').join('')
}

function redactedUrl(value) {
  try {
    const url = new URL(value)
    const directory = url.pathname.slice(0, url.pathname.lastIndexOf('/') + 1)
    return `${url.origin}${directory}`
  } catch { return redactText(value) }
}

function sanitize(value, key = '') {
  if (Array.isArray(value)) return value.map(item => sanitize(item, key))
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'number' && /(^|_)(uid|mid|id|rid|oid|dynamic_id)$/i.test(key)) return 123456
    if (typeof value !== 'string') return value
    if (/^(type|dynamic_type|business|biz|format|category)$/i.test(key)) return value
    if (/^(duration|duration_text|width|height|pub_ts|pubtime|is_top|face_nft)$/i.test(key)) return value
    if (/^(bvid)$/i.test(key)) return 'BV1xx4xxxxxx'
    if (/(url|src|face|cover|picture|image)/i.test(key)) return redactedUrl(value)
    if (/^(content|origin|orig_content)$/i.test(key) && /^\s*[\[{]/.test(value)) {
      try { return JSON.stringify(sanitize(JSON.parse(value), key)) } catch { /* fall through to text redaction */ }
    }
    if (/(name|uname|title|text|desc|summary|content|nickname|message|label|word)/i.test(key)) return redactText(value)
    if (/(^|_)(uid|mid|id|rid|oid|dynamic_id|id_str)$/i.test(key)) return '123456'
    if (/^[0-9]{5,}$/.test(value)) return '123456'
    return redactText(value)
  }

  return Object.fromEntries(Object.entries(value).map(([childKey, child]) => [childKey, sanitize(child, childKey)]))
}

function authorMid(item) {
  return item?.modules?.module_author?.mid ?? item?.modules?.module_author?.uid ??
    item?.author?.mid ?? item?.author?.uid ?? item?.modules?.module_author?.mid_str
}

function dynamicItems(data) {
  if (Array.isArray(data?.items)) return data.items
  if (Array.isArray(data?.list)) return data.list
  return []
}

function typeName(item) {
  const value = item?.type ?? item?.modules?.module_dynamic?.type ?? 'unknown'
  return String(value)
}

function typeFile(type) {
  const value = type.replace(/^DYNAMIC_TYPE_/i, '').toLowerCase().replace(/[^a-z0-9_-]/g, '_')
  return value || 'unknown'
}

const bump = (counts, key) => { counts[key] = (counts[key] ?? 0) + 1 }
const shapeOf = value => value === null || value === undefined ? 'null' : Array.isArray(value) ? 'array' : typeof value

/** Structure only: which major payload each type uses, the shape of desc, originals and follow flags. No content. */
function structure(items, hostMid) {
  const majors = {}, desc = {}, origTypes = {}, origMajors = {}, following = {}, own = {}, pinned = { tag: 0, isTop: 0 }
  for (const item of items) {
    const type = typeName(item), dynamic = item?.modules?.module_dynamic
    majors[type] ??= {}
    bump(majors[type], dynamic?.major?.type ?? shapeOf(dynamic?.major))
    bump(desc, `${type}:${shapeOf(dynamic?.desc)}`)
    const author = item?.modules?.module_author
    bump(following, shapeOf(author?.following) === 'boolean' ? String(author.following) : shapeOf(author?.following))
    if (hostMid && String(authorMid(item)) === String(hostMid)) bump(own, String(author?.following))
    if (item?.modules?.module_tag?.text === '置顶') pinned.tag++
    if (author?.is_top === true) pinned.isTop++
    if (item?.orig) {
      bump(origTypes, typeName(item.orig))
      bump(origMajors, item.orig?.modules?.module_dynamic?.major?.type ?? shapeOf(item.orig?.modules?.module_dynamic?.major))
    }
  }
  return { majors, desc, origTypes, origMajors, authorFollowing: following, ...(hostMid ? { hostAuthorFollowing: own } : {}), pinned }
}

if (!process.versions.electron) {
  ensureInside(join(root, 'test-results'), outputDir)
  ensureInside(outputDir, profile)
  ensureInside(outputDir, samplesDir)
  mkdirSync(outputDir, { recursive: true })
  if (existsSync(profile)) rmSync(profile, { recursive: true, force: true })
  mkdirSync(profile, { recursive: true })
  // Keep the previous run's report next to the new one instead of overwriting it.
  if (existsSync(reportPath)) {
    let stamp = 'previous'
    try { stamp = String(JSON.parse(readFileSync(reportPath, 'utf8')).startedAt || stamp).replace(/[^0-9A-Za-z]/g, '-') } catch { /* unreadable: keep the plain name */ }
    renameSync(reportPath, join(outputDir, `report-${stamp}.json`))
  }
  rmSync(samplesDir, { recursive: true, force: true })
  void (async () => {
    const bundleDir = join(outputDir, 'build')
    const build = await Bun.build({
      entrypoints: [join(__dirname, 'dynamics-probe-runtime.ts')],
      root,
      target: 'node',
      format: 'cjs',
      external: ['electron'],
      outdir: bundleDir,
      tsconfig: join(root, 'tsconfig.node.json'),
    })
    if (!build.success) throw new Error(build.logs.map(log => log.message).join('\n'))
    console.log(`Built ${build.outputs.length} B0 runtime bundle.`)
    const runtimePath = build.outputs[0]?.path
    if (!runtimePath) throw new Error('Bun did not report the B0 runtime bundle path.')

    const electronPath = process.env.KALEIDO_RESEARCH_ELECTRON
    const fallbackElectron = join(root, 'node_modules/electron/dist', process.platform === 'win32' ? 'electron.exe' : 'electron')
    const executable = electronPath && existsSync(electronPath) ? electronPath : fallbackElectron
    const { spawnSync } = require('node:child_process')
    const result = spawnSync(executable, ['--disable-gpu', __filename], {
      cwd: root,
      stdio: 'inherit',
      env: { ...process.env, KALEIDO_TEST_DIR: profile, KALEIDO_DYNAMICS_PROBE_RUNTIME: runtimePath },
    })
    rmSync(profile, { recursive: true, force: true })
    if (result.error) throw result.error
    if (result.status !== 0) process.exitCode = result.status ?? 1
  })().catch(error => {
    try { rmSync(profile, { recursive: true, force: true }) } catch { /* Electron may still release its temporary profile. */ }
    console.error(error)
    process.exitCode = 1
  })
} else {
  const { app, BrowserWindow, ipcMain, safeStorage } = require('electron')
  process.on('uncaughtException', error => { console.error('[dynamics-probe] uncaught exception', error); app.exit(1) })
  process.on('unhandledRejection', error => { console.error('[dynamics-probe] unhandled rejection', error); app.exit(1) })
  const { readFile } = require('node:fs/promises')
  const { setTimeout: delay } = require('node:timers/promises')
  const runtimePath = resolve(process.env.KALEIDO_DYNAMICS_PROBE_RUNTIME || join(outputDir, 'build/tests/research/dynamics-probe-runtime.js'))
  ensureInside(outputDir, runtimePath)
  const { AuthService, CookieJar, initHttp, biliRequest } = require(runtimePath)
  const loginProfile = resolve(process.env.KALEIDO_TEST_DIR || profile)
  ensureInside(outputDir, loginProfile)
  app.setPath('userData', loginProfile)
  app.setPath('sessionData', loginProfile)
  app.on('window-all-closed', () => {})

  const jar = new CookieJar(join(loginProfile, 'session.bin'))
  initHttp(jar)
  const auth = new AuthService(jar)
  const report = {
    startedAt: new Date().toISOString(),
    scope: 'read-only Bilibili dynamics interfaces, isolated profile (follow-up: second page, space feeds, relation fields)',
    probes: [],
    sampleFiles: [],
  }
  let window
  let running = false
  let completed = false

  function saveReport() {
    mkdirSync(outputDir, { recursive: true })
    writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8')
  }

  function progress(state) {
    if (window && !window.isDestroyed()) window.webContents.send('dynamics-probe:progress', state)
  }

  function saveSample(file, item) {
    if (report.sampleFiles.includes(file)) return
    mkdirSync(samplesDir, { recursive: true })
    writeFileSync(join(samplesDir, file), JSON.stringify(sanitize(item), null, 2), 'utf8')
    report.sampleFiles.push(file)
  }

  /** `prefix` keeps samples from different endpoints apart, e.g. `space-draw.json`. `hostMid` is the space owner. */
  async function requestProbe(label, url, extra = {}, { prefix = '', hostMid } = {}) {
    progress({ message: `正在探测 ${label}` })
    const parsed = new URL(url)
    const base = {
      label,
      path: parsed.pathname,
      queryKeys: [...parsed.searchParams.keys()].sort(),
      ...extra,
      requestedAt: new Date().toISOString(),
    }

    try {
      const response = await biliRequest(url)
      const data = response.data
      const items = dynamicItems(data)
      const counts = Object.create(null)
      for (const item of items) counts[typeName(item)] = (counts[typeName(item)] ?? 0) + 1
      for (const item of items) {
        saveSample(`${prefix}${typeFile(typeName(item))}.json`, item)
        // A deleted original is the one forward shape the first run never saw.
        if (item?.orig && typeName(item.orig) !== 'DYNAMIC_TYPE_DRAW' && typeName(item.orig) !== 'DYNAMIC_TYPE_AV') saveSample(`${prefix}forward-orig-${typeFile(typeName(item.orig))}.json`, item)
      }
      const result = {
        ...base,
        httpStatus: 200,
        code: response.code,
        message: response.message ?? response.msg ?? '',
        dataTopLevelFields: data && typeof data === 'object'
          ? Object.keys(data).map(field => /^\d+$/.test(field) ? '<uid>' : field).sort()
          : [],
        itemCount: items.length,
        itemTypeCounts: counts,
        ...(items.length ? { structure: structure(items, hostMid) } : {}),
        ...(typeof data?.has_more === 'boolean' ? { hasMore: data.has_more } : {}),
        ...(data && 'offset' in data ? { offsetShape: shapeOf(data.offset), offsetNumeric: /^\d+$/.test(String(data.offset ?? '')) } : {}),
      }
      report.probes.push(result)
      saveReport()
      progress({ message: `已完成 ${label}`, code: result.code })
      return { result, data }
    } catch (error) {
      const result = {
        ...base,
        httpStatus: Number.isInteger(error?.code) && error.code >= 400 ? error.code : null,
        code: Number.isInteger(error?.code) && error.code < 400 ? error.code : null,
        message: error instanceof Error ? error.message : String(error),
        dataTopLevelFields: [],
        itemCount: 0,
        itemTypeCounts: {},
      }
      report.probes.push(result)
      saveReport()
      progress({ message: `接口请求失败：${label}`, error: result.message })
      return { result, data: undefined }
    }
  }

  async function runProbes() {
    if (running || completed) return { ok: false, message: '探测已经开始或完成' }
    if (!auth.uid || !jar.get('SESSDATA')) return { ok: false, message: '登录态尚未建立' }
    running = true
    try {
      progress({ message: '登录成功，开始只读探测。每个接口间隔 3 秒' })
      window?.setAlwaysOnTop(false)
      const API = 'https://api.bilibili.com/x/polymer/web-dynamic/v1'
      const skip = (label, reason) => { report.probes.push({ label, skipped: true, reason }); saveReport() }
      const validMid = value => Number.isSafeInteger(Number(value)) && Number(value) > 0
      // The same request shapes the client uses (dynamicsGateway): no WBI, the default referer.
      const feedPage = offset => `${API}/feed/all?${new URLSearchParams({ type: 'all', offset, timezone_offset: '-480', features: 'itemOpusStyle' })}`
      const space = mid => `${API}/feed/space?${new URLSearchParams({ host_mid: String(mid) })}`

      const feed = await requestProbe('关注动态流第一页', feedPage(''))
      const firstPage = dynamicItems(feed.data)
      const baseline = feed.data?.update_baseline ?? '0'
      await delay(3000)

      await requestProbe('关注动态增量', `${API}/feed/all/update?${new URLSearchParams({ type: 'all', update_baseline: String(baseline) })}`)
      await delay(3000)

      let secondPage = []
      const nextOffset = feed.data?.offset
      if ((typeof nextOffset === 'string' || typeof nextOffset === 'number') && String(nextOffset) && feed.data?.has_more) {
        secondPage = dynamicItems((await requestProbe('关注动态流第二页', feedPage(String(nextOffset)), { offsetFromFirstPage: true })).data)
      } else skip('关注动态流第二页', '第一页没有可用的 offset 或 has_more 为 false')
      await delay(3000)

      // Two known groups for the follow flag: authors of the follow feed itself, and forwarded originals whose own
      // module_author.following is false. Their relation entries and their own space feeds say what each field means.
      const items = [...firstPage, ...secondPage]
      const followed = [...new Set(items.map(authorMid).filter(validMid).map(String))].slice(0, 4)
      const unfollowed = [...new Set(items.filter(item => item?.orig?.modules?.module_author?.following === false)
        .map(item => String(authorMid(item.orig))).filter(mid => validMid(mid) && !followed.includes(mid)))].slice(0, 3)
      report.groups = { followFeedAuthors: followed.length, originalAuthorsFollowingFalse: unfollowed.length }

      if (followed[0]) await requestProbe('空间动态：关注流作者', space(followed[0]), { group: 'follow-feed-author' }, { prefix: 'space-', hostMid: followed[0] })
      else skip('空间动态：关注流作者', '没有提取到关注流作者')
      await delay(3000)

      if (unfollowed[0]) await requestProbe('空间动态：following=false 的原作者', space(unfollowed[0]), { group: 'original-author-following-false' }, { prefix: 'space-unfollowed-', hostMid: unfollowed[0] })
      else skip('空间动态：following=false 的原作者', '前两页没有 module_author.following 为 false 的被转发作者')
      await delay(3000)

      const fids = [...followed, ...unfollowed]
      if (fids.length) {
        const relation = await requestProbe('批量关注关系', `https://api.bilibili.com/x/relation/relations?${new URLSearchParams({ fids: fids.join(',') })}`, { authorCount: fids.length })
        const entries = relation.data && typeof relation.data === 'object' ? Object.entries(relation.data) : []
        // Field names and value types for every entry; values only for booleans and small integers (no uid, no time).
        relation.result.entries = entries.map(([mid, entry]) => ({
          group: followed.includes(mid) ? 'follow-feed-author' : unfollowed.includes(mid) ? 'original-author-following-false' : 'unknown',
          entryShape: shapeOf(entry),
          fields: entry && typeof entry === 'object' ? Object.fromEntries(Object.entries(entry).map(([key, value]) => [key, shapeOf(value)])) : {},
          values: entry && typeof entry === 'object' ? Object.fromEntries(Object.entries(entry).filter(([key, value]) => !/mid|uid/i.test(key) &&
            (typeof value === 'boolean' || (Number.isInteger(value) && Math.abs(value) < 1000)))) : {},
          midMatchesKey: entry && typeof entry === 'object' && 'mid' in entry ? String(entry.mid) === mid : null,
        }))
        saveReport()
      } else skip('批量关注关系', '没有提取到作者 UID')

      report.completedAt = new Date().toISOString()
      report.login = { loggedIn: true, uidStored: false, profile: 'temporary' }
      saveReport()
      completed = true
      progress({ message: `探测完成，保存了 ${report.sampleFiles.length} 个脱敏样本；临时登录资料即将删除` })
      await delay(1500)
      await jar.clearLogin()
      window?.close()
      app.quit()
      return { ok: true, reportPath }
    } catch (error) {
      report.error = error instanceof Error ? error.message : String(error)
      report.completedAt = new Date().toISOString()
      saveReport()
      progress({ message: `探测失败：${report.error}` })
      running = false
      return { ok: false, message: report.error }
    }
  }

  const invokeHandlers = [
    ['auth:start-qr', () => auth.startQr()],
    ['auth:cancel-qr', (_event, key) => auth.cancelQr(key)],
    ['auth:poll-qr', (_event, key) => auth.pollQr(key)],
    ['dynamics-probe:run', () => runProbes()],
  ]
  for (const [channel, handler] of invokeHandlers) {
    ipcMain.handle(channel, async (event, ...args) => {
      try { return { ok: true, data: await handler(event, ...args) } }
      catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) } }
    })
  }

  const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>收藏动态接口补充探测</title>
<style>body{font:16px Segoe UI,sans-serif;background:#101317;color:#f3f5f7;margin:0;min-height:100vh;display:grid;place-items:center}.card{width:min(620px,calc(100vw - 48px));padding:32px;border:1px solid #343b44;border-radius:18px;background:#1a1f25;text-align:center;box-shadow:0 18px 50px #0008}h1{font-size:22px}img{width:240px;height:240px;background:white;border-radius:8px}p{color:#c6cdd5;line-height:1.6}.status{min-height:52px;margin:16px 0}.progress{text-align:left;max-height:220px;overflow:auto;font:12px Consolas,monospace;white-space:pre-wrap;color:#a7dbb8}strong{color:#fff}</style>
<body><main class="card"><h1>收藏动态接口补充探测</h1><p>临时登录资料位于 test-results/dynamics-probe/profile。仅查询 B 站接口，不会发送弹幕、评论或礼物。</p><img id="qr" alt="扫码登录二维码"><p id="status" class="status">正在向 B 站申请登录二维码…</p><button id="refresh" hidden>刷新二维码</button><pre id="progress" class="progress"></pre></main>
<script>
const status=document.querySelector('#status'),qr=document.querySelector('#qr'),progress=document.querySelector('#progress');
const refresh=document.querySelector('#refresh');let loginGeneration=0;
window.dynamicsProbe.onProgress(state=>{if(state.message)status.textContent=state.message;if(state.error)progress.textContent+=state.error+'\\n';});
async function startLogin(){const current=++loginGeneration;refresh.hidden=true;qr.removeAttribute('src');try{const ticket=await window.api.auth.startQr();if(current!==loginGeneration)return;qr.src=await window.dynamicsProbe.qr(ticket.url);status.textContent='请使用哔哩哔哩手机客户端扫码，并在手机上确认';for(;;){await new Promise(resolve=>setTimeout(resolve,1500));if(current!==loginGeneration)return;const result=await window.api.auth.pollQr(ticket.key);if(result.state==='scanned')status.textContent='已扫码，请在手机上确认登录';if(result.state==='expired'){status.textContent='二维码已过期，请刷新后重试';refresh.hidden=false;return}if(result.state==='success'){status.textContent='登录成功，正在探测动态接口…';await window.dynamicsProbe.run();return}}}catch(error){if(current===loginGeneration){status.textContent='探测前置请求失败：'+error.message;progress.textContent+=error.stack||'';refresh.hidden=false}}}
refresh.addEventListener('click',()=>startLogin());void startLogin();
</script></body></html>`

  const QRCode = require('qrcode')
  const preload = join(root, 'tests/research/dynamics-probe-preload.cjs')
  // QR generation remains in the Electron main process; the temporary page has no Node integration.
  window = null
  app.whenReady().then(async () => {
    await jar.load()
    if (jar.get('SESSDATA')) await jar.clearLogin()
    saveReport()
    writeFileSync(join(outputDir, 'probe.html'), html, 'utf8')
    window = new BrowserWindow({ width: 760, height: 820, title: '收藏动态接口补充探测', show: false, center: true, webPreferences: {
      preload, contextIsolation: true, sandbox: true, nodeIntegration: false,
    } })
    ipcMain.handle('dynamics-probe:qr', async (_event, value) => ({ ok: true, data: await QRCode.toDataURL(value, { width: 240, margin: 1 }) }))
    void window.loadFile(join(outputDir, 'probe.html'))
    window.setAlwaysOnTop(true)
    window.once('ready-to-show', () => { window?.show(); window?.focus(); window?.moveTop() })
    window.on('closed', () => { window = null; if (!completed) app.quit() })
  }).catch(error => {
    report.error = error instanceof Error ? error.message : String(error)
    report.completedAt = new Date().toISOString()
    saveReport()
    app.quit()
  })

  const timeout = setTimeout(() => {
    if (completed) return
    report.error = '扫码或接口探测超过 15 分钟，临时资料已清理。'
    report.completedAt = new Date().toISOString()
    saveReport()
    window?.close()
    app.quit()
  }, 15 * 60 * 1000)
  app.on('will-quit', () => {
    clearTimeout(timeout)
    for (const [channel] of invokeHandlers) ipcMain.removeHandler(channel)
    ipcMain.removeHandler('dynamics-probe:qr')
  })
}

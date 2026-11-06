const { spawnSync } = require('node:child_process')
const { join, resolve } = require('node:path')
const { readFileSync, writeFileSync, mkdtempSync } = require('node:fs')
const root = resolve(__dirname, '../..'), output = join(root, 'test-results/adoption-validation')
if (!process.versions.electron) {
  for (const [executable, args] of [['bun', ['run', 'tests/research/build-sc-board-benchmark.ts']], [require('./runtime-path.cjs')(), ['--mute-audio', __filename]]]) {
    const result = spawnSync(executable, args, { cwd: root, stdio: 'inherit', env: process.env })
    if (result.error) throw result.error
    if (result.status !== 0) process.exit(result.status ?? 1)
  }
} else {
  const { app, BrowserWindow, session } = require('electron'), { createServer } = require('node:http'), assert = require('node:assert/strict')
  const profile = mkdtempSync(join(output, 'sc-profile-')); app.setPath('userData', profile); app.setPath('sessionData', profile)
  app.disableHardwareAcceleration(); app.on('window-all-closed', () => {})
  const deadline = setTimeout(() => { console.error('SC benchmark timed out'); app.exit(1) }, 120_000)
  app.whenReady().then(async () => {
    let win, server
    try {
      server = createServer((request, response) => {
        if (request.url === '/') { response.setHeader('Content-Type', 'text/html'); response.end('<!doctype html><link rel="stylesheet" href="/sc-board-benchmark.css"><div id="root"></div><script type="module" src="/sc-board-benchmark.js"></script>'); return }
        const name = new URL(request.url, 'http://localhost').pathname.slice(1)
        if (!name || name.includes('/') || name.includes('..')) { response.writeHead(404); response.end(); return }
        try { response.setHeader('Content-Type', name.endsWith('.js') ? 'text/javascript' : name.endsWith('.css') ? 'text/css' : 'application/octet-stream'); response.end(readFileSync(join(output, 'sc-renderer', name))) }
        catch { response.writeHead(404); response.end() }
      })
      await new Promise(done => server.listen(0, '127.0.0.1', done))
      const origin = `http://127.0.0.1:${server.address().port}`
      session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (request, done) => done({ cancel: !request.url.startsWith(origin + '/') }))
      win = new BrowserWindow({ show: false, width: 640, height: 900, webPreferences: { sandbox: true, contextIsolation: true, offscreen: true, backgroundThrottling: false } })
      await win.loadURL(origin)
      await win.webContents.executeJavaScript('new Promise(resolve=>{const check=()=>window.scBoardTrial?resolve():setTimeout(check,10);check()})')
      for (const mode of ['baseline', 'current']) await win.webContents.executeJavaScript(`window.scBoardTrial('${mode}',20,true)`)
      const samples = []
      for (const [count, open] of [[20, true], [500, true], [500, false]]) for (const mode of ['baseline', 'current', 'current', 'baseline']) {
        const sample = await win.webContents.executeJavaScript(`window.scBoardTrial('${mode}',${count},${open})`)
        assert.equal(sample.latest, '普通消息批次 60'); assert.equal(sample.latestVisible, true)
        assert.equal(sample.active, Math.ceil(count / 4)); assert.equal(sample.history, open ? count - Math.ceil(count / 4) : 0)
        if (open) {
          assert.equal(sample.firstHistoryId, `sc-${Math.ceil(count / 4)}`)
          if (!sample.reducedMotion && mode === 'current') assert.ok(sample.firstSortAnimations >= 2, 'the first sort after opening must animate')
        }
        samples.push(sample); console.log(JSON.stringify(sample))
      }
      const report = { generatedAt: new Date().toISOString(), samples, limits: 'Pinned baseline f3bf20a versus current real SC board. Production React, loopback/offscreen/software rendering. Sixty synchronous unrelated parent updates, then two frames and DOM checks. Component measurements, not total app FPS, CPU or RAM.' }
      writeFileSync(join(output, 'sc-board-ab.json'), JSON.stringify(report, null, 2))
    } finally { clearTimeout(deadline); win?.destroy(); if (server) { server.closeAllConnections(); await new Promise(done => server.close(done)) } }
    app.exit(0)
  }).catch(error => { console.error(error); app.exit(1) })
}

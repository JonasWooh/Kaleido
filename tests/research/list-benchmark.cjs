const { app, BrowserWindow, session } = require('electron')
const { createServer } = require('node:http')
const { resolve, join, basename } = require('node:path')
const { readFileSync, writeFileSync, mkdtempSync, existsSync, copyFileSync } = require('node:fs')
const assert = require('node:assert/strict')
const output = resolve(__dirname, '../../test-results/adoption-validation'), assets = join(output, 'list-renderer')
const liveWindow = process.argv.includes('--live-window')
const cases = liveWindow ? [[1, 500], [3, 500], [6, 500]] : [[1,100],[1,1000],[3,1000],[6,1000],[1,2000]]
const profile = mkdtempSync(join(output, 'list-profile-'))
app.setPath('userData', profile); app.setPath('sessionData', profile); app.disableHardwareAcceleration()
app.on('window-all-closed', () => {})
const deadline = setTimeout(() => { console.error('List benchmark timeout'); app.exit(1) }, 180000)
app.whenReady().then(async () => {
  let win, server
  const rows = [], errors = []
  try {
    server = createServer((req, res) => {
      if (req.url === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/list-benchmark.css"><style>body{margin:0;overflow:auto}#root{padding:8px}.room-column{flex:none!important}*{animation:none!important;transition:none!important}</style><div id="root"></div><script type="module" src="/list-benchmark.js"></script>'); return }
      const name = basename(new URL(req.url, 'http://localhost').pathname), file = join(assets, name)
      if (!existsSync(file)) { res.writeHead(404); res.end(); return }
      res.writeHead(200, { 'content-type': name.endsWith('.js') ? 'text/javascript' : name.endsWith('.css') ? 'text/css' : name.endsWith('.woff2') ? 'font/woff2' : 'application/octet-stream' }); res.end(readFileSync(file))
    })
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const origin = `http://127.0.0.1:${server.address().port}`
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*','https://*/*'] }, (request, done) => done({ cancel: !request.url.startsWith(origin + '/') }))
    win = new BrowserWindow({ show: false, width: 2250, height: 720, webPreferences: { offscreen: true, sandbox: true, nodeIntegration: false, contextIsolation: true, backgroundThrottling: false } })
    win.webContents.on('console-message', event => { if (event.level === 'error') errors.push(event.message) })
    await win.loadURL(origin)
    const until = Date.now() + 10000
    while (!await win.webContents.executeJavaScript('typeof window.listTrial === "function"')) { if (Date.now() > until) throw Error('List renderer not ready: ' + errors.join('\n')); await new Promise(r=>setTimeout(r,50)) }
    for (const strategy of ['current','virtuoso']) await win.webContents.executeJavaScript(`window.listTrial('${strategy}',1,100)`)
    for (const [rooms,count] of cases) {
      for (const strategy of ['current','virtuoso','virtuoso','current']) {
        const result = await win.webContents.executeJavaScript(`window.listTrial('${strategy}',${rooms},${count})`)
        assert.ok(result.textPresent, 'both strategies render the real ChatItem text'); assert.ok(result.renderedRows > 0)
        assert.equal(result.lastMessageVisible, true, 'latest message remains visible in every column after bounded-buffer updates')
        rows.push(result); console.log(JSON.stringify(result))
      }
    }
    assert.deepEqual(errors, [])
    const summary=[]
    for (const [rooms,count] of cases) for (const strategy of ['current','virtuoso']) {
      const part=rows.filter(r=>r.rooms===rooms&&r.rowsPerRoom===count&&r.strategy===strategy)
      const med=values=>{values.sort((a,b)=>a-b);return Math.round((values[Math.floor((values.length-1)/2)]+values[Math.floor(values.length/2)])/2)}
      summary.push({rooms,count,strategy,mountSyncMs:med(part.map(r=>r.mountSyncMs)),mountSettledMs:med(part.map(r=>r.mountSettledMs)),batchSettledMs:med(part.flatMap(r=>r.batchSettledMs)),batchSyncMs:med(part.flatMap(r=>r.batchSyncMs)),renderedRows:med(part.map(r=>r.renderedRows)),domNodes:med(part.map(r=>r.domNodes))})
    }
    if(!liveWindow&&existsSync(join(output,'list-ab.json'))&&!existsSync(join(output,'list-ab-initial-invalid-timing.json')))copyFileSync(join(output,'list-ab.json'),join(output,'list-ab-initial-invalid-timing.json'))
    writeFileSync(join(output,liveWindow?'list-ab-live-window.json':'list-ab.json'),JSON.stringify({generatedAt:new Date().toISOString(),package:'react-virtuoso@4.18.19',rendering:'production React, hidden Electron, software rendering',
      scope:'real MessageRows vs experimental Virtuoso using real ChatItem/folding; both timed until latest row visible; benchmark-controlled follow-to-bottom, no remote images or frozen history integration',rows,summary},null,2))
    console.log('LIST SUMMARY',JSON.stringify(summary))
  } finally { win?.destroy(); if(server){server.closeAllConnections();await new Promise(r=>server.close(r))}clearTimeout(deadline) }
  app.exit(0)
}).catch(error=>{console.error(error);app.exit(1)})

const { app, BaseWindow, BrowserWindow, session } = require('electron')
const { join } = require('node:path')
const { devServer } = require('./support/ui.cjs')
const desktop = process.argv.includes('--desktop')
const root = join(__dirname, '..'), built = join(root, 'test-results/integration')
const dir = process.env.LAPLACE_TEST_DIR
app.setPath('userData', dir)
app.setPath('sessionData', dir)
app.disableHardwareAcceleration()
app.commandLine.appendSwitch('mute-audio')
app.on('window-all-closed', () => {}) // The next isolated scenario creates its own hidden window.
process.env.NODE_ENV = 'development'
require('electron').protocol.registerSchemesAsPrivileged([{ scheme: 'laplace-stream', privileges: {
  standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true,
} }])
// Background checks must fail if a scenario tries to operate the user's desktop.
if (!desktop) for (const Window of [BaseWindow, BrowserWindow]) {
  for (const name of ['show', 'showInactive', 'focus', 'minimize', 'restore', 'setFullScreen']) {
    Window.prototype[name] = () => { throw Error(`Desktop operation ${name} belongs in test:desktop`) }
  }
}
process.on('uncaughtException', error => { console.error(error); app.exit(1) })
process.on('unhandledRejection', error => { console.error(error); app.exit(1) })
const timeout = setTimeout(() => { console.error('Integration timeout (60s)'); app.exit(1) }, 60_000)
app.whenReady().then(async () => {
  let server, code = 0
  try {
    if (!desktop) {
      for (const name of ['archive', 'ledger', 'worker']) {
        const start = performance.now()
        await require(`./${name}-integration.cjs`)({ dir, built })
        console.log(`PASS: ${name} ${(performance.now() - start).toFixed(0)}ms`)
      }
    }
    server = await devServer(root)
    const url = server.resolvedUrls.local[0]
    if (!desktop) {
      // The real entry point runs in its own process so its single-instance and quit lifecycle are exercised too.
      const { spawn } = require('node:child_process')
      await new Promise((resolve, reject) => {
        const child = spawn(process.execPath, ['--mute-audio', join(__dirname, 'main-entry-integration.cjs')], {
          env: { ...process.env, LAPLACE_SMOKE_URL: url }, stdio: ['ignore', 'pipe', 'pipe'],
        })
        let output = ''
        for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output += chunk })
        child.once('error', reject)
        child.once('exit', code => code === 0 && output.includes('PASS: actual main entry')
          ? (console.log('PASS: actual main entry, persisted startup, data/player IPC, ledger updates, reload and saved shutdown.'), resolve())
          : reject(Error(`Main entry smoke exited ${code}\n${output}`)))
      })
    }
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] },
      (request, done) => done({ cancel: !request.url.startsWith(url) }))
    for (const name of desktop ? ['player'] : ['ui', 'player']) {
      const start = performance.now()
      await require(`./${name}-integration.cjs`)({ dir, built, url, desktop })
      console.log(`PASS: ${name}${desktop ? ' desktop' : ''} ${((performance.now() - start) / 1000).toFixed(2)}s`)
    }
  } catch (error) { console.error(error); code = 1 }
  finally {
    clearTimeout(timeout)
    for (const win of BaseWindow.getAllWindows()) win.destroy()
    if (server) await server.close()
    app.exit(code)
  }
})

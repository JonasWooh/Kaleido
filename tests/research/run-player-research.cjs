// Hidden, isolated, GPU-enabled application scenarios. Never opens a real account or sends interaction requests.
const { spawnSync } = require('node:child_process')
const { join, resolve } = require('node:path')
const { mkdtempSync, rmSync, mkdirSync } = require('node:fs')
const { tmpdir } = require('node:os')
const root = resolve(__dirname, '../..'), mode = process.argv.find(a => ['navigation', 'enhancement', 'round', 'round-local', 'client-revision'].includes(a)) || 'navigation'
// `enhancement` and `client-revision` read each room's own player page (a native view), which was removed with the
// native pictures on 2026-12-18. Their checks run in the page now: 超分 and 补帧 in tests/integration/player.cjs and E8
// (tests/research/video-in-dom/e8.cjs), the layout and frame costs in E3 and E7.
if (['enhancement', 'client-revision'].includes(mode)) { console.error(`${mode}：依赖 2026-12-18 删除的旧版画面，已不能运行；对应检查见 tests/integration/player.cjs 和 video-in-dom 的 E3、E7、E8。`); process.exit(2) }
if (!process.versions.electron) {
  const modules = ['player-view', 'player-dom', 'playback', 'stream-proxy', 'player-gates', 'popout', 'overlay', 'overlay-window', 'layered-window', 'bili/stream']
  const build = spawnSync('bun', ['build', 'src/preload/index.ts', ...modules.map(n => `src/main/${n}.ts`), '--root=src', '--target=node', '--format=cjs', '--external=electron', '--outdir=test-results/player-research'], { cwd: root, stdio: 'inherit' })
  if (build.status !== 0) process.exit(1)
  if(mode==='round-local') {
    const mux=spawnSync('bun',['build','node_modules/mpegts.js/src/remux/mp4-generator.js','--target=node','--format=cjs','--outfile=test-results/player-research/mp4-generator.cjs'],{cwd:root,stdio:'inherit'})
    if(mux.status!==0)process.exit(1)
  }
  const result = spawnSync(require('./runtime-path.cjs')(), ['--mute-audio', __filename, mode], { cwd: root, stdio: 'inherit', env: process.env })
  process.exit(result.status ?? 1)
} else {
  const { app, protocol, BaseWindow, BrowserWindow, session } = require('electron')
  const { devServer } = require('../support/ui.cjs')
  const dir = require('../support/temp-dir.cjs').removeAfterExit(mkdtempSync(join(tmpdir(), 'kaleido-player-research-')))
  app.setPath('userData', dir); app.setPath('sessionData', dir); app.on('window-all-closed', () => {})
  protocol.registerSchemesAsPrivileged([{ scheme: 'kaleido-stream', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }])
  for (const Window of [BaseWindow, BrowserWindow]) for (const name of ['show', 'showInactive', 'focus', 'minimize', 'restore', 'setFullScreen']) Window.prototype[name] = () => { throw Error(`No desktop operation: ${name}`) }
  const timeout = setTimeout(() => { console.error('Player research timeout'); app.exit(1) }, 180000)
  app.whenReady().then(async () => {
    let server, code = 0
    try {
      mkdirSync(join(root, 'test-results/player-research'), { recursive: true })
      const baseline = mode === 'client-revision' && process.env.KALEIDO_CLIENT_BASELINE
      const overrides = new Map()
      if (baseline) {
        const { execFileSync } = require('node:child_process')
        for (const name of ['playerLayout.ts', 'PlayerSurface.tsx', 'PlayerChrome.tsx', 'useFlip.ts', 'FloatingPanel.tsx',
          'DanmakuInput.tsx', 'styles/composer.css', 'OverlayApp.tsx', 'styles/overlay.css']) {
          const path = 'src/renderer/src/' + name
          overrides.set(join(root, path).replaceAll('\\', '/'), execFileSync('git', ['show', `${baseline}:${path}`], { cwd: root, encoding: 'utf8' }))
        }
      }
      const revisionProbe = mode === 'client-revision' && {
        name: 'client-revision-probe', enforce: 'pre',
        load: id => overrides.get(id),
        transform(code, id) {
          if (!id.endsWith('/src/shared/display.ts')) return
          return code.replace('export function displayFilter(preferences: DisplayPreferences) {',
            'export function displayFilter(preferences: DisplayPreferences) { window.__filterCompiles = (window.__filterCompiles ?? 0) + 1;')
        },
      }
      server = process.env.KALEIDO_RESEARCH_PRODUCTION === '1' && !revisionProbe ? await require('./renderer-server.cjs')(root)
        : await devServer(root, revisionProbe)
      const url = server.resolvedUrls.local[0]
      session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (r, done) => done({ cancel: !r.url.startsWith(url) }))
      const roundSources = new Map()
      const sourceFactory = mode === 'round' ? async (roomId, qn) => {
        const { getPlayInfo } = require(join(root, 'test-results/player-research/main/bili/stream.js'))
        const source = await getPlayInfo(roomId === 201 ? 24904525 : 1883944415, qn, async address => {
          const response = await fetch(address, { headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://live.bilibili.com/' }, signal: AbortSignal.timeout(15000) })
          const value = await response.json(); console.log('ROUND API',new URL(address).pathname,value.code); if (value.code !== 0) throw Error(`Public API ${value.code}: ${value.message}`); return value.data
        })
        source.roomId = roomId; roundSources.set(roomId, source); return source
      } : undefined
      await require('../player-integration.cjs')({ built: join(root, 'test-results/player-research'), dir, url, desktop: false, round: mode.startsWith('round'), roundFixture:mode==='round-local', sourceFactory,
        fixture: { width: 1280, height: 720, bitrate: 2500000 }, research: context => require(`./player-${mode}.cjs`)({ ...context, roundSources }) })
    } catch (error) { console.error(error); code = 1 }
    finally { clearTimeout(timeout); for (const win of BaseWindow.getAllWindows()) win.destroy(); await server?.close() }
    app.exit(code)
  }).catch(error => { console.error(error); app.exit(1) })
}

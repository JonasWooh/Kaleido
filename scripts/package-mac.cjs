// `bun run package:mac [--arm64 | --x64]`: the Mac test packages (DMG and ZIP per architecture), into dist/.
// `bun run package:code:mac [release-code options]`: no package; the code bundle of this build, taken from a Mac app
//   put together here, and its signed manifest for Macs (scripts/release-code.mjs, which needs the publisher's key).
const { build, Platform, Arch } = require('electron-builder')
const { spawnSync } = require('node:child_process')
const { copyFile, mkdir, mkdtemp, readdir, rm } = require('node:fs/promises')
const { existsSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { basename, join, resolve } = require('node:path')

async function packageMac() {
  if (process.platform !== 'darwin') throw new Error('package:mac 需要在 macOS 上执行')
  const [option, ...extra] = process.argv.slice(2)
  const code = option === '--code'
  if (!code && (extra.length || (option && !['--arm64', '--x64'].includes(option)))) {
    throw new Error('用法：bun run package:mac [--arm64 | --x64]，或 bun run package:code:mac [--platforms=darwin,win32]')
  }
  // Sign inside the system temp directory so synced project folders cannot add extended attributes to the app.
  const stage = await mkdtemp(join(tmpdir(), 'kaleido-mac-build-'))
  try {
    if (code) {
      // The bundle is the app's own code, the same for every architecture: one unpacked app of this machine's is enough,
      // and nothing of it is shipped, so it is not signed.
      await build({ targets: Platform.MAC.createTarget(['dir']), config: { directories: { output: stage }, mac: { identity: null } } })
      const apps = (await readdir(stage)).map(name => join(stage, name, 'Kaleido.app/Contents/Resources/app.asar')).filter(existsSync)
      if (apps.length !== 1) throw new Error(`没有找到打好的应用（${stage}）`)
      const options = extra.some(arg => arg.startsWith('--platforms=')) ? extra : ['--platforms=darwin', ...extra]
      const result = spawnSync('bun', [join(__dirname, 'release-code.mjs'), `--asar=${apps[0]}`, ...options], { cwd: resolve(__dirname, '..'), stdio: 'inherit' })
      if (result.error) throw result.error
      if (result.status !== 0) process.exitCode = result.status ?? 1
      return
    }
    const archs = option ? [Arch[option.slice(2)]] : [Arch.arm64, Arch.x64]
    const files = await build({
      targets: Platform.MAC.createTarget(['dmg', 'zip'], ...archs),
      // electron/dist is the host runtime. Resolve each architecture independently.
      config: { electronDist: null, directories: { output: stage } },
    })
    const packages = files.filter(file => /\.(dmg|zip)$/.test(file))
    if (packages.length !== archs.length * 2) throw new Error('macOS 测试包缺少 DMG 或 ZIP')
    const output = resolve('dist')
    await mkdir(output, { recursive: true })
    await Promise.all(packages.map(file => copyFile(file, join(output, basename(file)))))
  } finally { await rm(stage, { recursive: true, force: true }) }
}

packageMac().catch(error => { console.error(error); process.exitCode = 1 })

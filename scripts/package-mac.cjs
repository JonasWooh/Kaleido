// `bun run package:mac [--arm64 | --x64]`: the Mac test packages (DMG and ZIP per architecture), into dist/.
// `bun run package:code:mac [release-code options]`: no package; the code bundle of this build and its signed manifest
//   for Macs, into dist/mac/ (scripts/release-code.mjs, which needs the publisher's key). This one runs on any system:
//   the bundle is JavaScript and assets, and the key stays on the publisher's computer, which is not the Mac. The code
//   must have been run on a Mac before it is signed.
const { build, Platform, Arch } = require('electron-builder')
const { spawnSync } = require('node:child_process')
const { copyFile, mkdir, mkdtemp, readdir, rm } = require('node:fs/promises')
const { existsSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { basename, join, resolve } = require('node:path')

async function packageMac() {
  const [option, ...extra] = process.argv.slice(2)
  const code = option === '--code'
  if (!code && process.platform !== 'darwin') throw new Error('package:mac 需要在 macOS 上执行；package:code:mac 可以在任何系统上执行')
  if (!code && (extra.length || (option && !['--arm64', '--x64'].includes(option)))) {
    throw new Error('用法：bun run package:mac [--arm64 | --x64]，或 bun run package:code:mac')
  }
  // Sign inside the system temp directory so synced project folders cannot add extended attributes to the app.
  const stage = await mkdtemp(join(tmpdir(), 'kaleido-mac-build-'))
  try {
    if (code) {
      // The bundle is the app's own code, which runs the same on every architecture and system: one unpacked app of this
      // machine's is enough (electron-builder makes a Mac app only on a Mac), and nothing of it is shipped, so it is not
      // signed. One file in it does differ by where it was built: its copy of the start-up entry has this machine's
      // runtime id written in. That copy never runs: the installed entry does, and loads out/main/index.js from the bundle.
      const mac = process.platform === 'darwin'
      await build({ targets: (mac ? Platform.MAC : Platform.WINDOWS).createTarget(['dir']), config: { directories: { output: stage }, ...(mac ? { mac: { identity: null } } : {}) } })
      const inside = mac ? 'Kaleido.app/Contents/Resources/app.asar' : 'resources/app.asar'
      const apps = (await readdir(stage)).map(name => join(stage, name, inside)).filter(existsSync)
      if (apps.length !== 1) throw new Error(`没有找到打好的应用（${stage}）`)
      const options = [...(extra.some(arg => arg.startsWith('--platform=')) ? [] : ['--platform=darwin']), ...(extra.some(arg => arg.startsWith('--out=')) ? [] : ['--out=dist/mac']), ...extra]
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

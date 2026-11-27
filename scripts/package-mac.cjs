const { build, Platform, Arch } = require('electron-builder')
const { copyFile, mkdir, mkdtemp, rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { basename, join, resolve } = require('node:path')

async function packageMac() {
  if (process.platform !== 'darwin') throw new Error('package:mac 需要在 macOS 上执行')
  const [option, ...extra] = process.argv.slice(2)
  if (extra.length || (option && !['--arm64', '--x64'].includes(option))) {
    throw new Error('用法：bun run package:mac [--arm64 | --x64]')
  }
  const archs = option ? [Arch[option.slice(2)]] : [Arch.arm64, Arch.x64]
  // Sign inside the system temp directory so synced project folders cannot add extended attributes to the app.
  const stage = await mkdtemp(join(tmpdir(), 'lapchat-mac-build-'))
  try {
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

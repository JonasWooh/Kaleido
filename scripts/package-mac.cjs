// Sign outside sync-provider folders. A DMG preserves bundle metadata when copied back into Documents.
const { build, Platform, Arch } = require('electron-builder')
const { copyFile, mkdir, mkdtemp, rename, rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { basename, join, resolve } = require('node:path')

async function packageMac() {
  const output = resolve('dist')
  const stage = await mkdtemp(join(tmpdir(), 'lapchat-mac-build-'))
  try {
    const files = await build({
      targets: Platform.MAC.createTarget('dmg', Arch.arm64),
      config: { directories: { output: stage } },
    })
    const image = files.find(file => file.endsWith('.dmg'))
    if (!image) throw Error('electron-builder 未产生 DMG')
    await mkdir(output, { recursive: true })
    const target = join(output, basename(image))
    const partial = join(output, `.${basename(stage)}.dmg`)
    try {
      await copyFile(image, partial)
      await rename(partial, target)
    } finally { await rm(partial, { force: true }) }
    console.log(target)
  } finally { await rm(stage, { recursive: true, force: true }) }
}

packageMac().catch(error => { console.error(error); process.exitCode = 1 })

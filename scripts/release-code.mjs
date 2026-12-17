// The code bundle of a release: what the app downloads when it updates itself (src/main/code-bundle.ts).
//
//   bun run package        whole packages (ZIP, Setup) and, from the same build, the code bundle (`--whole`)
//   bun run package:code   code bundle only, for local update tests
//
// Both write:
//   Kaleido-<version>-code.asar.gz   the packaged app's resources/app.asar, gzipped
//   Kaleido-<version>-update.json    { manifest, signature }: version, runtime id, sizes and SHA-256s, signed
// `bun run package` writes them to dist/, next to the installer and ZIP, with Kaleido-<version>-build.json: the commit,
// whether the working tree was clean, and the SHA-256 of all four files, which `bun run release sums` checks before it
// offers the release; and the build's source maps in dist/Kaleido-<version>-sourcemaps/ (kept, not uploaded).
// `bun run package:code` writes to dist/local-test/ instead, so a test bundle never replaces the files of a release of
// the same version. Upload the four files to the GitHub release `v<version>`. An installed copy with
// the same runtime id offers 下载并更新; any other is sent to the release page.
//
// The bundle is taken from dist/win-unpacked, so it is byte for byte the code of the whole package of this version.
import { spawnSync } from 'node:child_process'
import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { runtimeId } from './runtime-id.mts'
import { privateKeyPath } from './update-key.mjs'

const root = resolve(import.meta.dirname, '..')
const fail = message => { console.error(`release-code: ${message}`); process.exit(1) }
const sha256 = data => createHash('sha256').update(data).digest('hex')

const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
if (!/^\d+\.\d+\.\d+$/.test(version)) fail(`the version must be plain x.y.z, not ${version}`)

const asarFile = join(root, 'dist/win-unpacked/resources/app.asar')
if (!existsSync(asarFile)) fail(`${asarFile} is missing; run this through \`bun run package\` or \`bun run package:code\``)
const asar = readFileSync(asarFile)
// The archive's header is JSON; the packaged version has to be the one being released, not a leftover of an older build.
const headerSize = asar.readUInt32LE(12)
const header = JSON.parse(asar.subarray(16, 16 + headerSize).toString('utf8'))
const entry = header.files?.['package.json']
if (!entry || entry.unpacked) fail('the archive has no package.json')
const packaged = JSON.parse(asar.subarray(8 + asar.readUInt32LE(4) + Number(entry.offset), 8 + asar.readUInt32LE(4) + Number(entry.offset) + entry.size).toString('utf8'))
if (packaged.version !== version) fail(`dist/win-unpacked holds ${packaged.version}, package.json says ${version}; package again`)
if (packaged.main !== './out/main/boot.js' || !header.files?.out?.files?.main?.files?.['index.js']) fail('the archive does not look like this app (no start-up entry or out/main/index.js)')
// Source maps stay on this machine (package.json `build.files`); they would double the bundle and hand out the sources' paths.
const mapsIn = (files, path) => Object.entries(files).flatMap(([name, entry]) => entry.files ? mapsIn(entry.files, `${path}/${name}`) : name.endsWith('.map') ? [`${path}/${name}`] : [])
const mapped = mapsIn(header.files.out.files, 'out')
if (mapped.length) fail(`the archive contains source maps: ${mapped.join(', ')}`)

const keyFile = privateKeyPath()
if (!existsSync(keyFile)) fail(`no signing key at ${keyFile}. It is made once with \`bun run update:key\`; set KALEIDO_UPDATE_KEY if it lives elsewhere.`)
const privateKey = createPrivateKey(readFileSync(keyFile))
// The key on this machine must be the one the app trusts, or every copy would refuse the bundle.
const trusted = readFileSync(join(root, 'src/main/update-key.ts'), 'utf8').match(/UPDATE_PUBLIC_KEY = '([^']+)'/)?.[1]
if (createPublicKey(privateKey).export({ type: 'spki', format: 'der' }).toString('base64') !== trusted) fail(`the key at ${keyFile} is not the one in src/main/update-key.ts`)

// Level 9 and no timestamp in the header: the same code gives the same file.
const packed = gzipSync(asar, { level: 9 })
const file = `Kaleido-${version}-code.asar.gz`
const manifest = JSON.stringify({ version, runtime: runtimeId(root), file, size: packed.length, sha256: sha256(packed), asarSize: asar.length, asarSha256: sha256(asar) })
const signature = sign(null, Buffer.from(manifest, 'utf8'), privateKey).toString('base64')
const whole = process.argv.includes('--whole')
const folder = whole ? 'dist' : 'dist/local-test', manifestFile = `Kaleido-${version}-update.json`
mkdirSync(join(root, folder), { recursive: true })
writeFileSync(join(root, folder, file), packed)
writeFileSync(join(root, folder, manifestFile), JSON.stringify({ manifest, signature }))
console.log(`Code bundle ${version} (runtime ${JSON.parse(manifest).runtime}): ${folder}/${file} ${(packed.length / 1048576).toFixed(2)} MB, ${folder}/${manifestFile}`)
if (whole) {
  // electron-builder made the ZIP and the installer from dist/win-unpacked just before this, in the same command.
  const git = (...args) => {
    const out = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true })
    if (out.status !== 0) fail(`git ${args.join(' ')} failed: ${out.stderr?.trim()}`)
    return out.stdout.trim()
  }
  const names = [file, manifestFile, `Kaleido-${version}-win-x64.zip`, `Kaleido-${version}-win-x64-Setup.exe`]
  const missing = names.filter(name => !existsSync(join(root, 'dist', name)))
  if (missing.length) fail(`electron-builder did not leave ${missing.join(', ')} in dist/`)
  const stamp = { version, commit: git('rev-parse', 'HEAD'), clean: !git('status', '--porcelain'), asarSha256: sha256(asar),
    files: Object.fromEntries(names.map(name => [name, sha256(readFileSync(join(root, 'dist', name)))])) }
  writeFileSync(join(root, 'dist', `Kaleido-${version}-build.json`), JSON.stringify(stamp, null, 2))
  // The maps of this build, to read stacks from a user's logs/main.log of this version. Kept here, never uploaded.
  const maps = join(root, 'dist', `Kaleido-${version}-sourcemaps`)
  rmSync(maps, { recursive: true, force: true })
  for (const folder of ['main', 'preload']) {
    const from = join(root, 'out', folder)
    for (const name of existsSync(from) ? readdirSync(from).filter(name => name.endsWith('.map')) : []) {
      mkdirSync(join(maps, folder), { recursive: true })
      copyFileSync(join(from, name), join(maps, folder, name))
    }
  }
  if (!stamp.clean) console.log('The working tree had uncommitted changes: `bun run release sums` will refuse these files.')
} else console.log('For local update tests only: a release is packaged with `bun run package`.')

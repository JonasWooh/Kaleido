// The code bundle of a release: what the app downloads when it updates itself (src/main/code-bundle.ts).
//
//   bun run package        whole packages (ZIP, Setup) and, from the same build, the code bundle
//   bun run package:code   the code bundle alone, for a release that changes nothing a bundle cannot replace
//
// Both leave in dist/:
//   Kaleido-<version>-code.asar.gz   the packaged app's resources/app.asar, gzipped
//   Kaleido-<version>-update.json    { manifest, signature }: version, runtime id, sizes and SHA-256s, signed
// Upload both to the GitHub release `v<version>`, next to the whole packages if there are any. An installed copy with
// the same runtime id offers 下载并更新; any other is sent to the release page.
//
// The bundle is taken from dist/win-unpacked, so it is byte for byte the code of the whole package of this version.
//
// The code in a bundle is the same on every platform (JavaScript and assets, nothing compiled for one system), but each
// platform's packages have a runtime id of their own (scripts/runtime-id.mts). So a release says per platform whether
// its bundle may run there, with one signed manifest each for the one bundle file:
//   --platforms=win32,darwin   also writes Kaleido-<version>-update-mac.json, which Mac installations read.
// Without the option only the Windows manifest is written, as before, and a Mac shows the release as a link. Add
// `darwin` only for a release whose code was run on a Mac: the manifest is the publisher's word that it works there.
//   --asar=<file>              takes the bundle from another packaged app, for instance a Mac build's
//                              Kaleido.app/Contents/Resources/app.asar (`bun run package:code:mac`).
import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { RUNTIME_PLATFORMS, runtimeId } from './runtime-id.mts'
import { privateKeyPath } from './update-key.mjs'

const root = resolve(import.meta.dirname, '..')
const fail = message => { console.error(`release-code: ${message}`); process.exit(1) }
const sha256 = data => createHash('sha256').update(data).digest('hex')

const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
if (!/^\d+\.\d+\.\d+$/.test(version)) fail(`the version must be plain x.y.z, not ${version}`)

const option = name => process.argv.slice(2).find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3)
const unknown = process.argv.slice(2).filter(arg => !/^--(platforms|asar)=./.test(arg))
if (unknown.length) fail(`unknown argument ${unknown.join(' ')}; the options are --platforms=win32,darwin and --asar=<file>`)
const platforms = [...new Set((option('platforms') ?? 'win32').split(','))]
if (!platforms.length || platforms.some(platform => !RUNTIME_PLATFORMS.includes(platform))) fail(`--platforms takes ${RUNTIME_PLATFORMS.join(' and ')}, not ${option('platforms')}`)
/** The manifest's name among the release's files; the app asks for the one of its platform (src/main/update-check.ts). */
const manifestName = platform => platform === 'darwin' ? `Kaleido-${version}-update-mac.json` : `Kaleido-${version}-update.json`

const asarFile = resolve(root, option('asar') ?? 'dist/win-unpacked/resources/app.asar')
if (!existsSync(asarFile)) fail(`${asarFile} is missing; run this through \`bun run package\`, \`bun run package:code\` or \`bun run package:code:mac\``)
const asar = readFileSync(asarFile)
// The archive's header is JSON; the packaged version has to be the one being released, not a leftover of an older build.
const headerSize = asar.readUInt32LE(12)
const header = JSON.parse(asar.subarray(16, 16 + headerSize).toString('utf8'))
const entry = header.files?.['package.json']
if (!entry || entry.unpacked) fail('the archive has no package.json')
const packaged = JSON.parse(asar.subarray(8 + asar.readUInt32LE(4) + Number(entry.offset), 8 + asar.readUInt32LE(4) + Number(entry.offset) + entry.size).toString('utf8'))
if (packaged.version !== version) fail(`${asarFile} holds ${packaged.version}, package.json says ${version}; package again`)
if (packaged.main !== './out/main/boot.js' || !header.files?.out?.files?.main?.files?.['index.js']) fail('the archive does not look like this app (no start-up entry or out/main/index.js)')

const keyFile = privateKeyPath()
if (!existsSync(keyFile)) fail(`no signing key at ${keyFile}. It is made once with \`bun run update:key\`; set KALEIDO_UPDATE_KEY if it lives elsewhere.`)
const privateKey = createPrivateKey(readFileSync(keyFile))
// The key on this machine must be the one the app trusts, or every copy would refuse the bundle.
const trusted = readFileSync(join(root, 'src/main/update-key.ts'), 'utf8').match(/UPDATE_PUBLIC_KEY = '([^']+)'/)?.[1]
if (createPublicKey(privateKey).export({ type: 'spki', format: 'der' }).toString('base64') !== trusted) fail(`the key at ${keyFile} is not the one in src/main/update-key.ts`)

// Level 9 and no timestamp in the header: the same code gives the same file.
const packed = gzipSync(asar, { level: 9 })
const file = `Kaleido-${version}-code.asar.gz`
writeFileSync(join(root, 'dist', file), packed)
console.log(`Code bundle ${version}: dist/${file} ${(packed.length / 1048576).toFixed(2)} MB`)
for (const platform of platforms) {
  const manifest = JSON.stringify({ version, runtime: runtimeId(root, platform), file, size: packed.length, sha256: sha256(packed), asarSize: asar.length, asarSha256: sha256(asar) })
  const signature = sign(null, Buffer.from(manifest, 'utf8'), privateKey).toString('base64')
  writeFileSync(join(root, 'dist', manifestName(platform)), JSON.stringify({ manifest, signature }))
  console.log(`  ${platform} (runtime ${JSON.parse(manifest).runtime}): dist/${manifestName(platform)}`)
}

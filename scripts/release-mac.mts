// The Mac's line of releases: `bun run release <step> --mac` (scripts/release.mts hands over to this file).
//
// The Mac is released from origin/macos-port as `mac-v<version>`, never marked as the latest release, with its files in
// dist/mac/ and its record in docs/release-mac-<version>.md (src/main/update-check.ts `releaseLine`). GitHub only: the
// CNB mirror holds the Windows releases.
//   unreleased          what is on origin/macos-port and not in the newest Mac release
//   version             check the version commit locally, without packaging
//   check [--no-tests]  before the version commit: clean, pushed, `bun run test:all`, and whether a code bundle is
//                       enough (same Mac runtime as the newest Mac release)
//   sums <version>      after `bun run package:code:mac`: the manifest verifies, matches this checkout's Mac runtime and
//                       the bundle; writes dist/mac/SHA256SUMS-<version>.txt. DMG and ZIP are listed if they are there
//   smoke [--asar=<file>]  start the code of dist/mac's bundle (or of another packaged app.asar) the way the package
//                       does, with a temporary profile and no visible window (tests/packaged-smoke.cjs)
//   verify <version>    after publishing: releases/latest is still the Windows release, the uploaded files match their
//                       sums and dist/mac/, and the app's own check, download and start-up choice accept the release
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { runtimeId } from './runtime-id.mts'
import { bundleFileName, chooseBundle, newerVersion, plainFs, readSigned } from '../src/main/code-bundle'
import { UpdateChecker, releaseLine } from '../src/main/update-check'
import { UpdateInstaller } from '../src/main/update-install'
import { UPDATE_PUBLIC_KEY } from '../src/main/update-key'

const root = resolve(import.meta.dirname, '..')
const REPOSITORY = readFileSync(join(root, 'src/renderer/src/repository.ts'), 'utf8').match(/'(https:\/\/github\.com\/[\w.-]+\/[\w.-]+)'/)![1]
const SLUG = REPOSITORY.replace('https://github.com/', '')
const BRANCH = 'origin/macos-port', DIST = 'dist/mac', PLATFORM = 'darwin' as const
const line = releaseLine(PLATFORM)
const tagOf = (version: string): string => `mac-v${version}`
const record = (version: string): string => `docs/release-mac-${version}.md`
const packages = (version: string): string[] => ['arm64', 'x64'].flatMap(arch => [`Kaleido-${version}-mac-${arch}.dmg`, `Kaleido-${version}-mac-${arch}.zip`])
const assets = (version: string): string[] => [bundleFileName(version), line.manifest(version), ...packages(version)]

function fail(message: string): never {
  console.error(`release: ${message}`)
  process.exit(1)
}
function run(cmd: string[]): string {
  const out = Bun.spawnSync(cmd, { cwd: root, env: process.env, stdout: 'pipe', stderr: 'pipe' })
  if (out.exitCode !== 0) fail(`${cmd.join(' ')} failed:\n${out.stderr.toString().trim()}`)
  return out.stdout.toString().trim()
}
const sha256 = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex')
/** The release GitHub calls the latest: the Windows line's. */
const latestRelease = (): { tag_name: string, html_url: string, draft: boolean, prerelease: boolean } => JSON.parse(run(['gh', 'api', `repos/${SLUG}/releases/latest`]))
/** The Mac's published versions, newest first: its tags are found by name, since none of them is the latest release. */
const macVersions = (): string[] => (JSON.parse(run(['gh', 'api', `repos/${SLUG}/git/matching-refs/tags/mac-v?per_page=100`])) as { ref: string }[])
  .map(item => line.version(item.ref.replace('refs/tags/', ''))).filter(Boolean).sort((a, b) => newerVersion(a, b) ? -1 : 1)
/** The newest Mac release; none before the first. */
const latestTag = (): string | undefined => macVersions().map(tagOf)[0]
const fetchTags = (): void => { run(['git', 'fetch', '--quiet', '--tags', 'origin']) }

function unreleased(): void {
  fetchTags()
  const tag = latestTag()
  if (!tag) return console.log(`No Mac release yet: everything on ${BRANCH} is unreleased.`)
  const log = run(['git', 'log', '--oneline', `${tag}..${BRANCH}`])
  console.log(log ? `Pushed, not released (since ${tag}):\n${log}` : `Everything on ${BRANCH} is in ${tag}.`)
}

function check(): void {
  fetchTags()
  const problems = [
    ...run(['git', 'status', '--porcelain']) ? ['the working tree is not clean'] : [],
    ...run(['git', 'rev-parse', 'HEAD']) !== run(['git', 'rev-parse', BRANCH]) ? [`HEAD is not ${BRANCH}: push what is to be released, or pull what is already there`] : [],
  ]
  const tag = latestTag()
  console.log(tag ? `Since ${tag}:\n${run(['git', 'log', '--oneline', `${tag}..HEAD`]) || '(nothing)'}` : 'No Mac release yet: this would be the first.')
  const local = runtimeId(root, PLATFORM)
  // Only a release without a manifest means "no code bundle"; a failed download or a manifest that does not verify stops
  // here, instead of reading as "every installed copy has to reinstall".
  let previous: string | null = null
  if (tag) {
    const version = line.version(tag), name = line.manifest(version)
    const listed = (JSON.parse(run(['gh', 'release', 'view', tag, '--repo', SLUG, '--json', 'assets'])).assets as { name: string }[]).some(asset => asset.name === name)
    if (listed) previous = (readSigned(run(['gh', 'release', 'download', tag, '--repo', SLUG, '-p', name, '-O', '-']), UPDATE_PUBLIC_KEY) ?? fail(`${tag}: ${name} does not verify with the key in src/main/update-key.ts`)).runtime
  }
  if (previous === local) console.log(`Runtime ${local}, the same as ${tag}: release a code bundle only (bun run package:code:mac).`)
  else console.log(`Runtime ${local}, ${tag ?? 'the line'} has ${previous ?? 'no code bundle'}: whole packages (bun run package:mac on a Mac, its DMG and ZIP files copied into ${DIST}/, and bun run package:code:mac here), and every installed copy has to be reinstalled. Ask the user before releasing.`)
  console.log('The tests below run on this computer. A Mac release also needs `bun run test:all` passed on a Mac at this commit: ask the user.')
  if (problems.length) fail(problems.join('; '))
  if (process.argv.includes('--no-tests')) return
  const tests = Bun.spawnSync(['bun', 'run', 'test:all'], { cwd: root, env: process.env, stdout: 'inherit', stderr: 'inherit' })
  if (tests.exitCode !== 0) fail('bun run test:all failed')
}

function checkVersion(version: string): void {
  if (!/^\d+\.\d+\.\d+$/.test(version)) fail('expected a numeric x.y.z version')
  // The version commit: the version and where the README and the release record name it.
  const readme = readFileSync(join(root, 'README.md'), 'utf8')
  const missing = [
    ...JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version !== version ? ['package.json version'] : [],
    ...!readme.includes(`Mac 当前版本 \`${version}\``) ? ['README「Mac 版」Mac 当前版本'] : [],
    ...!existsSync(join(root, record(version))) ? [record(version)] : [],
  ]
  if (missing.length) fail(`the version commit does not name ${version} in: ${missing.join(', ')}`)
}

function sums(version: string): void {
  checkVersion(version)
  // A Mac's version only has to be higher than the Mac's last one; it need not be the number `main` is at.
  const published = macVersions()[0]
  if (published && !newerVersion(version, published)) fail(`${tagOf(published)} is published: the next Mac version has to be higher than ${published}`)
  const dist = join(root, DIST), present = assets(version).filter(name => existsSync(join(dist, name)))
  const [bundleName, manifestName] = assets(version)
  if (!present.includes(bundleName) || !present.includes(manifestName)) fail(`${DIST}/ has no code bundle of ${version}: bun run package:code:mac first`)
  const manifest = readSigned(readFileSync(join(dist, manifestName), 'utf8'), UPDATE_PUBLIC_KEY) ?? fail(`${manifestName} does not verify with the key in src/main/update-key.ts`)
  if (manifest.version !== version) fail(`${manifestName} is for ${manifest.version}`)
  const local = runtimeId(root, PLATFORM)
  if (manifest.runtime !== local) fail(`${manifestName} says runtime ${manifest.runtime}, this checkout is ${local}`)
  const bundle = readFileSync(join(dist, bundleName))
  if (bundle.length !== manifest.size || sha256(bundle) !== manifest.sha256) fail(`${bundleName} is not the file its manifest describes`)
  const file = join(dist, `SHA256SUMS-${version}.txt`)
  writeFileSync(file, present.map(name => `${sha256(readFileSync(join(dist, name)))}  ${name}`).join('\n') + '\n')
  const upload = [...present, `SHA256SUMS-${version}.txt`].map(name => `${DIST}/${name}`)
  // Whole packages go into the release only if they are here: one that was forgotten is not missed by anything later.
  const absent = packages(version).filter(name => !present.includes(name))
  console.log(absent.length ? `Not in ${DIST}/, so not in this release: ${absent.join(', ')}. Right for a code bundle only; for whole packages, put them there and run this again.` : `All whole packages of ${version} are in ${DIST}/.`)
  console.log(`Runtime ${manifest.runtime}, bundle ${(manifest.size / 1048576).toFixed(2)} MB.`)
  console.log('Start the packaged code once: bun run release smoke --mac')
  console.log('After the user agreed, with the notes in a temporary file:')
  // --latest=false: the release GitHub calls the latest is what every installed Windows copy asks for.
  console.log(`gh release create ${tagOf(version)} --repo ${SLUG} --target ${run(['git', 'rev-parse', 'HEAD'])} --latest=false --title "Kaleido ${version}（Mac）" --notes-file <notes> ${upload.join(' ')}`)
}

/** Starts a packaged app's code with a temporary profile and no visible window (tests/packaged-smoke.cjs). */
function smoke(): void {
  const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version as string
  // Stops when the Electron binary here is not the version that was packaged.
  try { runtimeId(root, PLATFORM) } catch (error) { fail((error as Error).message) }
  const dir = mkdtempSync(join(tmpdir(), 'kaleido-smoke-'))
  const given = process.argv.find(arg => arg.startsWith('--asar='))?.slice('--asar='.length)
  let asar: string
  if (given) {
    asar = resolve(root, given)
    if (!existsSync(asar)) fail(`${asar} is missing`)
  } else {
    // The bundle to be uploaded is the packaged app.asar, gzipped: what starts here is what a Mac will download.
    const bundle = join(root, DIST, bundleFileName(version))
    if (!existsSync(bundle)) fail(`${DIST}/${bundleFileName(version)} is missing: run bun run package:code:mac first, or name a packaged archive with --asar=<file>`)
    mkdirSync(join(dir, 'code'))
    asar = join(dir, 'code', 'app.asar')
    writeFileSync(asar, gunzipSync(readFileSync(bundle)))
  }
  const profile = join(dir, 'profile')
  mkdirSync(profile)
  const electron = createRequire(import.meta.url)('electron') as string
  const env: Record<string, string | undefined> = { ...process.env, KALEIDO_SMOKE_ASAR: asar, KALEIDO_SMOKE_DIR: profile, KALEIDO_SMOKE_VERSION: version }
  delete env.ELECTRON_RUN_AS_NODE
  const result = Bun.spawnSync([electron, '--mute-audio', join(root, 'tests/packaged-smoke.cjs')],
    { cwd: root, env, stdout: 'inherit', stderr: 'inherit', timeout: 90_000 })
  // Before `fail`, which exits at once. Chromium may hold its profile for a moment after the exit.
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }) } catch { console.log(`left ${dir}`) }
  if (result.exitCode !== 0) fail(`the packaged app's smoke check failed (exit ${result.exitCode ?? 'timeout'})`)
}

async function verify(version: string): Promise<void> {
  const tag = tagOf(version)
  const latest = latestRelease()
  // Windows copies read no version in a Mac tag, so they would be told there is nothing new until this is undone.
  if (line.version(latest.tag_name)) fail(`releases/latest is ${latest.tag_name}, a Mac release: Windows copies see no update. Mark the newest Windows release as the latest again (gh release edit v<version> --latest)`)
  const release = JSON.parse(run(['gh', 'api', `repos/${SLUG}/releases/tags/${tag}`]))
  if (release.draft || release.prerelease) fail(`${tag} is a draft or a pre-release; the app passes those over`)
  const earlier = macVersions().filter(other => newerVersion(version, other))[0]
  // The Mac's first release has nothing before it: the files are tried as an installation of 0.0.0 would take them.
  const previous = earlier ?? '0.0.0'
  const dir = mkdtempSync(join(tmpdir(), 'kaleido-release-'))
  try {
    run(['gh', 'release', 'download', tag, '--repo', SLUG, '-D', join(dir, 'files')])
    const listed = readFileSync(join(dir, 'files', `SHA256SUMS-${version}.txt`), 'utf8').trim().split('\n').map(row => row.trim().split(/\s+/))
    for (const [hash, name] of listed) {
      if (sha256(readFileSync(join(dir, 'files', name))) !== hash) fail(`${name} on GitHub does not match SHA256SUMS-${version}.txt`)
      const local = join(root, DIST, name)
      if (existsSync(local) && sha256(readFileSync(local)) !== hash) fail(`${DIST}/${name} differs from the uploaded file`)
    }
    const manifest = readSigned(readFileSync(join(dir, 'files', line.manifest(version)), 'utf8'), UPDATE_PUBLIC_KEY) ?? fail('the uploaded manifest does not verify')
    const ask = (current: string, runtime: string) => new UpdateChecker({ file: join(dir, `check-${current}-${runtime}.json`), current, platform: PLATFORM, bundles: { runtime, publicKey: UPDATE_PUBLIC_KEY, platform: PLATFORM } }).check(REPOSITORY, true)
    const same = await ask(previous, manifest.runtime)
    if (same.latest !== version || same.code?.size !== manifest.size) fail(`${previous} with runtime ${manifest.runtime} is not offered ${version} in the app (${JSON.stringify(same)})`)
    const other = await ask(previous, '0'.repeat(16))
    if (other.latest !== version || other.code) fail(`another runtime should get the release page only (${JSON.stringify(other)})`)
    const current = await ask(version, manifest.runtime)
    if (current.latest) fail(`${version} itself is offered ${current.latest}`)
    // What a Windows copy is told now that this Mac release is out: the release GitHub calls the latest, as before.
    const windows = await new UpdateChecker({ file: join(dir, 'check-windows.json'), current: '0.0.0', platform: 'win32', source: 'github' }).check(REPOSITORY, true)
    if (windows.url !== latest.html_url || windows.latest !== latest.tag_name.replace(/^v/, '')) fail(`a Windows copy should still be shown ${latest.tag_name} (${JSON.stringify(windows)})`)
    const updates = join(dir, 'updates'), deps = { dir: updates, runtime: manifest.runtime, publicKey: UPDATE_PUBLIC_KEY, platform: PLATFORM, fs: plainFs() }
    const started = performance.now()
    await new UpdateInstaller({ ...deps, current: previous }).download(REPOSITORY, tag)
    const chosen = chooseBundle({ ...deps, baseVersion: previous })
    if (chosen.version !== version) fail(`after the download the start-up choice is ${chosen.version ?? 'the installed package'}, not ${version}`)
    console.log([
      `releases/latest is still ${latest.tag_name}, and a Windows copy is shown that one; ${tag} is published; ${listed.length} uploaded files match SHA256SUMS-${version}.txt${existsSync(join(root, DIST)) ? ` and ${DIST}/` : ''}.`,
      `${earlier ?? 'An installation older than this first release'} with runtime ${manifest.runtime} is offered ${version} in the app (${manifest.size} bytes); another runtime gets the release page; ${version} is offered nothing.`,
      `Downloaded as ${previous} in ${((performance.now() - started) / 1000).toFixed(2)} s: signature and both SHA-256 pass, and the start-up choice takes ${version} (archive ${manifest.asarSize} bytes).`,
      'Not covered here: a packaged Mac application doing this itself. Ask the user to update one and say so in the record.',
    ].join('\n'))
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

export async function releaseMac(command: string | undefined, version: string | undefined): Promise<void> {
  if (command === 'unreleased') unreleased()
  else if (command === 'version') checkVersion(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version)
  else if (command === 'check') check()
  else if (command === 'sums' && version) sums(version)
  else if (command === 'smoke') smoke()
  else if (command === 'verify' && version && /^\d+\.\d+\.\d+$/.test(version)) await verify(version)
  else fail('with --mac use unreleased, version, check [--no-tests], sums <version>, smoke [--asar=<file>] or verify <version>; the mirror holds Windows releases only')
}

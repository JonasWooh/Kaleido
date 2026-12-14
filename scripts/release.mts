// The release steps a script can do or check; AGENTS.md「提交与发布」 and 「macOS 分支」 keep the decisions (whether to release, code bundle or
// whole packages, the notes). Uses git and an authenticated gh.
//   bun scripts/release.mts unreleased          what is on origin/main and not in the latest release
//   bun scripts/release.mts check [--no-tests]  before the version commit: clean, pushed, `bun run test:all`, and
//                                               whether a code bundle is enough (same runtime as the latest release)
//   bun scripts/release.mts sums <version>      after packaging: the manifest verifies, matches this checkout's
//                                               runtime and the bundle; writes dist/SHA256SUMS-<version>.txt
//   bun scripts/release.mts verify <version>    after publishing: releases/latest is it, the uploaded files match their
//                                               sums and dist/, and the app's own check, download and start-up choice
//                                               (src/main/update-check.ts, update-install.ts, code-bundle.ts) accept it
//
// `--mac` with any of them: the Mac's own line of releases instead (src/main/update-check.ts `releaseLine`). The Mac is
// released from origin/macos-port as `mac-v<version>`, never marked as the latest release, with its files in dist/mac/
// and its record in docs/release-mac-<version>.md; `verify --mac` checks that releases/latest is still the Windows
// release and that the app on a Mac finds this one by its tag. Without the option everything is as on `main`, and
// `check` refuses a checkout that is not origin/main: Windows is never released from the Mac's branch.
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { runtimeId } from './runtime-id.mts'
import { chooseBundle, newerVersion, plainFs, readSigned } from '../src/main/code-bundle'
import { UpdateChecker, releaseLine } from '../src/main/update-check'
import { UpdateInstaller } from '../src/main/update-install'
import { UPDATE_PUBLIC_KEY } from '../src/main/update-key'

const root = resolve(import.meta.dirname, '..')
const REPOSITORY = readFileSync(join(root, 'src/renderer/src/repository.ts'), 'utf8').match(/'(https:\/\/github\.com\/[\w.-]+\/[\w.-]+)'/)![1]
const SLUG = REPOSITORY.replace('https://github.com/', '')

const args = process.argv.slice(2).filter(arg => arg !== '--mac' && arg !== '--no-tests')
const MAC = process.argv.includes('--mac')
/** What differs between the two lines of releases. The tags and the manifest's name are the app's own (`releaseLine`). */
const LINE = MAC ? {
  platform: 'darwin' as const, branch: 'origin/macos-port', tag: (version: string) => `mac-v${version}`, dist: 'dist/mac',
  record: (version: string) => `docs/release-mac-${version}.md`, title: (version: string) => `Kaleido ${version}（Mac）`,
  packages: (version: string) => ['arm64', 'x64'].flatMap(arch => [`Kaleido-${version}-mac-${arch}.dmg`, `Kaleido-${version}-mac-${arch}.zip`]),
  code: 'bun run package:code:mac', whole: 'bun run package:mac on a Mac, its DMG and ZIP files copied into dist/mac/, and bun run package:code:mac here',
} : {
  platform: 'win32' as const, branch: 'origin/main', tag: (version: string) => `v${version}`, dist: 'dist',
  record: (version: string) => `docs/release-${version}.md`, title: (version: string) => `Kaleido ${version}`,
  packages: (version: string) => [`Kaleido-${version}-win-x64.zip`, `Kaleido-${version}-win-x64-Setup.exe`],
  code: 'bun run package:code', whole: 'bun run package',
}
const line = releaseLine(LINE.platform)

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
const assets = (version: string): string[] => [`Kaleido-${version}-code.asar.gz`, line.manifest(version), ...LINE.packages(version)]
const releases = (): { tagName: string, isDraft: boolean, isPrerelease: boolean }[] => JSON.parse(run(['gh', 'release', 'list', '--limit', '20', '--json', 'tagName,isDraft,isPrerelease']))
/** The release GitHub calls the latest: the Windows line's, whatever line this run is about. */
const latestRelease = (): { tag_name: string, html_url: string, draft: boolean, prerelease: boolean } => JSON.parse(run(['gh', 'api', `repos/${SLUG}/releases/latest`]))
/** The Mac's published versions, newest first: its tags are found by name, since none of them is the latest release. */
const macVersions = (): string[] => (JSON.parse(run(['gh', 'api', `repos/${SLUG}/git/matching-refs/tags/mac-v?per_page=100`])) as { ref: string }[])
  .map(item => releaseLine('darwin').version(item.ref.replace('refs/tags/', ''))).filter(Boolean).sort((a, b) => newerVersion(a, b) ? -1 : 1)
/** The newest release of the line this run is about; none before the Mac's first. */
const latestTag = (): string | undefined => MAC ? macVersions().map(LINE.tag)[0] : latestRelease().tag_name
const fetchTags = (): void => { run(['git', 'fetch', '--quiet', '--tags', 'origin']) }

function unreleased(): void {
  fetchTags()
  const tag = latestTag()
  if (!tag) return console.log(`No Mac release yet: everything on ${LINE.branch} is unreleased.`)
  const log = run(['git', 'log', '--oneline', `${tag}..${LINE.branch}`])
  console.log(log ? `Pushed, not released (since ${tag}):\n${log}` : `Everything on ${LINE.branch} is in ${tag}.`)
}

function check(): void {
  fetchTags()
  const problems = [
    ...run(['git', 'status', '--porcelain']) ? ['the working tree is not clean'] : [],
    ...run(['git', 'rev-parse', 'HEAD']) !== run(['git', 'rev-parse', LINE.branch]) ? [`HEAD is not ${LINE.branch}: push what is to be released, or pull what is already there`] : [],
  ]
  const tag = latestTag()
  console.log(tag ? `Since ${tag}:\n${run(['git', 'log', '--oneline', `${tag}..HEAD`]) || '(nothing)'}` : 'No Mac release yet: this would be the first.')
  const local = runtimeId(root, LINE.platform)
  const listed = tag ? Bun.spawnSync(['gh', 'release', 'download', tag, '-p', line.manifest('*'), '-O', '-'], { cwd: root, env: process.env, stdout: 'pipe', stderr: 'pipe' }) : undefined
  const previous = listed?.exitCode === 0 ? readSigned(listed.stdout.toString(), UPDATE_PUBLIC_KEY)?.runtime : undefined
  if (previous === local) console.log(`Runtime ${local}, the same as ${tag}: release a code bundle only (${LINE.code}).`)
  else console.log(`Runtime ${local}, ${tag ?? 'the line'} has ${previous ?? 'no code bundle'}: whole packages (${LINE.whole}), and every installed copy has to be reinstalled. Ask the user before releasing.`)
  if (MAC) console.log('The tests below run on this computer. A Mac release also needs `bun run test:all` passed on a Mac at this commit: ask the user.')
  if (problems.length) fail(problems.join('; '))
  if (process.argv.includes('--no-tests')) return
  const tests = Bun.spawnSync(['bun', 'run', 'test:all'], { cwd: root, env: process.env, stdout: 'inherit', stderr: 'inherit' })
  if (tests.exitCode !== 0) fail('bun run test:all failed')
}

function sums(version: string): void {
  // The version commit: the version and where the README and the release record name it.
  const readme = readFileSync(join(root, 'README.md'), 'utf8')
  const named = MAC
    ? [...!readme.includes(`Mac 当前版本 \`${version}\``) ? ['README「平台与发行状态」Mac 当前版本'] : []]
    : [...!readme.includes(`badge/version-${version}-`) ? ['README version badge'] : [], ...!readme.includes(`当前版本 \`${version}\``) ? ['README「平台与发行状态」当前版本'] : []]
  const missing = [
    ...JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version !== version ? ['package.json version'] : [],
    ...named,
    ...!existsSync(join(root, LINE.record(version))) ? [LINE.record(version)] : [],
  ]
  if (missing.length) fail(`the version commit does not name ${version} in: ${missing.join(', ')}`)
  // A Mac's version only has to be higher than the Mac's last one; it need not be the number `main` is at.
  const published = MAC ? macVersions()[0] : undefined
  if (published && !newerVersion(version, published)) fail(`${LINE.tag(published)} is published: the next Mac version has to be higher than ${published}`)
  const dist = join(root, LINE.dist), present = assets(version).filter(name => existsSync(join(dist, name)))
  const [bundleName, manifestName] = assets(version)
  if (!present.includes(bundleName) || !present.includes(manifestName)) fail(`${LINE.dist}/ has no code bundle of ${version}: ${LINE.code} first`)
  const manifest = readSigned(readFileSync(join(dist, manifestName), 'utf8'), UPDATE_PUBLIC_KEY) ?? fail(`${manifestName} does not verify with the key in src/main/update-key.ts`)
  if (manifest.version !== version) fail(`${manifestName} is for ${manifest.version}`)
  const local = runtimeId(root, LINE.platform)
  if (manifest.runtime !== local) fail(`${manifestName} says runtime ${manifest.runtime}, this checkout is ${local}`)
  const bundle = readFileSync(join(dist, bundleName))
  if (bundle.length !== manifest.size || sha256(bundle) !== manifest.sha256) fail(`${bundleName} is not the file its manifest describes`)
  const file = join(dist, `SHA256SUMS-${version}.txt`)
  writeFileSync(file, present.map(name => `${sha256(readFileSync(join(dist, name)))}  ${name}`).join('\n') + '\n')
  const upload = [...present, `SHA256SUMS-${version}.txt`].map(name => `${LINE.dist}/${name}`)
  // Whole packages go into the release only if they are here: one that was forgotten is not missed by anything later.
  const absent = LINE.packages(version).filter(name => !present.includes(name))
  console.log(absent.length ? `Not in ${LINE.dist}/, so not in this release: ${absent.join(', ')}. Right for a code bundle only; for whole packages, put them there and run this again.` : `All whole packages of ${version} are in ${LINE.dist}/.`)
  console.log(`Runtime ${manifest.runtime}, bundle ${(manifest.size / 1048576).toFixed(2)} MB. After the user agreed, with the notes in a temporary file:`)
  // --latest=false: the release GitHub calls the latest is what every installed Windows copy asks for.
  console.log(`gh release create ${LINE.tag(version)} --target ${run(['git', 'rev-parse', 'HEAD'])}${MAC ? ' --latest=false' : ''} --title "${LINE.title(version)}" --notes-file <notes> ${upload.join(' ')}`)
}

async function verify(version: string): Promise<void> {
  const tag = LINE.tag(version)
  const latest = latestRelease()
  if (MAC) {
    // Windows copies read no version in a Mac tag, so they would be told there is nothing new until this is undone.
    if (line.version(latest.tag_name)) fail(`releases/latest is ${latest.tag_name}, a Mac release: Windows copies see no update. Mark the newest Windows release as the latest again (gh release edit v<version> --latest)`)
    const release = JSON.parse(run(['gh', 'api', `repos/${SLUG}/releases/tags/${tag}`]))
    if (release.draft || release.prerelease) fail(`${tag} is a draft or a pre-release; the app passes those over`)
  } else {
    if (latest.tag_name !== tag) fail(`releases/latest is ${latest.tag_name}, not ${tag}`)
    if (latest.draft || latest.prerelease) fail(`${tag} is a draft or a pre-release; the app reads releases/latest only`)
  }
  const earlier = (MAC ? macVersions() : releases().map(release => release.tagName.replace(/^v/, ''))).filter(other => newerVersion(version, other)).sort((a, b) => newerVersion(a, b) ? -1 : 1)[0]
  // The Mac's first release has nothing before it: the files are tried as an installation of 0.0.0 would take them.
  const previous = earlier ?? (MAC ? '0.0.0' : fail(`no release before ${tag} to update from`))
  const dir = mkdtempSync(join(tmpdir(), 'kaleido-release-'))
  try {
    run(['gh', 'release', 'download', tag, '-D', join(dir, 'files')])
    const listed = readFileSync(join(dir, 'files', `SHA256SUMS-${version}.txt`), 'utf8').trim().split('\n').map(row => row.trim().split(/\s+/))
    for (const [hash, name] of listed) {
      if (sha256(readFileSync(join(dir, 'files', name))) !== hash) fail(`${name} on GitHub does not match SHA256SUMS-${version}.txt`)
      const local = join(root, LINE.dist, name)
      if (existsSync(local) && sha256(readFileSync(local)) !== hash) fail(`${LINE.dist}/${name} differs from the uploaded file`)
    }
    const manifest = readSigned(readFileSync(join(dir, 'files', line.manifest(version)), 'utf8'), UPDATE_PUBLIC_KEY) ?? fail('the uploaded manifest does not verify')
    const platform = LINE.platform
    const ask = (current: string, runtime: string) => new UpdateChecker({ file: join(dir, `check-${current}-${runtime}.json`), current, platform, bundles: { runtime, publicKey: UPDATE_PUBLIC_KEY, platform } }).check(REPOSITORY, true)
    const same = await ask(previous, manifest.runtime)
    if (same.latest !== version || same.code?.size !== manifest.size) fail(`${previous} with runtime ${manifest.runtime} is not offered ${version} in the app (${JSON.stringify(same)})`)
    const other = await ask(previous, '0'.repeat(16))
    if (other.latest !== version || other.code) fail(`another runtime should get the release page only (${JSON.stringify(other)})`)
    const current = await ask(version, manifest.runtime)
    if (current.latest) fail(`${version} itself is offered ${current.latest}`)
    // What a Windows copy is told now that this Mac release is out: the release GitHub calls the latest, as before.
    const windows = MAC ? await new UpdateChecker({ file: join(dir, 'check-windows.json'), current: '0.0.0', platform: 'win32' }).check(REPOSITORY, true) : undefined
    if (windows && (windows.url !== latest.html_url || windows.latest !== latest.tag_name.replace(/^v/, ''))) fail(`a Windows copy should still be shown ${latest.tag_name} (${JSON.stringify(windows)})`)
    const updates = join(dir, 'updates'), deps = { dir: updates, runtime: manifest.runtime, publicKey: UPDATE_PUBLIC_KEY, platform, fs: plainFs() }
    const started = performance.now()
    await new UpdateInstaller({ ...deps, current: previous }).download(REPOSITORY, tag)
    const chosen = chooseBundle({ ...deps, baseVersion: previous })
    if (chosen.version !== version) fail(`after the download the start-up choice is ${chosen.version ?? 'the installed package'}, not ${version}`)
    console.log([
      `${MAC ? `releases/latest is still ${latest.tag_name}, and a Windows copy is shown that one; ${tag} is published` : `releases/latest is ${tag}`}; ${listed.length} uploaded files match SHA256SUMS-${version}.txt${existsSync(join(root, LINE.dist)) ? ` and ${LINE.dist}/` : ''}.`,
      `${earlier ?? 'An installation older than this first release'} with runtime ${manifest.runtime} is offered ${version} in the app (${manifest.size} bytes); another runtime gets the release page; ${version} is offered nothing.`,
      `Downloaded as ${previous} in ${((performance.now() - started) / 1000).toFixed(2)} s: signature and both SHA-256 pass, and the start-up choice takes ${version} (archive ${manifest.asarSize} bytes).`,
      ...MAC ? ['Not covered here: a packaged Mac application doing this itself. Ask the user to update one and say so in the record.'] : [],
    ].join('\n'))
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

const [command, version] = args
if (command === 'unreleased') unreleased()
else if (command === 'check') check()
else if (command === 'sums' && version) sums(version)
else if (command === 'verify' && version) await verify(version)
else fail('use unreleased, check [--no-tests], sums <version> or verify <version>; add --mac for the Mac\'s releases')

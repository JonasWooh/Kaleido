// The release steps a script can do or check; AGENTS.md「发布」 keeps the decisions (whether to release, code bundle or
// whole packages, the notes). Uses git and an authenticated gh.
//   bun scripts/release.mts unreleased          what is on origin/main and not in the latest release
//   bun scripts/release.mts version             check the version commit locally, without packaging
//   bun scripts/release.mts check [--no-tests]  before the version commit: clean, pushed, `bun run test:all`, and
//                                               whether installed copies can still use the in-app update
//   bun scripts/release.mts sums <version>      after packaging: the manifest verifies, matches this checkout's
//                                               runtime and the bundle; all four files are one `bun run package` of
//                                               HEAD with a clean tree, and the ZIP's app.asar is the manifest's;
//                                               writes dist/SHA256SUMS-<version>.txt
//   bun scripts/release.mts smoke               after packaging: start dist/win-unpacked's app.asar the way the package
//                                               does, with a temporary profile and no visible window
//   bun scripts/release.mts mirror <version>    sync the current stable GitHub release to CNB using the local CLI login
//   bun scripts/release.mts verify <version>    after publishing: both sources serve this version, the files match their
//                                               sums and dist/, and the app's own check, download and start-up choice
//                                               (src/main/update-check.ts, update-install.ts, code-bundle.ts) accept it
//
// `--mac` with unreleased, version, check, sums, smoke or verify: the Mac's own line of releases instead
// (scripts/release-mac.mts). Without the option everything here is as on `main`, and `check` refuses a checkout that is
// not origin/main: Windows is never released from the Mac's branch.
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { runtimeId } from './runtime-id.mts'
import { type BuildStamp, buildProblems, buildStampName, missingDownloadLinks, releaseAssets, releasedRuntime } from './release-assets.mts'
import { chooseBundle, newerVersion, plainFs, readSigned } from '../src/main/code-bundle'
import { UpdateChecker } from '../src/main/update-check'
import { UpdateInstaller } from '../src/main/update-install'
import { UPDATE_PUBLIC_KEY } from '../src/main/update-key'
import { CNB_REPOSITORY } from '../src/main/update-mirror'
import { mirrorRelease, verifiedFiles, verifyMirrorFiles } from './cnb-mirror.mts'

const root = resolve(import.meta.dirname, '..')
const REPOSITORY = readFileSync(join(root, 'src/renderer/src/repository.ts'), 'utf8').match(/'(https:\/\/github\.com\/[\w.-]+\/[\w.-]+)'/)![1]
const SLUG = REPOSITORY.replace('https://github.com/', '')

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
const releases = (): { tagName: string, isDraft: boolean, isPrerelease: boolean }[] => JSON.parse(run(['gh', 'release', 'list', '--repo', SLUG, '--limit', '20', '--json', 'tagName,isDraft,isPrerelease']))
const latestTag = (): string => JSON.parse(run(['gh', 'api', `repos/${SLUG}/releases/latest`])).tag_name
const fetchTags = (): void => { run(['git', 'fetch', '--quiet', '--tags', 'origin']) }

function unreleased(): void {
  fetchTags()
  const tag = latestTag(), log = run(['git', 'log', '--oneline', `${tag}..origin/main`])
  console.log(log ? `Pushed, not released (since ${tag}):\n${log}` : `Everything on origin/main is in ${tag}.`)
}

function check(): void {
  fetchTags()
  const problems = [
    ...run(['git', 'status', '--porcelain']) ? ['the working tree is not clean'] : [],
    ...run(['git', 'rev-parse', 'HEAD']) !== run(['git', 'rev-parse', 'origin/main']) ? ['HEAD is not origin/main: push what is to be released, or pull what is already there'] : [],
  ]
  const tag = latestTag()
  console.log(`Since ${tag}:\n${run(['git', 'log', '--oneline', `${tag}..HEAD`]) || '(nothing)'}`)
  const local = runtimeId(root)
  // Only a release without a manifest means "no code bundle"; a failed download or a manifest that does not verify stops
  // here, instead of reading as "every installed copy has to reinstall".
  const assets = (JSON.parse(run(['gh', 'release', 'view', tag, '--repo', SLUG, '--json', 'assets'])).assets as { name: string }[]).map(asset => asset.name)
  let previous: string | null
  try { previous = releasedRuntime(assets, name => run(['gh', 'release', 'download', tag, '--repo', SLUG, '-p', name, '-O', '-']), UPDATE_PUBLIC_KEY) }
  catch (error) { fail(`${tag}: ${(error as Error).message}`) }
  if (previous === local) console.log(`Runtime ${local}, the same as ${tag}: build Setup, ZIP and the compatible in-app update with bun run package.`)
  else console.log(`Runtime ${local}, ${tag} has ${previous ?? 'no code bundle'}: whole packages (bun run package), and every installed copy has to be reinstalled. Ask the user before releasing.`)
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
    ...!readme.includes(`badge/version-${version}-`) ? ['README version badge'] : [],
    ...!readme.includes(`当前版本 \`${version}\``) ? ['README「下载与安装」当前版本'] : [],
    ...missingDownloadLinks(readme, version, [REPOSITORY, `${CNB_REPOSITORY}/-`]),
    ...!existsSync(join(root, 'docs', `release-${version}.md`)) ? [`docs/release-${version}.md`] : [],
  ]
  if (missing.length) fail(`the version commit does not name ${version} in: ${missing.join(', ')}`)
}

function sums(version: string): void {
  checkVersion(version)
  const dist = join(root, 'dist')
  const present = releaseAssets(version, name => {
    const file = statSync(join(dist, name), { throwIfNoEntry: false })
    return !!file?.isFile() && file.size > 0
  })
  const [bundleName, manifestName] = present
  const manifest = readSigned(readFileSync(join(dist, manifestName), 'utf8'), UPDATE_PUBLIC_KEY) ?? fail(`${manifestName} does not verify with the key in src/main/update-key.ts`)
  if (manifest.version !== version) fail(`${manifestName} is for ${manifest.version}`)
  const local = runtimeId(root)
  if (manifest.runtime !== local) fail(`${manifestName} says runtime ${manifest.runtime}, this checkout is ${local}`)
  const bundle = readFileSync(join(dist, bundleName))
  if (bundle.length !== manifest.size || sha256(bundle) !== manifest.sha256) fail(`${bundleName} is not the file its manifest describes`)
  // All four from one `bun run package` of the commit the release will be tagged at (GPL: the source of every package).
  const stampFile = join(dist, buildStampName(version))
  const stamp = existsSync(stampFile) ? JSON.parse(readFileSync(stampFile, 'utf8')) as BuildStamp : undefined
  // Windows' own tar (bsdtar) reads ZIP; a GNU tar earlier on PATH (Git's) does not.
  const tar = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar'
  const zip = Bun.spawnSync([tar, '-xOf', join(dist, present[2]), 'resources/app.asar'], { cwd: root, stdout: 'pipe', stderr: 'pipe' })
  if (zip.exitCode !== 0 || !zip.stdout.length) fail(`cannot read resources/app.asar from ${present[2]}: ${zip.stderr.toString().trim()}`)
  const hashes = Object.fromEntries(present.map(name => [name, sha256(readFileSync(join(dist, name)))]))
  const problems = buildProblems(version, stamp, { commit: run(['git', 'rev-parse', 'HEAD']), clean: !run(['git', 'status', '--porcelain']),
    manifestAsar: manifest.asarSha256, zipAsar: sha256(zip.stdout), files: hashes })
  if (problems.length) fail(problems.join('; '))
  const file = join(dist, `SHA256SUMS-${version}.txt`)
  writeFileSync(file, present.map(name => `${hashes[name]}  ${name}`).join('\n') + '\n')
  const upload = [...present, `SHA256SUMS-${version}.txt`].map(name => `dist/${name}`)
  console.log(`Runtime ${manifest.runtime}, bundle ${(manifest.size / 1048576).toFixed(2)} MB, packaged from ${stamp!.commit.slice(0, 8)} with a clean tree.`)
  console.log('Start the packaged code once: bun run release smoke')
  console.log('After the user agreed, with the notes in a temporary file:')
  console.log(`gh release create ${`v${version}`} --target ${run(['git', 'rev-parse', 'HEAD'])} --title "Kaleido ${version}" --notes-file <notes> ${upload.join(' ')} && bun run release mirror ${version}`)
}

/** Starts the packaged app's code with a temporary profile and no visible window (tests/packaged-smoke.cjs). */
function smoke(): void {
  const asar = join(root, 'dist/win-unpacked/resources/app.asar')
  if (!existsSync(asar)) fail('dist/win-unpacked/resources/app.asar is missing: run bun run package first')
  const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version as string
  const stampFile = join(root, 'dist', buildStampName(version))
  if (existsSync(stampFile) && (JSON.parse(readFileSync(stampFile, 'utf8')) as BuildStamp).asarSha256 !== sha256(readFileSync(asar))) {
    fail(`dist/win-unpacked is not the build of the ${version} release files (bun run package:code since?): run bun run package again`)
  }
  // Stops when the Electron binary here is not the version that was packaged.
  try { runtimeId(root) } catch (error) { fail((error as Error).message) }
  const electron = createRequire(import.meta.url)('electron') as string
  const dir = mkdtempSync(join(tmpdir(), 'kaleido-smoke-'))
  const env: Record<string, string | undefined> = { ...process.env, KALEIDO_SMOKE_ASAR: asar, KALEIDO_SMOKE_DIR: dir, KALEIDO_SMOKE_VERSION: version }
  delete env.ELECTRON_RUN_AS_NODE
  const result = Bun.spawnSync([electron, '--mute-audio', join(root, 'tests/packaged-smoke.cjs')],
    { cwd: root, env, stdout: 'inherit', stderr: 'inherit', windowsHide: true, timeout: 90_000 })
  // Before `fail`, which exits at once. Chromium may hold its profile for a moment after the exit.
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }) } catch { console.log(`left ${dir}`) }
  if (result.exitCode !== 0) fail(`the packaged app's smoke check failed (exit ${result.exitCode ?? 'timeout'})`)
}

async function verify(version: string, sync = false): Promise<void> {
  const tag = `v${version}`
  const latest = JSON.parse(run(['gh', 'api', `repos/${SLUG}/releases/latest`]))
  if (latest.tag_name !== tag) fail(`releases/latest is ${latest.tag_name}, not ${tag}`)
  if (latest.draft || latest.prerelease) fail(`${tag} is a draft or a pre-release; the app reads releases/latest only`)
  const previous = releases().map(release => release.tagName.replace(/^v/, '')).filter(other => newerVersion(version, other)).sort((a, b) => newerVersion(a, b) ? -1 : 1)[0]
  if (!previous) fail(`no release before ${tag} to update from`)
  const dir = mkdtempSync(join(tmpdir(), 'kaleido-release-'))
  try {
    const folder = join(dir, 'files')
    run(['gh', 'release', 'download', tag, '--repo', SLUG, '-D', folder, '-p', `Kaleido-${version}-*`, '-p', `SHA256SUMS-${version}.txt`])
    const files = verifiedFiles(version, latest, folder)
    for (const [name, bytes] of files) {
      if (name === 'latest.json') continue
      const local = join(root, 'dist', name)
      if (existsSync(local) && sha256(readFileSync(local)) !== sha256(bytes)) fail(`dist/${name} differs from the uploaded file`)
    }
    if (sync) return await mirrorRelease(latest, files, REPOSITORY, dir)
    await verifyMirrorFiles(tag, files)
    const manifest = readSigned(readFileSync(join(dir, 'files', `Kaleido-${version}-update.json`), 'utf8'), UPDATE_PUBLIC_KEY) ?? fail('the uploaded manifest does not verify')
    for (const source of ['github', 'cnb'] as const) {
      const mirror = { repository: CNB_REPOSITORY!, publicKey: UPDATE_PUBLIC_KEY }
      const ask = (current: string, runtime: string) => new UpdateChecker({ file: join(dir, `check-${source}-${current}-${runtime}.json`), current, source, mirror, bundles: { runtime, publicKey: UPDATE_PUBLIC_KEY } }).check(REPOSITORY, true)
      const same = await ask(previous, manifest.runtime)
      if (same.latest !== version || same.code?.size !== manifest.size) fail(`${previous} with runtime ${manifest.runtime} is not offered ${version} in the app (${JSON.stringify(same)})`)
      const other = await ask(previous, '0'.repeat(16))
      if (other.latest !== version || other.code) fail(`another runtime should get the release page only (${JSON.stringify(other)})`)
      const current = await ask(version, manifest.runtime)
      if (current.latest) fail(`${version} itself is offered ${current.latest}`)
      const updates = join(dir, source), deps = { dir: updates, runtime: manifest.runtime, publicKey: UPDATE_PUBLIC_KEY, fs: plainFs() }
      const started = performance.now()
      await new UpdateInstaller({ ...deps, mirror: mirror.repository, current: previous }).download(REPOSITORY, tag, source)
      const chosen = chooseBundle({ ...deps, baseVersion: previous })
      if (chosen.version !== version) fail(`after the download the start-up choice is ${chosen.version ?? 'the installed package'}, not ${version}`)
      console.log([
        `${source} serves ${tag}, ${files.size - 2} files match SHA256SUMS-${version}.txt.`,
        `${previous} with runtime ${manifest.runtime} is offered ${version} in the app (${manifest.size} bytes); another runtime gets the release page; ${version} is offered nothing.`,
        `Downloaded as ${previous} in ${((performance.now() - started) / 1000).toFixed(2)} s: signature and both SHA-256 pass, and the start-up choice takes ${version} (archive ${manifest.asarSize} bytes).`,
      ].join('\n'))
    }
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

const [command, version] = process.argv.slice(2).filter(arg => !arg.startsWith('--'))
if (process.argv.includes('--mac')) await (await import('./release-mac.mts')).releaseMac(command, version)
else if (command === 'unreleased') unreleased()
else if (command === 'version') checkVersion(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version)
else if (command === 'check') check()
else if (command === 'sums' && version) sums(version)
else if (command === 'smoke') smoke()
else if ((command === 'verify' || command === 'mirror') && version && /^\d+\.\d+\.\d+$/.test(version)) await verify(version, command === 'mirror')
else fail('use unreleased, version, check [--no-tests], sums <version>, smoke, mirror <version> or verify <version>')

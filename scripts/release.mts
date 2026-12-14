// The release steps a script can do or check; AGENTS.md「发布」 keeps the decisions (whether to release, code bundle or
// whole packages, the notes). Uses git and an authenticated gh.
//   bun scripts/release.mts unreleased          what is on origin/main and not in the latest release
//   bun scripts/release.mts check [--no-tests]  before the version commit: clean, pushed, `bun run test:all`, and
//                                               whether a code bundle is enough (same runtime as the latest release)
//   bun scripts/release.mts sums <version>      after packaging: the manifest verifies, matches this checkout's
//                                               runtime and the bundle; writes dist/SHA256SUMS-<version>.txt
//   bun scripts/release.mts verify <version>    after publishing: releases/latest is it, the uploaded files match their
//                                               sums and dist/, and the app's own check, download and start-up choice
//                                               (src/main/update-check.ts, update-install.ts, code-bundle.ts) accept it
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { runtimeId } from './runtime-id.mts'
import { chooseBundle, newerVersion, plainFs, readSigned } from '../src/main/code-bundle'
import { UpdateChecker } from '../src/main/update-check'
import { UpdateInstaller } from '../src/main/update-install'
import { UPDATE_PUBLIC_KEY } from '../src/main/update-key'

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
const assets = (version: string): string[] => [`Kaleido-${version}-code.asar.gz`, `Kaleido-${version}-update.json`, `Kaleido-${version}-win-x64.zip`, `Kaleido-${version}-win-x64-Setup.exe`]
const releases = (): { tagName: string, isDraft: boolean, isPrerelease: boolean }[] => JSON.parse(run(['gh', 'release', 'list', '--limit', '20', '--json', 'tagName,isDraft,isPrerelease']))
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
  const listed = Bun.spawnSync(['gh', 'release', 'download', tag, '-p', '*-update.json', '-O', '-'], { cwd: root, env: process.env, stdout: 'pipe', stderr: 'pipe' })
  const previous = listed.exitCode === 0 ? readSigned(listed.stdout.toString(), UPDATE_PUBLIC_KEY)?.runtime : undefined
  if (previous === local) console.log(`Runtime ${local}, the same as ${tag}: release a code bundle only (bun run package:code).`)
  else console.log(`Runtime ${local}, ${tag} has ${previous ?? 'no code bundle'}: whole packages (bun run package), and every installed copy has to be reinstalled. Ask the user before releasing.`)
  if (problems.length) fail(problems.join('; '))
  if (process.argv.includes('--no-tests')) return
  const tests = Bun.spawnSync(['bun', 'run', 'test:all'], { cwd: root, env: process.env, stdout: 'inherit', stderr: 'inherit' })
  if (tests.exitCode !== 0) fail('bun run test:all failed')
}

function sums(version: string): void {
  // The version commit: the version and where the README and the release record name it.
  const readme = readFileSync(join(root, 'README.md'), 'utf8')
  const missing = [
    ...JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version !== version ? ['package.json version'] : [],
    ...!readme.includes(`badge/version-${version}-`) ? ['README version badge'] : [],
    ...!readme.includes(`当前版本 \`${version}\``) ? ['README「平台与发行状态」当前版本'] : [],
    ...!existsSync(join(root, 'docs', `release-${version}.md`)) ? [`docs/release-${version}.md`] : [],
  ]
  if (missing.length) fail(`the version commit does not name ${version} in: ${missing.join(', ')}`)
  const dist = join(root, 'dist'), present = assets(version).filter(name => existsSync(join(dist, name)))
  const [bundleName, manifestName] = assets(version)
  if (!present.includes(bundleName) || !present.includes(manifestName)) fail(`dist/ has no code bundle of ${version}: bun run package:code (or package) first`)
  const manifest = readSigned(readFileSync(join(dist, manifestName), 'utf8'), UPDATE_PUBLIC_KEY) ?? fail(`${manifestName} does not verify with the key in src/main/update-key.ts`)
  if (manifest.version !== version) fail(`${manifestName} is for ${manifest.version}`)
  const local = runtimeId(root)
  if (manifest.runtime !== local) fail(`${manifestName} says runtime ${manifest.runtime}, this checkout is ${local}`)
  const bundle = readFileSync(join(dist, bundleName))
  if (bundle.length !== manifest.size || sha256(bundle) !== manifest.sha256) fail(`${bundleName} is not the file its manifest describes`)
  const file = join(dist, `SHA256SUMS-${version}.txt`)
  writeFileSync(file, present.map(name => `${sha256(readFileSync(join(dist, name)))}  ${name}`).join('\n') + '\n')
  const upload = [...present, `SHA256SUMS-${version}.txt`].map(name => `dist/${name}`)
  console.log(`Runtime ${manifest.runtime}, bundle ${(manifest.size / 1048576).toFixed(2)} MB. After the user agreed, with the notes in a temporary file:`)
  console.log(`gh release create ${`v${version}`} --target ${run(['git', 'rev-parse', 'HEAD'])} --title "Kaleido ${version}" --notes-file <notes> ${upload.join(' ')}`)
}

async function verify(version: string): Promise<void> {
  const tag = `v${version}`
  const latest = JSON.parse(run(['gh', 'api', `repos/${SLUG}/releases/latest`]))
  if (latest.tag_name !== tag) fail(`releases/latest is ${latest.tag_name}, not ${tag}`)
  if (latest.draft || latest.prerelease) fail(`${tag} is a draft or a pre-release; the app reads releases/latest only`)
  const previous = releases().map(release => release.tagName.replace(/^v/, '')).filter(other => newerVersion(version, other)).sort((a, b) => newerVersion(a, b) ? -1 : 1)[0]
  if (!previous) fail(`no release before ${tag} to update from`)
  const dir = mkdtempSync(join(tmpdir(), 'kaleido-release-'))
  try {
    run(['gh', 'release', 'download', tag, '-D', join(dir, 'files')])
    const listed = readFileSync(join(dir, 'files', `SHA256SUMS-${version}.txt`), 'utf8').trim().split('\n').map(line => line.trim().split(/\s+/))
    for (const [hash, name] of listed) {
      if (sha256(readFileSync(join(dir, 'files', name))) !== hash) fail(`${name} on GitHub does not match SHA256SUMS-${version}.txt`)
      const local = join(root, 'dist', name)
      if (existsSync(local) && sha256(readFileSync(local)) !== hash) fail(`dist/${name} differs from the uploaded file`)
    }
    const manifest = readSigned(readFileSync(join(dir, 'files', `Kaleido-${version}-update.json`), 'utf8'), UPDATE_PUBLIC_KEY) ?? fail('the uploaded manifest does not verify')
    const ask = (current: string, runtime: string) => new UpdateChecker({ file: join(dir, `check-${current}-${runtime}.json`), current, bundles: { runtime, publicKey: UPDATE_PUBLIC_KEY } }).check(REPOSITORY, true)
    const same = await ask(previous, manifest.runtime)
    if (same.latest !== version || same.code?.size !== manifest.size) fail(`${previous} with runtime ${manifest.runtime} is not offered ${version} in the app (${JSON.stringify(same)})`)
    const other = await ask(previous, '0'.repeat(16))
    if (other.latest !== version || other.code) fail(`another runtime should get the release page only (${JSON.stringify(other)})`)
    const current = await ask(version, manifest.runtime)
    if (current.latest) fail(`${version} itself is offered ${current.latest}`)
    const updates = join(dir, 'updates'), deps = { dir: updates, runtime: manifest.runtime, publicKey: UPDATE_PUBLIC_KEY, fs: plainFs() }
    const started = performance.now()
    await new UpdateInstaller({ ...deps, current: previous }).download(REPOSITORY, tag)
    const chosen = chooseBundle({ ...deps, baseVersion: previous })
    if (chosen.version !== version) fail(`after the download the start-up choice is ${chosen.version ?? 'the installed package'}, not ${version}`)
    console.log([
      `releases/latest is ${tag}; ${listed.length} uploaded files match SHA256SUMS-${version}.txt${existsSync(join(root, 'dist')) ? ' and dist/' : ''}.`,
      `${previous} with runtime ${manifest.runtime} is offered ${version} in the app (${manifest.size} bytes); another runtime gets the release page; ${version} is offered nothing.`,
      `Downloaded as ${previous} in ${((performance.now() - started) / 1000).toFixed(2)} s: signature and both SHA-256 pass, and the start-up choice takes ${version} (archive ${manifest.asarSize} bytes).`,
    ].join('\n'))
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

const [command, version] = process.argv.slice(2)
if (command === 'unreleased') unreleased()
else if (command === 'check') check()
else if (command === 'sums' && version) sums(version)
else if (command === 'verify' && version) await verify(version)
else fail('use unreleased, check [--no-tests], sums <version> or verify <version>')

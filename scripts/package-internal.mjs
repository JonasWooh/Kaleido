// `bun run package:internal`: an internal test build for testers, made before the project is public.
//
// Same app as `bun run package`, except that it does not name the repository (设置 → 关于 has no 项目主页 link and says
// 内部测试版). The packages go to dist/internal/ with `internal` in their names, so they cannot be mistaken for, or
// overwrite, a release in dist/. The script fails if the repository's address is found anywhere in what gets packaged.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const run = (args, env = {}) => {
  const result = spawnSync('bun', args, { cwd: root, stdio: 'inherit', windowsHide: true, env: { ...process.env, ...env } })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}
const files = dir => readdirSync(dir).flatMap(name => { const path = join(dir, name); return statSync(path).isDirectory() ? files(path) : [path] })
/** Files under `dir` that contain any of `needles` (bytes; app.asar stores its files uncompressed). */
const containing = (dir, needles) => files(dir).filter(path => { const data = readFileSync(path); return needles.some(needle => data.includes(needle)) })

// What must not be in the build: the repository as the app links to it, and as `git` knows it.
const linked = readFileSync(join(root, 'src/renderer/src/SettingsAbout.tsx'), 'utf8').match(/https:\/\/github\.com\/[\w.-]+\/[\w.-]+/)?.[0]
if (!linked) throw new Error('SettingsAbout.tsx no longer holds the repository address; update scripts/package-internal.mjs')
const remote = spawnSync('git', ['remote', 'get-url', 'origin'], { cwd: root, encoding: 'utf8', windowsHide: true }).stdout?.trim().replace(/\.git$/, '')
const needles = [...new Set([linked, remote].filter(Boolean).flatMap(address => [address, address.replace(/^https?:\/\//, '')]))]
// The owner's name alone as well: electron-builder writes `owner:` and `repo:` on lines of their own (see below).
needles.push(linked.split('/')[3])

run(['run', 'build'], { KALEIDO_INTERNAL: '1' })
const built = containing(join(root, 'out'), needles)
if (built.length) { console.error(`The build still names the repository:\n${built.join('\n')}`); process.exit(1) }

const output = join(root, 'dist/internal')
rmSync(output, { recursive: true, force: true })
// A configuration of its own, as a file: `publish: null` cannot be said on the command line. Without it electron-builder
// reads the GitHub remote from `git` and writes its owner and name into resources/app-update.yml and latest.yml
// (found 2026-12-02 in the first internal build).
const config = { ...JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).build }
config.publish = null
config.directories = { ...config.directories, output: 'dist/internal' }
config.win = { ...config.win, artifactName: 'Kaleido-${version}-internal-win-${arch}.${ext}' }
config.nsis = { ...config.nsis, artifactName: 'Kaleido-${version}-internal-win-${arch}-Setup.${ext}' }
const configFile = join(mkdtempSync(join(tmpdir(), 'kaleido-internal-config-')), 'electron-builder.json')
writeFileSync(configFile, JSON.stringify(config, null, 2))
try { run(['x', 'electron-builder', '--win', '--x64', '--config', configFile]) } finally { rmSync(join(configFile, '..'), { recursive: true, force: true }) }
// The debug file lists this machine's paths and is not for testers.
rmSync(join(output, 'builder-debug.yml'), { force: true })
const packaged = containing(output, needles).filter(path => !/\.(zip|exe|blockmap)$/.test(path) || path.includes('win-unpacked'))
if (packaged.length) { console.error(`The packaged app names the repository:\n${packaged.join('\n')}`); process.exit(1) }
console.log(`Internal test build → ${output} (checked: no repository address in the build or the packaged app)`)

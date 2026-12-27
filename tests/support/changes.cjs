// Turn a Git comparison into one plan for both --plan and the actual run.
const { execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const { existsSync, readFileSync, statSync } = require('node:fs')
const { join, resolve } = require('node:path')
const { isDeepStrictEqual } = require('node:util')
const { suiteReasons } = require('./suites.cjs')

const styleChecks = ['style-rules', 'style-scale', 'style-surface', 'palette', 'ui-text-rules'].map(name => 'tests/' + name + '.test.ts')
// Inputs read by a specific test. A helper can also select scenarios through suiteReasons.
const helperTests = [
  [/^tests\/support\/(cover|hover|page-probe)\.cjs$/, 'test-support'],
  [/^tests\/fixtures\/dynamics\/[^/]+\.json$/, 'dynamics'],
  [/^tests\/research\/stream-prefix\.ts$/, 'stream-prefix-research'],
  [/^tests\/research\/video-in-dom\/summary\.cjs$/, 'video-in-dom-summary'],
  [/^tests\/ui-text-known\.json$/, 'ui-text-rules'],
]
const docs = /^(README\.md|AGENTS\.md|docs\/.*\.(md|jpe?g|png|webp|svg|gif))$/i
const documentationOnly = files => files.every(file => docs.test(file))

// The runner can be Node or Bun. Use the same Bun import scanner in both cases.
function rendererTests(root, files) {
  if (typeof Bun !== 'undefined') return require('./renderer-tests.cjs')(root, files)
  return JSON.parse(execFileSync('bun', [join(__dirname, 'renderer-tests.cjs'), ...files], { cwd: root, encoding: 'utf8' }))
}

function planFor(files, { versionOnly = false, deleted = [], root = resolve(__dirname, '../..') } = {}) {
  const reasons = suiteReasons(files), tests = new Set(), full = []
  const web = []
  for (const file of files) {
    if (docs.test(file) || (file === 'package.json' && versionOnly)) continue
    const helper = helperTests.find(([pattern]) => pattern.test(file))
    if (deleted.includes(file)) {
      full.push(file)
    } else if (helper) {
      tests.add('tests/' + helper[1] + '.test.ts')
    } else if (/^src\/renderer\/.*\.css$/.test(file)) {
      for (const check of styleChecks) tests.add(check)
    } else if (/^src\/renderer\/src\/.*\.tsx?$/.test(file) && !file.endsWith('.d.ts')) {
      web.push(file)
    } else if (/^tests\/.*\.test\.ts$/.test(file)) {
      tests.add(file)
    } else if (!file.startsWith('tests/') || !Object.values(reasons).some(paths => paths.includes(file))) {
      // Unknown paths, removed unit tests, tools and source changes keep the entire fast suite.
      full.push(file)
    }
  }
  if (web.length && !full.length) {
    // These tests read the source tree without importing the files under inspection.
    for (const test of [...styleChecks, 'tests/ipc-handler.test.ts']) tests.add(test)
    try { for (const test of rendererTests(root, web)) tests.add(test) }
    catch { full.push(...web) } // An unreadable module or unresolved import must not skip tests.
  }
  return { version: versionOnly, typecheck: !!(full.length || web.length), logic: full.length ? 'all' : [...tests].sort(),
    suites: Object.keys(reasons), reasons, full }
}

function git(root, ...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trimEnd()
}

function mergeBase(root, tip) {
  try { return git(root, 'merge-base', tip, 'origin/main') }
  catch { return null }
}

function onlyVersion(before, after) {
  const { version: previous, ...a } = before
  const { version, ...b } = after
  return previous !== version && isDeepStrictEqual(a, b)
}

function changedPaths(root, base, tip) {
  // Name both sides of renames, including paths containing spaces, non-ASCII text or newlines.
  const diff = git(root, 'diff', '--name-only', '--no-renames', '-z', base, ...(tip ? [tip] : []), '--')
  const untracked = tip ? '' : git(root, 'ls-files', '--others', '--exclude-standard', '-z')
  return [...new Set((diff + untracked).split('\0').filter(Boolean))].sort()
}

function changes(root, base) {
  const files = changedPaths(root, base)
  const deleted = files.filter(file => !existsSync(join(root, file)))
  let versionOnly = false
  if (files.includes('package.json') && !deleted.includes('package.json')) {
    const current = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
    const old = git(root, 'ls-tree', base, '--', 'package.json')
    if (old) versionOnly = onlyVersion(JSON.parse(git(root, 'show', base + ':package.json')), current)
  }
  return { base, files, ...planFor(files, { versionOnly, deleted, root }) }
}

// A commit changes HEAD and the index, but not the base tree or the bytes tested on top of it.
// The key is local, only for the next push. Explicit checks always run and replace the report.
function fingerprint(root, plan, env = process.env) {
  // Version checks depend on README and release notes, including files outside the diff.
  if (plan.version || Object.keys(env).some(key => key.startsWith('KALEIDO_'))) return null
  const files = plan.files.filter(file => !docs.test(file))
  const hash = createHash('sha256')
  const bun = execFileSync('bun', ['--revision'], { encoding: 'utf8' }).trim()
  hash.update(JSON.stringify([{ ...plan, files }, bun, process.version, process.platform, process.arch, env.NODE_ENV, env.NODE_OPTIONS, env.BUN_OPTIONS]))
  for (const file of files) {
    const path = join(root, file)
    const stat = statSync(path, { throwIfNoEntry: false })
    if (stat && !stat.isFile()) return null
    hash.update(JSON.stringify([file, stat?.size, stat?.mode]))
    if (stat) hash.update(readFileSync(path))
  }
  // Include actual dependency installations as well as the tracked lockfile.
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  for (const name of Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).sort()) {
    const manifest = join(root, 'node_modules', name, 'package.json')
    const stat = statSync(manifest, { throwIfNoEntry: false })
    if (!stat) return null
    hash.update(JSON.stringify([name, stat.mtimeMs]))
    hash.update(readFileSync(manifest))
  }
  return hash.digest('hex')
}

function reusable(report, key, now = Date.now()) {
  const age = now - Date.parse(report?.finishedAt)
  return !!key && report?.mode === 'changed' && report.ok === true && report.key === key && age >= 0 && age < 30 * 60_000
}

module.exports = { git, mergeBase, changedPaths, documentationOnly, changes, planFor, onlyVersion, fingerprint, reusable }

// Git gives us the actual old and new object IDs for each ref. A feature branch may have
// already pushed most of its work; a dirty working tree may contain a different change entirely.
const { spawnSync } = require('node:child_process')
const { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, unlinkSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const { git, mergeBase, changedPaths, documentationOnly } = require('./support/changes.cjs')

const root = resolve(__dirname, '..')
const zero = /^0+$/
function ranges(input) {
  const refs = []
  for (const line of input.split(/\r?\n/).filter(Boolean)) {
    const [, tip, ref, old] = line.split(' ')
    if (!ref?.startsWith('refs/heads/') || zero.test(tip)) continue
    refs.push({ tip, old: zero.test(old) ? null : old })
  }
  return refs
}

function check(cwd, base, env) {
  const run = spawnSync('bun', ['run', 'test:changed', '--', '--pre-push=' + base], { cwd, env, stdio: 'inherit' })
  if (run.error) throw run.error
  if (run.status !== 0) throw Error('Pre-push checks failed')
}

// The remote's old commit is the base, unless this clone has never fetched it (pushed from another device or worktree,
// or a force-push over it): then where the branch left origin/main, as for a new branch, instead of a `bad object` stack.
function baseFor(cwd, { tip, old }) {
  if (old) {
    try { git(cwd, 'cat-file', '-e', old + '^{commit}'); return old }
    catch { console.log(`The remote has ${old.slice(0, 8)}, which this clone has not fetched; checking against origin/main instead.`) }
  }
  return mergeBase(cwd, tip) || git(cwd, 'hash-object', '-t', 'tree', '--stdin')
}

function push({ tip, old }) {
  const base = baseFor(root, { tip, old })
  const outgoing = changedPaths(root, base, tip)
  if (documentationOnly(outgoing)) {
    console.log('No code changes in this push.')
    return
  }
  // A version bump reads the committed README and release notes. Other checks ignore docs.
  const dirty = changedPaths(root, tip)
  if (!dirty.length || (!outgoing.includes('package.json') && documentationOnly(dirty))) return check(root, base, process.env)
  // Materialize only the pushed tree with a private index. Never stash, switch branches or
  // replace files in the live checkout. Use the same installed dependencies as a normal check.
  console.log('Checking the pushed commit in a temporary directory (different working tree).')
  const dir = mkdtempSync(join(tmpdir(), 'kaleido-push-')), cwd = join(dir, 'repo')
  const env = { ...process.env, KALEIDO_PUSH_REPORT: join(root, 'test-results/checks', 'push-' + tip.slice(0, 12)),
    GIT_DIR: git(root, 'rev-parse', '--absolute-git-dir'),
    GIT_INDEX_FILE: join(dir, 'index'), GIT_WORK_TREE: cwd }
  try {
    mkdirSync(cwd)
    for (const args of [['read-tree', tip], ['checkout-index', '--all']]) {
      const result = spawnSync('git', args, { env, cwd, stdio: 'inherit' })
      if (result.status !== 0) throw result.error || Error('Cannot prepare pushed commit')
    }
    const modules = join(cwd, 'node_modules')
    symlinkSync(join(root, 'node_modules'), modules, 'junction')
    try { check(cwd, base, env) } finally { unlinkSync(modules) }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

if (require.main === module) for (const range of ranges(readFileSync(0, 'utf8'))) push(range)
module.exports = { ranges, baseFor }

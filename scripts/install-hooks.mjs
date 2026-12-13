// Points git at the hooks kept in .githooks (run by `bun install` as the prepare script). A hooks path someone set on
// purpose is left alone, and outside a git checkout, such as an unpacked source archive, nothing is set and nothing fails.
import { spawnSync } from 'node:child_process'

const git = args => spawnSync('git', args, { cwd: import.meta.dirname, encoding: 'utf8', env: process.env })
const inside = git(['rev-parse', '--is-inside-work-tree'])
if (inside.status === 0 && inside.stdout.trim() === 'true' && !git(['config', '--get', 'core.hooksPath']).stdout.trim()) {
  git(['config', 'core.hooksPath', '.githooks'])
}

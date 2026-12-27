// Bun resolves static imports, re-exports and literal dynamic imports just as it does in the tests.
// File readers (styles, text and IPC) are always included separately in changes.cjs.
const { readFileSync } = require('node:fs')
const { dirname, join, relative } = require('node:path')

function rendererTests(root, files) {
  const changed = new Set(files.map(file => join(root, file)))
  const scanner = new Bun.Transpiler(), imports = new Map()
  function dependencies(file) {
    if (imports.has(file)) return imports.get(file)
    const next = []
    const loader = file.endsWith('tsx') ? 'tsx' : file.endsWith('jsx') ? 'jsx' : 'ts'
    for (const { path } of scanner.scan(readFileSync(file, 'utf8'), loader).imports) {
      if (!path.startsWith('.') && !path.startsWith('@shared/') && path !== '@icons') continue
      const spec = path === '@icons' ? join(root, 'src/renderer/src/icons.ts')
        : path.startsWith('@shared/') ? join(root, 'src/shared', path.slice(8)) : path
      const target = Bun.resolveSync(spec, dirname(file))
      if (/\.[cm]?[jt]sx?$/.test(target) && /^(tests|src)[\\/]/.test(relative(root, target))) next.push(target)
    }
    imports.set(file, next)
    return next
  }
  function affected(entry) {
    const seen = new Set(), stack = [entry]
    while (stack.length) {
      const file = stack.pop()
      if (changed.has(file)) return true
      if (seen.has(file)) continue
      seen.add(file)
      stack.push(...dependencies(file))
    }
    return false
  }
  const tests = new Bun.Glob('tests/**/*.{test,spec}.{ts,tsx,js,jsx,cjs,mjs,cts,mts}')
  const entries = [...tests.scanSync(root)]
  if (!entries.length) throw Error('No test files found')
  return entries.filter(test => affected(join(root, test))).map(test => test.replaceAll('\\', '/'))
}

if (require.main === module) console.log(JSON.stringify(rendererTests(process.cwd(), process.argv.slice(2))))
module.exports = rendererTests

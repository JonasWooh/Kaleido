/** Installs pinned research-only packages under ignored test-results; never changes the app lockfile. */
import { mkdir, readFile, writeFile, cp, access } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { resolve, join } from 'node:path'
import { tmpdir } from 'node:os'
const output = resolve('test-results/adoption-validation')
await mkdir(output, { recursive: true })
const exists = async (path: string) => { try { await access(path); return true } catch { return false } }
for (const [name, version] of [['react-virtuoso', '4.18.19'], ['@laplace.live/facet', '0.0.4']]) {
  const target = join(output, 'node_modules', name)
  if (await exists(join(target, 'package.json')) && JSON.parse(await readFile(join(target, 'package.json'), 'utf8')).version === version) { console.log(`Ready: ${name}@${version}`); continue }
  const response = await fetch(`https://registry.npmjs.org/${encodeURIComponent(name)}/${version}`, { signal: AbortSignal.timeout(15000) })
  if (!response.ok) throw Error(`Registry returned ${response.status}`)
  const meta = await response.json() as { dist: { tarball: string; integrity: string } }
  const tarball = await fetch(meta.dist.tarball, { signal: AbortSignal.timeout(20000) })
  if (!tarball.ok) throw Error(`Package returned ${tarball.status}`)
  const archiveBytes = new Uint8Array(await tarball.arrayBuffer())
  const expected = meta.dist.integrity.split(' ').find(value => value.startsWith('sha512-'))
  if (!expected || 'sha512-' + createHash('sha512').update(archiveBytes).digest('base64') !== expected) throw Error('Package integrity mismatch')
  const archive = join(output, name.replaceAll('/', '-') + '.tgz')
  await writeFile(archive, archiveBytes)
  const list = Bun.spawnSync(['tar', '-tzf', archive])
  if (list.exitCode !== 0) throw Error('Cannot list package archive')
  if (new TextDecoder().decode(list.stdout).trim().split(/\r?\n/).some(path => !path.startsWith('package/') || path.split('/').includes('..'))) throw Error('Unexpected archive path')
  await mkdir(target, { recursive: true })
  const extract = Bun.spawnSync(['tar', '-xzf', archive, '-C', target, '--strip-components', '1'])
  if (extract.exitCode !== 0) throw Error(new TextDecoder().decode(extract.stderr))
  console.log(`Installed research dependency: ${name}@${version}`)
}

const source = resolve('node_modules/electron/dist')
let executable = process.platform === 'darwin' ? join(source, 'Electron.app/Contents/MacOS/Electron') : join(source, process.platform === 'win32' ? 'electron.exe' : 'electron')
if (process.platform === 'win32') {
  const version = (await readFile(join(source, 'version'), 'utf8')).trim()
  if (!/^[\w.-]+$/.test(version)) throw Error('Unexpected Electron version')
  const previous = join(tmpdir(), 'kaleido-research-electron-45')
  const hash = async (file: string) => createHash('sha256').update(await readFile(file)).digest('hex')
  const same = await exists(join(previous, 'electron.exe')) && await hash(join(previous, 'electron.exe')) === await hash(executable)
  const runtime = same ? previous : join(tmpdir(), 'kaleido-adoption-electron-' + version)
  if (!same) await cp(source, runtime, { recursive: true })
  // Public test binaries only. Preserve Chromium sandboxing instead of adding --no-sandbox.
  const acl = Bun.spawnSync(['icacls', runtime, '/grant', '*S-1-15-2-1:(OI)(CI)(RX)', '/T', '/Q'])
  if (acl.exitCode !== 0) throw Error(new TextDecoder().decode(acl.stderr))
  executable = join(runtime, 'electron.exe')
}
await writeFile(join(output, 'runtime.json'), JSON.stringify({ executable }, null, 2))
console.log('Research runtime ready: ' + executable)

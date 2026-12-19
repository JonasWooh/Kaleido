import { expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, posix, resolve } from 'node:path'
import { RUNTIME_ID } from '../src/main/code-bundle'
import { BOOT_SOURCES, electronVersion, hostRuntimePlatform, runtimeId, runtimeParts } from '../scripts/runtime-id.mts'

const root = resolve(import.meta.dir, '..')

test('the runtime id covers every file the start-up entry is made of', () => {
  // The id decides whether an installed copy may run a release's code. A file the entry imports but the id does not
  // cover could change the entry's behaviour without changing the id.
  for (const file of BOOT_SOURCES) {
    const source = readFileSync(join(root, file), 'utf8')
    const imports = [...source.matchAll(/(?:from|import|require\()\s*['"]([^'"]+)['"]/g)].map(match => match[1])
    for (const name of imports) {
      if (name === 'electron' || name === 'original-fs' || name.startsWith('node:')) continue
      expect(name.startsWith('./'), `${file} imports ${name}: only Node, Electron and listed files`).toBe(true)
      expect(BOOT_SOURCES, `${file} imports ${name}, which BOOT_SOURCES does not list`).toContain(`${posix.join(dirname(file), name)}.ts`)
    }
  }
  expect(BOOT_SOURCES).toContain('src/main/boot.ts')
})

// The runtime of the latest release. Changing Electron, a file in BOOT_SOURCES, the package's `build` or the icon gives
// another id, and then every installed copy has to download and install the whole package again. Change this value
// only once the user has agreed to that; the release is then made with `bun run package`.
const RELEASED_RUNTIME = '1fbf3672e33a8194'

test('the runtime is still the one installed copies run, so a code bundle can update them', () => {
  expect(runtimeId(root), 'runtime changed: every installed copy would have to reinstall (see RELEASED_RUNTIME)').toBe(RELEASED_RUNTIME)
})

// The same for the Mac's line of releases (mac-v<version>): its whole packages are made with `bun run package:mac`.
const RELEASED_MAC_RUNTIME = '77ec3cb26e3761e3'

test('the Mac runtime is still the one installed Mac copies run', () => {
  expect(runtimeId(root, 'darwin'), 'Mac runtime changed: every installed Mac copy would have to reinstall (see RELEASED_MAC_RUNTIME)').toBe(RELEASED_MAC_RUNTIME)
})

test('the id is stable for the same inputs and has the shape manifests are checked for', () => {
  expect(runtimeId(root)).toMatch(RUNTIME_ID)
  expect(runtimeId(root)).toBe(runtimeId(root))
  const parts = runtimeParts(root)
  expect(parts.electron).toMatch(/^\d+\.\d+\.\d+/)
  expect(Object.keys(parts.boot)).toEqual(BOOT_SOURCES)
  // The list of bundled files is the code bundle's business, not the runtime's.
  expect(parts.build).not.toHaveProperty('files')
})

test('each platform has an id of its own, and neither reads the other platform\'s packaging', () => {
  const windows = runtimeParts(root, 'win32'), mac = runtimeParts(root, 'darwin')
  // The Windows parts are what they were before there was a Mac package: every published release carries that id.
  expect(Object.keys(windows)).toEqual(['electron', 'boot', 'build', 'icon'])
  expect(runtimeParts(root)).toEqual(windows)
  expect(runtimeId(root)).toBe(runtimeId(root, 'win32'))
  for (const section of ['mac', 'dmg']) expect(windows.build).not.toHaveProperty(section)
  for (const section of ['win', 'nsis', 'portable']) expect(mac.build).not.toHaveProperty(section)
  expect(windows.build).toHaveProperty('win')
  expect(mac.build).toHaveProperty('mac')
  // What both packages share is the same in both, so a change to it changes both ids.
  for (const key of ['appId', 'productName']) expect(mac.build[key]).toBe(windows.build[key])
  expect(mac.electron).toBe(windows.electron)
  expect(mac.boot).toEqual(windows.boot)
  expect(mac.platform).toBe('darwin')
  expect(mac.icon).not.toBe(windows.icon)
  expect(mac.entitlements).toMatch(/^[0-9a-f]{64}$/)
  expect(runtimeId(root, 'darwin')).toMatch(RUNTIME_ID)
  expect(runtimeId(root, 'darwin')).not.toBe(runtimeId(root, 'win32'))
  // A build takes the id of the packages its machine makes.
  expect(hostRuntimePlatform('darwin')).toBe('darwin')
  for (const other of ['win32', 'linux']) expect(hostRuntimePlatform(other)).toBe('win32')
})

test('the start-up entry is what the package starts, and the release script signs with the key the app trusts', () => {
  expect(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).main).toBe('./out/main/boot.js')
  const key = readFileSync(join(root, 'src/main/update-key.ts'), 'utf8').match(/UPDATE_PUBLIC_KEY = '([^']+)'/)?.[1]
  // An Ed25519 public key in SPKI DER is 44 bytes; nothing private is in the repository.
  expect(Buffer.from(key ?? '', 'base64')).toHaveLength(44)
  for (const file of ['src/main/update-key.ts', 'scripts/update-key.mjs', 'scripts/release-code.mjs']) expect(readFileSync(join(root, file), 'utf8')).not.toContain('PRIVATE KEY-----')
})

test('the id names the Electron binary that gets packaged, not only the version the package manager installed', () => {
  expect(electronVersion(root)).toBe(runtimeParts(root).electron)
  const dir = mkdtempSync(join(tmpdir(), 'kaleido-runtime-'))
  try {
    mkdirSync(join(dir, 'node_modules/electron/dist'), { recursive: true })
    writeFileSync(join(dir, 'node_modules/electron/package.json'), JSON.stringify({ version: '46.0.0' }))
    expect(() => electronVersion(dir)).toThrow('binary is missing')
    // Upgraded in package.json, the binary download did not happen.
    writeFileSync(join(dir, 'node_modules/electron/dist/version'), '45.0.0')
    expect(() => electronVersion(dir)).toThrow('install.js')
    writeFileSync(join(dir, 'node_modules/electron/dist/version'), 'v46.0.0\n')
    expect(electronVersion(dir)).toBe('46.0.0')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
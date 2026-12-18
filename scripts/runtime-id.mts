// The "runtime" of a build: everything a code bundle cannot replace. Two builds with the same id can run each other's
// code bundle (src/main/code-bundle.ts); a release with another id has to be installed as a whole package.
//
// It is computed, not kept by hand, so that nobody has to remember to change it:
//   - the Electron version actually installed in node_modules,
//   - the start-up entry's sources (BOOT_SOURCES), which stay in the installed package and decide what code runs,
//   - how the package is put together (the `build` section of package.json, without the list of bundled files),
//   - the icon that is written into the executable.
//
// One id per platform. A Windows package and a Mac package are put together differently (their own sections of `build`,
// their own icon, the Mac's entitlements), and a change to one of them says nothing about the other: the Windows id
// reads no Mac section, so adding or changing the Mac packaging never makes Windows users install a whole package, and
// the other way round. Every input is a file of the repository or of its installed packages, so either id can be
// computed on any machine: the publisher's computer, which is not a Mac, also signs the Mac's manifest, for the Mac's
// own bundle built from `macos-port` (scripts/package-mac.cjs --code). For that the two machines have to have the same
// Electron installed (the same commit and `bun install --frozen-lockfile`), or the id signed here is not the one the
// Mac's package was built with.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/** The start-up entry and every file it imports. tests/runtime-id.test.ts fails when one of them imports a file not listed. */
export const BOOT_SOURCES = ['src/main/boot.ts', 'src/main/code-bundle.ts', 'src/main/user-data.ts', 'src/main/update-key.ts']

/**
 * The Electron version of the package. electron-builder packs the binary in node_modules/electron/dist (`electronDist`),
 * which `bun node_modules/electron/install.js` downloads separately: after an upgrade whose download did not happen, the
 * package would carry the old binary under the new version's id, and in-app updates for the new one would reach it.
 */
export function electronVersion(root: string): string {
  const declared = JSON.parse(readFileSync(join(root, 'node_modules/electron/package.json'), 'utf8')).version as string
  let binary: string | undefined
  try { binary = readFileSync(join(root, 'node_modules/electron/dist/version'), 'utf8').trim().replace(/^v/, '') } catch { /* not downloaded */ }
  if (binary !== declared) throw Error(`node_modules/electron is ${declared}, its binary is ${binary ?? 'missing'}: run bun node_modules/electron/install.js`)
  return declared
}

export type RuntimePlatform = 'win32' | 'darwin'
export const RUNTIME_PLATFORMS: readonly RuntimePlatform[] = ['win32', 'darwin']
/** The platform whose packages a build on this machine makes: a Mac builds Mac packages, everything else Windows ones. */
export const hostRuntimePlatform = (platform: string = process.platform): RuntimePlatform => platform === 'darwin' ? 'darwin' : 'win32'

/** Sections of package.json `build` that describe one platform's package only. Everything else is shared. */
const PLATFORM_SECTIONS: Record<RuntimePlatform, readonly string[]> = {
  win32: ['win', 'nsis', 'portable'],
  darwin: ['mac', 'dmg'],
}

interface RuntimeParts { electron: string; boot: Record<string, string>; build: Record<string, unknown>; icon: string; platform?: 'darwin'; entitlements?: string }

/**
 * The Windows parts are exactly what they were before there was a Mac package (the id of every published release must
 * stay what its installed copies carry): the same four keys in the same order, and a `build` that simply does not hold
 * the Mac's sections. The Mac parts name their platform, so the two ids differ even if everything else were equal.
 */
export function runtimeParts(root: string, platform: RuntimePlatform = 'win32'): RuntimeParts {
  const read = (path: string): Buffer => readFileSync(join(root, path))
  // Line endings differ between checkouts (autocrlf); the id must not.
  const text = (path: string): string => read(path).toString('utf8').replaceAll('\r\n', '\n')
  const hash = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex')
  const { files: _files, directories: _directories, ...build } = JSON.parse(text('package.json')).build as Record<string, unknown>
  for (const other of RUNTIME_PLATFORMS) if (other !== platform) for (const section of PLATFORM_SECTIONS[other]) delete build[section]
  const shared = {
    electron: electronVersion(root),
    boot: Object.fromEntries(BOOT_SOURCES.map(path => [path, hash(text(path))])),
    build,
  }
  if (platform === 'win32') return { ...shared, icon: hash(read('build/icon.ico')) }
  // What the Mac package is signed with decides what its code may do (JIT, loading the frameworks), so it is part of it.
  return { platform, ...shared, icon: hash(read('build/icon.icns')), entitlements: hash(text('build/entitlements.mac.plist')) }
}

export function runtimeId(root: string, platform: RuntimePlatform = 'win32'): string {
  return createHash('sha256').update(JSON.stringify(runtimeParts(root, platform))).digest('hex').slice(0, 16)
}

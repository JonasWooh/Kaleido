// The "runtime" of a build: everything a code bundle cannot replace. Two builds with the same id can run each other's
// code bundle (src/main/code-bundle.ts); a release with another id has to be installed as a whole package.
//
// It is computed, not kept by hand, so that nobody has to remember to change it:
//   - the Electron version actually installed in node_modules,
//   - the start-up entry's sources (BOOT_SOURCES), which stay in the installed package and decide what code runs,
//   - how the package is put together (the `build` section of package.json, without the list of bundled files),
//   - the icon that is written into the executable.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/** The start-up entry and every file it imports. tests/runtime-id.test.ts fails when one of them imports a file not listed. */
export const BOOT_SOURCES = ['src/main/boot.ts', 'src/main/code-bundle.ts', 'src/main/user-data.ts', 'src/main/update-key.ts']

export function runtimeParts(root: string): { electron: string; boot: Record<string, string>; build: unknown; icon: string } {
  const read = (path: string): Buffer => readFileSync(join(root, path))
  // Line endings differ between checkouts (autocrlf); the id must not.
  const text = (path: string): string => read(path).toString('utf8').replaceAll('\r\n', '\n')
  const { files: _files, directories: _directories, ...build } = JSON.parse(text('package.json')).build
  return {
    electron: JSON.parse(text('node_modules/electron/package.json')).version,
    boot: Object.fromEntries(BOOT_SOURCES.map(path => [path, createHash('sha256').update(text(path)).digest('hex')])),
    build,
    icon: createHash('sha256').update(read('build/icon.ico')).digest('hex'),
  }
}

export function runtimeId(root: string): string {
  return createHash('sha256').update(JSON.stringify(runtimeParts(root))).digest('hex').slice(0, 16)
}

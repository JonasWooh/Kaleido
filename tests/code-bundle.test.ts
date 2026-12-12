import { afterEach, beforeEach, expect, test } from 'bun:test'
import * as fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type BundleDeps, bundleArchive, chooseBundle, confirmBundle, readSigned, readState, rejectBundle, stageBundle } from '../src/main/code-bundle'
import { install, publisher, release } from './support/bundles'

const RUNTIME = '0123456789abcdef', OTHER_RUNTIME = 'fedcba9876543210'
const ours = publisher(), stranger = publisher()
let dir: string, deps: BundleDeps
beforeEach(() => {
  dir = join(fs.mkdtempSync(join(tmpdir(), 'kaleido-bundle-')), 'updates')
  deps = { dir, baseVersion: '1.2.0', runtime: RUNTIME, publicKey: ours.publicKey, fs, now: () => 5000 }
})
afterEach(() => fs.rmSync(join(dir, '..'), { recursive: true, force: true }))
const state = () => readState(dir, fs)
/** A finished download of `version`, signed by us for this runtime unless said otherwise. */
const downloaded = (version: string, { runtime = RUNTIME, key = ours.privateKey, content }: { runtime?: string; key?: typeof ours.privateKey; content?: string } = {}) => {
  install(dir, version, release(key, version, runtime, content)); stageBundle(dir, version, fs)
}

test('a manifest counts only with our signature over its exact text, and only in the expected shape', () => {
  const good = release(ours.privateKey, '1.2.1', RUNTIME)
  expect(readSigned(good.text, ours.publicKey)).toMatchObject({ version: '1.2.1', runtime: RUNTIME, file: 'Kaleido-1.2.1-code.asar.gz', asarSize: good.archive.length })
  // Signed by someone else; ours, but a field changed afterwards; ours, but checked against another key.
  expect(readSigned(release(stranger.privateKey, '1.2.1', RUNTIME).text, ours.publicKey)).toBeUndefined()
  const envelope = JSON.parse(good.text) as { manifest: string; signature: string }
  expect(readSigned(JSON.stringify({ ...envelope, manifest: envelope.manifest.replace('1.2.1', '1.2.2') }), ours.publicKey)).toBeUndefined()
  expect(readSigned(good.text, stranger.publicKey)).toBeUndefined()
  // Properly signed, but not something this app would publish.
  for (const change of [{ version: '1.2.1-beta' }, { version: '../1.2.1' }, { file: 'other.gz' }, { runtime: 'short' }, { size: 0 }, { size: 65 * 1024 * 1024 }, { asarSize: -1 }, { sha256: 'abc' }, { asarSha256: 'Z'.repeat(64) }]) {
    expect(readSigned(release(ours.privateKey, '1.2.1', RUNTIME, undefined, change).text, ours.publicKey)).toBeUndefined()
  }
  for (const junk of ['', 'null', '{}', '{"manifest":1,"signature":2}', '{"manifest":"{}","signature":"x"}']) expect(readSigned(junk, ours.publicKey)).toBeUndefined()
})

test('with nothing downloaded the installed code runs and nothing is written', () => {
  expect(chooseBundle(deps)).toEqual({})
  expect(fs.existsSync(dir)).toBe(false)
})

test('a downloaded bundle takes over at the next start, on trial until its window is up', () => {
  downloaded('1.2.1')
  expect(chooseBundle(deps)).toEqual({ version: '1.2.1', archive: bundleArchive(dir, '1.2.1') })
  expect(state()).toEqual({ active: '1.2.1', trial: '1.2.1' })
  confirmBundle(dir, '1.2.1', fs)
  expect(state()).toEqual({ active: '1.2.1' })
  // Every later start runs it again, and checks it again.
  expect(chooseBundle(deps)).toEqual({ version: '1.2.1', archive: bundleArchive(dir, '1.2.1') })
  expect(state()).toEqual({ active: '1.2.1' })
})

test('a bundle that never confirmed is given up at the next start: back to the installed code', () => {
  downloaded('1.2.1')
  chooseBundle(deps)
  // No confirm: it crashed, hung, or was killed before its window came up.
  expect(chooseBundle(deps)).toEqual({ failed: { version: '1.2.1', at: 5000 } })
  expect(state()).toEqual({ failed: { version: '1.2.1', at: 5000 } })
  expect(fs.existsSync(join(dir, '1.2.1'))).toBe(false)
  // It stays given up, and is said again until something replaces it.
  expect(chooseBundle(deps)).toEqual({ failed: { version: '1.2.1', at: 5000 } })
})

test('with an earlier bundle in use, a failed one falls back to that, not to the installed code', () => {
  downloaded('1.2.1'); chooseBundle(deps); confirmBundle(dir, '1.2.1', fs)
  downloaded('1.2.2')
  expect(chooseBundle(deps).version).toBe('1.2.2')
  expect(state()).toEqual({ active: '1.2.2', previous: '1.2.1', trial: '1.2.2' })
  expect(chooseBundle(deps)).toEqual({ version: '1.2.1', archive: bundleArchive(dir, '1.2.1'), failed: { version: '1.2.2', at: 5000 } })
  expect(state()).toEqual({ active: '1.2.1', failed: { version: '1.2.2', at: 5000 } })
  expect(fs.readdirSync(dir).sort()).toEqual(['1.2.1', 'state.json'])
  // Downloading the failed version again is a new attempt; when it works the failure is forgotten.
  downloaded('1.2.2')
  expect(state().failed).toBeUndefined()
  expect(chooseBundle(deps).version).toBe('1.2.2')
  confirmBundle(dir, '1.2.2', fs)
  expect(state()).toEqual({ active: '1.2.2', previous: '1.2.1' })
})

test('a confirmed version older than the failure keeps the failure on record; a newer one clears it', () => {
  downloaded('1.2.2'); chooseBundle(deps); chooseBundle(deps)
  confirmBundle(dir, '1.2.0', fs)
  expect(state().failed?.version).toBe('1.2.2')
  downloaded('1.2.3'); chooseBundle(deps); confirmBundle(dir, '1.2.3', fs)
  expect(state()).toEqual({ active: '1.2.3' })
})

test('a bundle that cannot be loaded at all is dropped the same way', () => {
  downloaded('1.2.1'); chooseBundle(deps); confirmBundle(dir, '1.2.1', fs)
  rejectBundle(dir, '1.2.1', fs)
  expect(chooseBundle(deps)).toEqual({ failed: { version: '1.2.1', at: 5000 } })
})

test('what is not ours, not for this installation, or not intact never runs', () => {
  // Signed by someone else.
  downloaded('1.2.1', { key: stranger.privateKey })
  expect(chooseBundle(deps)).toEqual({}); expect(state()).toEqual({})
  // Built for another runtime (another Electron, another start-up entry).
  downloaded('1.2.1', { runtime: OTHER_RUNTIME })
  expect(chooseBundle(deps)).toEqual({})
  // Not newer than the installed package: installing 1.2.0 over a 1.1.x bundle must not bring 1.1.x back.
  downloaded('1.2.0'); expect(chooseBundle(deps)).toEqual({})
  downloaded('1.1.9'); expect(chooseBundle(deps)).toEqual({})
  // A manifest of one version beside the archive of another.
  install(dir, '1.2.1', { archive: release(ours.privateKey, '1.2.1', RUNTIME).archive, text: release(ours.privateKey, '1.2.2', RUNTIME).text }); stageBundle(dir, '1.2.1', fs)
  expect(chooseBundle(deps)).toEqual({})
  expect(fs.readdirSync(dir)).toEqual(['state.json'])
})

test('a running bundle whose archive was changed, or whose package moved past it, is dropped quietly', () => {
  downloaded('1.2.1'); chooseBundle(deps); confirmBundle(dir, '1.2.1', fs)
  downloaded('1.2.2'); chooseBundle(deps); confirmBundle(dir, '1.2.2', fs)
  fs.appendFileSync(bundleArchive(dir, '1.2.2'), 'x')
  // Not a failed start, so nothing is reported; the earlier bundle is still good.
  expect(chooseBundle(deps)).toEqual({ version: '1.2.1', archive: bundleArchive(dir, '1.2.1') })
  // The whole package is updated to 1.3.0: its own code is newer than any bundle here.
  expect(chooseBundle({ ...deps, baseVersion: '1.3.0' })).toEqual({})
  expect(fs.readdirSync(dir)).toEqual(['state.json'])
  expect(state()).toEqual({})
})

test('only version folders are cleaned up, and a broken state file means the installed code', () => {
  downloaded('1.2.1'); chooseBundle(deps); confirmBundle(dir, '1.2.1', fs)
  install(dir, '1.2.5', release(ours.privateKey, '1.2.5', RUNTIME)) // a download that was cut off before it was staged
  fs.mkdirSync(join(dir, 'notes')); fs.writeFileSync(join(dir, 'readme.txt'), 'kept')
  chooseBundle(deps)
  expect(fs.readdirSync(dir).sort()).toEqual(['1.2.1', 'notes', 'readme.txt', 'state.json'])
  fs.writeFileSync(join(dir, 'state.json'), '{"active":"../../elsewhere","next":7,"trial":')
  expect(chooseBundle(deps)).toEqual({})
  fs.writeFileSync(join(dir, 'state.json'), '{"active":"../../elsewhere","previous":"1.2","next":7}')
  expect(chooseBundle(deps)).toEqual({})
})

import { createHash, createPublicKey, verify } from 'node:crypto'
import { join } from 'node:path'

/**
 * Code bundles: the app's own code (what the installed package carries as `resources/app.asar`) in a newer version,
 * kept in `<data folder>/updates/<version>/` and run in place of the installed one. Electron, the executable and the
 * start-up entry (boot.ts) are never replaced this way; a release that changes any of them carries another `runtime`
 * and is only offered as a download of the whole package.
 *
 * This file is part of the start-up entry (see BOOT_SOURCES in scripts/runtime-id.mjs): it imports nothing but Node's
 * own modules, and changing it makes the next release one that has to be installed.
 */

const PLAIN_VERSION = /^(\d+)\.(\d+)\.(\d+)$/
const VERSION = /^v?(\d+)\.(\d+)\.(\d+)$/
const HEX_256 = /^[0-9a-f]{64}$/
export const RUNTIME_ID = /^[0-9a-f]{16}$/
/** No bundle is anywhere near this (2.3 MB packed, 7.6 MB unpacked at 1.1.0); a manifest that asks for more is refused. */
export const MAX_BUNDLE_BYTES = 64 * 1024 * 1024
export const MAX_ASAR_BYTES = 256 * 1024 * 1024

/** Plain `1.2.3` versions (a leading `v` allowed). Anything else, a pre-release tag for one, is never "newer". */
export function newerVersion(latest: string, current: string): boolean {
  const a = VERSION.exec(latest.trim()), b = VERSION.exec(current.trim())
  if (!a || !b) return false
  for (let i = 1; i <= 3; i++) if (Number(a[i]) !== Number(b[i])) return Number(a[i]) > Number(b[i])
  return false
}

export const bundleFileName = (version: string): string => `Kaleido-${version}-code.asar.gz`
export const manifestFileName = (version: string): string => `Kaleido-${version}-update.json`

/** What a release says about its code bundle. Published as `{ manifest: <this as text>, signature }`. */
export interface CodeManifest {
  version: string
  /** The start-up entry, Electron and packaging this code was built for. Another value: install the whole package. */
  runtime: string
  /** The packed bundle among the release's files, its size and SHA-256. */
  file: string; size: number; sha256: string
  /** The same for the unpacked archive, which is what is kept and checked at every start. */
  asarSize: number; asarSha256: string
}

/**
 * Reads a signed manifest. The signature (Ed25519, over the manifest's exact text) is what makes a bundle ours: the
 * public key is part of the app, the private one never leaves the publisher. `undefined` for anything else.
 */
export function readSigned(text: string, publicKey: string): CodeManifest | undefined {
  try {
    const envelope = JSON.parse(text) as { manifest?: unknown; signature?: unknown }
    if (typeof envelope.manifest !== 'string' || typeof envelope.signature !== 'string') return undefined
    const key = createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' })
    if (!verify(null, Buffer.from(envelope.manifest, 'utf8'), key, Buffer.from(envelope.signature, 'base64'))) return undefined
    const value = JSON.parse(envelope.manifest) as Partial<CodeManifest>
    const size = (n: unknown, max: number): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n > 0 && n <= max
    if (typeof value.version !== 'string' || !PLAIN_VERSION.test(value.version)) return undefined
    if (typeof value.runtime !== 'string' || !RUNTIME_ID.test(value.runtime)) return undefined
    if (value.file !== bundleFileName(value.version) || !size(value.size, MAX_BUNDLE_BYTES) || !size(value.asarSize, MAX_ASAR_BYTES)) return undefined
    if (typeof value.sha256 !== 'string' || !HEX_256.test(value.sha256) || typeof value.asarSha256 !== 'string' || !HEX_256.test(value.asarSha256)) return undefined
    return { version: value.version, runtime: value.runtime, file: value.file, size: value.size, sha256: value.sha256, asarSize: value.asarSize, asarSha256: value.asarSha256 }
  } catch { return undefined }
}

export const sha256 = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex')

/**
 * `<updates>/state.json`. `active` runs; `previous` is what to go back to; `next` was downloaded and takes over at the
 * next start; `trial` is a bundle that was started and has not shown its window yet; `failed` is one that never did.
 */
export interface UpdateState {
  active?: string; previous?: string; next?: string; trial?: string
  failed?: { version: string; at: number }
}

/** Synchronous: this runs before anything else at start-up, on files of a few megabytes at most. */
export type BundleFs = Pick<typeof import('node:fs'), 'existsSync' | 'readFileSync' | 'writeFileSync' | 'renameSync' | 'rmSync' | 'readdirSync' | 'mkdirSync'>

/**
 * Electron's `fs` treats a path ending in `.asar` as a folder, which is how the bundle's code is loaded, and the wrong
 * thing for hashing, moving or deleting the archive itself. `original-fs` is the unpatched one; outside Electron
 * (tests) it does not exist and the ordinary module is that already.
 */
export function plainFs(): typeof import('node:fs') {
  try { return require('original-fs') as typeof import('node:fs') } catch { return require('node:fs') as typeof import('node:fs') }
}

export interface BundleDeps {
  /** `<data folder>/updates`. */
  dir: string
  /** The installed package's own version: a bundle must be newer than it, or installing a newer package would be undone. */
  baseVersion: string
  runtime: string
  publicKey: string
  fs: BundleFs
  now?: () => number
}

const stateFile = (dir: string): string => join(dir, 'state.json')
export const bundleArchive = (dir: string, version: string): string => join(dir, version, 'code.asar')
export const bundleManifest = (dir: string, version: string): string => join(dir, version, 'manifest.json')

export function readState(dir: string, fs: Pick<BundleFs, 'readFileSync'>): UpdateState {
  try {
    const value = JSON.parse(fs.readFileSync(stateFile(dir), 'utf8')) as UpdateState
    const version = (v: unknown): string | undefined => typeof v === 'string' && PLAIN_VERSION.test(v) ? v : undefined
    const failed = value.failed && version(value.failed.version) && typeof value.failed.at === 'number' ? { version: value.failed.version, at: value.failed.at } : undefined
    const state: UpdateState = { active: version(value.active), previous: version(value.previous), next: version(value.next), trial: version(value.trial), failed }
    for (const key of Object.keys(state) as (keyof UpdateState)[]) if (state[key] === undefined) delete state[key]
    return state
  } catch { return {} }
}

function writeState(dir: string, state: UpdateState, fs: BundleFs): void {
  fs.mkdirSync(dir, { recursive: true })
  const temporary = `${stateFile(dir)}.${process.pid}.tmp`
  fs.writeFileSync(temporary, JSON.stringify(state))
  fs.renameSync(temporary, stateFile(dir))
}

/** The bundle's manifest, if this bundle may run here: signed, for this runtime, newer than the package, archive intact. */
export function checkBundle(version: string, deps: BundleDeps): CodeManifest | undefined {
  try {
    if (!PLAIN_VERSION.test(version) || !newerVersion(version, deps.baseVersion)) return undefined
    const manifest = readSigned(deps.fs.readFileSync(bundleManifest(deps.dir, version), 'utf8'), deps.publicKey)
    if (!manifest || manifest.version !== version || manifest.runtime !== deps.runtime) return undefined
    const archive = deps.fs.readFileSync(bundleArchive(deps.dir, version))
    return archive.length === manifest.asarSize && sha256(archive) === manifest.asarSha256 ? manifest : undefined
  } catch { return undefined }
}

export interface ChosenBundle {
  /** The bundle to run and its archive; neither when the installed package's own code runs. */
  version?: string; archive?: string
  /** A bundle that did not get as far as showing its window, found at this start or an earlier one. */
  failed?: { version: string; at: number }
}

/**
 * Decides what runs, once per start, by the one process that holds the single-instance lock.
 *
 * - A bundle that was started last time and never confirmed (`trial`) is given up: the one before it runs again, or the
 *   installed code. This is the way back from an update that cannot start.
 * - A downloaded bundle (`next`) becomes the running one and is on trial until `confirmBundle`.
 * - Whatever is to run is checked again in full (signature, runtime, version, SHA-256 of the archive); a bundle that
 *   fails, because the package was updated past it or its files were touched, is dropped without a word.
 * - Folders of versions that are neither running nor the fallback are removed.
 */
export function chooseBundle(deps: BundleDeps): ChosenBundle {
  const { dir, fs } = deps
  if (!fs.existsSync(dir)) return {}
  const before = readState(dir, fs), state: UpdateState = { ...before }
  if (state.trial) {
    state.failed = { version: state.trial, at: deps.now?.() ?? Date.now() }
    if (state.active === state.trial) { state.active = state.previous; delete state.previous }
    delete state.trial
  }
  const checked = new Map<string, boolean>()
  const valid = (version: string): boolean => { if (!checked.has(version)) checked.set(version, checkBundle(version, deps) !== undefined); return checked.get(version)! }
  if (state.next) {
    if (state.next !== state.active && valid(state.next)) {
      if (state.active) state.previous = state.active
      state.active = state.next; state.trial = state.next
    }
    delete state.next
  }
  while (state.active && !valid(state.active)) {
    if (state.trial === state.active) delete state.trial
    state.active = state.previous; delete state.previous
  }
  if (state.previous && (state.previous === state.active || !state.active || !newerVersion(state.previous, deps.baseVersion))) delete state.previous
  for (const key of Object.keys(state) as (keyof UpdateState)[]) if (state[key] === undefined) delete state[key]
  if (JSON.stringify(state) !== JSON.stringify(before)) writeState(dir, state, fs)
  try {
    for (const name of fs.readdirSync(dir)) {
      if (PLAIN_VERSION.test(name) && name !== state.active && name !== state.previous) fs.rmSync(join(dir, name), { recursive: true, force: true })
    }
  } catch { /* left for the next start */ }
  return { ...(state.active ? { version: state.active, archive: bundleArchive(dir, state.active) } : {}), ...(state.failed ? { failed: state.failed } : {}) }
}

/** The running bundle showed its window: it stays. A failure of that version or an older one is forgotten with it. */
export function confirmBundle(dir: string, version: string, fs: BundleFs): void {
  const state = readState(dir, fs)
  if (state.trial !== version && !state.failed) return
  if (state.trial === version) delete state.trial
  if (state.failed && !newerVersion(state.failed.version, version)) delete state.failed
  writeState(dir, state, fs)
}

/** The running bundle could not even be loaded: the next start goes back, exactly as for one that never showed a window. */
export function rejectBundle(dir: string, version: string, fs: BundleFs): void {
  writeState(dir, { ...readState(dir, fs), trial: version }, fs)
}

/** A downloaded and checked bundle takes over at the next start. Asking for it again clears an earlier failure of it. */
export function stageBundle(dir: string, version: string, fs: BundleFs): void {
  const state = readState(dir, fs)
  state.next = version
  if (state.failed?.version === version) delete state.failed
  writeState(dir, state, fs)
}

/**
 * What the start-up entry tells the code it started, as `globalThis.__kaleidoBoot`. The code may come from a later
 * release than the entry, so this only ever grows: nothing in it is renamed or removed.
 */
export interface BootInfo {
  api: 1
  runtime: string
  /** The installed package's version; `app.getVersion()` is the running code's. */
  baseVersion: string
  /** `<data folder>/updates`. Absent where bundles are not used (a development run). */
  updates?: string
  failed?: { version: string; at: number }
  /** Called once the main window's page is up: the running bundle is kept. */
  confirm(): void
}

export const bootInfo = (): BootInfo | undefined => (globalThis as { __kaleidoBoot?: BootInfo }).__kaleidoBoot

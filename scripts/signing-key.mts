// The private key that signs code bundles (scripts/release-code.mjs), and how it is kept on the publisher's machine.
//
// On Windows it is kept encrypted with DPAPI for the current Windows user, in update-signing-key.pem.dpapi: this user's
// own scripts sign as before, but the file copied to another machine or another account opens nowhere. A plain PKCS#8
// PEM (update-signing-key.pem, how keys were kept before) is still read, with a one-line reminder to run
// `bun run update:key protect`. Off Windows there is no DPAPI: the plain file works as before.
//
// The key never leaves memory: it is not printed, not written decrypted anywhere, not passed on a command line (DPAPI
// runs in Windows PowerShell; the bytes go through its stdin and stdout pipes) and no error message carries any of it.
import { spawnSync } from 'node:child_process'
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify, type KeyObject } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/** First line of a protected key file; the rest is the DPAPI blob in base64. */
export const PROTECTED_HEADER = 'Kaleido update signing key: Windows DPAPI, current user, v1'
export const PROTECTED_SUFFIX = '.dpapi'
/** Not a secret: it ties the blob to this purpose, so a program that unprotects every blob of this user without it gets nothing. */
const ENTROPY = Buffer.from('kaleido update signing key v1', 'utf8').toString('base64')

export type KeyFormat = 'protected' | 'plain'
export type Dpapi = (operation: 'Protect' | 'Unprotect', data: Buffer) => Buffer
export interface KeyOptions {
  /** The key's path as KALEIDO_UPDATE_KEY gives it; the protected file is the same path with `.dpapi`. */
  base?: string
  platform?: NodeJS.Platform
  dpapi?: Dpapi
  /** The reminder printed when the key read is not protected. */
  warn?: (line: string) => void
}
export interface LoadedKey { privateKey: KeyObject; file: string; format: KeyFormat }

export const privateKeyPath = (): string => process.env.KALEIDO_UPDATE_KEY || join(homedir(), '.kaleido', 'update-signing-key.pem')

/** Where the plain and the protected key of one base path are. KALEIDO_UPDATE_KEY may name either. */
export function keyFiles(base = privateKeyPath()): { plainFile: string; protectedFile: string } {
  const plainFile = base.endsWith(PROTECTED_SUFFIX) ? base.slice(0, -PROTECTED_SUFFIX.length) : base
  return { plainFile, protectedFile: plainFile + PROTECTED_SUFFIX }
}

const unavailable = (): never => { throw Error('DPAPI is only on Windows: a protected signing key opens only there, for the Windows user who protected it') }

const POWERSHELL = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
// The bytes go through the pipes as they are (no base64 text on this side), so every copy of them here is a Buffer that
// is zeroed after use.
const dpapiScript = (operation: 'Protect' | 'Unprotect'): string => `$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'
try {
  Add-Type -AssemblyName System.Security
  $in = New-Object IO.MemoryStream; [Console]::OpenStandardInput().CopyTo($in); $data = $in.ToArray(); $in.SetLength(0)
  $result = [Security.Cryptography.ProtectedData]::${operation}($data, [Convert]::FromBase64String('${ENTROPY}'), [Security.Cryptography.DataProtectionScope]::CurrentUser)
  $out = [Console]::OpenStandardOutput(); $out.Write($result, 0, $result.Length); $out.Flush()
  [Array]::Clear($data, 0, $data.Length); [Array]::Clear($result, 0, $result.Length)
} catch { $e = $_.Exception.GetBaseException(); [Console]::Error.Write(('{0} (0x{1:X8}): {2}' -f $e.GetType().Name, $e.HResult, $e.Message)); exit 3 }`

/** DPAPI through Windows PowerShell 5.1, which every Windows has. The script is fixed; the data only goes through the pipes. */
export const windowsDpapi: Dpapi = (operation, data) => {
  const result = spawnSync(POWERSHELL, ['-NoProfile', '-NonInteractive', '-NoLogo', '-EncodedCommand', Buffer.from(dpapiScript(operation), 'utf16le').toString('base64')],
    { input: data, windowsHide: true, timeout: 60_000, maxBuffer: 1 << 20 })
  // Zeroed on every path, a timeout included: whatever Unprotect wrote before it was stopped is part of the key.
  const out = result.stdout as Buffer | null
  try {
    if (result.error) throw Error(`Windows PowerShell did not run for DPAPI (${(result.error as NodeJS.ErrnoException).code ?? result.error.name})`)
    if (result.status !== 0) {
      // The exception's own text from Windows (e.g. "The data is invalid"); the data is never part of it.
      const reason = result.stderr.toString('utf8').split(/\r?\n/)[0]?.trim().slice(0, 200)
      throw Error(`DPAPI ${operation} failed${reason ? `: ${reason}` : ` (exit ${result.status ?? result.signal})`}`)
    }
    if (!out?.length) throw Error(`DPAPI ${operation} gave no result`)
    return Buffer.from(out)
  } finally { out?.fill(0) }
}

/** What a key file holds, from its first bytes only. */
export function formatOf(content: Buffer): KeyFormat | undefined {
  const head = content.subarray(0, 96).toString('utf8').replace(/^\uFEFF/, '')
  if (head.startsWith(PROTECTED_HEADER + '\n') || head.startsWith(PROTECTED_HEADER + '\r\n')) return 'protected'
  // The marker is spelled with a quantifier so that no file in the repository contains a private key's PEM label.
  if (/^\s*-{5}BEGIN (ENCRYPTED )?PRIVATE KEY-{5}/.test(head)) return 'plain'
  return undefined
}

/** A parse error says which file and what kind of failure, never what was in it. */
function keyFrom(parse: () => KeyObject, file: string): KeyObject {
  let key: KeyObject
  try { key = parse() } catch (error) {
    throw Error(`${file} does not hold a readable private key${(error as NodeJS.ErrnoException).code ? ` (${(error as NodeJS.ErrnoException).code})` : ''}`)
  }
  if (key.asymmetricKeyType !== 'ed25519') throw Error(`${file} does not hold an Ed25519 key`)
  return key
}

export function protectedText(key: KeyObject, dpapi: Dpapi): string {
  const der = key.export({ type: 'pkcs8', format: 'der' })
  try {
    const blob = dpapi('Protect', der).toString('base64')
    return `${PROTECTED_HEADER}\n${blob.replace(/.{1,76}/g, '$&\n')}`
  } finally { der.fill(0) }
}

function openProtected(content: Buffer, file: string, dpapi: Dpapi): KeyObject {
  const body = content.toString('latin1').replace(/^\uFEFF/, '').split(/\r?\n/).slice(1).join('').trim()
  if (!body || body.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(body)) throw Error(`${file} is damaged: its body is not the DPAPI blob in base64`)
  let der: Buffer
  try { der = dpapi('Unprotect', Buffer.from(body, 'base64')) } catch (error) {
    throw Error(`${file} could not be opened (${(error as Error).message}). Only the Windows user who protected it can open it, on the same machine, and a changed file opens for no one`)
  }
  try { return keyFrom(() => createPrivateKey({ key: der, format: 'der', type: 'pkcs8' }), file) } finally { der.fill(0) }
}

/**
 * The signing key: the protected file if there is one, otherwise the plain one (with a reminder to protect it). Off
 * Windows the plain file comes first, as a protected one cannot be opened there. The format comes from the content.
 */
export function loadSigningKey(options: KeyOptions = {}): LoadedKey {
  const { base = privateKeyPath(), platform = process.platform, warn = (line: string) => console.warn(line) } = options
  const dpapi = options.dpapi ?? (platform === 'win32' ? windowsDpapi : unavailable)
  const { plainFile, protectedFile } = keyFiles(base)
  const order = platform === 'win32' ? [protectedFile, plainFile] : [plainFile, protectedFile]
  const file = order.find(path => existsSync(path))
  if (!file) throw Error(`no signing key at ${protectedFile} or ${plainFile}. It is made once with \`bun run update:key\`; set KALEIDO_UPDATE_KEY if it lives elsewhere.`)
  const content = readFileSync(file)
  try {
    const format = formatOf(content)
    if (format === 'protected') {
      const privateKey = openProtected(content, file, dpapi)
      // Kept by `protect` (the default, for the macos-port line): said each time, so it is not forgotten.
      if (platform === 'win32' && file === protectedFile && existsSync(plainFile)) warn(`A plain copy of the signing key is still at ${plainFile}.`)
      return { privateKey, file, format }
    }
    if (format === 'plain') {
      const privateKey = keyFrom(() => createPrivateKey(content), file)
      if (platform === 'win32') warn(`The signing key at ${file} is not encrypted: run \`bun run update:key protect\`.`)
      return { privateKey, file, format }
    }
    throw Error(`${file} is neither a protected signing key nor a PEM private key`)
  } finally { content.fill(0) }
}

export const publicKeyOf = (key: KeyObject): string => createPublicKey(key).export({ type: 'spki', format: 'der' }).toString('base64')

/** The public key the app trusts, from src/main/update-key.ts. */
export function trustedPublicKey(root: string): string {
  const trusted = readFileSync(join(root, 'src/main/update-key.ts'), 'utf8').match(/UPDATE_PUBLIC_KEY = '([^']+)'/)?.[1]
  if (!trusted) throw Error('src/main/update-key.ts has no UPDATE_PUBLIC_KEY')
  return trusted
}

/** The signing key, only if it is the pair of `trusted`: otherwise every installed copy would refuse what it signs. */
export function signingKey(trusted: string, options: KeyOptions = {}): LoadedKey {
  const loaded = loadSigningKey(options)
  if (publicKeyOf(loaded.privateKey) !== trusted) throw Error(`the key at ${loaded.file} is not the one in src/main/update-key.ts`)
  return loaded
}

/** Signs and verifies once with the trusted public key: the key read back can really be used. */
function provePair(key: KeyObject, trusted: string): boolean {
  const probe = Buffer.from('kaleido signing key check', 'utf8')
  return verify(null, probe, createPublicKey({ key: Buffer.from(trusted, 'base64'), format: 'der', type: 'spki' }), sign(null, probe, key))
}

/** A new file only; a write that fails half-way leaves nothing behind (an existing file is never touched). */
function writeNew(file: string, text: string): void {
  try { writeFileSync(file, text, { flag: 'wx', mode: 0o600 }) } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') rmSync(file, { force: true })
    throw error
  }
}

/** The protected file opens through loadSigningKey (the way release-code.mjs reads it) and is the trusted pair. */
function checkProtected(protectedFile: string, trusted: string, options: KeyOptions): void {
  const loaded = loadSigningKey({ ...options, warn: () => {} })
  if (loaded.file !== protectedFile || loaded.format !== 'protected') throw Error(`${protectedFile} was not the file read back`)
  if (publicKeyOf(loaded.privateKey) !== trusted || !provePair(loaded.privateKey, trusted)) throw Error(`${protectedFile} does not open to the same key`)
}

/** The protected file just written must pass checkProtected; otherwise it is removed. */
function checkWritten(protectedFile: string, trusted: string, options: KeyOptions): void {
  try { checkProtected(protectedFile, trusted, options) } catch (error) {
    rmSync(protectedFile, { force: true })
    throw error
  }
}

/**
 * `bun run update:key protect [--remove-plain]`: the plain key becomes the protected file. The plain file stays unless
 * `removePlain`: the macos-port line still reads only the plain key, and its own `update:key` makes a new pair when it
 * finds none. It is removed only after the protected file has been read back through loadSigningKey and found to be
 * the pair of `trusted`; on any failure it stays and a file written by this call is removed. With a protected file
 * already there, `removePlain` checks that file the same way (and never touches it) before removing the plain one.
 */
export function protectPlainKey(trusted: string, options: KeyOptions & { removePlain?: boolean } = {}): { protectedFile: string; plainFile: string; created: boolean; plainRemoved: boolean } {
  const { base = privateKeyPath(), platform = process.platform, removePlain = false } = options
  if (platform !== 'win32') unavailable()
  const dpapi = options.dpapi ?? windowsDpapi
  const { plainFile, protectedFile } = keyFiles(base)
  const existing = existsSync(protectedFile)
  if (existing && !removePlain) throw Error(`a protected key is already at ${protectedFile}; nothing was changed`)
  if (!existsSync(plainFile)) throw Error(`no plain signing key at ${plainFile}; nothing was changed`)
  const content = readFileSync(plainFile)
  let key: KeyObject
  try {
    if (formatOf(content) !== 'plain') throw Error(`${plainFile} is not a PEM private key; nothing was changed`)
    key = keyFrom(() => createPrivateKey(content), plainFile)
  } finally { content.fill(0) }
  if (publicKeyOf(key) !== trusted) throw Error(`the key at ${plainFile} is not the one in src/main/update-key.ts; nothing was changed`)
  try {
    if (existing) checkProtected(protectedFile, trusted, { base, platform, dpapi })
    else {
      writeNew(protectedFile, protectedText(key, dpapi))
      checkWritten(protectedFile, trusted, { base, platform, dpapi })
    }
  } catch (error) {
    throw Error(`${(error as Error).message}. The plain key at ${plainFile} was kept`)
  }
  if (!removePlain) return { protectedFile, plainFile, created: true, plainRemoved: false }
  try { unlinkSync(plainFile) } catch (error) {
    throw Error(`the protected key is ready at ${protectedFile}, but ${plainFile} could not be removed (${(error as NodeJS.ErrnoException).code}); remove it yourself`)
  }
  return { protectedFile, plainFile, created: !existing, plainRemoved: true }
}

/**
 * `bun run update:key`: a new pair. On Windows the private half is written straight to the protected file and read back
 * before anything else happens; elsewhere it is the plain PEM, as before. Never replaces a key that exists in either form.
 */
export function generateSigningKey(options: KeyOptions = {}): { file: string; format: KeyFormat; publicKey: string } {
  const { base = privateKeyPath(), platform = process.platform } = options
  const { plainFile, protectedFile } = keyFiles(base)
  for (const file of [protectedFile, plainFile]) if (existsSync(file)) throw Error(`A signing key already exists at ${file}. It is not replaced: every installed copy trusts its public half.`)
  mkdirSync(dirname(plainFile), { recursive: true })
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const spki = publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
  if (platform === 'win32') {
    const dpapi = options.dpapi ?? windowsDpapi
    writeNew(protectedFile, protectedText(privateKey, dpapi))
    checkWritten(protectedFile, spki, { base, platform, dpapi })
    return { file: protectedFile, format: 'protected', publicKey: spki }
  }
  writeNew(plainFile, privateKey.export({ type: 'pkcs8', format: 'pem' }) as string)
  return { file: plainFile, format: 'plain', publicKey: spki }
}

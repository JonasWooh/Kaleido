// The signing key's storage (scripts/signing-key.mts). Every key here is made by the test, in a temporary folder that is
// removed afterwards; nothing reads the publisher's key. Checks on secret material compare booleans, so a failure never
// prints a key.
import { afterAll, expect, test } from 'bun:test'
import { generateKeyPairSync, type KeyObject } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { type Dpapi, formatOf, generateSigningKey, keyFiles, loadSigningKey, PROTECTED_HEADER, protectPlainKey, publicKeyOf, signingKey, windowsDpapi } from '../scripts/signing-key.mts'

const windows = process.platform === 'win32'
const folders: string[] = []
afterAll(() => { for (const folder of folders) rmSync(folder, { recursive: true, force: true }) })
const base = () => {
  const folder = mkdtempSync(join(tmpdir(), 'kaleido-signing-'))
  folders.push(folder)
  return join(folder, 'update-signing-key.pem')
}
const pair = () => {
  const { privateKey } = generateKeyPairSync('ed25519')
  return { privateKey, pem: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string, publicKey: publicKeyOf(privateKey) }
}
const der = (key: KeyObject) => key.export({ type: 'pkcs8', format: 'der' }).toString('base64')
/** True when `text` carries any recognisable part of the key: its PEM body, its DER in base64 or a long slice of either. */
const leaks = (text: string, key: KeyObject) => {
  const body = (key.export({ type: 'pkcs8', format: 'pem' }) as string).split('\n').slice(1, -2).join('')
  return [body, der(key), body.slice(8, 32), der(key).slice(-24)].some(part => text.includes(part)) || /PRIVATE KEY/.test(text)
}
// A stand-in for DPAPI where the real one is not needed: reversible, refuses what it did not make.
const fake: Dpapi = (operation, data) => {
  if (operation === 'Protect') return Buffer.concat([Buffer.from('FAKE'), Buffer.from(data.map(byte => byte ^ 0x5a))])
  if (data.subarray(0, 4).toString() !== 'FAKE') throw Error('The data is invalid.')
  return Buffer.from(data.subarray(4).map(byte => byte ^ 0x5a))
}
const message = (run: () => unknown): string => {
  try { run() } catch (error) { return (error as Error).message }
  throw Error('expected a failure')
}
const unchanged = (file: string, pem: string) => readFileSync(file, 'utf8') === pem
const quiet = { warn: () => {} }

test.skipIf(!windows)('Windows DPAPI: a new key is written protected and opens again to the same key; it is read before a plain key', () => {
  const at = base(), { plainFile, protectedFile } = keyFiles(at)
  const made = generateSigningKey({ base: at, platform: 'win32' })
  expect(made).toMatchObject({ file: protectedFile, format: 'protected' })
  expect(existsSync(plainFile)).toBe(false)
  const text = readFileSync(protectedFile, 'utf8')
  expect(text.startsWith(PROTECTED_HEADER + '\n')).toBe(true)
  // A plain key next to it is not the one read, only named. The pair check that release-code.mjs runs goes through the
  // same entry.
  const other = pair(), warned: string[] = []
  writeFileSync(plainFile, other.pem)
  const loaded = signingKey(made.publicKey, { base: at, platform: 'win32', warn: line => warned.push(line) })
  expect([loaded.file, loaded.format, publicKeyOf(loaded.privateKey)]).toEqual([protectedFile, 'protected', made.publicKey])
  expect(warned).toEqual([`A plain copy of the signing key is still at ${plainFile}.`])
  expect(leaks(text, loaded.privateKey)).toBe(false)
  expect(message(() => signingKey(other.publicKey, { base: at, platform: 'win32', ...quiet }))).toContain('is not the one in src/main/update-key.ts')
}, 30_000)

test.skipIf(!windows)('Windows DPAPI: protect --remove-plain turns the plain key into the protected file, then removes the plain one; a changed file opens for no one', () => {
  const at = base(), { plainFile, protectedFile } = keyFiles(at), key = pair()
  writeFileSync(plainFile, key.pem)
  expect(protectPlainKey(key.publicKey, { base: at, platform: 'win32', removePlain: true })).toEqual({ protectedFile, plainFile, created: true, plainRemoved: true })
  expect(existsSync(plainFile)).toBe(false)
  const loaded = loadSigningKey({ base: at, platform: 'win32', ...quiet })
  expect([loaded.format, publicKeyOf(loaded.privateKey)]).toEqual(['protected', key.publicKey])
  // One character of the blob changed: DPAPI's own integrity check refuses it, and the error carries nothing of the key.
  const text = readFileSync(protectedFile, 'utf8'), lines = text.split('\n'), at2 = Math.floor(lines[1].length / 2)
  lines[1] = lines[1].slice(0, at2) + (lines[1][at2] === 'A' ? 'B' : 'A') + lines[1].slice(at2 + 1)
  writeFileSync(protectedFile, lines.join('\n'))
  const refused = message(() => loadSigningKey({ base: at, platform: 'win32', ...quiet }))
  expect(refused).toContain('could not be opened (DPAPI Unprotect failed')
  expect(leaks(refused, key.privateKey)).toBe(false)
  expect(refused.includes(lines[1])).toBe(false)
}, 30_000)

test.skipIf(!windows)('Windows DPAPI: a blob made with other entropy or for other data does not open as a key', () => {
  const blob = windowsDpapi('Protect', Buffer.from('not a key'))
  expect(windowsDpapi('Unprotect', blob).toString()).toBe('not a key')
  const at = base()
  writeFileSync(keyFiles(at).protectedFile, `${PROTECTED_HEADER}\n${blob.toString('base64')}\n`)
  expect(message(() => loadSigningKey({ base: at, platform: 'win32', ...quiet }))).toContain('does not hold a readable private key')
}, 30_000)

test('protect keeps the plain key when it is not the trusted pair, when the new file does not open, and when a protected file exists', () => {
  const key = pair(), stranger = pair()
  let at = base(), { plainFile, protectedFile } = keyFiles(at)
  writeFileSync(plainFile, key.pem)
  expect(message(() => protectPlainKey(stranger.publicKey, { base: at, platform: 'win32', dpapi: fake }))).toContain('is not the one in src/main/update-key.ts; nothing was changed')
  expect(unchanged(plainFile, key.pem)).toBe(true)
  expect(existsSync(protectedFile)).toBe(false)
  // Written, but reading it back fails: the new file goes, the plain one stays.
  const broken: Dpapi = (operation, data) => operation === 'Protect' ? fake(operation, data) : (() => { throw Error('The data is invalid.') })()
  const refused = message(() => protectPlainKey(key.publicKey, { base: at, platform: 'win32', dpapi: broken }))
  expect(refused).toContain(`The plain key at ${plainFile} was kept`)
  expect(leaks(refused, key.privateKey)).toBe(false)
  expect(unchanged(plainFile, key.pem)).toBe(true)
  expect(existsSync(protectedFile)).toBe(false)
  // Opens, but to another key.
  const swapped: Dpapi = (operation, data) => operation === 'Protect' ? fake(operation, data) : stranger.privateKey.export({ type: 'pkcs8', format: 'der' })
  expect(message(() => protectPlainKey(key.publicKey, { base: at, platform: 'win32', dpapi: swapped }))).toContain('does not open to the same key')
  expect(unchanged(plainFile, key.pem)).toBe(true)
  expect(existsSync(protectedFile)).toBe(false)
  // A protected file already there is never replaced, and --remove-plain does not remove the plain key next to one that
  // does not open.
  writeFileSync(protectedFile, 'existing')
  expect(message(() => protectPlainKey(key.publicKey, { base: at, platform: 'win32', dpapi: fake }))).toContain('already at')
  expect(message(() => protectPlainKey(key.publicKey, { base: at, platform: 'win32', dpapi: fake, removePlain: true }))).toContain(`The plain key at ${plainFile} was kept`)
  expect(readFileSync(protectedFile, 'utf8')).toBe('existing')
  expect(unchanged(plainFile, key.pem)).toBe(true)
  // By default both stay (the macos-port line reads only the plain key); the protected one is read, the plain one named.
  ;({ plainFile, protectedFile } = keyFiles(at = base()))
  writeFileSync(plainFile, key.pem)
  expect(protectPlainKey(key.publicKey, { base: at, platform: 'win32', dpapi: fake })).toEqual({ protectedFile, plainFile, created: true, plainRemoved: false })
  expect(unchanged(plainFile, key.pem)).toBe(true)
  const warned: string[] = []
  expect(loadSigningKey({ base: at, platform: 'win32', dpapi: fake, warn: line => warned.push(line) }).format).toBe('protected')
  expect(warned).toEqual([`A plain copy of the signing key is still at ${plainFile}.`])
  // Run again with --remove-plain: the protected file there is checked, left as it is, and then the plain one goes.
  const kept = readFileSync(protectedFile, 'utf8')
  expect(message(() => protectPlainKey(stranger.publicKey, { base: at, platform: 'win32', dpapi: fake, removePlain: true }))).toContain('nothing was changed')
  const opensToStranger: Dpapi = (operation, data) => operation === 'Protect' ? fake(operation, data) : stranger.privateKey.export({ type: 'pkcs8', format: 'der' })
  expect(message(() => protectPlainKey(key.publicKey, { base: at, platform: 'win32', dpapi: opensToStranger, removePlain: true }))).toContain('does not open to the same key')
  expect([existsSync(plainFile), readFileSync(protectedFile, 'utf8') === kept]).toEqual([true, true])
  expect(protectPlainKey(key.publicKey, { base: at, platform: 'win32', dpapi: fake, removePlain: true })).toEqual({ protectedFile, plainFile, created: false, plainRemoved: true })
  expect([existsSync(plainFile), readFileSync(protectedFile, 'utf8') === kept]).toEqual([false, true])
  expect(publicKeyOf(loadSigningKey({ base: at, platform: 'win32', dpapi: fake, ...quiet }).privateKey)).toBe(key.publicKey)
  // With the plain key gone, there is nothing to protect or remove.
  expect(message(() => protectPlainKey(key.publicKey, { base: at, platform: 'win32', dpapi: fake, removePlain: true }))).toContain('no plain signing key')
  // No plain key, or not a PEM.
  expect(message(() => protectPlainKey(key.publicKey, { base: base(), platform: 'win32', dpapi: fake }))).toContain('no plain signing key')
  const odd = base()
  writeFileSync(odd, 'hello')
  expect(message(() => protectPlainKey(key.publicKey, { base: odd, platform: 'win32', dpapi: fake }))).toContain('is not a PEM private key')
})

test('a plain key is still read, with a one-line reminder that names only the file', () => {
  const at = base(), key = pair(), warned: string[] = []
  writeFileSync(at, key.pem)
  const loaded = signingKey(key.publicKey, { base: at, platform: 'win32', dpapi: fake, warn: line => warned.push(line) })
  expect([loaded.file, loaded.format]).toEqual([at, 'plain'])
  expect(warned).toEqual([`The signing key at ${at} is not encrypted: run \`bun run update:key protect\`.`])
  // The pair check is unchanged.
  expect(message(() => signingKey(pair().publicKey, { base: at, platform: 'win32', dpapi: fake, ...quiet }))).toBe(`the key at ${at} is not the one in src/main/update-key.ts`)
})

test('KALEIDO_UPDATE_KEY may name either file, and what it holds decides how it is read', () => {
  const key = pair(), folder = base()
  // A file with any name holding the protected format.
  const custom = join(dirname(folder), 'my-key')
  writeFileSync(custom, `${PROTECTED_HEADER}\r\n${fake('Protect', key.privateKey.export({ type: 'pkcs8', format: 'der' })).toString('base64')}\r\n`)
  expect(formatOf(readFileSync(custom))).toBe('protected')
  const loaded = loadSigningKey({ base: custom, platform: 'win32', dpapi: fake, ...quiet })
  expect([loaded.file, loaded.format, publicKeyOf(loaded.privateKey)]).toEqual([custom, 'protected', key.publicKey])
  // Naming the .dpapi file directly.
  const { protectedFile } = keyFiles(folder)
  writeFileSync(protectedFile, readFileSync(custom))
  expect(keyFiles(protectedFile)).toEqual(keyFiles(folder))
  expect(loadSigningKey({ base: protectedFile, platform: 'win32', dpapi: fake, ...quiet }).file).toBe(protectedFile)
  // A PEM under the .dpapi name is still a PEM.
  writeFileSync(protectedFile, key.pem)
  expect(loadSigningKey({ base: folder, platform: 'win32', dpapi: fake, ...quiet }).format).toBe('plain')
})

test('damaged, foreign and missing files are refused without showing what is in them', () => {
  const key = pair(), at = base(), { plainFile, protectedFile } = keyFiles(at)
  expect(message(() => loadSigningKey({ base: at, platform: 'win32', dpapi: fake }))).toContain('no signing key at')
  // A damaged protected file is not skipped in favour of the plain one: that would hide the damage.
  writeFileSync(plainFile, key.pem)
  writeFileSync(protectedFile, `${PROTECTED_HEADER}\nnot*base64\n`)
  expect(message(() => loadSigningKey({ base: at, platform: 'win32', dpapi: fake, ...quiet }))).toContain('is damaged')
  // Header changed: not recognised at all.
  writeFileSync(protectedFile, `Something else\n${fake('Protect', key.privateKey.export({ type: 'pkcs8', format: 'der' })).toString('base64')}\n`)
  expect(message(() => loadSigningKey({ base: at, platform: 'win32', dpapi: fake, ...quiet }))).toContain('is neither a protected signing key nor a PEM private key')
  // A PEM whose body was changed.
  const lines = key.pem.split('\n')
  lines[1] = 'AAAA' + lines[1].slice(4)
  writeFileSync(protectedFile, lines.join('\n'))
  const refused = message(() => loadSigningKey({ base: at, platform: 'win32', dpapi: fake, ...quiet }))
  expect(refused).toContain('does not hold a readable private key')
  expect(leaks(refused, key.privateKey)).toBe(false)
  // Not Ed25519.
  const { privateKey: ec } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  writeFileSync(protectedFile, ec.export({ type: 'pkcs8', format: 'pem' }) as string)
  expect(message(() => loadSigningKey({ base: at, platform: 'win32', dpapi: fake, ...quiet }))).toContain('does not hold an Ed25519 key')
})

test('off Windows there is no DPAPI: the plain key works as before, protecting is refused clearly', () => {
  const key = pair(), at = base(), { plainFile, protectedFile } = keyFiles(at), warned: string[] = []
  writeFileSync(protectedFile, `${PROTECTED_HEADER}\n${fake('Protect', Buffer.from('x')).toString('base64')}\n`)
  expect(message(() => loadSigningKey({ base: at, platform: 'darwin' }))).toContain('DPAPI is only on Windows')
  writeFileSync(plainFile, key.pem)
  const loaded = loadSigningKey({ base: at, platform: 'darwin', warn: line => warned.push(line) })
  expect([loaded.file, loaded.format, publicKeyOf(loaded.privateKey)]).toEqual([plainFile, 'plain', key.publicKey])
  expect(warned).toEqual([])
  expect(message(() => protectPlainKey(key.publicKey, { base: at, platform: 'linux' }))).toContain('DPAPI is only on Windows')
  expect(unchanged(plainFile, key.pem)).toBe(true)
  // A new pair there is a plain PEM, and an existing key in either form is never replaced.
  const fresh = base(), made = generateSigningKey({ base: fresh, platform: 'linux' })
  expect([made.file, made.format, formatOf(readFileSync(fresh))]).toEqual([fresh, 'plain', 'plain'])
  expect(message(() => generateSigningKey({ base: fresh, platform: 'linux' }))).toContain('already exists')
  expect(message(() => generateSigningKey({ base: at, platform: 'win32', dpapi: fake }))).toContain(`already exists at ${protectedFile}`)
  rmSync(protectedFile)
  expect(message(() => generateSigningKey({ base: at, platform: 'win32', dpapi: fake }))).toContain(`already exists at ${plainFile}`)
  expect(unchanged(plainFile, key.pem)).toBe(true)
})

test('a new pair on Windows is read back before it counts, and a failed read-back leaves no file', () => {
  const at = base(), { plainFile, protectedFile } = keyFiles(at)
  const made = generateSigningKey({ base: at, platform: 'win32', dpapi: fake })
  expect([made.file, made.format]).toEqual([protectedFile, 'protected'])
  expect(existsSync(plainFile)).toBe(false)
  const failing = base()
  expect(message(() => generateSigningKey({ base: failing, platform: 'win32', dpapi: (operation, data) => operation === 'Protect' ? fake(operation, data) : Buffer.from('junk') }))).toContain('does not hold a readable private key')
  expect(existsSync(keyFiles(failing).protectedFile)).toBe(false)
})

test('release-code.mjs and update-key.mjs read and write the key only through scripts/signing-key.mts', () => {
  const root = resolve(import.meta.dir, '..')
  const release = readFileSync(join(root, 'scripts/release-code.mjs'), 'utf8'), cli = readFileSync(join(root, 'scripts/update-key.mjs'), 'utf8')
  expect(release).toContain("from './signing-key.mts'")
  expect(release).toContain('signingKey(trustedPublicKey(root))')
  expect(release).not.toContain('createPrivateKey')
  expect(cli).toContain('protectPlainKey(trustedPublicKey(root)')
  // The plain key goes only when asked, and the command says what that means for the macos-port line either way.
  expect(cli).toContain("removePlain: options.includes('--remove-plain')")
  expect(cli.match(/macos-port line reads only/g)?.length).toBe(2)
  expect(cli).not.toContain('generateKeyPairSync')
  expect(cli).not.toContain("format: 'pem'")
})

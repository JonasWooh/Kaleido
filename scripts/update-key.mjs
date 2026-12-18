// `bun run update:key`: makes the key pair that signs code bundles. Once, by the publisher.
//
// The private key is written outside the repository and is never printed. Whoever holds it can publish code that every
// installed copy will run, so: keep it on this machine and in one offline backup, nowhere else. If it is lost, the next
// release needs a new pair, which changes the runtime id, so that release has to be installed by hand once.
// The public key goes into src/main/update-key.ts and is committed.
import { generateKeyPairSync } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

export const privateKeyPath = () => process.env.KALEIDO_UPDATE_KEY || join(homedir(), '.kaleido', 'update-signing-key.pem')

if (import.meta.main) {
  const file = privateKeyPath(), root = resolve(import.meta.dirname, '..')
  if (existsSync(file)) { console.error(`A signing key already exists at ${file}. It is not replaced: every installed copy trusts its public half.`); process.exit(1) }
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, privateKey.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx', mode: 0o600 })
  const spki = publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
  writeFileSync(join(root, 'src/main/update-key.ts'), `/**
 * The public half of the key that signs code bundles (Ed25519, SPKI DER in base64). Made by scripts/update-key.mjs;
 * the private half is on the publisher's machine and nowhere in this repository. Part of the start-up entry: a new key
 * is a new runtime, and the release that carries it has to be installed as a whole package.
 */
export const UPDATE_PUBLIC_KEY = '${spki}'
`)
  console.log(`Private key: ${file}\nPublic key written to src/main/update-key.ts (${spki})\nBack the private key up offline. Do not commit it, upload it or send it to anyone.`)
}

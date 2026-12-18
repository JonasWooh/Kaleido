// The key pair that signs code bundles. By the publisher only.
//
//   bun run update:key                           once: a new pair. On Windows the private half is written encrypted with
//                                                DPAPI for this Windows user (update-signing-key.pem.dpapi); elsewhere as
//                                                a plain PEM. Never replaces a key that exists.
//   bun run update:key protect [--remove-plain]  the plain update-signing-key.pem becomes the protected file. The plain
//                                                file stays unless --remove-plain: the macos-port line still reads only
//                                                it, and its own update:key makes a new pair (a new runtime) when it finds
//                                                none. --remove-plain removes it only after the protected file has been
//                                                read back and found to be the pair of src/main/update-key.ts; run again
//                                                later, it checks the protected file that is there, then removes it.
//
// The private key is kept outside the repository and is never printed (scripts/signing-key.mts). Whoever holds it can
// publish code that every installed copy will run, so: keep it on this machine and in one offline backup, nowhere else.
// The protected file opens only for this Windows user on this machine, so it is no backup. If the key is lost, the next
// release needs a new pair, which changes the runtime id, so that release has to be installed by hand once.
// The public key goes into src/main/update-key.ts and is committed.
import { writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { generateSigningKey, protectPlainKey, privateKeyPath, trustedPublicKey } from './signing-key.mts'

export { privateKeyPath }

if (import.meta.main) {
  const root = resolve(import.meta.dirname, '..'), [command, ...options] = process.argv.slice(2)
  const fail = message => { console.error(`update-key: ${message}`); process.exit(1) }
  const usage = 'use `bun run update:key` (a new pair) or `bun run update:key protect [--remove-plain]`'
  try {
    if (command === 'protect') {
      const unknown = options.filter(option => option !== '--remove-plain')
      if (unknown.length) fail(`unknown option ${unknown.join(' ')}; ${usage}`)
      const { protectedFile, plainFile, created, plainRemoved } = protectPlainKey(trustedPublicKey(root), { removePlain: options.includes('--remove-plain') })
      console.log(`${created ? 'Protected key' : 'Checked the protected key'}: ${protectedFile} (opens only for this Windows user on this machine).`)
      if (plainRemoved) {
        console.log(`Removed the plain key ${plainFile}. Keep the offline backup.`)
        console.log('The macos-port line reads only the plain key: bring scripts/signing-key.mts there before signing on it, and do not run its update:key.')
      } else console.log(`Kept the plain key ${plainFile} (the macos-port line reads only it). Remove it with \`bun run update:key protect --remove-plain\`.`)
    } else if (command === undefined) {
      const { file, format, publicKey } = generateSigningKey()
      writeFileSync(join(root, 'src/main/update-key.ts'), `/**
 * The public half of the key that signs code bundles (Ed25519, SPKI DER in base64). Made by scripts/update-key.mjs;
 * the private half is on the publisher's machine and nowhere in this repository. Part of the start-up entry: a new key
 * is a new runtime, and the release that carries it has to be installed as a whole package.
 */
export const UPDATE_PUBLIC_KEY = '${publicKey}'
`)
      console.log(`Private key: ${file}${format === 'protected' ? ' (encrypted for this Windows user)' : ''}\nPublic key written to src/main/update-key.ts (${publicKey})`)
      console.log('Back the private key up offline. Do not commit it, upload it or send it to anyone.')
    } else fail(`unknown command ${command}; ${usage}`)
  } catch (error) { fail(error.message) }
}

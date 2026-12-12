import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { bundleFileName, type CodeManifest } from '../../src/main/code-bundle'

/** A publisher of test bundles: its own key pair, never the real one. */
export function publisher() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  return { privateKey, publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64') }
}

const sha256 = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex')

/** A release's bundle: the archive (any bytes will do), its packed form and the signed manifest text. */
export function release(privateKey: KeyObject, version: string, runtime: string, content = `code of ${version}`, change: Partial<CodeManifest> = {}) {
  const archive = Buffer.from(content), packed = gzipSync(archive)
  const manifest = JSON.stringify({ version, runtime, file: bundleFileName(version), size: packed.length, sha256: sha256(packed), asarSize: archive.length, asarSha256: sha256(archive), ...change })
  return { archive, packed, text: JSON.stringify({ manifest, signature: sign(null, Buffer.from(manifest), privateKey).toString('base64') }) }
}

/** Puts a bundle where a finished download leaves it: `<dir>/<version>/code.asar` and `manifest.json`. */
export function install(dir: string, version: string, bundle: { archive: Buffer; text: string }): void {
  mkdirSync(join(dir, version), { recursive: true })
  writeFileSync(join(dir, version, 'code.asar'), bundle.archive)
  writeFileSync(join(dir, version, 'manifest.json'), bundle.text)
}

// Publish only the public GitHub release's verified files. No signing key, source checkout or dist/ upload.
import { join } from 'node:path'
import { readFileSync, writeFileSync } from 'node:fs'
import { releaseAssets } from './release-assets.mts'
import { gunzipSync } from 'node:zlib'
import { bundleFileName, manifestFileName, newerVersion, readSigned, sha256 } from '../src/main/code-bundle'
import { CNB_REPOSITORY } from '../src/main/update-mirror'
import { UPDATE_PUBLIC_KEY } from '../src/main/update-key'
import { mirrorLatest, releaseFile, UPDATE_HEADERS } from '../src/main/update-check'

const repository = CNB_REPOSITORY!
const slug = repository.replace('https://cnb.cool/', '')
const cli = ['bun', 'x', '--bun', '--package', '@cnbcool/cnb-cli@1.25.46', 'cnb']
type Release = { id: string; tag_name: string; draft: boolean; prerelease: boolean; assets?: { name: string; size: number }[] }
type Ticket = { upload_url: string; verify_url: string }
export interface GitHubRelease {
  tag_name: string; name: string; body: string; draft: boolean; prerelease: boolean
  assets: { name: string; size: number; digest: string }[]
}

// The CLI uses its own device login. Never log arguments, temporary upload tickets or raw responses.
function call<T>(command: string, args: string[], optional = false): T {
  const result = Bun.spawnSync([...cli, 'releases', command, '--repo', slug, '--verbose', ...args], { stdout: 'pipe', stderr: 'pipe' })
  let response
  try { response = JSON.parse(result.stdout.toString()) }
  catch { throw Error(`CNB ${command} failed. Check the CLI login with: ${cli.join(' ')} status --host cnb.cool`) }
  if (optional && response.status === 404) return undefined as T
  if (result.exitCode !== 0 || !(response.status >= 200 && response.status < 300)) {
    throw Error(`CNB ${command}: HTTP ${response.status}, code ${response.data?.errcode ?? '-'}`)
  }
  return response.data
}

export function verifiedFiles(version: string, release: GitHubRelease, folder: string): Map<string, Buffer> {
  if (!/^\d+\.\d+\.\d+$/.test(version) || release.tag_name !== `v${version}` || release.draft || release.prerelease) throw Error('Expected a stable GitHub release')
  const manifest = manifestFileName(version), bundle = bundleFileName(version), sums = `SHA256SUMS-${version}.txt`
  const allowed = [...releaseAssets(version, name => release.assets.some(asset => asset.name === name && asset.size > 0)), sums]
  const files = new Map<string, Buffer>()
  for (const asset of release.assets) {
    if (!allowed.includes(asset.name) || files.has(asset.name)) throw Error('Unexpected release file')
    const bytes = readFileSync(join(folder, asset.name))
    if (bytes.length !== asset.size || asset.digest !== `sha256:${sha256(bytes)}`) throw Error(`GitHub hash mismatch: ${asset.name}`)
    files.set(asset.name, bytes)
  }
  const text = files.get(manifest), packed = files.get(bundle), list = files.get(sums)
  if (!text || !packed || !list) throw Error('Missing release files')
  const hashes = list.toString().trim().split(/\r?\n/).map(line => line.trim().split(/\s+/))
  if (hashes.length !== files.size - 1 || hashes.some(parts => parts.length !== 2)) throw Error('Invalid checksums list')
  for (const [name, bytes] of files) {
    if (name !== sums && !hashes.some(([hash, file]) => file === name && hash === sha256(bytes))) throw Error(`Checksums differ: ${name}`)
  }
  const signed = readSigned(text.toString(), UPDATE_PUBLIC_KEY)
  if (!signed || signed.version !== version || signed.size !== packed.length || signed.sha256 !== sha256(packed)) throw Error('Invalid signed update')
  const archive = gunzipSync(packed, { maxOutputLength: signed.asarSize })
  if (archive.length !== signed.asarSize || sha256(archive) !== signed.asarSha256) throw Error('Invalid unpacked update')
  files.set('latest.json', text)
  return files
}

async function upload(id: string, name: string, bytes: Buffer) {
  const args = ['--release-id', id]
  const ticket = call<Ticket>('post-release-asset-upload-url', [...args, '--asset-name', name, '--size', String(bytes.length), '--ttl', '0'])
  const target = new URL(ticket.upload_url), confirm = new URL(ticket.verify_url)
  const prefix = `/${slug}/-/releases/${id}/asset-upload-confirmation/`
  if (target.origin !== 'https://asset.cnb.cool' || confirm.origin !== 'https://api.cnb.cool' || !confirm.pathname.startsWith(prefix)) throw Error('Unexpected CNB upload endpoint')
  const parts = confirm.pathname.slice(prefix.length).split('/')
  if (parts.length !== 2 || parts.some(p => !p)) throw Error('Invalid CNB upload ticket')
  const response = await fetch(target, { method: 'PUT', body: bytes, redirect: 'error', signal: AbortSignal.timeout(300_000) })
    .catch(() => { throw Error(`CNB upload failed: ${name}`) })
  if (!response.ok) throw Error(`CNB upload failed: ${name} (HTTP ${response.status})`)
  call('post-release-asset-upload-confirmation', [...args, '--upload-token', decodeURIComponent(parts[0]), '--asset-path', decodeURIComponent(parts[1]), '--ttl', '0'])
  console.log(`CNB uploaded ${name} (${bytes.length} bytes)`)
}

export async function verifyMirrorFiles(tag: string, files: Map<string, Buffer>, latest = true) {
  for (const [name, expected] of files) {
    const url = name === 'latest.json' && latest ? mirrorLatest(repository) : releaseFile(`${repository}/-`, tag, name)
    const response = await fetch(url, { headers: UPDATE_HEADERS, credentials: 'omit', signal: AbortSignal.timeout(180_000) })
    if (!response.ok) throw Error(`CNB read-back failed: ${name} (HTTP ${response.status})`)
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.length !== expected.length || sha256(bytes) !== sha256(expected)) throw Error(`CNB hash mismatch: ${name}`)
    console.log(`CNB verified ${name}`)
  }
}

export async function mirrorRelease(release: GitHubRelease, files: Map<string, Buffer>, github: string, tempDir: string) {
  const tag = release.tag_name
  const latest = call<Release | undefined>('get-latest-release', [], true)
  if (latest && newerVersion(latest.tag_name, tag)) throw Error(`CNB already has ${latest.tag_name}`)
  const existing = call<Release | undefined>('get-release-by-tag', ['--tag', tag], true)
  // Keep links to older installers on CNB when the referenced version is already mirrored.
  let body = release.body
  const tags = new Set(body.match(/v\d+\.\d+\.\d+/g))
  for (const link of tags) {
    const url = `${github}/releases/tag/${link}`
    if (!body.includes(url)) continue
    const target = link === tag ? undefined : call<Release | undefined>('get-release-by-tag', ['--tag', link], true)
    if (link === tag || (target && !target.draft)) body = body.replaceAll(url, `${repository}/-/releases/tag/${link}`)
  }
  if (!newerVersion(tag, '1.2.11')) {
    body = `> 此版仅从 GitHub 检查和下载更新。无法连接时，请查看[国内下载说明](${repository})。\n\n${body}`
  }
  // Pass the Markdown as a file, including on Windows where a long JSON argument can break draft creation.
  const notes = join(tempDir, 'cnb-notes.md')
  if (!existing) writeFileSync(notes, body)
  const draft = existing ?? call<Release>('post-release', ['--tag-name', tag, '--name', release.name,
    '--target-commitish', 'main', '--draft', '--make-latest', 'false', '--body-file', notes])
  if (draft.tag_name !== tag || draft.prerelease || !draft.id) throw Error('Unexpected CNB release')
  if (draft.draft) {
    for (const [name, bytes] of files) {
      const asset = draft.assets?.find(a => a.name === name)
      if (asset && asset.size !== bytes.length) throw Error(`Conflicting draft asset: ${name}`)
      if (asset) continue
      // CNB can omit latest.json from the draft listing even after it is downloadable. Do not re-upload it
      // when resuming. The full read-back below verifies every file, including ones the API did not list.
      if (existing) {
        const check = await fetch(releaseFile(`${repository}/-`, tag, name), { method: 'HEAD', headers: UPDATE_HEADERS, credentials: 'omit', signal: AbortSignal.timeout(15_000) })
        if (check.ok) continue
        if (check.status !== 404) throw Error(`CNB draft check failed: ${name} (HTTP ${check.status})`)
      }
      await upload(draft.id, name, bytes)
    }
    const filled = call<Release>('get-release-by-id', ['--release-id', draft.id])
    if (!filled.draft || filled.tag_name !== tag || filled.assets?.some(a => files.get(a.name)?.length !== a.size)) throw Error('Conflicting CNB draft')
    // Attachments can be read by their versioned address before the latest pointer is moved.
    await verifyMirrorFiles(tag, files, false)
    const now = call<Release | undefined>('get-latest-release', [], true)
    if (now && newerVersion(now.tag_name, tag)) throw Error(`CNB already has ${now.tag_name}`)
    call('patch-release', ['--release-id', draft.id, '--data', JSON.stringify({ draft: false, make_latest: 'true' })])
  } else await verifyMirrorFiles(tag, files, false)
  await verifyMirrorFiles(tag, new Map([['latest.json', files.get('latest.json')!]]))
}

import { afterEach, beforeEach, expect, test } from 'bun:test'
import * as fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chooseBundle, readState } from '../src/main/code-bundle'
import { UpdateInstaller } from '../src/main/update-install'
import { publisher, release } from './support/bundles'

const REPO = 'https://github.com/example/app', RUNTIME = '0123456789abcdef'
const ours = publisher(), stranger = publisher()
let dir: string
beforeEach(() => { dir = join(fs.mkdtempSync(join(tmpdir(), 'kaleido-install-')), 'updates') })
afterEach(() => fs.rmSync(join(dir, '..'), { recursive: true, force: true }))

/** A release page's files, served by address. `requests` records what was asked and how. */
function site(files: Record<string, Uint8Array | string | (() => Response)>) {
  const requests: { url: string; init: RequestInit }[] = []
  const request = (async (url: string, init: RequestInit) => {
    requests.push({ url, init })
    const file = files[url]
    if (file === undefined) return new Response('', { status: 404 })
    return typeof file === 'function' ? file() : new Response(file)
  }) as unknown as typeof fetch
  return { request, requests }
}
const published = (version: string, bundle: ReturnType<typeof release>) => ({
  [`${REPO}/releases/download/v${version}/Kaleido-${version}-update.json`]: bundle.text,
  [`${REPO}/releases/download/v${version}/Kaleido-${version}-code.asar.gz`]: bundle.packed,
})
const installer = (request: typeof fetch, extra: Partial<ConstructorParameters<typeof UpdateInstaller>[0]> = {}) =>
  new UpdateInstaller({ dir, current: '1.2.0', runtime: RUNTIME, publicKey: ours.publicKey, fs, fetch: request, ...extra })

test('a checked download is left for the next start, and the start-up entry accepts it', async () => {
  const bundle = release(ours.privateKey, '1.2.1', RUNTIME, 'x'.repeat(200_000)), { request, requests } = site(published('1.2.1', bundle))
  const progress: { received: number; total: number }[] = []
  const updates = installer(request, { onProgress: value => progress.push(value) })
  expect(updates.status()).toEqual({})
  await updates.download(REPO, 'v1.2.1')

  expect(fs.readFileSync(join(dir, '1.2.1', 'code.asar')).equals(bundle.archive)).toBe(true)
  expect(readState(dir, fs)).toEqual({ next: '1.2.1' })
  expect(updates.status()).toEqual({ staged: '1.2.1' })
  expect(progress[0]).toEqual({ received: 0, total: bundle.packed.length })
  expect(progress.at(-1)).toEqual({ received: bundle.packed.length, total: bundle.packed.length })
  // Two requests, both to this repository's release, with the fixed client name and nothing about the user.
  expect(requests.map(item => item.url)).toEqual(Object.keys(published('1.2.1', bundle)))
  for (const item of requests) { expect(item.init.headers).toEqual({ 'User-Agent': 'Kaleido-update-check' }); expect(item.init.credentials).toBe('omit') }
  // What boot.ts does with it at the next start.
  expect(chooseBundle({ dir, baseVersion: '1.2.0', runtime: RUNTIME, publicKey: ours.publicKey, fs }).version).toBe('1.2.1')
})

test('nothing is kept unless everything matches what was signed', async () => {
  const good = release(ours.privateKey, '1.2.1', RUNTIME)
  const refused = async (files: Record<string, Uint8Array | string | (() => Response)>, message: string, extra = {}) => {
    await expect(installer(site(files).request, extra).download(REPO, 'v1.2.1')).rejects.toThrow(message)
    expect(readState(dir, fs)).toEqual({})
    expect(fs.existsSync(join(dir, '1.2.1'))).toBe(false)
  }
  const manifestAt = `${REPO}/releases/download/v1.2.1/Kaleido-1.2.1-update.json`, bundleAt = `${REPO}/releases/download/v1.2.1/Kaleido-1.2.1-code.asar.gz`
  // A manifest signed by someone else, or for another version than asked.
  await refused(published('1.2.1', release(stranger.privateKey, '1.2.1', RUNTIME)), '签名校验失败')
  await refused({ ...published('1.2.1', good), [manifestAt]: release(ours.privateKey, '1.2.2', RUNTIME).text }, '签名校验失败')
  // Ours, but built for another runtime: that release is installed as a whole package.
  await refused(published('1.2.1', release(ours.privateKey, '1.2.1', 'fedcba9876543210')), '不支持应用内更新')
  // The file is not the one the manifest describes: other bytes of the same length, a longer file, a shorter one.
  const flipped = Buffer.from(good.packed); flipped[flipped.length - 1] ^= 1
  await refused({ ...published('1.2.1', good), [bundleAt]: flipped }, '更新包校验失败')
  await refused({ ...published('1.2.1', good), [bundleAt]: Buffer.concat([good.packed, Buffer.alloc(10)]) }, '文件比发布的大')
  await refused({ ...published('1.2.1', good), [bundleAt]: good.packed.subarray(0, 10) }, '更新包校验失败')
  // The packed file is as signed, but what comes out of it is not (a manifest that lies about the archive).
  await refused(published('1.2.1', release(ours.privateKey, '1.2.1', RUNTIME, undefined, { asarSha256: 'a'.repeat(64) })), '更新包校验失败')
  await refused(published('1.2.1', release(ours.privateKey, '1.2.1', RUNTIME, 'y'.repeat(5000), { asarSize: 100 })), '更新包解压失败')
  // Missing files and failing servers.
  await refused({}, '读取更新清单失败（404）')
  await refused({ [manifestAt]: good.text }, '服务器返回 404')
  // Not newer than what runs.
  await refused(published('1.2.1', good), '当前已经是 1.2.1', { current: '1.2.1' })
})

test('addresses and versions that are not a release of this repository are refused before any request', async () => {
  const { request, requests } = site({})
  const updates = installer(request)
  for (const repository of ['http://github.com/example/app', 'https://example.com/a/b', `${REPO}/../x`, undefined]) await expect(updates.download(repository, 'v1.2.1')).rejects.toThrow('无效的项目地址')
  for (const tag of ['latest', 'v1.2.1/../../x', '1.2', '', 7]) await expect(updates.download(REPO, tag)).rejects.toThrow('无效的版本号')
  expect(requests).toEqual([])
})

test('a download can be cancelled, stalls are given up, and either leaves nothing behind', async () => {
  const bundle = release(ours.privateKey, '1.2.1', RUNTIME)
  const hanging = (signalOf: () => AbortSignal | undefined) => () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(bundle.packed.subarray(0, 5)); signalOf()?.addEventListener('abort', () => controller.error(new Error('aborted'))) } }))
  let signal: AbortSignal | undefined
  const files = { ...published('1.2.1', bundle), [`${REPO}/releases/download/v1.2.1/Kaleido-1.2.1-code.asar.gz`]: hanging(() => signal) }
  const { request } = site(files)
  const watching = (async (url: string, init: RequestInit) => { if (url.endsWith('.gz')) signal = init.signal ?? undefined; return request(url, init) }) as unknown as typeof fetch

  const cancelled = installer(watching, { onProgress: value => { if (value.received === 5) queueMicrotask(() => cancelled.cancel()) } })
  await expect(cancelled.download(REPO, 'v1.2.1')).rejects.toThrow('已取消下载')
  const stalled = installer(watching, { stallMs: 30 })
  await expect(stalled.download(REPO, 'v1.2.1')).rejects.toThrow('下载更新失败：长时间没有收到数据')
  expect(readState(dir, fs)).toEqual({})
  // After a failure the same version can be asked for again.
  await installer(site(published('1.2.1', bundle)).request).download(REPO, 'v1.2.1')
  expect(readState(dir, fs)).toEqual({ next: '1.2.1' })
})

test('one download at a time; asking for the same version again joins it', async () => {
  const bundle = release(ours.privateKey, '1.2.1', RUNTIME), { request, requests } = site({ ...published('1.2.1', bundle), ...published('1.2.2', release(ours.privateKey, '1.2.2', RUNTIME)) })
  const updates = installer(request)
  const first = updates.download(REPO, 'v1.2.1'), same = updates.download(REPO, 'v1.2.1')
  await expect(updates.download(REPO, 'v1.2.2')).rejects.toThrow('正在下载另一个版本')
  await Promise.all([first, same])
  expect(requests).toHaveLength(2)
  // A newer release replaces the one that is waiting.
  await updates.download(REPO, 'v1.2.2')
  expect(updates.status()).toEqual({ staged: '1.2.2' })
})

test('the status says what a restart would do and what could not start', () => {
  fs.mkdirSync(dir, { recursive: true })
  const write = (state: object) => fs.writeFileSync(join(dir, 'state.json'), JSON.stringify(state))
  const updates = installer(site({}).request, { current: '1.2.1' })
  write({ active: '1.2.1', failed: { version: '1.2.2', at: 1 } }); expect(updates.status()).toEqual({ failed: '1.2.2' })
  write({ active: '1.2.1', next: '1.2.3', failed: { version: '1.2.2', at: 1 } }); expect(updates.status()).toEqual({ staged: '1.2.3', failed: '1.2.2' })
  // Neither is worth saying once the running version is as new.
  write({ next: '1.2.1', failed: { version: '1.2.0', at: 1 } }); expect(updates.status()).toEqual({})
})

test('a Mac installs from a release of its own line, by the manifest published for Macs, and the start-up entry accepts it', async () => {
  const MAC = 'fedcba9876543210', base = `${REPO}/releases/download/mac-v1.2.1/`, windowsBase = `${REPO}/releases/download/v1.2.1/`
  // Two releases of the same number, each its platform's own code: same file name, different bytes.
  const windows = release(ours.privateKey, '1.2.1', RUNTIME, 'the code of main'), mac = release(ours.privateKey, '1.2.1', MAC, 'the code of macos-port')
  expect(mac.packed.equals(windows.packed)).toBe(false)
  const files = {
    [`${windowsBase}Kaleido-1.2.1-update.json`]: windows.text, [`${windowsBase}Kaleido-1.2.1-code.asar.gz`]: windows.packed,
    [`${base}Kaleido-1.2.1-update-mac.json`]: mac.text, [`${base}Kaleido-1.2.1-code.asar.gz`]: mac.packed,
  }
  const { request, requests } = site(files)
  await installer(request, { runtime: MAC, platform: 'darwin' }).download(REPO, 'mac-v1.2.1')
  expect(requests.map(item => item.url)).toEqual([`${base}Kaleido-1.2.1-update-mac.json`, `${base}Kaleido-1.2.1-code.asar.gz`])
  // What is kept is the Mac's code and the Mac's manifest: the start-up entry checks both against the Mac's runtime.
  expect(fs.readFileSync(join(dir, '1.2.1', 'code.asar')).equals(mac.archive)).toBe(true)
  expect(fs.readFileSync(join(dir, '1.2.1', 'manifest.json'), 'utf8')).toBe(mac.text)
  expect(chooseBundle({ dir, baseVersion: '1.2.0', runtime: MAC, publicKey: ours.publicKey, fs }).version).toBe('1.2.1')

  // Each platform takes tags of its own line only, before any request: a Mac never downloads from a Windows release.
  fs.rmSync(dir, { recursive: true, force: true })
  const other = site(files)
  for (const tag of ['v1.2.1', '1.2.1']) await expect(installer(other.request, { runtime: MAC, platform: 'darwin' }).download(REPO, tag)).rejects.toThrow('无效的版本号')
  await expect(installer(other.request).download(REPO, 'mac-v1.2.1')).rejects.toThrow('无效的版本号')
  expect(other.requests).toEqual([])
  expect(fs.existsSync(join(dir, '1.2.1'))).toBe(false)
})
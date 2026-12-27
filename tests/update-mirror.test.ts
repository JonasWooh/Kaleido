import { afterEach, beforeEach, expect, jest, test } from 'bun:test'
import * as fs from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { SettingsStore } from '../src/main/settings'
import { UpdateChecker, UPDATE_HEADERS } from '../src/main/update-check'
import { UpdateInstaller } from '../src/main/update-install'
import { chooseBundle, readState } from '../src/main/code-bundle'
import { publisher, release } from './support/bundles'
import type { UpdateSource } from '../src/shared/types'

const github = 'https://github.com/example/app', cnb = 'https://cnb.cool/example/app'
const latest = `${cnb}/-/releases/latest/download/latest.json`
const githubApi = 'https://api.github.com/repos/example/app/releases/latest'
const runtime = '1234567890abcdef', current = '1.2.8'
const { publicKey, privateKey } = publisher()
const bundle = (version: string) => release(privateKey, version, runtime)
const newer = bundle('1.2.10'), older = bundle('1.2.9')
const prefix = (root: string) => `${root}/releases/download/v1.2.10/Kaleido-1.2.10`
const gh = prefix(github), cn = prefix(cnb + '/-')
let dir: string
beforeEach(() => { dir = fs.mkdtempSync(join(tmpdir(), 'kaleido-mirror-')) })
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

type File = string | Buffer | ((signal: AbortSignal) => Promise<Response>)
function app(files: Record<string, File>, source: UpdateSource = 'auto') {
  const requests: string[] = []
  const fetch = (async (url: string, init: RequestInit) => {
    requests.push(url)
    expect(init.credentials).toBe('omit')
    if (url !== githubApi) expect(init.headers).toEqual(UPDATE_HEADERS)
    const file = files[url]
    if (!file) return new Response('unavailable', { status: 503 })
    return typeof file === 'function' ? file(init.signal!) : new Response(file)
  }) as unknown as typeof globalThis.fetch
  const checker = new UpdateChecker({ file: join(dir, source + '.json'), current, fetch, source,
    mirror: { repository: cnb, publicKey }, bundles: { publicKey, runtime } })
  const installer = new UpdateInstaller({ dir, fs, current, runtime, publicKey, fetch, mirror: cnb })
  return { requests, checker, installer }
}

const githubFiles = {
  [githubApi]: JSON.stringify({ tag_name: 'v1.2.10', assets: [{ name: 'Kaleido-1.2.10-update.json' }] }),
  [gh + '-update.json']: newer.text, [gh + '-code.asar.gz']: newer.packed,
}
const cnbFiles = { [latest]: newer.text, [cn + '-update.json']: newer.text, [cn + '-code.asar.gz']: newer.packed }

test('a user with no GitHub access finds, downloads and boots the signed update through CNB', async () => {
  const { checker, installer, requests } = app(cnbFiles)
  const info = await checker.check(github, true)
  expect(info).toMatchObject({ latest: '1.2.10', url: cnb + '/-/releases/tag/v1.2.10', code: { tag: 'v1.2.10', source: 'cnb', size: newer.packed.length } })
  expect(requests).toEqual([githubApi, latest])
  const reopened = app({})
  expect(await reopened.checker.check(github)).toEqual(info)
  expect(reopened.requests).toEqual([])
  await installer.download(github, info.code!.tag, 'auto', info.code!.source)
  expect(requests.slice(2)).toEqual([cn + '-update.json', cn + '-code.asar.gz'])
  expect(chooseBundle({ dir, baseVersion: current, fs, publicKey, runtime }).version).toBe('1.2.10')
})

test('automatic checks compare numeric versions, prefer a signed offer, and discard invalid replies', async () => {
  const check = (files: Record<string, File>) => app(files).checker.check(github, true)
  const slow = async () => { await Bun.sleep(20); return new Response(newer.text) }
  expect((await check({ ...githubFiles, [latest]: older.text, [gh + '-update.json']: slow })).code?.source).toBe('github')
  expect((await check({ ...githubFiles, [latest]: slow, [githubApi]: JSON.stringify({ tag_name: 'v1.2.9' }) })).code?.source).toBe('cnb')
  expect((await check({ ...githubFiles, [latest]: newer.text, [gh + '-update.json']: slow })).code?.source).toBe('cnb')
  // A fresh installation has no previously verified offer to retain.
  fs.rmSync(join(dir, 'auto.json'), { force: true })
  expect((await check({ ...githubFiles, [latest]: older.text, [gh + '-update.json']: 'broken' })).latest).toBe('1.2.9')
  for (const invalid of ['<html>login</html>', ' '.repeat(17_000) + newer.text, newer.text.replace('1.2.10', '9.9.99')]) {
    expect((await check({ ...githubFiles, [latest]: invalid })).code?.source).toBe('github')
  }
  const offline = app({})
  await expect(offline.checker.check(github, true)).rejects.toThrow('国内镜像')
  expect((await offline.checker.cached())?.latest).toBe('1.2.10')
})

test('CNB respects runtime and version, and does not offer unsigned or oversized data', async () => {
  const check = (text: string) => app({ [latest]: text }, 'cnb').checker.check(github, true)
  const mismatch = await check(release(privateKey, '1.2.10', 'fedcba9876543210').text)
  expect(mismatch.url).toBe(cnb + '/-/releases/tag/v1.2.10')
  expect(mismatch.code).toBeUndefined()
  expect((await check(bundle(current).text)).latest).toBeUndefined()
  await expect(check(' '.repeat(17000) + newer.text)).rejects.toThrow('校验失败')
  await expect(check(release(publisher().privateKey, '9.0.0', runtime).text)).rejects.toThrow('校验失败')
})

test('manually selecting either source restricts both checking and downloading to it', async () => {
  for (const source of ['github', 'cnb'] as const) {
    const isCnb = source === 'cnb', root = isCnb ? cn : gh
    const { checker, installer, requests } = app({ ...githubFiles, ...cnbFiles, [root + '-code.asar.gz']: 'corrupt' }, source)
    expect((await checker.check(github, true)).code?.source).toBe(source)
    await expect(installer.download(github, 'v1.2.10', source, isCnb ? 'github' : 'cnb')).rejects.toThrow('校验失败')
    expect(requests.every(url => isCnb === url.startsWith(cnb))).toBe(true)
    expect(readState(dir, fs)).toEqual({})
  }
})

test('automatic download retries the pinned version in both directions and rejects corrupt files', async () => {
  for (const [first, second] of [[cn, gh], [gh, cn]]) {
    const { installer, requests } = app({ ...githubFiles, ...cnbFiles, [first + '-code.asar.gz']: 'corrupt' })
    await installer.download(github, 'v1.2.10', 'auto', first === cn ? 'cnb' : 'github')
    expect(requests).toEqual([first + '-update.json', first + '-code.asar.gz', second + '-update.json', second + '-code.asar.gz'])
    expect(readState(dir, fs)).toEqual({ next: '1.2.10' })
  }
})

test('a cancelled manifest fetch does not try the other source', async () => {
  const pending = (signal: AbortSignal) => new Promise<Response>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
  const { installer, requests } = app({ ...cnbFiles, [gh + '-update.json']: pending })
  const download = installer.download(github, 'v1.2.10')
  installer.cancel()
  await expect(download).rejects.toThrow('已取消下载')
  expect(requests).toEqual([gh + '-update.json'])
  expect(readState(dir, fs)).toEqual({})
})

async function checkWithSlowGithub(mode: 'stalled' | 'newer') {
  const started = Promise.withResolvers<AbortSignal>()
  const fast = Promise.withResolvers<Response>(), slow = Promise.withResolvers<Response>()
  const wait = (signal: AbortSignal) => {
    signal.addEventListener('abort', () => slow.reject(signal.reason), { once: true })
    started.resolve(signal)
    return slow.promise
  }
  const { checker, requests } = app({
    [latest]: () => fast.promise,
    ...(mode === 'stalled' ? { [githubApi]: wait } : { ...githubFiles, [gh + '-update.json']: wait }),
  })
  const pending = checker.check(github, true)
  const signal = await started.promise
  // Keep the cache I/O on real time. Let the verified mirror reply start the grace period before advancing it.
  const nextTurn = new Promise<void>(resolve => setImmediate(resolve))
  jest.useFakeTimers()
  try {
    fast.resolve(new Response(mode === 'stalled' ? newer.text : older.text))
    await nextTurn
    jest.advanceTimersByTime(3499)
    expect(signal.aborted).toBe(false)
    if (mode === 'stalled') {
      jest.advanceTimersByTime(1)
      expect(signal.aborted).toBe(true)
    } else slow.resolve(new Response(newer.text))
  } finally { jest.useRealTimers() }
  return { info: await pending, requests }
}

test('a stalled first source is abandoned, a bad fallback is never staged', async () => {
  const { info, requests } = await checkWithSlowGithub('stalled')
  expect(info.code?.source).toBe('cnb')
  expect(requests).toEqual([githubApi, latest])
  const { installer } = app({ ...githubFiles, ...cnbFiles, [cn + '-update.json']: older.text, [gh + '-code.asar.gz']: 'changed' })
  await expect(installer.download(github, 'v1.2.10', 'auto', 'cnb')).rejects.toThrow('校验失败')
  expect(readState(dir, fs)).toEqual({})
  expect(fs.existsSync(join(dir, '1.2.10'))).toBe(false)
})

test('the saved source is independent of the automatic check opt-out and cannot be a custom URL', async () => {
  const path = join(dir, 'settings.json')
  fs.writeFileSync(path, JSON.stringify({ checkUpdates: false, updateSource: 'https://example.org' }))
  const settings = new SettingsStore(path)
  await settings.load()
  expect(settings.get().updateSource).toBeUndefined()
  await expect(settings.update({ updateSource: 'other' as UpdateSource })).rejects.toThrow()
  await settings.update({ updateSource: 'cnb' })
  const again = new SettingsStore(path)
  await again.load()
  expect(again.get()).toMatchObject({ checkUpdates: false, updateSource: 'cnb' })
})

test('a slower new release beats a fast old mirror, and one stale reply cannot downgrade the cached offer', async () => {
  const { info } = await checkWithSlowGithub('newer')
  expect(info.latest).toBe('1.2.10')
  const onlyOld = app({ [latest]: older.text })
  expect(await onlyOld.checker.check(github, true)).toMatchObject({ latest: '1.2.10', partial: true })
  const restored = app({ ...githubFiles, ...cnbFiles })
  expect((await restored.checker.check(github, true)).partial).toBeFalsy()
})

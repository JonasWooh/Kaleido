import { expect, jest, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { newerVersion, UPDATE_CHECK_INTERVAL_MS, UpdateChecker } from '../src/main/update-check'
import { publisher, release } from './support/bundles'
import { markUpdateSeen, startUpdateChecks } from '../src/renderer/src/automaticUpdates'
import type { UpdateInfo } from '../src/shared/types'

const REPO = 'https://github.com/example/app'

test('the daily timer respects a cached attempt, retries quietly the next day, and skips versions already seen or staged', async () => {
  jest.useFakeTimers()
  const notices: string[] = []
  let calls = 0
  const answer: UpdateInfo = { current: '1.0.0', latest: '3.0.1', url: REPO, checkedAt: 0, attemptedAt: Date.now() - 3600000 }
  const stop = startUpdateChecks(async () => { calls++; return { ...answer } }, version => { notices.push(version); return true })
  const advance = async (ms: number) => { jest.advanceTimersByTime(ms); await Promise.resolve() }
  try {
    await advance(29_999)
    expect(calls).toBe(0)
    await advance(1)
    expect(calls).toBe(1)
    await advance(UPDATE_CHECK_INTERVAL_MS - 3600000 - 30_001)
    expect(calls).toBe(1)
    answer.attemptedAt = Date.now() + 1
    await advance(1)
    expect(calls).toBe(2)
    expect(notices).toEqual([])
    delete answer.attemptedAt
    answer.checkedAt = Date.now() + UPDATE_CHECK_INTERVAL_MS
    await advance(UPDATE_CHECK_INTERVAL_MS)
    await advance(UPDATE_CHECK_INTERVAL_MS)
    expect(calls).toBe(4)
    expect(notices).toEqual(['3.0.1'])
    answer.latest = answer.staged = '3.0.2'
    await advance(UPDATE_CHECK_INTERVAL_MS)
    answer.latest = answer.failed = '3.0.3'
    await advance(UPDATE_CHECK_INTERVAL_MS)
    markUpdateSeen('3.0.4')
    answer.latest = '3.0.4'
    await advance(UPDATE_CHECK_INTERVAL_MS)
    answer.latest = '3.0.5'
    await advance(UPDATE_CHECK_INTERVAL_MS)
    expect(notices).toEqual(['3.0.1', '3.0.5'])
    stop()
    await advance(UPDATE_CHECK_INTERVAL_MS * 2)
    expect(calls).toBe(8)
  } finally { stop(); jest.useRealTimers() }
})

test('switching off before the reply stops the reminder and all future checks', async () => {
  jest.useFakeTimers()
  let checks = 0, notices = 0
  let reply!: (result: UpdateInfo) => void
  const pending = new Promise<UpdateInfo>(resolve => { reply = resolve })
  const stop = startUpdateChecks(() => { checks++; return pending }, () => { notices++; return true })
  try {
    jest.advanceTimersByTime(30000)
    stop()
    reply({ current: '1.0.0', latest: '3.1.0', url: REPO, checkedAt: Date.now() })
    await Promise.resolve()
    jest.advanceTimersByTime(UPDATE_CHECK_INTERVAL_MS * 2)
    expect([checks, notices]).toEqual([1, 0])
  } finally { stop(); jest.useRealTimers() }
})

test('a notice the window could not show is offered again within a minute, without another check', async () => {
  jest.useFakeTimers()
  let checks = 0, shown = false
  const offered: string[] = []
  const stop = startUpdateChecks(async () => { checks++; return { current: '1.0.0', latest: '4.0.0', url: REPO, checkedAt: Date.now() } },
    version => { offered.push(version); return shown })
  try {
    jest.advanceTimersByTime(30_000)
    await Promise.resolve(); await Promise.resolve()
    expect(offered).toEqual(['4.0.0']) // the window was hidden (or over the wall, or under a dialog)
    jest.advanceTimersByTime(60_000)
    expect(offered).toEqual(['4.0.0', '4.0.0'])
    shown = true
    jest.advanceTimersByTime(60_000)
    expect(offered).toEqual(['4.0.0', '4.0.0', '4.0.0'])
    jest.advanceTimersByTime(60_000 * 10)
    expect(offered.length).toBe(3) // said once: not again
    expect(checks).toBe(1)
  } finally { stop(); jest.useRealTimers() }
  // Seen in About before the window could say it: not offered again.
  jest.useFakeTimers()
  const later: string[] = []
  const again = startUpdateChecks(async () => ({ current: '1.0.0', latest: '5.0.0', url: REPO, checkedAt: Date.now() }), version => { later.push(version); return false })
  try {
    jest.advanceTimersByTime(30_000)
    await Promise.resolve(); await Promise.resolve()
    markUpdateSeen('5.0.0')
    jest.advanceTimersByTime(60_000 * 3)
    expect(later).toEqual(['5.0.0'])
  } finally { again(); jest.useRealTimers() }
})

test('About is local only and overlapping automatic and manual checks handle the same failure differently', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-update-'))
  try {
    let requests = 0
    const checker = new UpdateChecker({ file: join(dir, 'cache.json'), current: '1.0.0', now: () => 40_000,
      fetch: (async () => { requests++; await Bun.sleep(30); throw Error('offline') }) as unknown as typeof fetch })
    expect(await checker.cached()).toBeUndefined()
    expect(requests).toBe(0)
    const auto = checker.check(REPO), manual = checker.check(REPO, true)
    await expect(manual).rejects.toThrow('检查更新失败：offline')
    expect(await auto).toEqual({ current: '1.0.0', checkedAt: 0, attemptedAt: 40_000 })
    expect(await checker.cached()).toEqual(await auto)
    expect(requests).toBe(1)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('only a plain, higher version counts as newer', () => {
  expect(newerVersion('1.0.1', '1.0.0')).toBe(true)
  expect(newerVersion('v1.10.0', '1.9.9')).toBe(true)
  expect(newerVersion('2.0.0', '1.99.99')).toBe(true)
  expect(newerVersion('1.0.0', '1.0.0')).toBe(false)
  expect(newerVersion('0.9.9', '1.0.0')).toBe(false)
  for (const odd of ['1.1.0-beta.1', 'latest', '', '1.1', '1.1.0.0']) expect(newerVersion(odd, '1.0.0')).toBe(false)
})

test('GitHub is asked at most once a day, with nothing about the user, and failures stay quiet unless asked for', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-update-'))
  try {
    let now = 1_000_000, answer: () => Response = () => Response.json({ tag_name: 'v1.2.0', html_url: `${REPO}/releases/tag/v1.2.0` })
    const requests: { url: string; init: RequestInit }[] = []
    const checker = new UpdateChecker({ file: join(dir, 'update-check.json'), current: '1.0.0', now: () => now,
      fetch: (async (url: string, init: RequestInit) => { requests.push({ url, init }); return answer() }) as unknown as typeof fetch })

    expect(await checker.check(REPO)).toEqual({ current: '1.0.0', latest: '1.2.0', url: `${REPO}/releases/tag/v1.2.0`, checkedAt: now })
    expect(requests).toHaveLength(1)
    expect(requests[0].url).toBe('https://api.github.com/repos/example/app/releases/latest')
    // No cookie, no identifier: a fixed client name and nothing else.
    expect(requests[0].init.headers).toEqual({ Accept: 'application/vnd.github+json', 'User-Agent': 'Kaleido-update-check' })
    expect(requests[0].init.credentials).toBe('omit')

    // Within a day the remembered answer is used, also by a new instance (a restart).
    now += UPDATE_CHECK_INTERVAL_MS - 1
    const restarted = new UpdateChecker({ file: join(dir, 'update-check.json'), current: '1.0.0', now: () => now, fetch: (async () => { throw new Error('no request expected') }) as unknown as typeof fetch })
    expect((await restarted.check(REPO)).latest).toBe('1.2.0')
    expect(requests).toHaveLength(1)
    // After updating, an answer remembered for the old version is not shown.
    const updated = new UpdateChecker({ file: join(dir, 'update-check.json'), current: '1.2.0', now: () => now, fetch: (async () => Response.json({ tag_name: 'v1.2.0' })) as unknown as typeof fetch })
    expect((await updated.check(REPO)).latest).toBeUndefined()

    // A day later it asks again. A link that is not this repository's release page is replaced by the releases list.
    now += UPDATE_CHECK_INTERVAL_MS
    answer = () => Response.json({ tag_name: '1.3.0', html_url: 'https://evil.example/download' })
    const again = new UpdateChecker({ file: join(dir, 'other.json'), current: '1.0.0', now: () => now,
      fetch: (async (url: string, init: RequestInit) => { requests.push({ url, init }); return answer() }) as unknown as typeof fetch })
    expect(await again.check(REPO)).toMatchObject({ latest: '1.3.0', url: `${REPO}/releases` })

    // No release yet, a private repository, no network: nothing new, no error, and no retry at every start.
    answer = () => new Response('', { status: 404 })
    now += UPDATE_CHECK_INTERVAL_MS
    const before = requests.length
    const offline = { current: '1.0.0', latest: '1.3.0', url: `${REPO}/releases`, attemptedAt: now, checkedAt: now - UPDATE_CHECK_INTERVAL_MS }
    expect(await again.check(REPO)).toEqual(offline)
    const reopened = new UpdateChecker({ file: join(dir, 'other.json'), current: '1.0.0', now: () => now,
      fetch: (async () => { requests.push({ url: 'unexpected', init: {} }); throw Error('offline') }) as unknown as typeof fetch })
    expect(await reopened.check(REPO)).toEqual(offline)
    expect(requests).toHaveLength(before + 1)
    // Asked for by the user: always a request, and the failure is said.
    await expect(again.check(REPO, true)).rejects.toThrow('检查更新失败：还没有发布的版本')
    expect(requests).toHaveLength(before + 2)
    answer = () => Response.json({ tag_name: 'v1.0.0' })
    expect(await again.check(REPO, true)).toEqual({ current: '1.0.0', checkedAt: now })

    for (const bad of ['http://github.com/example/app', 'https://github.com/example', 'https://example.com/a/b', `${REPO}/../x`, undefined]) {
      await expect(again.check(bad, true)).rejects.toThrow('无效的项目地址')
    }
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('a release is installable in the app only with our signed manifest for this runtime; anything else is a link', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-update-'))
  try {
    const RUNTIME = '0123456789abcdef', ours = publisher(), stranger = publisher()
    const manifestAt = `${REPO}/releases/download/v1.2.1/Kaleido-1.2.1-update.json`
    let assets: unknown = [{ name: 'Kaleido-1.2.1-update.json' }, { name: 'Kaleido-1.2.1-code.asar.gz' }], manifest: string | number = ''
    const requests: string[] = []
    const request = (async (url: string) => {
      requests.push(url)
      if (url === manifestAt) return typeof manifest === 'number' ? new Response('', { status: manifest }) : new Response(manifest)
      return Response.json({ tag_name: 'v1.2.1', html_url: `${REPO}/releases/tag/v1.2.1`, assets })
    }) as unknown as typeof fetch
    let n = 0
    const checker = (bundles: { runtime: string; publicKey: string } | null = { runtime: RUNTIME, publicKey: ours.publicKey }, file = `check-${n++}.json`) =>
      new UpdateChecker({ file: join(dir, file), current: '1.2.0', now: () => 1_000_000, fetch: request, bundles: bundles ?? undefined })
    const link = { current: '1.2.0', latest: '1.2.1', url: `${REPO}/releases/tag/v1.2.1`, checkedAt: 1_000_000 }

    const good = release(ours.privateKey, '1.2.1', RUNTIME)
    manifest = good.text
    expect(await checker(null, 'kept.json').check(REPO, true)).toEqual(link)
    expect(requests).toHaveLength(1) // an installation that cannot run bundles does not read the manifest
    const installable = { ...link, code: { size: good.packed.length, tag: 'v1.2.1' } }
    expect(await checker(null, 'kept.json').check(REPO)).toEqual(link)
    expect(await checker(null, 'saved.json').check(REPO, true)).toEqual(link)
    expect(await checker({ runtime: RUNTIME, publicKey: ours.publicKey }, 'saved.json').check(REPO, true)).toEqual(installable)
    expect(requests.at(-1)).toBe(manifestAt)
    // Remembered with the answer: no request within the day, also after a restart.
    const before = requests.length
    expect(await checker({ runtime: RUNTIME, publicKey: ours.publicKey }, 'saved.json').check(REPO)).toEqual(installable)
    expect(requests).toHaveLength(before)

    // Built for another runtime (a newer Electron, a changed start-up entry): the whole package has to be installed.
    manifest = release(ours.privateKey, '1.2.1', 'fedcba9876543210').text
    expect(await checker().check(REPO, true)).toEqual(link)
    // Not signed by us, or a manifest of another version under this release's name.
    manifest = release(stranger.privateKey, '1.2.1', RUNTIME).text
    expect(await checker().check(REPO, true)).toEqual(link)
    manifest = release(ours.privateKey, '1.2.2', RUNTIME).text
    expect(await checker().check(REPO, true)).toEqual(link)
    // A release without a manifest among its files costs no second request.
    for (const without of [[], [{ name: 'Kaleido-1.2.1-win-x64.zip' }], undefined, 'nonsense', [null]]) {
      assets = without
      const count = requests.length
      expect(await checker().check(REPO, true)).toEqual(link)
      expect(requests).toHaveLength(count + 1)
    }
    // The manifest is listed but cannot be read: said when the user asked, quiet otherwise.
    assets = [{ name: 'Kaleido-1.2.1-update.json' }]; manifest = 503
    await expect(checker().check(REPO, true)).rejects.toThrow('检查更新失败：读取更新清单失败（503）')
    expect(await checker().check(REPO)).toEqual({ current: '1.2.0', checkedAt: 0, attemptedAt: 1_000_000 })
  } finally { await rm(dir, { recursive: true, force: true }) }
})

import { expect, jest, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { newerVersion, platformManifestName, releaseLine, UPDATE_CHECK_INTERVAL_MS, UpdateChecker } from '../src/main/update-check'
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
    await expect(again.check(REPO, true)).rejects.toThrow('检查更新失败：暂无发布的版本')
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

test('a Mac asks for the releases tagged mac-v and never for the one GitHub calls the latest', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-update-'))
  try {
    expect(platformManifestName('1.2.1')).toBe('Kaleido-1.2.1-update.json')
    expect(platformManifestName('1.2.1', 'win32')).toBe('Kaleido-1.2.1-update.json')
    expect(platformManifestName('1.2.1', 'linux')).toBe('Kaleido-1.2.1-update.json')
    expect(platformManifestName('1.2.1', 'darwin')).toBe('Kaleido-1.2.1-update-mac.json')
    for (const [platform, tag, version] of [['win32', 'v1.2.1', '1.2.1'], ['win32', '1.2.1', '1.2.1'], ['win32', 'mac-v1.2.1', ''], ['darwin', 'mac-v1.2.1', '1.2.1'], ['darwin', 'v1.2.1', ''], ['darwin', '1.2.1', ''], ['darwin', 'mac-v1.2', ''], ['darwin', 'mac-v1.2.1-beta', '']] as const)
      expect(releaseLine(platform).version(tag)).toBe(version)

    const WINDOWS = '0123456789abcdef', MAC = 'fedcba9876543210', ours = publisher(), API = 'https://api.github.com/repos/example/app/'
    const macRelease = release(ours.privateKey, '1.10.0', MAC), windowsRelease = release(ours.privateKey, '1.12.0', WINDOWS)
    // The repository as GitHub shows it: Windows releases (one of them the latest) and Mac releases side by side.
    let tags = ['mac-v1.2.1', 'mac-v1.10.0', 'mac-v1.9.3', 'mac-vNext', 'mac-v1.99.0-beta']
    const releases: Record<string, object | number> = {
      'mac-v1.10.0': { tag_name: 'mac-v1.10.0', html_url: `${REPO}/releases/tag/mac-v1.10.0`, assets: [{ name: 'Kaleido-1.10.0-update-mac.json' }, { name: 'Kaleido-1.10.0-code.asar.gz' }] },
    }
    let latest: object = { tag_name: 'v1.12.0', html_url: `${REPO}/releases/tag/v1.12.0`, assets: [{ name: 'Kaleido-1.12.0-update.json' }] }
    const files: Record<string, string> = {
      [`${REPO}/releases/download/mac-v1.10.0/Kaleido-1.10.0-update-mac.json`]: macRelease.text,
      [`${REPO}/releases/download/v1.12.0/Kaleido-1.12.0-update.json`]: windowsRelease.text,
    }
    const requests: string[] = []
    const request = (async (url: string) => {
      requests.push(url)
      if (url === `${API}releases/latest`) return Response.json(latest)
      if (url === `${API}git/matching-refs/tags/mac-v?per_page=100`) return Response.json(tags.map(tag => ({ ref: `refs/tags/${tag}` })))
      if (url.startsWith(`${API}releases/tags/`)) {
        const found = releases[url.slice(`${API}releases/tags/`.length)]
        return typeof found === 'object' ? Response.json(found) : new Response('', { status: found ?? 404 })
      }
      return url in files ? new Response(files[url]) : new Response('', { status: 404 })
    }) as unknown as typeof fetch
    let n = 0
    const check = (platform: NodeJS.Platform, current: string, runtime: string | null, force = true) => new UpdateChecker({ file: join(dir, `check-${n++}.json`), current, now: () => 1_000_000, fetch: request, platform,
      bundles: runtime ? { runtime, publicKey: ours.publicKey, platform } : undefined }).check(REPO, force)
    const asked = (): string[] => requests.splice(0).map(url => url.replace(API, '').replace(`${REPO}/releases/download/`, ''))

    // The highest version among the mac-v tags, not the last one listed and nothing that is not a plain version.
    const link = { current: '1.9.3', latest: '1.10.0', url: `${REPO}/releases/tag/mac-v1.10.0`, checkedAt: 1_000_000 }
    const installable = { ...link, code: { size: macRelease.packed.length, tag: 'mac-v1.10.0' } }
    expect(await check('darwin', '1.9.3', MAC)).toEqual(installable)
    expect(asked()).toEqual(['git/matching-refs/tags/mac-v?per_page=100', 'releases/tags/mac-v1.10.0', 'mac-v1.10.0/Kaleido-1.10.0-update-mac.json'])
    // Remembered like any answer; its tag is a Mac tag.
    const kept = new UpdateChecker({ file: join(dir, 'kept.json'), current: '1.9.3', now: () => 1_000_000, fetch: request, platform: 'darwin', bundles: { runtime: MAC, publicKey: ours.publicKey, platform: 'darwin' } })
    expect(await kept.check(REPO, true)).toEqual(installable)
    asked()
    expect(await kept.check(REPO)).toEqual(installable)
    expect(asked()).toEqual([])
    // Another runtime (a Mac package put together differently): the release page. A run that cannot take bundles: too.
    expect(await check('darwin', '1.9.3', WINDOWS)).toEqual(link)
    expect(await check('darwin', '1.9.3', null)).toEqual(link)
    expect(asked()).toEqual(['git/matching-refs/tags/mac-v?per_page=100', 'releases/tags/mac-v1.10.0', 'mac-v1.10.0/Kaleido-1.10.0-update-mac.json', 'git/matching-refs/tags/mac-v?per_page=100', 'releases/tags/mac-v1.10.0'])
    // Already there: the list of tags answers it, and the newer Windows release is nothing to a Mac.
    expect(await check('darwin', '1.10.0', MAC)).toEqual({ current: '1.10.0', checkedAt: 1_000_000 })
    expect(asked()).toEqual(['git/matching-refs/tags/mac-v?per_page=100'])

    // Windows is as before: the latest release, and no Mac release in sight.
    expect(await check('win32', '1.11.0', WINDOWS)).toEqual({ current: '1.11.0', latest: '1.12.0', url: `${REPO}/releases/tag/v1.12.0`, checkedAt: 1_000_000, code: { size: windowsRelease.packed.length, tag: 'v1.12.0' } })
    expect(asked()).toEqual(['releases/latest', 'v1.12.0/Kaleido-1.12.0-update.json'])
    // Should a Mac release ever be marked as the latest, Windows reads no version in its tag: nothing is offered and
    // nothing fetched. The daily check says nothing; a check by hand says the tag is not a version, as for any other.
    latest = { tag_name: 'mac-v9.9.9', html_url: `${REPO}/releases/tag/mac-v9.9.9`, assets: [{ name: 'Kaleido-9.9.9-update.json' }, { name: 'Kaleido-9.9.9-update-mac.json' }] }
    expect(await check('win32', '1.11.0', WINDOWS, false)).toEqual({ current: '1.11.0', checkedAt: 0, attemptedAt: 1_000_000 })
    expect(asked()).toEqual(['releases/latest'])
    expect(await check('win32', '1.11.0', WINDOWS).then(() => 'offered', (error: Error) => error.message)).toBe('检查更新失败：版本号无效')
    expect(asked()).toEqual(['releases/latest'])

    // A tag whose release is not out, is a draft or a pre-release: nothing new, and no word about it.
    tags = [...tags, 'mac-v1.11.0']
    for (const state of [404, { tag_name: 'mac-v1.11.0', draft: true }, { tag_name: 'mac-v1.11.0', prerelease: true }]) {
      releases['mac-v1.11.0'] = state
      expect(await check('darwin', '1.9.3', MAC)).toEqual({ current: '1.9.3', checkedAt: 1_000_000 })
    }
    asked()
    // GitHub failing on it is a failed check: said when asked for, quiet otherwise.
    releases['mac-v1.11.0'] = 503
    await expect(check('darwin', '1.9.3', MAC)).rejects.toThrow('检查更新失败：GitHub 返回 503')
    expect(await check('darwin', '1.9.3', MAC, false)).toEqual({ current: '1.9.3', checkedAt: 0, attemptedAt: 1_000_000 })
    // No Mac release at all yet, whatever else the repository has published.
    tags = []
    await expect(check('darwin', '1.9.3', MAC)).rejects.toThrow('检查更新失败：暂无发布的版本')
    expect(await check('darwin', '1.9.3', MAC, false)).toEqual({ current: '1.9.3', checkedAt: 0, attemptedAt: 1_000_000 })
    asked()

    // A Mac release that carries only the Windows manifest's name (uploaded to the wrong place) is a link.
    tags = ['mac-v1.10.0']
    releases['mac-v1.10.0'] = { tag_name: 'mac-v1.10.0', html_url: `${REPO}/releases/tag/mac-v1.10.0`, assets: [{ name: 'Kaleido-1.10.0-update.json' }, { name: 'Kaleido-1.10.0-code.asar.gz' }] }
    expect(await check('darwin', '1.9.3', MAC)).toEqual(link)
    expect(asked()).toEqual(['git/matching-refs/tags/mac-v?per_page=100', 'releases/tags/mac-v1.10.0'])
  } finally { await rm(dir, { recursive: true, force: true }) }
})
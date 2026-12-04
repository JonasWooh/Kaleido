import { expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { newerVersion, UPDATE_CHECK_INTERVAL_MS, UpdateChecker } from '../src/main/update-check'

const REPO = 'https://github.com/example/app'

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
    expect(await again.check(REPO)).toEqual({ current: '1.0.0', checkedAt: now })
    expect(await again.check(REPO)).toEqual({ current: '1.0.0', checkedAt: now })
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

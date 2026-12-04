import { readFile } from 'node:fs/promises'
import { atomicWrite } from './atomic-file'

import type { UpdateInfo } from '@shared/types'

/** A check made by itself asks GitHub at most this often; in between, the last answer is used. */
export const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60_000
const REPOSITORY = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)$/
const VERSION = /^v?(\d+)\.(\d+)\.(\d+)$/

/** Plain `1.2.3` versions (a leading `v` allowed). Anything else, a pre-release tag for one, is never "newer". */
export function newerVersion(latest: string, current: string): boolean {
  const a = VERSION.exec(latest.trim()), b = VERSION.exec(current.trim())
  if (!a || !b) return false
  for (let i = 1; i <= 3; i++) if (Number(a[i]) !== Number(b[i])) return Number(a[i]) > Number(b[i])
  return false
}

interface Deps {
  /** Remembers the last answer between runs. */
  file: string
  current: string
  fetch?: typeof fetch
  now?: () => number
}

/**
 * Asks GitHub for the repository's latest release: the only request the app makes to anything but Bilibili. It carries
 * no cookie and nothing that identifies the user or the installation (a fixed client name and the public address of the
 * project itself), and goes out at most once a day unless the user presses 检查更新. The app never downloads or
 * installs anything: it shows the version and links to the release page.
 */
export class UpdateChecker {
  private inFlight?: Promise<UpdateInfo>
  constructor(private readonly deps: Deps) {}

  private async saved(): Promise<UpdateInfo | undefined> {
    try {
      const value = JSON.parse(await readFile(this.deps.file, 'utf8')) as Partial<UpdateInfo>
      if (typeof value.checkedAt !== 'number' || value.current !== this.deps.current) return undefined
      const latest = typeof value.latest === 'string' && typeof value.url === 'string' && newerVersion(value.latest, this.deps.current) ? { latest: value.latest, url: value.url } : {}
      return { current: this.deps.current, checkedAt: value.checkedAt, ...latest }
    } catch { return undefined }
  }

  /**
   * `force`: the user asked, so GitHub is asked now and a failure is reported. Otherwise the answer of the last day is
   * returned without a request, and a failed request resolves with "nothing new" (a private or unreachable repository,
   * no release yet, no network: none of them is worth a message nobody asked for).
   */
  check(repository: unknown, force = false): Promise<UpdateInfo> {
    this.inFlight ??= this.run(repository, force).finally(() => { this.inFlight = undefined })
    return this.inFlight
  }

  private async run(repository: unknown, force: boolean): Promise<UpdateInfo> {
    const match = typeof repository === 'string' ? REPOSITORY.exec(repository) : null
    if (!match) throw new Error('无效的项目地址')
    const now = this.deps.now?.() ?? Date.now(), current = this.deps.current
    if (!force) {
      const last = await this.saved()
      if (last && now - last.checkedAt < UPDATE_CHECK_INTERVAL_MS && now >= last.checkedAt) return last
    }
    try {
      const response = await (this.deps.fetch ?? fetch)(`https://api.github.com/repos/${match[1]}/${match[2]}/releases/latest`, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Kaleido-update-check' }, signal: AbortSignal.timeout(10_000), credentials: 'omit' })
      if (!response.ok) {
        void response.body?.cancel().catch(() => {})
        throw new Error(response.status === 404 ? '还没有发布的版本' : `GitHub 返回 ${response.status}`)
      }
      const release = await response.json() as { tag_name?: unknown; html_url?: unknown }
      const tag = typeof release.tag_name === 'string' ? release.tag_name.trim().replace(/^v/, '') : ''
      // Only a page of this repository's own releases is ever offered as a link.
      const url = typeof release.html_url === 'string' && release.html_url.startsWith(`${repository}/releases/`) ? release.html_url : `${repository}/releases`
      const info: UpdateInfo = { current, checkedAt: now, ...(newerVersion(tag, current) ? { latest: tag, url } : {}) }
      await atomicWrite(this.deps.file, JSON.stringify(info)).catch(() => {})
      return info
    } catch (error) {
      if (force) throw new Error(`检查更新失败：${error instanceof Error ? error.message : String(error)}`)
      const info: UpdateInfo = { current, checkedAt: now }
      // Remembered too, so a repository that cannot be reached is not asked again at every start.
      await atomicWrite(this.deps.file, JSON.stringify(info)).catch(() => {})
      return info
    }
  }
}

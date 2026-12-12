import { readFile } from 'node:fs/promises'
import { atomicWrite } from './atomic-file'
import { type CodeManifest, manifestFileName, newerVersion, readSigned } from './code-bundle'

import type { UpdateInfo } from '@shared/types'

export { newerVersion }

/** A check made by itself asks GitHub at most this often; in between, the last answer is used. */
export const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60_000
export const REPOSITORY = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)$/
export const TAG = /^v?\d+\.\d+\.\d+$/
/** A manifest is a few hundred bytes. */
const MAX_MANIFEST_BYTES = 16 * 1024
/** Fixed, like the check's: nothing in a request says who is asking. */
export const UPDATE_HEADERS = { 'User-Agent': 'Kaleido-update-check' }

/**
 * The manifest a release publishes for one platform's packages. A Windows package and a Mac package have runtimes of
 * their own (scripts/runtime-id.mts), so a release says for each of them whether its code bundle may run there: the
 * same bundle file, one signed manifest per platform. A release without the Mac's manifest is a link on a Mac, which
 * is what keeps a bundle that was only ever made for Windows from being run in its place.
 */
export const platformManifestName = (version: string, platform?: NodeJS.Platform): string =>
  platform === 'darwin' ? `Kaleido-${version}-update-mac.json` : manifestFileName(version)

/**
 * What can run a code bundle here. Absent (a development run, a build without the start-up entry): only the link is
 * offered. `platform` picks the release's manifest for this installation; without it, the Windows one.
 */
export interface BundleTarget { runtime: string; publicKey: string; platform?: NodeJS.Platform }

interface Deps {
  /** Remembers the last answer between runs. */
  file: string
  current: string
  fetch?: typeof fetch
  now?: () => number
  bundles?: BundleTarget
}

/** A release's file, by the address GitHub serves it at. Built here from checked parts, never taken from a response. */
export const releaseFile = (repository: string, tag: string, name: string): string => `${repository}/releases/download/${tag}/${name}`

/** The release's signed manifest; `undefined` when what is there is not one of ours. A failed request throws. */
export async function fetchManifest(repository: string, tag: string, version: string, target: Pick<BundleTarget, 'publicKey' | 'platform'>, request: typeof fetch = fetch): Promise<{ text: string; manifest: CodeManifest } | undefined> {
  const response = await request(releaseFile(repository, tag, platformManifestName(version, target.platform)), { headers: UPDATE_HEADERS, signal: AbortSignal.timeout(15_000), credentials: 'omit' })
  if (!response.ok) { void response.body?.cancel().catch(() => {}); throw new Error(`读取更新清单失败（${response.status}）`) }
  const text = await response.text()
  if (text.length > MAX_MANIFEST_BYTES) return undefined
  const manifest = readSigned(text, target.publicKey)
  return manifest && manifest.version === version ? { text, manifest } : undefined
}

/**
 * Asks GitHub for the repository's latest release: the only request the app makes to anything but Bilibili, together
 * with the download the user may then ask for (update-install.ts). It carries no cookie and nothing that identifies
 * the user or the installation (a fixed client name and the public address of the project itself), and goes out at
 * most once a day unless the user presses 检查更新.
 *
 * A release that lists a code bundle built for this installation's runtime can be installed from inside the app
 * (`code` in the answer, with its size); any other is a link to the release page. Nothing is downloaded by a check.
 */
export class UpdateChecker {
  private inFlight?: Promise<UpdateInfo>
  constructor(private readonly deps: Deps) {}

  private async saved(): Promise<UpdateInfo | undefined> {
    try {
      const value = JSON.parse(await readFile(this.deps.file, 'utf8')) as Partial<UpdateInfo>
      if (typeof value.checkedAt !== 'number' || value.current !== this.deps.current) return undefined
      const found = typeof value.latest === 'string' && typeof value.url === 'string' && newerVersion(value.latest, this.deps.current)
      const code = found && this.deps.bundles && typeof value.code?.size === 'number' && value.code.size > 0 && typeof value.code.tag === 'string' && TAG.test(value.code.tag) && value.code.tag.replace(/^v/, '') === value.latest
        ? { code: { size: value.code.size, tag: value.code.tag } } : {}
      return { current: this.deps.current, checkedAt: value.checkedAt, ...(typeof value.attemptedAt === 'number' ? { attemptedAt: value.attemptedAt } : {}), ...(found ? { latest: value.latest, url: value.url, ...code } : {}) }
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
    const now = this.deps.now?.() ?? Date.now(), current = this.deps.current, request = this.deps.fetch ?? fetch
    const last = await this.saved(), attempt = last?.attemptedAt ?? last?.checkedAt
    if (!force && last && attempt !== undefined && now - attempt < UPDATE_CHECK_INTERVAL_MS && now >= attempt) return last
    try {
      const response = await request(`https://api.github.com/repos/${match[1]}/${match[2]}/releases/latest`, {
        headers: { Accept: 'application/vnd.github+json', ...UPDATE_HEADERS }, signal: AbortSignal.timeout(10_000), credentials: 'omit' })
      if (!response.ok) {
        void response.body?.cancel().catch(() => {})
        throw new Error(response.status === 404 ? '还没有发布的版本' : `GitHub 返回 ${response.status}`)
      }
      const release = await response.json() as { tag_name?: unknown; html_url?: unknown; assets?: unknown }
      const tagName = typeof release.tag_name === 'string' && TAG.test(release.tag_name.trim()) ? release.tag_name.trim() : ''
      const tag = tagName.replace(/^v/, '')
      // Only a page of this repository's own releases is ever offered as a link.
      const url = typeof release.html_url === 'string' && release.html_url.startsWith(`${repository}/releases/`) ? release.html_url : `${repository}/releases`
      const info: UpdateInfo = { current, checkedAt: now, ...(newerVersion(tag, current) ? { latest: tag, url } : {}) }
      // The manifest is read only when the release lists one: an older or hand-made release costs no second request.
      const wanted = platformManifestName(tag, this.deps.bundles?.platform)
      const listed = Array.isArray(release.assets) && release.assets.some(asset => (asset as { name?: unknown } | null)?.name === wanted)
      if (info.latest && this.deps.bundles && listed) {
        const signed = await fetchManifest(repository as string, tagName, tag, this.deps.bundles, request)
        if (signed && signed.manifest.runtime === this.deps.bundles.runtime) info.code = { size: signed.manifest.size, tag: tagName }
      }
      await atomicWrite(this.deps.file, JSON.stringify(info)).catch(() => {})
      return info
    } catch (error) {
      const info: UpdateInfo = { current, ...last, checkedAt: last?.checkedAt ?? 0, attemptedAt: now }
      // Keep the last successful result while throttling subsequent automatic attempts.
      await atomicWrite(this.deps.file, JSON.stringify(info)).catch(() => {})
      if (force) throw new Error(`检查更新失败：${error instanceof Error ? error.message : String(error)}`)
      return info
    }
  }
}

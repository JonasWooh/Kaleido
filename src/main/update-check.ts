import { readFile } from 'node:fs/promises'
import { atomicWrite } from './atomic-file'
import { type CodeManifest, manifestFileName, newerVersion, readSigned } from './code-bundle'
import type { UpdateInfo, UpdateSource } from '@shared/types'
import { PARTIAL_UPDATE_INTERVAL_MS, UPDATE_CHECK_INTERVAL_MS } from '../shared/settings'

export { newerVersion, UPDATE_CHECK_INTERVAL_MS }

export const REPOSITORY = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)$/
export const TAG = /^v?\d+\.\d+\.\d+$/
const MAX_MANIFEST_BYTES = 16 * 1024
export const UPDATE_HEADERS = { 'User-Agent': 'Kaleido-update-check' }

/**
 * A platform's own releases in the one repository. The Mac's code is a branch of its own (`macos-port`) and is released
 * from there, so a Mac release and a Windows release are different code under what may be the same version number:
 *
 * - Windows: tags `v1.2.3`, and the release GitHub calls the latest. What every installed Windows copy asks for, from
 *   GitHub or from the mirror, which holds these releases only.
 * - Mac: tags `mac-v1.2.3`, never marked as the latest (`gh release create --latest=false`), found by their tag. GitHub
 *   only: the mirror's "latest" is a Windows release.
 *
 * Neither reads the other's: a Mac does not ask for the latest release, and a Windows copy that were shown a Mac tag
 * would not take it for a version. The manifest has a name per line as well, so a file of one is never read as the
 * other's even if it were uploaded to the wrong release.
 */
export interface ReleaseLine {
  /** What the tags of this line start with; none for the line that GitHub's latest release belongs to. */
  prefix?: string
  /** The version a tag of this line names; '' for any other tag. */
  version(tag: string): string
  manifest(version: string): string
}
const MAC_TAG = /^mac-v(\d+\.\d+\.\d+)$/
const LINES: { windows: ReleaseLine; mac: ReleaseLine } = {
  windows: { version: tag => TAG.test(tag) ? tag.replace(/^v/, '') : '', manifest: manifestFileName },
  mac: { prefix: 'mac-v', version: tag => MAC_TAG.exec(tag)?.[1] ?? '', manifest: version => `Kaleido-${version}-update-mac.json` },
}
export const releaseLine = (platform?: NodeJS.Platform): ReleaseLine => platform === 'darwin' ? LINES.mac : LINES.windows

/** The manifest a release of this platform's line publishes: `Kaleido-<version>-update.json`, on a Mac `-update-mac.json`. */
export const platformManifestName = (version: string, platform?: NodeJS.Platform): string => releaseLine(platform).manifest(version)

/** What can run a code bundle here. `platform` picks the release line of this installation; without it, the Windows one. */
export interface BundleTarget { runtime: string; publicKey: string; platform?: NodeJS.Platform }
export type Origin = Exclude<UpdateSource, 'auto'>
interface Deps {
  file: string
  current: string
  fetch?: typeof fetch
  now?: () => number
  bundles?: BundleTarget
  /** The mirror is fixed at build time. Even a development run without a boot entry verifies its manifest. */
  mirror?: { repository: string; publicKey: string }
  source?: UpdateSource
  /** Whose releases to ask for (`releaseLine`). A check without `bundles` still only looks at its own platform's. */
  platform?: NodeJS.Platform
}

/** Both services use releases/download/<tag>/<filename>. CNB adds /- after the repository name. */
export const releaseFile = (root: string, tag: string, name: string): string => `${root}/releases/download/${tag}/${name}`
export const mirrorLatest = (repository: string): string => `${repository}/-/releases/latest/download/latest.json`

async function signedAt(url: string, publicKey: string, request: typeof fetch, signal: AbortSignal) {
  const response = await request(url, { headers: UPDATE_HEADERS, signal, credentials: 'omit' })
  if (!response.ok) { void response.body?.cancel().catch(() => {}); throw new Error(`读取更新清单失败（${response.status}）`) }
  if (!response.body) return undefined
  const reader = response.body.getReader(), chunks: Uint8Array[] = []
  let bytes = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    bytes += value.length
    if (bytes > MAX_MANIFEST_BYTES) { void reader.cancel().catch(() => {}); return undefined }
    chunks.push(value)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  const manifest = readSigned(text, publicKey)
  return manifest ? { text, manifest } : undefined
}

/** Download by the exact version the user saw, even if a newer release has since appeared. */
export async function fetchManifest(root: string, tag: string, version: string, target: Pick<BundleTarget, 'publicKey' | 'platform'>, request: typeof fetch = fetch, signal = AbortSignal.timeout(15_000)) {
  const signed = await signedAt(releaseFile(root, tag, platformManifestName(version, target.platform)), target.publicKey, request, signal)
  return signed?.manifest.version === version ? signed : undefined
}

/** `version` is what `tag` names in this installation's line; '' when the line has nothing to offer. */
interface Release { partial?: boolean; tag: string; version: string; url: string; origin: Origin; manifest?: CodeManifest }
/** What GitHub says about a release, as far as it is read here. */
interface Published { tag_name?: unknown; html_url?: unknown; assets?: unknown; draft?: unknown; prerelease?: unknown }

/** One checker and one cache per source preference. A manual check shares work but reports errors to the caller. */
export class UpdateChecker {
  private inFlight?: Promise<{ info: UpdateInfo; failure?: Error }>
  private readonly platform: NodeJS.Platform | undefined
  private readonly line: ReleaseLine
  constructor(private readonly deps: Deps) {
    this.platform = deps.platform ?? deps.bundles?.platform
    this.line = releaseLine(this.platform)
  }

  async cached(): Promise<UpdateInfo | undefined> {
    try {
      const value = JSON.parse(await readFile(this.deps.file, 'utf8')) as Partial<UpdateInfo>
      if (typeof value.checkedAt !== 'number' || value.current !== this.deps.current) return undefined
      const found = typeof value.latest === 'string' && typeof value.url === 'string' && newerVersion(value.latest, this.deps.current)
      const source = value.code?.source
      const code = found && this.deps.bundles && typeof value.code?.size === 'number' && value.code.size > 0 && typeof value.code.tag === 'string' && this.line.version(value.code.tag) === value.latest
        ? { code: { size: value.code.size, tag: value.code.tag, ...(source === 'github' || source === 'cnb' ? { source } : {}) } } : {}
      return { current: this.deps.current, checkedAt: value.checkedAt, ...(value.partial === true ? { partial: true } : {}), ...(typeof value.attemptedAt === 'number' ? { attemptedAt: value.attemptedAt } : {}), ...(found ? { latest: value.latest, url: value.url, ...code } : {}) }
    } catch { return undefined }
  }

  async check(repository: unknown, force = false): Promise<UpdateInfo> {
    const match = typeof repository === 'string' ? REPOSITORY.exec(repository) : null
    if (!match || typeof repository !== 'string') throw new Error('无效的项目地址')
    const last = await this.cached(), now = this.deps.now?.() ?? Date.now()
    const attempt = last?.attemptedAt ?? last?.checkedAt
    if (!force && last && attempt !== undefined && now >= attempt && now - attempt < (last.partial ? PARTIAL_UPDATE_INTERVAL_MS : UPDATE_CHECK_INTERVAL_MS)) return last
    this.inFlight ??= this.run(repository, match, now, last).finally(() => { this.inFlight = undefined })
    const { info, failure } = await this.inFlight
    if (force && failure) throw failure
    return info
  }

  /**
   * What GitHub publishes for this line. Windows: the release it calls the latest, in one request. Mac: the highest
   * `mac-v` tag (a list of names only, a few hundred bytes each) and that tag's release if it is newer than what runs;
   * `undefined` when there is none newer, or its release is not out yet, is a draft or a pre-release.
   */
  private async published(match: RegExpExecArray, request: typeof fetch, signal?: AbortSignal): Promise<Published | undefined> {
    const ask = async (path: string, missing?: string): Promise<unknown> => {
      const response = await request(`https://api.github.com/repos/${match[1]}/${match[2]}/${path}`, {
        headers: { Accept: 'application/vnd.github+json', ...UPDATE_HEADERS }, signal: signal ?? AbortSignal.timeout(10_000), credentials: 'omit' })
      if (response.ok) return response.json()
      void response.body?.cancel().catch(() => {})
      if (response.status === 404 && missing === undefined) return undefined
      throw new Error(response.status === 404 ? missing : `GitHub 返回 ${response.status}`)
    }
    const { prefix } = this.line
    if (!prefix) return await ask('releases/latest', '暂无发布的版本') as Published
    const refs = await ask(`git/matching-refs/tags/${prefix}?per_page=100`, '暂无发布的版本')
    const versions = (Array.isArray(refs) ? refs : []).map(ref => {
      const value = (ref as { ref?: unknown } | null)?.ref
      return typeof value === 'string' && value.startsWith('refs/tags/') ? this.line.version(value.slice('refs/tags/'.length)) : ''
    }).filter(Boolean)
    if (!versions.length) throw new Error('暂无发布的版本')
    const highest = versions.reduce((a, b) => newerVersion(b, a) ? b : a)
    if (!newerVersion(highest, this.deps.current)) return undefined
    const release = await ask(`releases/tags/${prefix}${highest}`) as Published | undefined
    return release && release.draft !== true && release.prerelease !== true ? release : undefined
  }

  private async github(repository: string, match: RegExpExecArray, signal?: AbortSignal): Promise<Release> {
    const request = this.deps.fetch ?? fetch
    const release = await this.published(match, request, signal)
    if (!release) return { tag: '', version: '', url: `${repository}/releases`, origin: 'github' }
    const tag = typeof release.tag_name === 'string' ? release.tag_name.trim() : ''
    // A tag of another line (a Mac release shown to Windows as the latest, by mistake) names no version.
    const version = this.line.version(tag)
    if (!version) throw new Error('版本号无效')
    const url = typeof release.html_url === 'string' && release.html_url.startsWith(`${repository}/releases/`) ? release.html_url : `${repository}/releases`
    const wanted = this.line.manifest(version)
    const listed = Array.isArray(release.assets) && release.assets.some(asset => (asset as { name?: unknown } | null)?.name === wanted)
    const key = this.deps.bundles?.publicKey ?? this.deps.mirror?.publicKey
    const checkManifest = listed && newerVersion(version, this.deps.current)
    const signed = key && checkManifest
      ? await fetchManifest(repository, tag, version, { publicKey: key, platform: this.platform }, request, signal) : undefined
    // Older releases without a manifest only offer a link. A broken signature cannot displace a verified mirror.
    if (this.deps.mirror && checkManifest && !signed) throw new Error('更新清单签名校验失败')
    return { tag, version, url, origin: 'github', manifest: signed?.manifest }
  }

  private async cnb(signal?: AbortSignal): Promise<Release> {
    // The mirror holds the Windows line's releases only.
    const mirror = this.line.prefix ? undefined : this.deps.mirror
    if (!mirror) throw new Error('国内镜像不可用')
    const signed = await signedAt(mirrorLatest(mirror.repository), mirror.publicKey, this.deps.fetch ?? fetch, signal ?? AbortSignal.timeout(15_000))
    if (!signed) throw new Error('更新清单签名校验失败')
    const tag = `v${signed.manifest.version}`
    return { tag, version: signed.manifest.version, url: `${mirror.repository}/-/releases/tag/${tag}`, origin: 'cnb', manifest: signed.manifest }
  }

  private async latest(repository: string, match: RegExpExecArray): Promise<Release> {
    if (this.deps.source === 'cnb') return this.cnb()
    if (!this.deps.mirror || this.line.prefix || this.deps.source === 'github') return this.github(repository, match)
    // In automatic mode let either source finish on its own. Give the other a short window to offer a newer
    // version; if neither responds yet, keep the normal timeouts. Equal signed versions prefer the faster source.
    const stop = new AbortController()
    const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(15_000)])
    const replies: Release[] = []
    let timer: ReturnType<typeof setTimeout> | undefined
    const remember = (release: Release) => {
      replies.push(release)
      timer ??= setTimeout(() => stop.abort(), 3500)
    }
    const results = await Promise.allSettled([this.github(repository, match, signal).then(remember), this.cnb(signal).then(remember)])
    clearTimeout(timer)
    if (!replies.length) {
      const messages = results.map(result => result.status === 'rejected' ? String(result.reason?.message ?? result.reason) : '')
      throw new Error(`GitHub：${messages[0]}，国内镜像：${messages[1]}`)
    }
    const [first, second] = replies
    if (!second) return { ...first, partial: true }
    if (newerVersion(first.tag, second.tag)) return first
    if (newerVersion(second.tag, first.tag) || (second.manifest && !first.manifest)) return second
    return first
  }

  private async run(repository: string, match: RegExpExecArray, now: number, last?: UpdateInfo): Promise<{ info: UpdateInfo; failure?: Error }> {
    const current = this.deps.current
    try {
      const { tag, version: latest, url, origin, manifest, partial } = await this.latest(repository, match)
      const info: UpdateInfo = { current, checkedAt: now, ...(partial ? { partial: true } : {}), ...(newerVersion(latest, current) ? { latest, url } : {}) }
      // A lone, lagging mirror cannot retract a newer version already offered by the other source.
      if (partial && last?.latest && newerVersion(last.latest, latest)) {
        info.latest = last.latest; info.url = last.url; info.code = last.code
      }
      if (info.latest === latest && manifest && manifest.runtime === this.deps.bundles?.runtime) {
        info.code = { size: manifest.size, tag, ...(this.deps.mirror ? { source: origin } : {}) }
      }
      await atomicWrite(this.deps.file, JSON.stringify(info)).catch(() => {})
      return { info }
    } catch (error) {
      const info: UpdateInfo = { current, ...last, checkedAt: last?.checkedAt ?? 0, attemptedAt: now }
      await atomicWrite(this.deps.file, JSON.stringify(info)).catch(() => {})
      return { info, failure: new Error(`检查更新失败：${error instanceof Error ? error.message : String(error)}`) }
    }
  }
}

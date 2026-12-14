import { gunzip } from 'node:zlib'
import { promisify } from 'node:util'
import { dirname } from 'node:path'
import { type BundleFs, bundleArchive, bundleManifest, newerVersion, readState, sha256, stageBundle } from './code-bundle'
import { type BundleTarget, REPOSITORY, UPDATE_HEADERS, fetchManifest, releaseFile, releaseLine } from './update-check'

import type { UpdateProgress } from '@shared/types'

const unpack = promisify(gunzip)
/** A download that receives nothing for this long is given up; a slow one that keeps coming is not. */
const STALL_MS = 30_000

interface Deps extends BundleTarget {
  /** `<data folder>/updates`. */
  dir: string
  /** The running version: only something newer is installed. */
  current: string
  fs: BundleFs
  fetch?: typeof fetch
  stallMs?: number
  onProgress?: (progress: UpdateProgress) => void
}

/**
 * Downloads a release's code bundle when the user asks for it, checks it, and leaves it in the data folder to take over
 * at the next start (code-bundle.ts decides that, and goes back if it cannot start). Nothing in the installation folder
 * is touched and nothing is run from here.
 *
 * Checked before anything is kept: the manifest's signature, that it is for this runtime and newer than what runs, the
 * packed file's size and SHA-256, the unpacked archive's size and SHA-256. The start-up entry checks the archive again.
 */
export class UpdateInstaller {
  private active?: { version: string; abort: AbortController; done: Promise<void> }
  constructor(private readonly deps: Deps) {}

  /** What a restart would do, and whether the last attempt at something newer than this failed to start. */
  status(): { staged?: string; failed?: string } {
    const state = readState(this.deps.dir, this.deps.fs)
    const staged = state.next && newerVersion(state.next, this.deps.current) ? state.next : undefined
    // Downloading that version again clears the failure (`stageBundle`); so does running anything as new.
    const failed = state.failed && newerVersion(state.failed.version, this.deps.current) ? state.failed.version : undefined
    return { ...(staged ? { staged } : {}), ...(failed ? { failed } : {}) }
  }

  cancel(): void { this.active?.abort.abort(new Error('已取消下载')) }

  download(repository: unknown, tag: unknown): Promise<void> {
    if (typeof repository !== 'string' || !REPOSITORY.test(repository)) return Promise.reject(new Error('无效的项目地址'))
    // Only a tag of this platform's own line of releases (update-check.ts): a Mac never downloads from a Windows release.
    const version = typeof tag === 'string' ? releaseLine(this.deps.platform).version(tag) : ''
    if (typeof tag !== 'string' || !version) return Promise.reject(new Error('无效的版本号'))
    if (this.active) return this.active.version === version ? this.active.done : Promise.reject(new Error('正在下载另一个版本'))
    const abort = new AbortController()
    const done = this.run(repository, tag, version, abort.signal).finally(() => { this.active = undefined })
    this.active = { version, abort, done }
    return done
  }

  private async run(repository: string, tag: string, version: string, signal: AbortSignal): Promise<void> {
    const { dir, fs, current } = this.deps, request = this.deps.fetch ?? fetch
    if (!newerVersion(version, current)) throw new Error(`当前已经是 ${current}`)
    let signed: Awaited<ReturnType<typeof fetchManifest>>
    try { signed = await fetchManifest(repository, tag, version, this.deps, request) }
    catch (error) { throw new Error(`下载更新失败：${error instanceof Error ? error.message : String(error)}`) }
    if (!signed) throw new Error('更新清单签名校验失败，已停止，请到发布页下载安装包。')
    const { manifest } = signed
    if (manifest.runtime !== this.deps.runtime) throw new Error('此版本不支持应用内更新，请到发布页重新安装。')
    signal.throwIfAborted()

    const packed = await this.fetchBundle(releaseFile(repository, tag, manifest.file), manifest.size, signal, request)
    if (packed.length !== manifest.size || sha256(packed) !== manifest.sha256) throw new Error('更新包校验失败，已清理，请重试。')
    let archive: Buffer
    try { archive = await unpack(packed, { maxOutputLength: manifest.asarSize }) } catch { throw new Error('更新包解压失败，已清理，请重试。') }
    if (archive.length !== manifest.asarSize || sha256(archive) !== manifest.asarSha256) throw new Error('更新包校验失败，已清理，请重试。')
    signal.throwIfAborted()

    // Nothing points at this folder until `stageBundle`: a write that is cut short leaves a folder the next start removes.
    try {
      const file = bundleArchive(dir, version)
      fs.rmSync(dirname(file), { recursive: true, force: true })
      fs.mkdirSync(dirname(file), { recursive: true })
      fs.writeFileSync(file, archive)
      fs.writeFileSync(bundleManifest(dir, version), signed.text)
      stageBundle(dir, version, fs)
    } catch (error) { throw new Error(`保存更新失败：${error instanceof Error ? error.message : String(error)}`) }
  }

  private async fetchBundle(url: string, size: number, signal: AbortSignal, request: typeof fetch): Promise<Buffer> {
    const stalled = new AbortController(), stallMs = this.deps.stallMs ?? STALL_MS
    let timer: ReturnType<typeof setTimeout> | undefined
    const alive = (): void => { clearTimeout(timer); timer = setTimeout(() => stalled.abort(new Error('长时间没有收到数据')), stallMs) }
    try {
      alive()
      const response = await request(url, { headers: UPDATE_HEADERS, signal: AbortSignal.any([signal, stalled.signal]), credentials: 'omit' })
      if (!response.ok || !response.body) { void response.body?.cancel().catch(() => {}); throw new Error(`服务器返回 ${response.status}`) }
      const chunks: Uint8Array[] = [], reader = response.body.getReader()
      let received = 0, reported = 0
      this.deps.onProgress?.({ received: 0, total: size })
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        alive()
        received += value.length
        // More than the manifest says is not the file it describes: stop rather than keep reading.
        if (received > size) { void reader.cancel().catch(() => {}); throw new Error('文件比发布的大') }
        chunks.push(value)
        const now = Date.now()
        if (now - reported >= 100 || received === size) { reported = now; this.deps.onProgress?.({ received, total: size }) }
      }
      return Buffer.concat(chunks)
    } catch (error) {
      if (signal.aborted) throw new Error('已取消下载')
      const reason = stalled.signal.aborted ? '长时间没有收到数据' : error instanceof Error ? error.message : String(error)
      throw new Error(`下载更新失败：${reason}`)
    } finally { clearTimeout(timer) }
  }
}

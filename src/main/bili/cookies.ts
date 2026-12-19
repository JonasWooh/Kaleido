import { readFile, rm } from 'node:fs/promises'
import { safeStorage } from 'electron'
import { atomicWrite, retryWhileHeld } from '../atomic-file'
import type { SessionStorageStatus } from '../../shared/types'

type Encryption = Pick<typeof safeStorage, 'decryptStringAsync' | 'encryptStringAsync' | 'isAsyncEncryptionAvailable'>

const UNREADABLE = '本地登录信息无法读取（原文件已保留），请重新登录。'

interface StoredSession {
  cookies: Record<string, string>
  refreshToken?: string
}

/**
 * Minimal cookie store for Bilibili requests. Domain/path scoping is ignored on purpose: every cookie we keep
 * belongs to `.bilibili.com` and is sent to all Bilibili hosts.
 *
 * Persisted with Electron `safeStorage` (DPAPI on Windows, Keychain on macOS) so the login session never sits on disk in plain text.
 */
export class CookieJar {
  loginRevision = 0
  private cookies = new Map<string, string>()
  /** Serialises writes so overlapping saves can't interleave on disk. */
  private preserveUnreadableSession = false
  private writeQueue: Promise<void> = Promise.resolve()
  refreshToken: string | undefined
  private storage: SessionStorageStatus = { mode: 'unknown' }

  constructor(private readonly file: string, private readonly encryption: Encryption = safeStorage,
    private readonly changed?: (status: SessionStorageStatus) => void) {}
  storageStatus(): SessionStorageStatus { return { ...this.storage } }
  private report(status: SessionStorageStatus): void {
    if (this.storage.mode === status.mode && this.storage.message === status.message) return
    this.storage = status; this.changed?.(this.storageStatus())
  }

  async load(): Promise<void> {
    // An encrypted login left by versions before 2026-12-17, which saved through a fixed temporary name.
    if (this.file) void rm(`${this.file}.tmp`, { force: true }).catch(() => {})
    let raw: Buffer
    try {
      // Antivirus or the indexer may hold it for a moment at start; giving up at once would let guest cookies replace the login.
      raw = await retryWhileHeld(() => readFile(this.file))
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return // No stored session yet.
      this.preserveUnreadableSession = true
      this.report({ mode: 'error', message: UNREADABLE })
      console.warn('[cookies] stored session could not be read; the file is kept', err)
      return
    }
    let json: string
    let reEncrypt = false
    let legacyPlaintext = false
    let decryptError: unknown
    try {
      const decrypted = await this.encryption.decryptStringAsync(raw)
      json = decrypted.result
      reEncrypt = decrypted.shouldReEncrypt
      this.report({ mode: 'encrypted' })
    } catch (err) {
      // Either written while OS encryption was unavailable (plain JSON), or the encryption key changed.
      decryptError = err
      json = raw.toString('utf8')
      legacyPlaintext = true
      reEncrypt = true
    }
    try {
      const stored = JSON.parse(json) as StoredSession
      this.cookies = new Map(Object.entries(stored.cookies ?? {}))
      this.refreshToken = stored.refreshToken
      if (reEncrypt) {
        await this.save()
        if (legacyPlaintext && this.storage.mode !== 'encrypted') {
          await rm(this.file, { force: true })
          if (this.storage.mode !== 'memory') this.report({ mode: 'memory', message: '登录信息加密失败，旧明文文件已移除，本次登录仅在运行期间保留。' })
        }
      }
    } catch (err) {
      this.cookies.clear()
      this.preserveUnreadableSession = true
      this.report({ mode: 'error', message: UNREADABLE })
      if (decryptError) {
        console.warn('[cookies] stored session could not be decrypted (encryption key changed?); please log in again', decryptError)
      } else {
        console.warn('[cookies] stored session is corrupted, starting fresh', err)
      }
    }
  }

  pendingLogin(): CookieJar {
    const pending = new CookieJar('', this.encryption)
    for (const key of ['buvid3', 'buvid4', 'b_nut', 'buvid_fp']) {
      const value = this.get(key)
      if (value) pending.set(key, value)
    }
    return pending
  }

  acceptLogin(pending: CookieJar): void {
    const previous = this.get('SESSDATA')
    this.loginRevision++
    this.cookies = new Map(pending.cookies)
    this.refreshToken = pending.refreshToken
    // A failed replacement must not silently restore the previous account on restart.
    void this.save(!!previous && previous !== this.get('SESSDATA'))
  }

  flush(): Promise<void> { return this.writeQueue }

  save(discardOldLoginOnFailure = false): Promise<void> {
    if (!this.file) return Promise.resolve()
    // Guest device cookies must not overwrite a login which the user declined to unlock.
    if (this.preserveUnreadableSession && !this.get('SESSDATA')) return this.writeQueue
    this.preserveUnreadableSession = false
    const json = JSON.stringify({
      cookies: Object.fromEntries(this.cookies),
      refreshToken: this.refreshToken,
    } satisfies StoredSession)
    const write = this.writeQueue
      .then(async () => {
        if (await this.encryption.isAsyncEncryptionAvailable()) {
          // On disk before the rename, which is tried again while antivirus or the indexer holds the file (atomic-file.ts).
          await atomicWrite(this.file, await this.encryption.encryptStringAsync(json), { mode: 0o600 })
          this.report({ mode: 'encrypted' })
        } else {
          // Never fall back to plaintext, and never leave an older session to reappear after logout/restart.
          await rm(this.file, { force: true })
          this.report({ mode: 'memory', message: '系统加密不可用，本次登录仅在运行期间保留' })
        }
      })
      .catch(async err => {
        if (discardOldLoginOnFailure) {
          try {
            await rm(this.file, { force: true })
            this.report({ mode: 'memory', message: '登录信息未保存，旧登录已移除' })
            return
          } catch {
            this.report({ mode: 'error', message: '旧登录未能移除，重启后可能恢复' })
            throw new Error('旧登录未能移除，重启后可能恢复')
          }
        }
        this.report({ mode: 'error', message: '本地登录信息保存失败，请检查磁盘或权限。' })
        console.error('[cookies] failed to save session', err)
      })
    this.writeQueue = write.catch(() => {})
    return write
  }

  get(name: string): string | undefined {
    return this.cookies.get(name)
  }

  set(name: string, value: string): void {
    this.cookies.set(name, value)
  }

  delete(name: string): void {
    this.cookies.delete(name)
  }

  /** Apply `Set-Cookie` response headers. Returns true if anything changed. */
  applySetCookie(headers: string[]): boolean {
    let changed = false
    for (const header of headers) {
      const [pair, ...attrs] = header.split(';')
      const eq = pair.indexOf('=')
      if (eq <= 0) continue
      const name = pair.slice(0, eq).trim()
      const value = pair.slice(eq + 1).trim()
      const expired = attrs.some((attr) => {
        const [key, val = ''] = attr.split('=').map((s) => s.trim())
        if (key.toLowerCase() === 'max-age') return Number(val) <= 0
        if (key.toLowerCase() === 'expires') return Date.parse(val) < Date.now()
        return false
      })
      if (expired || value === '') {
        changed = this.cookies.delete(name) || changed
      } else if (this.cookies.get(name) !== value) {
        this.cookies.set(name, value)
        changed = true
      }
    }
    return changed
  }

  header(): string {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ')
  }

  clearLogin(): Promise<void> {
    this.preserveUnreadableSession = false
    this.loginRevision++
    for (const name of ['SESSDATA', 'bili_jct', 'DedeUserID', 'DedeUserID__ckMd5', 'sid']) this.cookies.delete(name)
    this.refreshToken = undefined
    return this.save(true)
  }
}

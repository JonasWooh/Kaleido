import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { safeStorage } from 'electron'

interface StoredSession {
  cookies: Record<string, string>
  refreshToken?: string
}

/**
 * Minimal cookie store for Bilibili requests. Domain/path scoping is ignored on purpose: every cookie we keep
 * belongs to `.bilibili.com` and is sent to all Bilibili hosts.
 *
 * Persisted with Electron `safeStorage` (DPAPI on Windows) so the login session never sits on disk in plain text.
 */
export class CookieJar {
  private cookies = new Map<string, string>()
  /** Serialises writes so overlapping saves can't interleave on disk. */
  private writeQueue: Promise<void> = Promise.resolve()
  refreshToken: string | undefined

  constructor(private readonly file: string) {}

  async load(): Promise<void> {
    let raw: Buffer
    try {
      raw = await readFile(this.file)
    } catch {
      return // No stored session yet.
    }
    let json: string
    let reEncrypt = false
    let decryptError: unknown
    try {
      const decrypted = await safeStorage.decryptStringAsync(raw)
      json = decrypted.result
      reEncrypt = decrypted.shouldReEncrypt
    } catch (err) {
      // Either written while OS encryption was unavailable (plain JSON), or the encryption key changed.
      decryptError = err
      json = raw.toString('utf8')
      reEncrypt = true
    }
    try {
      const stored = JSON.parse(json) as StoredSession
      this.cookies = new Map(Object.entries(stored.cookies ?? {}))
      this.refreshToken = stored.refreshToken
      if (reEncrypt) await this.save()
    } catch (err) {
      this.cookies.clear()
      if (decryptError) {
        console.warn('[cookies] stored session could not be decrypted (encryption key changed?); please log in again', decryptError)
      } else {
        console.warn('[cookies] stored session is corrupted, starting fresh', err)
      }
    }
  }

  save(): Promise<void> {
    const json = JSON.stringify({
      cookies: Object.fromEntries(this.cookies),
      refreshToken: this.refreshToken,
    } satisfies StoredSession)
    this.writeQueue = this.writeQueue
      .then(async () => {
        await mkdir(dirname(this.file), { recursive: true })
        if (await safeStorage.isAsyncEncryptionAvailable()) {
          await writeFile(this.file, await safeStorage.encryptStringAsync(json))
        } else {
          console.warn('[cookies] OS encryption unavailable, session stored unencrypted')
          await writeFile(this.file, json, 'utf8')
        }
      })
      .catch((err) => console.error('[cookies] failed to save session', err))
    return this.writeQueue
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
    for (const name of ['SESSDATA', 'bili_jct', 'DedeUserID', 'DedeUserID__ckMd5', 'sid']) this.cookies.delete(name)
    this.refreshToken = undefined
    return this.save()
  }
}

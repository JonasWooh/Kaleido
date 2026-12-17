import { mkdir, open, rename as renameFile, rm } from 'node:fs/promises'
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { dirname } from 'node:path'

/**
 * For small settings files (the overlay's, the picture window's position): written beside the file and renamed over it,
 * so a failed or cut-off write leaves the previous one readable. Synchronous, so writes never overlap or finish out of
 * order, and the last one is on disk before the app exits. Returns whether the file was written.
 */
export function replaceSmallFileSync(file: string, text: string): boolean {
  const temporary = `${file}.tmp`
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(temporary, text, 'utf8')
    renameSync(temporary, file)
    return true
  } catch {
    // Another program may briefly hold the file open on Windows, which fails the rename.
    try { rmSync(temporary, { force: true }) } catch { /* nothing to remove */ }
    try { writeFileSync(file, text, 'utf8'); return true } catch { return false }
  }
}

/** Antivirus and search indexers briefly hold files open on Windows, which fails a rename over them. About 1 s in total. */
const RENAME_RETRY_MS = [50, 100, 200, 300, 400]
const TRANSIENT = new Set(['EPERM', 'EBUSY', 'EACCES'])

interface Deps {
  rename: (from: string, to: string) => Promise<void>
  wait: (ms: number) => Promise<void>
}
const defaults: Deps = { rename: renameFile, wait: ms => new Promise(resolve => setTimeout(resolve, ms)) }

/** Runs `action` again while Windows reports the file held (EPERM, EBUSY, EACCES); about 1 s in total. Other errors pass through. */
export async function retryWhileHeld<T>(action: () => Promise<T>, wait: Deps['wait'] = defaults.wait): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await action() }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? ''
      if (!TRANSIENT.has(code)) throw error
      if (attempt >= RENAME_RETRY_MS.length) throw new Error(`文件被其他程序占用或没有写入权限，请稍后再试（${code}）`)
      await wait(RENAME_RETRY_MS[attempt])
    }
  }
}
const renameWithRetry = (from: string, to: string, deps: Deps): Promise<void> => retryWhileHeld(() => deps.rename(from, to), deps.wait)

/**
 * The content reaches the disk before the rename, so a power cut leaves the old file or the new one, not an empty one.
 * Text is written as UTF-8, bytes as they are. `mode`: permissions of a file that does not exist yet (the login file).
 */
export async function atomicWrite(file: string, data: string | Uint8Array, options: Partial<Deps> & { mode?: number } = {}): Promise<void> {
  const deps: Deps = { rename: options.rename ?? defaults.rename, wait: options.wait ?? defaults.wait }
  await mkdir(dirname(file), { recursive: true })
  const temporary = `${file}.${randomUUID()}.tmp`
  try {
    const handle = await open(temporary, 'wx', options.mode)
    try {
      await (typeof data === 'string' ? handle.writeFile(data, 'utf8') : handle.writeFile(data))
      await handle.sync()
    } finally { await handle.close() }
    await renameWithRetry(temporary, file, deps)
  } finally { await rm(temporary, { force: true }).catch(() => {}) }
}

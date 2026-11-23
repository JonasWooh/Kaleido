import { mkdir, open, rename as renameFile, rm } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { dirname } from 'node:path'

/** Antivirus and search indexers briefly hold files open on Windows, which fails a rename over them. Other rename errors, including on macOS, propagate immediately. */
const RENAME_RETRY_MS = [50, 100, 200, 300, 400]
const TRANSIENT = new Set(['EPERM', 'EBUSY', 'EACCES'])

interface Deps {
  rename: (from: string, to: string) => Promise<void>
  wait: (ms: number) => Promise<void>
}
const defaults: Deps = { rename: renameFile, wait: ms => new Promise(resolve => setTimeout(resolve, ms)) }

async function renameWithRetry(from: string, to: string, deps: Deps): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try { await deps.rename(from, to); return }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? ''
      if (!TRANSIENT.has(code)) throw error
      if (attempt >= RENAME_RETRY_MS.length) throw new Error(`文件被其他程序占用或没有写入权限，请稍后再试（${code}）`)
      await deps.wait(RENAME_RETRY_MS[attempt])
    }
  }
}

/** The content reaches the disk before the rename, so a power cut leaves the old file or the new one, not an empty one. */
export async function atomicWrite(file: string, text: string, deps: Deps = defaults): Promise<void> {
  await mkdir(dirname(file), { recursive: true })
  const temporary = `${file}.${randomUUID()}.tmp`
  try {
    const handle = await open(temporary, 'wx')
    try {
      await handle.writeFile(text, 'utf8')
      await handle.sync()
    } finally { await handle.close() }
    await renameWithRetry(temporary, file, deps)
  } finally { await rm(temporary, { force: true }).catch(() => {}) }
}

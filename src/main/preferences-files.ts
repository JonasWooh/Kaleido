import { open } from 'node:fs/promises'
import { atomicWrite } from './atomic-file'
import { PREFERENCES_MAX_BYTES, sanitizePreferences, type PreferenceFile } from '../shared/preferences'

export async function readPreferences(file: string): Promise<PreferenceFile> {
  const handle = await open(file, 'r')
  try {
    const buffer = Buffer.alloc(PREFERENCES_MAX_BYTES + 1)
    let size = 0
    while (size < buffer.length) {
      const { bytesRead } = await handle.read(buffer, size, buffer.length - size)
      if (!bytesRead) break
      size += bytesRead
    }
    if (size > PREFERENCES_MAX_BYTES) throw new Error('设置文件超过 2 MB，无法导入')
    let value: unknown
    try { value = JSON.parse(buffer.subarray(0, size).toString('utf8').replace(/^\uFEFF/, '')) }
    catch { throw new Error('这不是有效的 JSON 设置文件') }
    return sanitizePreferences(value)
  } finally { await handle.close() }
}
export async function writePreferences(file: string, value: unknown, version: string): Promise<void> {
  const data = sanitizePreferences(value)
  const text = JSON.stringify({ ...data, appVersion: version }, null, 2) + '\n'
  if (Buffer.byteLength(text) > PREFERENCES_MAX_BYTES) throw new Error('设置内容超过 2 MB，无法导出')
  await atomicWrite(file, text)
}

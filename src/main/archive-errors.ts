import { ArchiveOverflowError } from './buffered-archive'

/** At most one notice about saving the records in this long; the newest waiting one follows when it is over. */
export const ARCHIVE_NOTICE_MS = 10_000

type Problem = 'full' | 'unavailable' | 'readonly' | 'busy'
const PROBLEM_TEXT: Record<Problem, string> = { full: '磁盘已满', unavailable: '记录目录不可用', readonly: '记录目录无法写入', busy: '记录文件被占用' }
const EXPORT_PROBLEMS: Record<Problem, string> = { full: '磁盘已满', unavailable: '请重新选择保存目录', readonly: '保存目录无法写入', busy: '目标文件被占用' }
/** SQLite's primary result codes (the low byte of an extended code). */
const SQLITE_CODES: Record<number, Problem> = { 13: 'full', 14: 'unavailable', 10: 'unavailable', 8: 'readonly', 3: 'readonly', 23: 'readonly', 5: 'busy', 6: 'busy' }
const SYSTEM_CODES: Record<string, Problem> = { ENOSPC: 'full', EDQUOT: 'full', ENOENT: 'unavailable', ENODEV: 'unavailable', EIO: 'unavailable', ENOTDIR: 'unavailable',
  EACCES: 'readonly', EPERM: 'readonly', EROFS: 'readonly', EBUSY: 'busy' }
/** The same, from the words of the error when it lost its codes on the way. */
const MESSAGES: [RegExp, Problem][] = [[/disk is full|ENOSPC|no space left/i, 'full'], [/readonly|read-only|EACCES|EPERM|EROFS|permission/i, 'readonly'],
  [/unable to open|disk I\/O error|ENOENT|ENODEV|EIO\b|no such file/i, 'unavailable'], [/database is locked|database table is locked|EBUSY/i, 'busy']]

/** What went wrong with the records' file, in the user's words, when it is one of the usual reasons. */
export function archiveProblem(error: unknown, target: 'archive' | 'export' = 'archive'): string | undefined {
  for (let item = error, depth = 0; item && depth < 3; item = (item as { cause?: unknown }).cause, depth++) {
    const { errcode, code, message } = item as { errcode?: unknown; code?: unknown; message?: unknown }
    const problem = (typeof errcode === 'number' ? SQLITE_CODES[errcode & 0xff] : undefined)
      ?? (typeof code === 'string' ? SYSTEM_CODES[code] : undefined)
      ?? MESSAGES.find(([pattern]) => typeof message === 'string' && pattern.test(message))?.[1]
    if (target === 'export' && code === 'EISDIR') return '请选择文件名'
    if (target === 'export' && code === 'ENAMETOOLONG') return '保存路径太长'
    if (problem) return target === 'export' && typeof errcode !== 'number' ? EXPORT_PROBLEMS[problem] : PROBLEM_TEXT[problem]
  }
  return undefined
}

export function archiveErrorText(error: unknown): string {
  const problem = archiveProblem(error)
  const what = `本地记录保存失败${problem ? `（${problem}）` : ''}`
  return error instanceof ArchiveOverflowError ? `${what}，已丢弃 ${error.dropped.toLocaleString('zh-CN')} 条消息` : `${what}，将自动重试`
}

export type ArchiveErrorReporter = ((error: unknown) => void) & {
  /** Saving works again: a notice still waiting for its window is out of date and is not sent. */
  recovered(): void
}

/**
 * While saving keeps failing, the buffer reports every retry and every 100 ms batch it has to drop. The window hears
 * the first at once and then at most one every `ARCHIVE_NOTICE_MS`: the newest, and a count of dropped messages before
 * a plain failure, so the last notice always has the full count.
 */
export function archiveErrorReporter(send: (text: string) => void, options: { log?: (error: unknown) => void; now?: () => number;
  later?: (run: () => void, ms: number) => void } = {}): ArchiveErrorReporter {
  const log = options.log ?? (error => console.error('[archive] save failed', error))
  const now = options.now ?? Date.now
  const later = options.later ?? ((run, ms) => { setTimeout(run, ms).unref?.() })
  let sentAt = -Infinity, waiting: unknown, timer = false
  const emit = (error: unknown): void => { sentAt = now(); log(error); send(archiveErrorText(error)) }
  const report = (error: unknown): void => {
    if (now() - sentAt >= ARCHIVE_NOTICE_MS && !timer) { emit(error); return }
    if (!(waiting instanceof ArchiveOverflowError) || error instanceof ArchiveOverflowError) waiting = error
    if (timer) return
    timer = true
    later(() => { timer = false; const next = waiting; waiting = undefined; if (next !== undefined) emit(next) }, Math.max(0, sentAt + ARCHIVE_NOTICE_MS - now()))
  }
  // The window stays: a disk that keeps failing and recovering still gets at most one notice per window.
  return Object.assign(report, { recovered: () => { waiting = undefined } })
}

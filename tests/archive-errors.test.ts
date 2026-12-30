import { expect, test } from 'bun:test'
import { ARCHIVE_NOTICE_MS, archiveErrorReporter, archiveErrorText, archiveProblem } from '../src/main/archive-errors'
import { ArchiveOverflowError } from '../src/main/buffered-archive'

const sqlite = (errcode: number, message: string) => Object.assign(new Error(message), { code: 'ERR_SQLITE_ERROR', errcode })

test('the usual reasons a save fails are named; anything else is not guessed', () => {
  expect(archiveProblem(sqlite(13, 'database or disk is full'))).toBe('磁盘已满')
  // Extended codes keep the primary code in the low byte (SQLITE_IOERR_WRITE).
  expect(archiveProblem(sqlite(10 | (3 << 8), 'disk I/O error'))).toBe('记录目录不可用')
  expect(archiveProblem(sqlite(14, 'unable to open database file'))).toBe('记录目录不可用')
  expect(archiveProblem(sqlite(8, 'attempt to write a readonly database'))).toBe('记录目录无法写入')
  expect(archiveProblem(sqlite(5, 'database is locked'))).toBe('记录文件被占用')
  expect(archiveProblem(Object.assign(new Error("ENOENT: no such file or directory, mkdir 'X:\\记录'"), { code: 'ENOENT' }))).toBe('记录目录不可用')
  // Codes lost on the way (an error rebuilt from its message).
  expect(archiveProblem(new Error('database or disk is full'))).toBe('磁盘已满')
  expect(archiveProblem(new Error('本地记录进程已退出 (1)'))).toBeUndefined()
  // The reason of an overflow is the write that failed.
  expect(archiveProblem(new ArchiveOverflowError(5, sqlite(13, 'database or disk is full')))).toBe('磁盘已满')
  expect(archiveErrorText(sqlite(13, 'database or disk is full'))).toBe('本地记录保存失败（磁盘已满），将自动重试')
  expect(archiveErrorText(new Error('?'))).toBe('本地记录保存失败，将自动重试')
  expect(archiveErrorText(new ArchiveOverflowError(12345, sqlite(13, 'x')))).toBe('本地记录保存失败（磁盘已满），已丢弃 12,345 条消息')
})

test('a failing disk sends one notice at once, then at most one per window, the last with the full count', () => {
  let now = 0
  const sent: string[] = [], timers: { at: number; run: () => void }[] = []
  const report = archiveErrorReporter(text => sent.push(text), { log: () => {}, now: () => now, later: (run, ms) => { timers.push({ at: now + ms, run }) } })
  const advance = (ms: number): void => {
    now += ms
    for (const timer of timers.splice(0).sort((a, b) => a.at - b.at)) if (timer.at <= now) timer.run(); else timers.push(timer)
  }
  const full = sqlite(13, 'database or disk is full')
  report(full)
  expect(sent).toEqual(['本地记录保存失败（磁盘已满），将自动重试'])
  // A batch dropped every 100 ms, and a retry failing in between: one notice when the window is over, with the newest count.
  for (let i = 1; i <= 50; i++) { advance(100); report(new ArchiveOverflowError(i * 7, full)); if (i === 30) report(full) }
  expect(sent).toHaveLength(1)
  expect(timers).toHaveLength(1)
  advance(ARCHIVE_NOTICE_MS)
  expect(sent).toEqual(['本地记录保存失败（磁盘已满），将自动重试', '本地记录保存失败（磁盘已满），已丢弃 350 条消息'])
  // Quiet for a while: the next one goes at once again.
  advance(ARCHIVE_NOTICE_MS * 3)
  report(full)
  expect(sent).toHaveLength(3)
  expect(timers).toHaveLength(0)
  // A failure held for the window is not sent once saving has worked again; the window itself stays.
  advance(5000)
  report(new ArchiveOverflowError(9, full))
  report.recovered()
  advance(ARCHIVE_NOTICE_MS)
  expect(sent).toHaveLength(3)
  report(full)
  expect(sent).toHaveLength(4)
})

test('export failures name the chosen location and distinguish SQLite from the output disk', () => {
  for (const [code, message] of [
    ['ENOSPC', '磁盘已满'], ['EDQUOT', '磁盘已满'], ['ENOENT', '请重新选择保存目录'],
    ['EROFS', '保存目录无法写入'], ['EBUSY', '目标文件被占用'], ['EISDIR', '请选择文件名'], ['ENAMETOOLONG', '保存路径太长'],
  ]) expect(archiveProblem({ code }, 'export')).toBe(message)
  expect(archiveProblem(sqlite(14, 'unable to open database file'), 'export')).toBe('记录目录不可用')
})

// The main process's shell (audit of 2026-12-17, low items): the settings file, settings transfer's reach, the
// full-speed helper's command line, the first show of a maximized window, the pages' log, and a download that outlives
// 设置 → 关于.
import { expect, spyOn, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AppSettings } from '../src/shared/types'
import { SETTING_KEYS, SettingsStore } from '../src/main/settings'
import { SETTINGS_TRANSFER, settingsPatch } from '../src/shared/preferences'
import { DEFAULT_SETTINGS } from '../src/shared/settings'
import { powerShellArgs, setFullSpeed } from '../src/main/full-speed'
import { revealWindow } from '../src/main/window-state'
import { PAGE_LINES, PAGE_WINDOW_MS, childGone, pageDiagnostics } from '../src/main/diagnostics'
import { createUpdateDownloads } from '../src/renderer/src/updateDownload'

const quietly = async <T>(run: () => Promise<T>): Promise<T> => {
  const warn = spyOn(console, 'warn').mockImplementation(() => {})
  try { return await run() } finally { warn.mockRestore() }
}
const withDir = async (run: (dir: string) => Promise<void>): Promise<void> => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-shell-'))
  try { await run(dir) } finally { await rm(dir, { recursive: true, force: true }) }
}

test('a damaged settings file is copied aside before the defaults replace it, and said once', async () => withDir(async dir => {
  const file = join(dir, 'settings.json'), damaged = '{"saveDanmaku": true, "saveIntervalSeconds": 60,'
  await writeFile(file, damaged)
  const store = new SettingsStore(file)
  await quietly(() => store.load())
  expect(store.get()).toEqual(DEFAULT_SETTINGS)
  expect(store.problem).toBe('设置文件损坏，已恢复默认（原文件存为 settings.json.bad）')
  expect(await readFile(store.backupFile, 'utf8')).toBe(damaged)
  // The file itself is left as it was until a save; the save then writes the defaults with the change.
  expect(await readFile(file, 'utf8')).toBe(damaged)
  await store.update({ saveDanmaku: true })
  expect(JSON.parse(await readFile(file, 'utf8')).saveDanmaku).toBe(true)
  expect(await readFile(store.backupFile, 'utf8')).toBe(damaged)

  // Not an object (`null` once read as defaults without a word), and a byte-order mark from a hand edit.
  await writeFile(file, 'null')
  const other = new SettingsStore(file)
  await quietly(() => other.load())
  expect(other.problem).toContain('设置文件损坏')
  await writeFile(file, '\uFEFF' + JSON.stringify({ saveDanmaku: true }))
  const marked = new SettingsStore(file)
  await marked.load()
  expect([marked.problem, marked.get().saveDanmaku]).toEqual([undefined, true])
}))

test('a settings file that cannot be read is never written over unseen, and the copy is named once it exists', async () => withDir(async dir => {
  const file = join(dir, 'settings.json')
  // A folder in its place cannot be read, nor copied: the first save is refused rather than lose what is there.
  await mkdir(file)
  const store = new SettingsStore(file)
  await quietly(() => store.load())
  expect([store.problem, store.get()]).toEqual(['设置文件无法读取，暂用默认设置', DEFAULT_SETTINGS])
  await quietly(() => expect(store.update({ saveDanmaku: true })).rejects.toThrow('原设置文件无法备份，未保存'))
  // Held at start, readable by the first save: copied aside first, and the problem now says where the settings went.
  await rm(file, { recursive: true })
  const saved = JSON.stringify({ saveDanmaku: true, saveIntervalSeconds: 60 })
  await writeFile(file, saved)
  await store.update({ checkUpdates: false })
  expect(await readFile(store.backupFile, 'utf8')).toBe(saved)
  expect(store.problem).toBe('设置文件无法读取，已恢复默认（原文件存为 settings.json.bad）')
}))

test('no settings file is the first start: defaults, no problem and no copy', async () => withDir(async dir => {
  const store = new SettingsStore(join(dir, 'settings.json'))
  await store.load()
  expect([store.problem, store.get()]).toEqual([undefined, DEFAULT_SETTINGS])
  await store.update({ checkUpdates: false })
  expect(existsSync(store.backupFile)).toBe(false)
}))

test('every setting is read, saved and checked from the one table', async () => withDir(async dir => {
  const file = join(dir, 'settings.json')
  const every: Required<AppSettings> = { saveDanmaku: true, blockLotteryDanmaku: false, recordRooms: { 7: false }, saveIntervalSeconds: 120,
    liveReminders: { ...DEFAULT_SETTINGS.liveReminders, enabled: true }, dynamicReminders: { ...DEFAULT_SETTINGS.dynamicReminders, enabled: true },
    liveMessageLimit: 2000, playbackMode: 'multi-mix', playbackLimit: null, backgroundFullSpeed: true, muteShortcut: 'Control+Alt+M', historyKeepDays: 90,
    historyKeepRooms: { 7: 30 }, checkUpdates: false, updateSource: 'cnb' }
  expect([...SETTING_KEYS].sort()).toEqual(Object.keys(every).sort())
  await writeFile(file, JSON.stringify(every))
  const store = new SettingsStore(file)
  await store.load()
  expect(store.get()).toEqual(every)
  const wrong: Record<keyof AppSettings, unknown> = { saveDanmaku: 1, blockLotteryDanmaku: 'yes', recordRooms: { x: 1 }, saveIntervalSeconds: 1,
    liveReminders: { enabled: 'on' }, dynamicReminders: { enabled: 'on' }, liveMessageLimit: 10, playbackMode: 'all', playbackLimit: 0, backgroundFullSpeed: 'on', muteShortcut: 'M',
    historyKeepDays: -1, historyKeepRooms: { 7: -1 }, checkUpdates: 'daily', updateSource: 'ftp' }
  for (const [key, value] of Object.entries(wrong)) await expect(store.update({ [key]: value } as never), key).rejects.toThrow('部分设置项数值超出范围')
  // As before the table: `undefined` means "not given", except where an explicit one was always refused.
  await expect(store.update({ checkUpdates: undefined })).resolves.toBeDefined()
  await expect(store.update({ updateSource: undefined })).rejects.toThrow('部分设置项数值超出范围')
  await expect(store.update({ blockLotteryDanmaku: undefined })).rejects.toThrow('部分设置项数值超出范围')
  await expect(store.update({ unknown: true } as never)).rejects.toThrow('部分设置项数值超出范围')
  // A wrong value in the file is skipped alone, the rest is still taken in.
  await writeFile(file, JSON.stringify({ ...wrong, saveDanmaku: true }))
  const partly = new SettingsStore(file)
  await partly.load()
  expect(partly.get().saveDanmaku).toBe(true)
  expect(partly.get().saveIntervalSeconds).toBe(DEFAULT_SETTINGS.saveIntervalSeconds)
}))

test('settings transfer decides every setting; what deletes records or belongs to this computer stays behind', () => {
  expect(Object.keys(SETTINGS_TRANSFER).sort()).toEqual([...SETTING_KEYS].sort())
  const patch = settingsPatch({ saveDanmaku: true, historyKeepDays: 30, historyKeepRooms: { 1: 7 }, backgroundFullSpeed: true, muteShortcut: 'Control+Alt+M', checkUpdates: true, updateSource: 'cnb', recordRooms: { 1: true } })
  expect(patch).toEqual({ saveDanmaku: true })
})

test('the full-speed helper runs PowerShell on readable text, without an encoded command or a policy bypass', () => {
  const args = powerShellArgs('Write-Output 1')
  expect(args).toEqual(['-NoProfile', '-NonInteractive', '-NoLogo', '-Command', 'Write-Output 1'])
  expect(args.join(' ')).not.toMatch(/Encoded|Bypass|ExecutionPolicy/i)
})

test.skipIf(process.platform !== 'win32')('on Windows the script still runs that way: a process is set, a gone one is said', async () => {
  const helper = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { windowsHide: true, stdio: 'ignore' })
  try {
    const output = await setFullSpeed([helper.pid!, 2 ** 31 - 2])
    expect(output.split(/\r?\n/).filter(Boolean)).toEqual([`${helper.pid} ok`, `${2 ** 31 - 2} closed`])
  } finally { helper.kill() }
}, 30_000)

test('a maximized window is shown maximized at once on Windows, and shown first elsewhere', () => {
  const calls: string[] = []
  let visible = false
  const win = { show: () => { calls.push('show'); visible = true }, maximize: () => { calls.push('maximize'); visible = true }, isVisible: () => visible }
  revealWindow(win, true, 'win32')
  expect(calls).toEqual(['maximize'])
  calls.length = 0; visible = false
  revealWindow(win, true, 'darwin')
  expect(calls).toEqual(['show', 'maximize'])
  calls.length = 0; visible = false
  revealWindow(win, false, 'win32')
  expect(calls).toEqual(['show'])
  // Should maximizing a hidden window ever not show it, it is shown all the same.
  calls.length = 0; visible = false
  revealWindow({ ...win, maximize: () => { calls.push('maximize') } }, true, 'win32')
  expect(calls).toEqual(['maximize', 'show'])
})

test('pages leave their errors, hangs and crashes in the log, a bounded number of lines at a time', () => {
  const lines: string[] = []
  let now = 0
  const watch = pageDiagnostics((level, parts) => lines.push(`${level} ${parts.map(String).join(' ')}`), () => now)
  const page = Object.assign(new EventEmitter(), { id: 3, getURL: () => 'file:///C:/Users/someone/AppData/Kaleido/out/renderer/index.html#overlay' })
  watch(page)
  page.emit('console-message', { level: 'info', message: 'ordinary' })
  page.emit('console-message', { level: 'error', message: 'Failed to load resource: the server responded with a status of 404 ()' })
  page.emit('console-message', { level: 'error', message: 'Uncaught TypeError: x is not a function', lineNumber: 12, sourceId: 'file:///C:/Users/someone/AppData/Kaleido/out/renderer/assets/index-abc.js' })
  page.emit('unresponsive'); page.emit('responsive')
  page.emit('render-process-gone', {}, { reason: 'oom', exitCode: -536870904 })
  page.emit('render-process-gone', {}, { reason: 'clean-exit', exitCode: 0 })
  expect(lines).toEqual([
    'error [page 3 #overlay] Uncaught TypeError: x is not a function (index-abc.js:12)',
    'warn [page 3 #overlay] not responding',
    'warn [page 3 #overlay] responding again',
    'error [page 3 #overlay] page process gone: oom (exit -536870904)',
  ])
  expect(lines.join('\n')).not.toContain('someone')
  // A page that keeps failing: the same line again is counted, and at most PAGE_LINES lines in a stretch.
  lines.length = 0
  for (let i = 0; i < PAGE_LINES + 10; i++) page.emit('console-message', { level: 'error', message: `fault ${i % 2 ? i : 'same'}` })
  page.emit('console-message', { level: 'error', message: 'fault 1' })
  expect(lines.length).toBeLessThanOrEqual(PAGE_LINES)
  now += PAGE_WINDOW_MS
  page.emit('console-message', { level: 'error', message: 'later' })
  expect(lines.slice(-2)).toEqual([expect.stringMatching(/^warn \[page\] \d+ more lines were not kept$/), 'error [page 3 #overlay] later'])
  // A crash is never held back by the limit.
  page.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 })
  expect(lines.at(-1)).toBe('error [page 3 #overlay] page process gone: crashed (exit 1)')
})

test('a fault that keeps coming back is written once per stretch, and no message carries the user folder', () => {
  const lines: string[] = []
  let now = 0
  const watch = pageDiagnostics((level, parts) => lines.push(`${level} ${parts.map(String).join(' ')}`), () => now, 'C:\\Users\\Some One')
  const page = Object.assign(new EventEmitter(), { id: 4, getURL: () => 'file:///C:/Users/Some%20One/Kaleido/index.html#main' })
  watch(page)
  for (let stretch = 0; stretch < 3; stretch++, now += PAGE_WINDOW_MS) page.emit('console-message', { level: 'error', message: 'same fault' })
  expect(lines.filter(line => line.endsWith('same fault'))).toHaveLength(3)

  lines.length = 0
  const failure = Object.assign(new Error("Cannot find module 'C:\\Users\\Some One\\AppData\\Local\\Kaleido\\out\\preload\\x.js'"),
    { stack: 'Error: at C:\\Users\\Some One\\AppData\\Local\\Kaleido\\out\\preload\\index.js:1' })
  page.emit('preload-error', {}, 'C:\\Users\\Some One\\AppData\\Local\\Kaleido\\out\\preload\\index.js', failure)
  page.emit('console-message', { level: 'error', message: 'Error at file:///C:/Users/Some%20One/Kaleido/out/renderer/assets/a.js:3:9 and D:\\Data\\Kaleido\\b.js, see https://api.bilibili.com/x/web' })
  expect(lines).toEqual([
    "error [page 4 #main] preload failed (index.js): Cannot find module 'x.js'",
    'error [page 4 #main] Error at a.js:3:9 and b.js, see https://api.bilibili.com/x/web',
  ])
  expect(lines.join('\n')).not.toMatch(/Some|Users/)
})

test('a helper process that ends is described, an ordinary exit is not', () => {
  expect(childGone({ type: 'GPU', reason: 'crashed', exitCode: 3 })).toBe('[process] GPU gone: crashed (exit 3)')
  expect(childGone({ type: 'Utility', reason: 'killed', exitCode: 1, name: 'Audio Service' })).toBe('[process] Utility (Audio Service) gone: killed (exit 1)')
  expect(childGone({ type: 'GPU', reason: 'clean-exit', exitCode: 0 })).toBeUndefined()
})

test('a download outlives 关于: its progress is kept, and its end is a notice when nobody is looking', async () => {
  const notices: string[] = []
  let progress: ((value: { received: number; total: number }) => void) | undefined, finish!: (value: { staged?: string }) => void, fail!: (error: Error) => void
  let relaunches = 0
  const api = {
    downloadUpdate: () => new Promise<{ staged?: string }>((resolve, reject) => { finish = resolve; fail = reject }),
    onUpdateProgress: (listener: typeof progress) => { progress = listener; return () => { progress = undefined } },
    relaunch: async () => { relaunches++ },
  }
  const downloads = createUpdateDownloads(() => api as never, (text, tone, action) => { notices.push(`${tone} ${text}${action ? ` [${action.label}]` : ''}`); action?.run() })
  const seen: unknown[] = []
  const off = downloads.subscribe(state => seen.push(state))
  const started = downloads.start('https://github.com/a/b', 'v1.2.2', 100)
  expect(downloads.state()).toEqual({ version: '1.2.2', progress: { received: 0, total: 100 } })
  // A second click joins nothing new.
  await downloads.start('https://github.com/a/b', 'v1.2.2', 100)
  off() // 关于 closed
  progress!({ received: 60, total: 100 })
  expect(downloads.state().progress).toEqual({ received: 60, total: 100 })
  finish({ staged: '1.2.2' }); await started
  expect(downloads.state()).toEqual({ result: { staged: '1.2.2' } })
  expect(notices).toEqual(['ok 1.2.2 已下载，重启后生效 [立即重启]'])
  await Promise.resolve()
  expect([relaunches, progress]).toEqual([1, undefined])
  expect(seen).toHaveLength(1)

  // While 关于 is open it says so itself; a failure stays there until the next attempt, a cancel is no failure.
  notices.length = 0
  downloads.subscribe(() => {})
  let next = downloads.start('https://github.com/a/b', 'v1.2.3', 100)
  fail(new Error('下载更新失败：长时间没有收到数据')); await next
  expect([downloads.state().failure, notices]).toEqual(['下载更新失败：长时间没有收到数据', []])
  next = downloads.start('https://github.com/a/b', 'v1.2.3', 100)
  fail(new Error('已取消下载')); await next
  expect([downloads.state(), notices]).toEqual([{}, []])
  next = downloads.start('https://github.com/a/b', 'v1.2.3', 100)
  fail(new Error('x')); await next
  downloads.clear()
  expect(downloads.state()).toEqual({})
})

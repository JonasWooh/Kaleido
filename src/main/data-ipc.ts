import { app } from 'electron'
import { pickFile, pickSavePath } from './native-dialog'
import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { IPC } from '../shared/ipc'
import { appVersion } from './version'
import type { HistoryQuery } from '@shared/types'
import { validExportOptions, type HistoryExportOptions, type HistorySearchQuery } from '../shared/history'
import { dayKey, filterLedger, ledgerCsv, normalizeLedgerFilter } from '../shared/ledger'
import { sanitizePreferences } from '../shared/preferences'
import { validHistoryKeepDays } from '../shared/settings'
import { readPreferences, writePreferences } from './preferences-files'
import type { ArchiveClient } from './archive-client'
import type { BufferedArchive } from './buffered-archive'
import type { LedgerService } from './ledger'
import type { UiWindow } from './layered-window'
import type { IpcHandler } from './ipc-handler'

type MainWindow = () => UiWindow | null

export function registerPreferencesIpc(handle: IpcHandler, getMainWindow: MainWindow): void {
  const preferenceBackup = join(app.getPath('userData'), 'preferences-before-import.json')
  handle(IPC.preferencesExport, async (value: unknown) => {
    const file = sanitizePreferences(value)
    const options = { title: '导出设置', filters: [{ name: 'Kaleido 设置', extensions: ['json'] }], defaultPath: `Kaleido-settings-${dayKey(Date.now())}.json` }
    const picked = await pickSavePath(getMainWindow(), options)
    if (picked.canceled || !picked.filePath) return null
    await writePreferences(picked.filePath, file, appVersion())
    return picked.filePath
  })
  handle(IPC.preferencesImport, async () => {
    const options = { title: '导入设置', filters: [{ name: 'Kaleido 设置', extensions: ['json'] }], properties: ['openFile'] as ['openFile'] }
    const picked = await pickFile(getMainWindow(), options)
    if (picked.canceled || !picked.filePaths[0]) return null
    return readPreferences(picked.filePaths[0])
  })
  handle(IPC.preferencesBackup, (value: unknown) => writePreferences(preferenceBackup, value, appVersion()))
  handle(IPC.preferencesReadBackup, async () => {
    try { return await readPreferences(preferenceBackup) }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error('暂无导入前的设置备份'); throw error }
  })
}

interface HistoryOptions {
  handle: IpcHandler
  mainWindow: MainWindow
  archive: BufferedArchive
  archiveClient: ArchiveClient
  /** Whether this run saves beside the records (their folder is not reachable). Asked each time: known once they are in place. */
  temporary: () => boolean
  flushRooms: () => void
  /** The rooms with a keep-for limit of their own (settings.json), which the limit for every room leaves alone. */
  ownLimits?: () => Record<string, number> | undefined
}

export function registerHistoryIpc({ handle, mainWindow: getMainWindow, archive, archiveClient, temporary, flushRooms, ownLimits }: HistoryOptions): void {
  handle(IPC.historyPage, (roomId: number, query: HistoryQuery) => archive.page(roomId, query))
  handle(IPC.historyRooms, async () => {
    flushRooms()
    const rooms = await archive.rooms()
    return temporary() ? rooms.map(room => ({ ...room, temporary: true })) : rooms
  })
  handle(IPC.historyClear, async (roomId: number) => {
    flushRooms()
    await archive.clear(roomId)
    const mainWindow = getMainWindow()
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.historyCleared, roomId)
  })
  // Queued messages are written first, so these see everything received so far. When the disk refuses them, these
  // read what is saved and the rest waits in the queue (the failure is reported on its own).
  const savedHistory = async (): Promise<ArchiveClient> => { flushRooms(); await archive.trySave(); return archiveClient }
  handle(IPC.historySearch, async (query: HistorySearchQuery) => (await savedHistory()).search(query))
  handle(IPC.historyContext, async (roomId: number, seq: number, around?: number) => (await savedHistory()).context(roomId, seq, around))
  handle(IPC.historySessions, async (roomId: number) => (await savedHistory()).sessions(roomId))
  // Asked before a shorter keep-for limit is saved. What waits in the queue is new, so nothing is saved first.
  // null: the records are not reachable. The limit still applies to them once they are, so a count of this run's
  // temporary file would promise far fewer deletions than will happen.
  handle(IPC.historyExpiredCount, (days: unknown, roomId: unknown) => {
    if (!validHistoryKeepDays(days) || !days) throw new Error('无效的保留时间')
    if (roomId != null && (typeof roomId !== 'number' || !Number.isSafeInteger(roomId) || roomId < 1)) throw new Error('无效的房间号')
    if (temporary()) return null
    return roomId == null ? archiveClient.expiredCount(days, Object.keys(ownLimits?.() ?? {}).map(Number)) : archiveClient.expiredCount(days, [], roomId)
  })
  handle(IPC.historyExport, async (options: HistoryExportOptions) => {
    if (!validExportOptions(options)) throw new Error('无效的导出设置')
    const dialogOptions = { title: '导出本地记录', filters: [{ name: options.format.toUpperCase(), extensions: [options.format] }],
      defaultPath: join(app.getPath('documents'), `Kaleido-${options.roomId}-${dayKey(Date.now())}.${options.format}`) }
    const picked = await pickSavePath(getMainWindow(), dialogOptions)
    if (picked.canceled || !picked.filePath) return null
    const store = await savedHistory()
    return { path: picked.filePath, count: await store.exportFile(options, picked.filePath) }
  })
}

export function registerLedgerIpc(handle: IpcHandler, getMainWindow: MainWindow, ledger: LedgerService, getUid: () => number | undefined): void {
  const checkUid = (uid: unknown): void => {
    if (!uid || uid !== getUid()) throw new Error('请登录对应账号后重试')
  }
  handle(IPC.ledgerGet, async () => { await ledger.requireReady(); return ledger.snapshot() })
  handle(IPC.ledgerPreferences, async (patch: unknown) => { await ledger.requireReady(); return ledger.setPreferences(patch) })
  handle(IPC.ledgerMark, async (id: unknown, verdict: unknown, note: unknown) => { await ledger.requireReady(); return ledger.mark(id, verdict, note) })
  handle(IPC.ledgerClear, async (uid: number) => { checkUid(uid); await ledger.requireReady(); return ledger.clear(uid) })
  handle(IPC.ledgerExport, async (filter: unknown) => {
    const selected = normalizeLedgerFilter(filter)
    checkUid(selected.uid)
    await ledger.requireReady()
    checkUid(selected.uid)
    const entries = filterLedger(ledger.snapshot().entries, selected)
    if (!entries.length) throw new Error('没有可导出的记录')
    const options = { title: '导出消费账本', filters: [{ name: 'CSV', extensions: ['csv'] }],
      defaultPath: join(app.getPath('documents'), `Kaleido-消费账本-${selected.uid}-${dayKey(Date.now())}.csv`) }
    const picked = await pickSavePath(getMainWindow(), options)
    if (picked.canceled || !picked.filePath) return null
    checkUid(selected.uid)
    await writeFile(picked.filePath, ledgerCsv(entries), 'utf8')
    return picked.filePath
  })
}

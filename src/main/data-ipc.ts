import { app, dialog } from 'electron'
import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { IPC } from '../shared/ipc'
import { appVersion } from './version'
import type { HistoryQuery } from '@shared/types'
import { validExportOptions, type HistoryExportOptions, type HistorySearchQuery } from '../shared/history'
import { dayKey, filterLedger, ledgerCsv, normalizeLedgerFilter } from '../shared/ledger'
import { sanitizePreferences } from '../shared/preferences'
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
    const mainWindow = getMainWindow()
    const picked = mainWindow && !mainWindow.isDestroyed() ? await dialog.showSaveDialog(mainWindow, options) : await dialog.showSaveDialog(options)
    if (picked.canceled || !picked.filePath) return null
    await writePreferences(picked.filePath, file, appVersion())
    return picked.filePath
  })
  handle(IPC.preferencesImport, async () => {
    const options = { title: '导入设置', filters: [{ name: 'Kaleido 设置', extensions: ['json'] }], properties: ['openFile'] as ['openFile'] }
    const mainWindow = getMainWindow()
    const picked = mainWindow && !mainWindow.isDestroyed() ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options)
    if (picked.canceled || !picked.filePaths[0]) return null
    return readPreferences(picked.filePaths[0])
  })
  handle(IPC.preferencesBackup, (value: unknown) => writePreferences(preferenceBackup, value, appVersion()))
  handle(IPC.preferencesReadBackup, async () => {
    try { return await readPreferences(preferenceBackup) }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error('还没有导入前的设置备份'); throw error }
  })
}

interface HistoryOptions {
  handle: IpcHandler
  mainWindow: MainWindow
  archive: BufferedArchive
  archiveClient: ArchiveClient
  flushRooms: () => void
}

export function registerHistoryIpc({ handle, mainWindow: getMainWindow, archive, archiveClient, flushRooms }: HistoryOptions): void {
  handle(IPC.historyPage, (roomId: number, query: HistoryQuery) => archive.page(roomId, query))
  handle(IPC.historyRooms, () => { flushRooms(); return archive.rooms() })
  handle(IPC.historyClear, async (roomId: number) => {
    flushRooms()
    await archive.clear(roomId)
    const mainWindow = getMainWindow()
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC.historyCleared, roomId)
  })
  // Queued messages are written first, so these see everything received so far.
  const savedHistory = async (): Promise<ArchiveClient> => { flushRooms(); await archive.sync(); return archiveClient }
  handle(IPC.historySearch, async (query: HistorySearchQuery) => (await savedHistory()).search(query))
  handle(IPC.historyContext, async (roomId: number, seq: number, around?: number) => (await savedHistory()).context(roomId, seq, around))
  handle(IPC.historySessions, async (roomId: number) => (await savedHistory()).sessions(roomId))
  handle(IPC.historyExport, async (options: HistoryExportOptions) => {
    if (!validExportOptions(options)) throw new Error('无效的导出设置')
    const dialogOptions = { title: '导出本地记录', filters: [{ name: options.format.toUpperCase(), extensions: [options.format] }],
      defaultPath: join(app.getPath('documents'), `Kaleido-${options.roomId}-${dayKey(Date.now())}.${options.format}`) }
    const mainWindow = getMainWindow()
    const picked = mainWindow && !mainWindow.isDestroyed() ? await dialog.showSaveDialog(mainWindow, dialogOptions) : await dialog.showSaveDialog(dialogOptions)
    if (picked.canceled || !picked.filePath) return null
    const store = await savedHistory()
    return { path: picked.filePath, count: await store.exportFile(options, picked.filePath) }
  })
}

export function registerLedgerIpc(handle: IpcHandler, getMainWindow: MainWindow, ledger: LedgerService): void {
  handle(IPC.ledgerGet, async () => { await ledger.requireReady(); return ledger.snapshot() })
  handle(IPC.ledgerPreferences, async (patch: unknown) => { await ledger.requireReady(); return ledger.setPreferences(patch) })
  handle(IPC.ledgerMark, async (id: unknown, verdict: unknown, note: unknown) => { await ledger.requireReady(); return ledger.mark(id, verdict, note) })
  handle(IPC.ledgerClear, async () => { await ledger.requireReady(); return ledger.clear() })
  handle(IPC.ledgerExport, async (filter: unknown) => {
    await ledger.requireReady()
    const entries = filterLedger(ledger.snapshot().entries, normalizeLedgerFilter(filter))
    if (!entries.length) throw new Error('没有可导出的记录')
    const options = { title: '导出消费账本', filters: [{ name: 'CSV', extensions: ['csv'] }],
      defaultPath: join(app.getPath('documents'), `Kaleido-消费账本-${dayKey(Date.now())}.csv`) }
    const mainWindow = getMainWindow()
    const picked = mainWindow && !mainWindow.isDestroyed() ? await dialog.showSaveDialog(mainWindow, options) : await dialog.showSaveDialog(options)
    if (picked.canceled || !picked.filePath) return null
    await writeFile(picked.filePath, ledgerCsv(entries), 'utf8')
    return picked.filePath
  })
}

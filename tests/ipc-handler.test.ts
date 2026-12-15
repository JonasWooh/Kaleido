import { afterEach, beforeAll, expect, mock, spyOn, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WebContents } from 'electron'
import { LedgerService } from '../src/main/ledger'
import { IPC } from '../src/shared/ipc'
import { SUPER_CHAT_CLOSED } from '../src/shared/superChatEligibility'
import { PAYMENTS_LOCKED } from '../src/shared/payments'

type Listener = (event: unknown, ...args: unknown[]) => Promise<unknown>
const listeners = new Map<string, Listener>()
const showSaveDialog = mock(async () => ({ canceled: true, filePath: '' }))
// The same stand-ins as player-dom.test.ts, plus an in-memory IPC registry and save dialog.
mock.module('electron', () => ({ app: { getPath: tmpdir }, dialog: { showSaveDialog }, Menu: {}, BaseWindow: { getAllWindows: () => [] }, BrowserWindow: class {}, WebContentsView: class {},
  ipcMain: { handle: (channel: string, fn: Listener) => { listeners.set(channel, fn) } } }))
let createIpcHandler: typeof import('../src/main/ipc-handler').createIpcHandler
beforeAll(async () => { ({ createIpcHandler } = await import('../src/main/ipc-handler')) })
afterEach(() => { listeners.clear() })

test('a room that has not opened SC is answered as a refusal but not printed; every other failure still is', async () => {
  // Silenced for this test only: every test file shares one process, and the ones after this must still print.
  const printed = spyOn(console, 'error').mockImplementation(() => {})
  try {
    const handle = createIpcHandler(async () => {})
    const failures = [new Error(SUPER_CHAT_CLOSED), new Error(`${SUPER_CHAT_CLOSED}？`), new Error(PAYMENTS_LOCKED), new Error('系统繁忙 [1300001]'), 'not an Error']
    failures.forEach((failure, index) => handle(`test:${index}`, () => { throw failure }))
    handle('test:ok', () => 1)
    const results = await Promise.all(failures.map((_, index) => listeners.get(`test:${index}`)!({})))
    expect(results).toEqual(failures.map((failure) => ({ ok: false, error: failure instanceof Error ? failure.message : failure })))
    expect(await listeners.get('test:ok')!({})).toEqual({ ok: true, data: 1 })
    // Only the plain answer itself is left out: the same words with anything more, the payment lock and real failures print.
    expect(printed.mock.calls.map((call) => call[0])).toEqual(['[ipc test:1]', '[ipc test:2]', '[ipc test:3]', '[ipc test:4]'])
  } finally { printed.mockRestore() }
})

test('restricted handlers accept only the active main window and its main frame after startup', async () => {
  const printed = spyOn(console, 'error').mockImplementation(() => {})
  try {
    let destroyed = false
    const sender = { mainFrame: {}, isDestroyed: () => destroyed }
    const other = { mainFrame: {}, isDestroyed: () => false }
    const mainWindow = { webContents: sender as unknown as WebContents }
    const handle = createIpcHandler(() => Promise.resolve(), () => mainWindow.webContents)
    const action = mock(() => 42)
    handle('test:restricted', action)
    const invoke = listeners.get('test:restricted')!
    expect(await invoke({ sender, senderFrame: sender.mainFrame })).toEqual({ ok: true, data: 42 })
    const denied = { ok: false, error: '此操作只能在主窗口进行' }
    expect(await invoke({ sender: other, senderFrame: other.mainFrame })).toEqual(denied)
    expect(await invoke({ sender, senderFrame: {} })).toEqual(denied)
    expect(await invoke({ sender, senderFrame: null })).toEqual(denied)
    const pending = invoke({ sender, senderFrame: sender.mainFrame })
    destroyed = true
    expect(await pending).toEqual(denied)
    expect(action).toHaveBeenCalledTimes(1)
  } finally { printed.mockRestore() }
})

test('CSV exports only the active UID and rechecks it after the file picker closes', async () => {
  const { nativeDialogOpen } = await import('../src/main/native-dialog')
  const { registerLedgerIpc } = await import('../src/main/data-ipc')
  const dir = mkdtempSync(join(tmpdir(), 'kaleido-ledger-'))
  const filePath = join(dir, 'ledger.csv')
  const printed = spyOn(console, 'error').mockImplementation(() => {})
  try {
    let uid = 1
    const getUid = () => uid
    const ledger = new LedgerService({
      getUid, publish: () => {},
      db: {
        all: () => [1, 2].map(account => ({
          id: String(account), uid: account, at: Date.now(), roomId: 10, anchorUid: 20, anchorName: '主播',
          item: '留言', text: `账号${account}的留言`, source: 'superchat', quantity: 1, totalGold: 30000, state: 'accepted', origin: 'manual',
        })),
        put() {}, clear() {}, preferences() {}, savePreferences() {}, close() {},
      },
    })
    registerLedgerIpc(createIpcHandler(async () => {}), () => null, ledger, getUid)
    const invoke = listeners.get(IPC.ledgerExport)!
    for (const filter of [{}, { uid: 2 }, { uid: '1' }]) expect(await invoke({}, filter)).toMatchObject({ ok: false })
    expect(showSaveDialog).not.toHaveBeenCalled()
    let pickerBlocksClicks = false
    showSaveDialog.mockImplementationOnce(async () => {
      pickerBlocksClicks = nativeDialogOpen()
      uid = 2
      return { canceled: false, filePath }
    })
    expect(await invoke({}, { uid: 1 })).toMatchObject({ ok: false })
    expect(pickerBlocksClicks).toBe(true)
    expect(nativeDialogOpen()).toBe(false)
    expect(existsSync(filePath)).toBe(false)
    showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath })
    expect(await invoke({}, { uid: 2 })).toEqual({ ok: true, data: filePath })
    const csv = readFileSync(filePath, 'utf8')
    expect(csv).toContain('账号2的留言')
    expect(csv).not.toContain('账号1的留言')
  } finally {
    printed.mockRestore()
    showSaveDialog.mockClear()
    rmSync(filePath, { force: true })
    rmdirSync(dir)
  }
})

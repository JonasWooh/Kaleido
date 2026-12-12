import { afterEach, beforeAll, expect, mock, spyOn, test } from 'bun:test'
import { SUPER_CHAT_CLOSED } from '../src/shared/superChatEligibility'
import { PAYMENTS_LOCKED } from '../src/shared/payments'

type Listener = (event: unknown, ...args: unknown[]) => Promise<unknown>
const listeners = new Map<string, Listener>()
// The same stand-ins as player-dom.test.ts, plus the one ipcMain.handle this file needs.
mock.module('electron', () => ({ app: {}, Menu: {}, BaseWindow: { getAllWindows: () => [] }, BrowserWindow: class {}, WebContentsView: class {},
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

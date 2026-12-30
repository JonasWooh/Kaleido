import { afterEach, beforeAll, expect, mock, spyOn, test } from 'bun:test'
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { WebContents } from 'electron'
import type { BiliApi } from '../src/shared/types'
import { LedgerService } from '../src/main/ledger'
import { IPC } from '../src/shared/ipc'
import { SUPER_CHAT_CLOSED } from '../src/shared/superChatEligibility'
import { PAYMENTS_LOCKED } from '../src/shared/payments'

type Listener = (event: unknown, ...args: unknown[]) => Promise<unknown>
const listeners = new Map<string, Listener>()
const showSaveDialog = mock(async () => ({ canceled: true, filePath: '' }))
// What the preload hands the page, and the channel each call and subscription goes through.
let exposed: BiliApi | undefined
const calls: string[] = []
// The same stand-ins as player-dom.test.ts, plus an in-memory IPC registry, save dialog and the preload's side.
mock.module('electron', () => ({ safeStorage: {}, app: { getPath: tmpdir }, dialog: { showSaveDialog }, Menu: {}, BaseWindow: { getAllWindows: () => (globalThis as { __kaleidoTestWindows?: unknown[] }).__kaleidoTestWindows ?? [] }, BrowserWindow: class {}, WebContentsView: class {},
  ipcMain: { handle: (channel: string, fn: Listener) => { listeners.set(channel, fn) } },
  contextBridge: { exposeInMainWorld: (_key: string, value: BiliApi) => { exposed = value } },
  ipcRenderer: { invoke: async (channel: string) => { calls.push(channel); return { ok: true, data: undefined } }, on: (channel: string) => { calls.push(channel) }, removeListener() {}, send() {} } }))
let createIpcHandler: typeof import('../src/main/ipc-handler').createIpcHandler
let markIpcPage: typeof import('../src/main/ipc-handler').markIpcPage
let handleWithEvent: typeof import('../src/main/ipc-handler').handleWithEvent
/** A page each window's contents can be; the main window's is marked in beforeAll, as app-window.ts does. */
const contents = () => { const frame = {}; return { mainFrame: frame, isDestroyed: () => false } }
const main = contents()
const from = (sender: { mainFrame: object }) => ({ sender, senderFrame: sender.mainFrame })
const fromMain = from(main)
beforeAll(async () => {
  ({ createIpcHandler, markIpcPage, handleWithEvent } = await import('../src/main/ipc-handler'))
  markIpcPage(main as unknown as WebContents, 'main')
})
afterEach(() => { listeners.clear() })

test('a room that has not opened SC is answered as a refusal but not printed; every other failure still is', async () => {
  // Silenced for this test only: every test file shares one process, and the ones after this must still print.
  const printed = spyOn(console, 'error').mockImplementation(() => {})
  try {
    const handle = createIpcHandler(async () => {})
    const failures = [new Error(SUPER_CHAT_CLOSED), new Error(`${SUPER_CHAT_CLOSED}？`), new Error(PAYMENTS_LOCKED), new Error('系统繁忙 [1300001]'), 'not an Error',
      Object.assign(new Error('网络连接失败'), { logged: true })]
    failures.forEach((failure, index) => handle(`test:${index}`, () => { throw failure }))
    handle('test:ok', () => 1)
    const results = await Promise.all(failures.map((_, index) => listeners.get(`test:${index}`)!(fromMain)))
    expect(results).toEqual(failures.map((failure) => ({ ok: false, error: failure instanceof Error ? failure.message : failure })))
    expect(await listeners.get('test:ok')!(fromMain)).toEqual({ ok: true, data: 1 })
    // Only the plain answer itself and an error already printed where it happened are left out: the same words with
    // anything more, the payment lock and real failures print.
    expect(printed.mock.calls.map((call) => call[0])).toEqual(['[ipc test:1]', '[ipc test:2]', '[ipc test:3]', '[ipc test:4]'])
  } finally { printed.mockRestore() }
})

test('restricted handlers accept only the active main window and its main frame after startup', async () => {
  const printed = spyOn(console, 'error').mockImplementation(() => {})
  try {
    let destroyed = false
    const sender = { mainFrame: {}, isDestroyed: () => destroyed }
    const other = { mainFrame: {}, isDestroyed: () => false }
    // Both are main-window pages as far as the page check goes; only one is the window that is open now.
    for (const page of [sender, other]) markIpcPage(page as unknown as WebContents, 'main')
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

test('the overlay reaches only what it uses; unknown pages and frames nothing', async () => {
  const printed = spyOn(console, 'error').mockImplementation(() => {})
  try {
    const { viewChannels } = await import('../src/shared/ipcAccess')
    const handle = createIpcHandler(async () => {})
    const action = mock(() => 'done')
    // A few the views use, and the ones that speak for the user, delete or change what is kept.
    const open = [IPC.overlayState, IPC.overlayUpdate, IPC.popoutOpen, IPC.playbackMode, IPC.recorderGet, IPC.clipboardCopy, IPC.authStatus]
    const closed = [IPC.popoutDrag, IPC.historyClear, IPC.roomSendDanmaku, IPC.roomSendEmoticon, IPC.autoSendStart, IPC.settingsUpdate, IPC.preferencesImport,
      IPC.recordings, IPC.recordingFiles, IPC.recordingReveal, IPC.findRecordings, IPC.playbackRecording,
      IPC.storageChooseRecords, IPC.appRelaunch, IPC.appDownloadUpdate, IPC.clipboardRead, IPC.roomLeave, IPC.authStartQr, IPC.ledgerClear, IPC.revenuePrepare]
    for (const channel of [...open, ...closed]) handle(channel, action)
    const raw = mock(() => ({ ok: true as const, data: 'raw' }))
    handleWithEvent(IPC.playerClaim, raw)
    const pages = { overlay: contents() }
    for (const [page, sender] of Object.entries(pages)) markIpcPage(sender as unknown as WebContents, page as keyof typeof pages)
    const denied = { ok: false, error: '此操作只能在主窗口进行' }
    for (const [page, sender] of Object.entries(pages)) {
      const allowed = viewChannels(page as keyof typeof pages)
      for (const channel of [...open, ...closed]) {
        expect(await listeners.get(channel)!(from(sender))).toEqual(allowed.has(channel) ? { ok: true, data: 'done' } : denied)
      }
      expect(await listeners.get(IPC.playerClaim)!(from(sender))).toEqual(allowed.has(IPC.playerClaim) ? { ok: true, data: 'raw' } : denied)
    }
    for (const channel of closed) expect([...Object.keys(pages)].some(page => viewChannels(page as keyof typeof pages).has(channel))).toBe(false)
    expect([...viewChannels('overlay')]).toContain(IPC.overlayLock)
    expect([...viewChannels('overlay')]).not.toContain(IPC.playerClaim)
    // The main window's page reaches everything; a page no window marked, a frame inside a page and a page that is gone
    // reach nothing.
    for (const channel of [...open, ...closed]) expect(await listeners.get(channel)!(fromMain)).toEqual({ ok: true, data: 'done' })
    expect(await listeners.get(IPC.playerClaim)!(fromMain)).toEqual({ ok: true, data: 'raw' })
    const stranger = contents()
    for (const event of [{}, from(stranger), { sender: main, senderFrame: {} }, { sender: main, senderFrame: null },
      { sender: { ...pages.overlay, isDestroyed: () => true }, senderFrame: pages.overlay.mainFrame }]) {
      expect(await listeners.get(IPC.overlayState)!(event)).toEqual(denied)
      expect(await listeners.get(IPC.playerClaim)!(event)).toEqual(denied)
    }
    // Each refusal is in the log once per page and channel, however often the page asks.
    printed.mockClear()
    const twice = contents()
    markIpcPage(twice as unknown as WebContents, 'overlay')
    for (let i = 0; i < 3; i++) { await listeners.get(IPC.historyClear)!(from(twice)); await listeners.get(IPC.appRelaunch)!(from(twice)) }
    expect(printed.mock.calls.map(call => call[0])).toEqual([`[ipc ${IPC.historyClear}] 已拒绝：overlay 页面不能调用`, `[ipc ${IPC.appRelaunch}] 已拒绝：overlay 页面不能调用`])
  } finally { printed.mockRestore() }
})

test('each view page is handed exactly what its code uses, through the channel the main process opens for it', async () => {
  const { VIEW_API, VIEW_CALL_CHANNELS, VIEW_PAGES, pickViewApi } = await import('../src/shared/ipcAccess')
  // Every module a page can load (static and lazy imports), and every `window.api.<group>.<method>` in them.
  const transpiler = new Bun.Transpiler({ loader: 'tsx' })
  const root = join(import.meta.dir, '..')
  const target = (from: string, spec: string): string | undefined => {
    const base = spec.startsWith('.') ? join(dirname(from), spec) : spec.startsWith('@shared/') ? join(root, 'src/shared', spec.slice(8)) : undefined
    return base && ['.ts', '.tsx', '/index.ts', ''].map(ext => base + ext).find(file => /\.tsx?$/.test(file) && existsSync(file))
  }
  const used = (entry: string): Set<string> => {
    const seen = new Set<string>(), paths = new Set<string>(), stack = [join(root, entry)]
    while (stack.length) {
      const file = stack.pop()!
      if (seen.has(file)) continue
      seen.add(file)
      const source = readFileSync(file, 'utf8')
      for (const { path } of transpiler.scan(source).imports) { const next = target(file, path); if (next) stack.push(next) }
      for (const match of source.matchAll(/window\.api\b(\s*\??\.\s*(\w+)\s*\??\.\s*(\w+))?/g)) {
        // The platform's name is a value every page is handed (the preload adds it), not a call to the main process.
        if (!match[1] && /^\.platform\b(?!\s*\??\.)/.test(source.slice(match.index + match[0].length))) continue
        // Anything but a direct call (an alias, a whole group passed on) would hide what the page uses.
        expect(match[1] ? '' : `${file}: ${source.slice(match.index, match.index + 60)}`).toBe('')
        paths.add(`${match[2]}.${match[3]}`)
      }
    }
    return paths
  }
  const entries = { overlay: 'src/renderer/src/OverlayApp.tsx' }
  for (const page of VIEW_PAGES) expect([...VIEW_API[page]].sort()).toEqual([...used(entries[page])].sort())

  // The real preload, as the main window gets it, then cut down for each page.
  const { isMainFrame } = process as { isMainFrame?: boolean }
  Object.assign(process, { isMainFrame: true }); process.argv.push('--kaleido-main-ui')
  try { await import('../src/preload/index') } finally { Object.assign(process, { isMainFrame }); process.argv.pop() }
  const api = exposed!
  const listed = new Set(VIEW_PAGES.flatMap(page => VIEW_API[page]))
  expect(Object.keys(VIEW_CALL_CHANNELS).filter(path => !listed.has(path as never))).toEqual([])
  for (const page of VIEW_PAGES) {
    const picked = pickViewApi(api, page)
    expect(Object.entries(picked).flatMap(([group, methods]) => Object.keys(methods).map(method => `${group}.${method}`)).sort()).toEqual([...VIEW_API[page]].sort())
    for (const path of VIEW_API[page]) {
      const [group, method] = path.split('.')
      calls.length = 0
      ;(picked[group][method] as (...args: unknown[]) => unknown)(() => {})
      // A subscription listens on its own channel; a call goes through the one listed for it.
      if (/^on[A-Z]/.test(method)) expect(VIEW_CALL_CHANNELS[path]).toBeUndefined()
      else expect(calls).toEqual([VIEW_CALL_CHANNELS[path]!])
    }
  }
  expect(pickViewApi(api, undefined)).toEqual({})
})

test('every invoke handler in the main process goes through the page check', () => {
  const root = join(import.meta.dir, '../src/main')
  const direct = [...new Bun.Glob('**/*.ts').scanSync(root)].filter(file => file !== 'ipc-handler.ts' &&
    /ipcMain\s*\.\s*handle(Once)?\s*\(/.test(readFileSync(join(root, file), 'utf8')))
  expect(direct).toEqual([])
})

test('the page refuses <base>, <object> and form submissions in its security policy', () => {
  const html = readFileSync(join(import.meta.dir, '../src/renderer/index.html'), 'utf8')
  const policy = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html)?.[1].split(';').map(part => part.trim())
  for (const directive of ["object-src 'none'", "base-uri 'none'", "form-action 'none'"]) expect(policy).toContain(directive)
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
    for (const filter of [{}, { uid: 2 }, { uid: '1' }]) expect(await invoke(fromMain, filter)).toMatchObject({ ok: false })
    expect(showSaveDialog).not.toHaveBeenCalled()
    let pickerBlocksClicks = false
    showSaveDialog.mockImplementationOnce(async () => {
      pickerBlocksClicks = nativeDialogOpen()
      uid = 2
      return { canceled: false, filePath }
    })
    expect(await invoke(fromMain, { uid: 1 })).toMatchObject({ ok: false })
    expect(pickerBlocksClicks).toBe(true)
    expect(nativeDialogOpen()).toBe(false)
    expect(existsSync(filePath)).toBe(false)
    showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath })
    expect(await invoke(fromMain, { uid: 2 })).toEqual({ ok: true, data: filePath })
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

test('only rooms on the fallback disk are marked temporary', async () => {
  const { registerHistoryIpc } = await import('../src/main/data-ipc')
  for (const temporary of [true, false]) {
    const room = { roomId: 42, name: '直播', lastTs: 1, count: 1, contentBytes: 1 }
    registerHistoryIpc({ handle: createIpcHandler(async () => {}), mainWindow: () => null, temporary: () => temporary,
      archive: { rooms: async () => [room] } as any, archiveClient: {} as any, flushRooms: () => {} })
    expect(await listeners.get(IPC.historyRooms)!(fromMain)).toEqual({ ok: true, data: [temporary ? { ...room, temporary } : room] })
  }
})

test('a shorter keep-for limit is not counted from the temporary records: the real ones get it once they are back', async () => {
  const { registerHistoryIpc } = await import('../src/main/data-ipc')
  for (const temporary of [true, false]) {
    const asked: unknown[][] = []
    registerHistoryIpc({ handle: createIpcHandler(async () => {}), mainWindow: () => null, temporary: () => temporary, archive: {} as any,
      archiveClient: { expiredCount: async (...args: unknown[]) => { asked.push(args); return 3 } } as any, flushRooms: () => {}, ownLimits: () => ({ 7: 90 }) })
    const count = listeners.get(IPC.historyExpiredCount)!
    expect(await count(fromMain, 30)).toEqual({ ok: true, data: temporary ? null : 3 })
    // Only the limit for every room is asked about (a room's own limit asks nothing): anything after the days is not
    // a room to count, and the rooms with a limit of their own are left out.
    expect(await count(fromMain, 30, 42)).toEqual({ ok: true, data: temporary ? null : 3 })
    expect(asked).toEqual(temporary ? [] : [[30, [7]], [30, [7]]])
  }
})

test('QR credentials remain isolated until verified, even if headers, body or nav arrive after cancellation', async () => {
  const { CookieJar } = await import('../src/main/bili/cookies')
  const { AuthService } = await import('../src/main/bili/auth')
  const { initHttp } = await import('../src/main/bili/http')
  const dir = mkdtempSync(join(tmpdir(), 'kaleido-qr-')), file = join(dir, 'fixture.bin'), original = globalThis.fetch
  let diskFull = false
  const crypto = { isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (s: string) => { if (diskFull) throw Error('disk full'); return Buffer.from('test:' + s) },
    decryptStringAsync: async (b: Buffer) => ({ result: b.toString().slice(5), shouldReEncrypt: false }) }
  const jar = new CookieJar(file, crypto)
  const auth = new AuthService(jar)
  initHttp(jar)
  const read = async () => { const saved = new CookieJar(file, crypto); await saved.load(); return saved.get('SESSDATA') }
  try {
    jar.set('SESSDATA', 'old'); jar.set('bili_jct', 'old-csrf'); jar.set('DedeUserID', '11'); await jar.save()
    let stage = 'offline', signal!: () => void, hold: Promise<void>
    const ok = (data: unknown) => Response.json({ code: 0, data })
    globalThis.fetch = (async (url: string, opts: RequestInit) => {
      if (url.endsWith('/generate')) return ok({ qrcode_key: 'opaque', url: 'https://example.invalid/qr' })
      if (url.includes('/poll?')) {
        if (stage === 'headers') { signal(); await hold }
        const url = 'https://example.invalid/?SESSDATA=new&DedeUserID=22' + (stage === 'incomplete' ? '' : '&bili_jct=new-csrf')
        const response = ok({ code: 0, url, refresh_token: 'new-refresh' })
        if (stage !== 'callback' && stage !== 'incomplete') response.headers.set('set-cookie', 'SESSDATA=new')
        if (stage === 'body') {
          const json = response.json.bind(response)
          response.json = async () => { signal(); await hold; return json() }
        }
        return response
      }
      if (stage === 'offline') throw Error('offline')
      if (stage === 'nav') { signal(); await hold }
      const cookie = (opts.headers as Record<string, string>).Cookie
      return ok({ isLogin: true, mid: cookie?.includes('SESSDATA=new') ? 22 : 11 })
    }) as typeof fetch
    await expect(auth.status()).rejects.toThrow('offline')
    for (stage of ['headers', 'body', 'nav']) {
      let release!: () => void
      const arrived = new Promise<void>(resolve => { signal = resolve })
      hold = new Promise<void>(resolve => { release = resolve })
      const ticket = await auth.startQr()
      expect(ticket.key).not.toBe('opaque')
      const polling = auth.pollQr(ticket.key)
      await arrived
      auth.cancelQr(ticket.key); release()
      await expect(polling).rejects.toThrow()
      await jar.flush()
      expect(jar.get('SESSDATA')).toBe('old')
      expect(await read()).toBe('old')
      expect(auth.uid).toBe(0)
    }
    stage = 'incomplete'
    await expect(auth.pollQr((await auth.startQr()).key)).rejects.toThrow('不完整')
    expect(jar.get('SESSDATA')).toBe('old')
    stage = 'callback'
    const replaced = await auth.startQr(), ticket = await auth.startQr()
    await expect(auth.pollQr(replaced.key)).rejects.toThrow('取消')
    expect(await auth.pollQr(ticket.key)).toMatchObject({ state: 'success', user: { uid: 22 } })
    await jar.flush()
    expect(await read()).toBe('new')
    expect(jar.get('bili_jct')).toBe('new-csrf')
    stage = 'offline'; diskFull = true
    expect(await auth.logout()).toContain('未能确认服务器')
    expect(auth.uid).toBe(0)
    expect(existsSync(file)).toBe(false)
    diskFull = false
    jar.set('SESSDATA', 'old'); await jar.save()
    expect(await auth.logout()).toContain('未能确认服务器')
    expect(await read()).toBeUndefined()
    jar.set('SESSDATA', 'old'); await jar.save()
    stage = 'callback'; diskFull = true
    expect(await auth.pollQr((await auth.startQr()).key)).toMatchObject({ state: 'success', user: { uid: 22 } })
    await jar.flush()
    expect(jar.storageStatus().mode).toBe('memory')
    expect(auth.uid).toBe(22)
    expect(await read()).toBeUndefined()
    const stuck = new CookieJar(dir, crypto)
    stuck.set('SESSDATA', 'stuck')
    expect(await new AuthService(stuck).logout()).toContain('重启后可能恢复')
    expect(stuck.storageStatus().mode).toBe('error')
  } finally {
    globalThis.fetch = original
    await jar.flush()
    rmSync(dir, { force: true, recursive: true })
  }
})

// Read-only for a moment is how a file held by antivirus or the indexer looks to a rename on Windows (EPERM).
test.skipIf(process.platform !== 'win32')('a login saved while its file is briefly held is kept, not dropped', async () => {
  const { CookieJar } = await import('../src/main/bili/cookies')
  const dir = mkdtempSync(join(tmpdir(), 'kaleido-login-')), file = join(dir, 'session.bin')
  const crypto = { isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (text: string) => Buffer.concat([Buffer.from([0xff, 0xfe, 0x00]), Buffer.from(text)]),
    decryptStringAsync: async (bytes: Buffer) => ({ result: bytes.subarray(3).toString(), shouldReEncrypt: false }) }
  try {
    const jar = new CookieJar(file, crypto)
    jar.set('SESSDATA', 'old'); await jar.save()
    chmodSync(file, 0o444)
    const freed = new Promise<void>(resolve => setTimeout(() => { chmodSync(file, 0o666); resolve() }, 150))
    // A new account: a failed save would remove the old login and keep the new one in memory only.
    jar.set('SESSDATA', 'new')
    await jar.save(true)
    await freed
    expect(jar.storageStatus().mode).toBe('encrypted')
    const read = new CookieJar(file, crypto); await read.load()
    expect(read.get('SESSDATA')).toBe('new')
    expect(readdirSync(dir)).toEqual(['session.bin'])
  } finally { if (existsSync(file)) chmodSync(file, 0o666); rmSync(dir, { force: true, recursive: true }) }
})

// Held at start by antivirus or the indexer: read again, and if it stays held, guest cookies must not replace the login.
test('a login file held while it is read at start is read again, and kept when it stays unreadable', async () => {
  const { CookieJar } = await import('../src/main/bili/cookies')
  const fsp = await import('node:fs/promises'), realRead = fsp.readFile
  const dir = mkdtempSync(join(tmpdir(), 'kaleido-login-')), file = join(dir, 'session.bin')
  const crypto = { isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (text: string) => Buffer.from('test:' + text),
    decryptStringAsync: async (bytes: Buffer) => ({ result: bytes.toString().slice(5), shouldReEncrypt: false }) }
  const busy = () => Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' })
  const warned = spyOn(console, 'warn').mockImplementation(() => {})
  let held = 0
  const reading = spyOn(fsp, 'readFile').mockImplementation(((...args: Parameters<typeof realRead>) =>
    held-- > 0 ? Promise.reject(busy()) : realRead(...args)) as typeof realRead)
  try {
    const first = new CookieJar(file, crypto)
    first.set('SESSDATA', 'old'); await first.save()
    // Held for two tries: read on the third.
    held = 2
    const briefly = new CookieJar(file, crypto); await briefly.load()
    expect([briefly.get('SESSDATA'), briefly.storageStatus().mode]).toEqual(['old', 'encrypted'])
    // Held past every try: said so, and the device cookie fetched before connecting does not replace the file.
    held = Infinity
    const statuses: string[] = []
    const stuck = new CookieJar(file, crypto, status => statuses.push(status.mode)); await stuck.load()
    held = 0
    expect([stuck.get('SESSDATA'), stuck.storageStatus()]).toEqual([undefined, { mode: 'error', message: '本地登录信息无法读取（原文件已保留），请重新登录。' }])
    stuck.set('buvid3', 'guest'); await stuck.save()
    const after = new CookieJar(file, crypto); await after.load()
    expect([after.get('SESSDATA'), after.get('buvid3'), statuses]).toEqual(['old', undefined, ['error']])
    // No file at all is an ordinary first start: nothing reported.
    const fresh = new CookieJar(join(dir, 'none.bin'), crypto); await fresh.load()
    expect(fresh.storageStatus()).toEqual({ mode: 'unknown' })
  } finally { reading.mockRestore(); warned.mockRestore(); rmSync(dir, { force: true, recursive: true }) }
})

test('export progress belongs to the current job and cancellation must wait for cleanup', async () => {
  const { registerHistoryIpc } = await import('../src/main/data-ipc')
  const { ExportGate } = await import('../src/main/archive-export')
  type Control = import('../src/main/archive-export').ExportControl
  const options = { roomId: 456, format: 'csv', kinds: ['danmaku'], includeUid: false }
  const printed = spyOn(console, 'error').mockImplementation(() => {})
  const states: string[] = []
  const started = Promise.withResolvers<Control>(), proceed = Promise.withResolvers<void>()
  let call = 0
  const archiveClient = { exportFile: async (_options: unknown, _path: string, control: Control) => {
    call++
    if (call === 1) {
      started.resolve(control)
      await proceed.promise
      control.gate.check()
    }
    if (call === 2) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' })
    control.gate.commit()
    return 650
  } }
  try {
    registerHistoryIpc({ handle: createIpcHandler(async () => {}), mainWindow: () => ({ isDestroyed: () => false,
      webContents: { isDestroyed: () => false, send: (_: string, state: { phase: string } | null) => states.push(state?.phase ?? 'idle') } }) as any,
      temporary: () => false, archive: { trySave: async () => {} } as any, archiveClient: archiveClient as any, flushRooms: () => {} })
    const start = () => listeners.get(IPC.historyExport)!(fromMain, options)
    const cancel = (id: unknown) => listeners.get(IPC.historyExportCancel)!(fromMain, id)
    const read = () => listeners.get(IPC.historyExportState)!(fromMain)
    expect(await start()).toEqual({ ok: true, data: null })
    expect(await read()).toEqual({ ok: true, data: null })
    const choose = () => showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: 'out.csv' })
    choose()
    const result = start()
    const first = await started.promise
    expect(await start()).toEqual({ ok: false, error: '已有记录正在导出' })
    const progress = { scanned: 2000, total: 5000, count: 250 }
    first.progress(progress)
    const state = { id: 2, options, progress }
    expect(await read()).toEqual({ ok: true, data: { ...state, phase: 'writing' } })
    for (const id of [1, '2', null]) expect(await cancel(id)).toEqual({ ok: true, data: false })
    expect(await cancel(2)).toEqual({ ok: true, data: true })
    expect(await cancel(2)).toEqual({ ok: true, data: false })
    first.progress({ ...progress, scanned: 4000 })
    expect(await read()).toEqual({ ok: true, data: { ...state, phase: 'cancelling' } })
    proceed.resolve()
    expect(await result).toEqual({ ok: true, data: null })
    expect(states).toEqual(['choosing', 'idle', 'choosing', 'writing', 'writing', 'cancelling', 'cancelled'])
    choose()
    expect(await start()).toEqual({ ok: false, error: '磁盘已满' })
    expect(await read()).toEqual({ ok: true, data: null })
    choose()
    expect(await start()).toEqual({ ok: true, data: { count: 650, path: 'out.csv' } })
    first.progress(progress)
    expect(await cancel(4)).toEqual({ ok: true, data: false })
    expect(await read()).toEqual({ ok: true, data: { options, id: 4, phase: 'saved', count: 650, path: 'out.csv' } })
    expect(showSaveDialog).toHaveBeenCalledTimes(4)
    // Two views of the same word model a cancellation and a
    // completed write arriving together at the publish boundary.
    const main = new ExportGate(), worker = new ExportGate(new Int32Array(main.state.buffer))
    worker.commit()
    expect(main.cancel()).toBe(false)
    const retry = new ExportGate(), another = new ExportGate(new Int32Array(retry.state.buffer))
    expect(retry.cancel()).toBe(true)
    expect(() => another.commit()).toThrow('已取消导出')
  } finally {
    proceed.resolve()
    printed.mockRestore()
    showSaveDialog.mockClear()
  }
})

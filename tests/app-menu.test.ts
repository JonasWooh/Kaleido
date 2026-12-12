import { expect, mock, test } from 'bun:test'

// The same stand-in as player-dom.test.ts: test files share one module record for `electron`, so every file lists the same names.
mock.module('electron', () => ({ app: {}, Menu: {}, BaseWindow: { getAllWindows: () => [] }, BrowserWindow: class {}, WebContentsView: class {},
  ipcMain: { handle: () => {} } }))

test('the Mac menu bar carries the app\'s name, the roles the system handles, and the way to the update check', async () => {
  const { macMenuTemplate } = await import('../src/main/app-menu')
  let opened = 0
  const [app, edit] = macMenuTemplate({ about: () => { opened++ } })
  expect(app.label).toBe('Kaleido')
  const items = app.submenu as Electron.MenuItemConstructorOptions[]
  expect(items.map(item => item.label ?? item.type)).toEqual(['关于 Kaleido', '检查更新…', 'separator', '隐藏 Kaleido', '隐藏其他应用', '全部显示', 'separator', '退出 Kaleido'])
  // Quitting stays the system's role: app-lifecycle.ts asks first when a payment or reservation would be cut short.
  expect(items.at(-1)?.role).toBe('quit')
  // Neither entry has a key of its own: the page's shortcuts keep their guards (the guide, a settings write under way).
  for (const item of items.slice(0, 2)) { expect(item.accelerator).toBeUndefined(); (item.click as () => void)() }
  expect(opened).toBe(2)
  expect((edit.submenu as Electron.MenuItemConstructorOptions[]).filter(item => item.role).map(item => item.role)).toEqual(['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll'])
  // No name from before the rename is left anywhere in it.
  expect(JSON.stringify([app, edit])).not.toMatch(/LapChat|Laplace/)
})

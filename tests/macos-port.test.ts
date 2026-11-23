import { expect, test } from 'bun:test'
import { hasMod, shortcutLabel, type ShortcutId } from '../src/shared/keys'
import { needsExitConfirmation } from '../src/main/exit-guard'
import { appMenuTemplate } from '../src/main/app-menu'
import type { MenuItemConstructorOptions } from 'electron'

test('Command and Control are exclusive primary modifiers on their respective platforms', () => {
  for (const ctrlKey of [false, true]) for (const metaKey of [false, true]) {
    expect(hasMod({ ctrlKey, metaKey }, 'darwin')).toBe(metaKey && !ctrlKey)
    expect(hasMod({ ctrlKey, metaKey }, 'win32')).toBe(ctrlKey && !metaKey)
  }
})

test('shortcut labels keep physical Control for room, layout and overlay shortcuts', () => {
  const cases: [ShortcutId, string, string][] = [
    ['join', '⌘L', 'Ctrl+L'], ['settings', '⌘,', 'Ctrl+,'], ['nextRoom', '⌃Tab', 'Ctrl+Tab'],
    ['previousRoom', '⌃⇧Tab', 'Ctrl+Shift+Tab'], ['layout', '⌃⇧', 'Ctrl+Shift+'],
    ['composer', '⌥1…9', 'Alt+1…9'], ['focus', '⌥F', 'Alt+F'], ['reconnect', '⌥R', 'Alt+R'],
    ['lock', '⌃⌥L', 'Ctrl+Alt+L'], ['reload', '⌘R', 'Ctrl+R'], ['forceReload', '⇧⌘R', 'Ctrl+Shift+R'],
  ]
  for (const [id, mac, windows] of cases) {
    expect(shortcutLabel(id, 'darwin')).toBe(mac)
    expect(shortcutLabel(id, 'win32')).toBe(windows)
  }
})

test('ask only before discarding active, unconfirmed work', () => {
  expect(needsExitConfirmation(false, [])).toBe(false)
  expect(needsExitConfirmation(false, ['有一笔付款正在提交'])).toBe(true)
  expect(needsExitConfirmation(true, ['有一个预约弹幕'])).toBe(false)
})

test('Mac menu exposes native editing, guarded reloads, and development-only tools', () => {
  const actions = { settings() {}, reload() {}, devTools() {} }
  const items = (dev: boolean) => appMenuTemplate(actions, dev).flatMap(group => group.submenu as MenuItemConstructorOptions[])
  const release = items(false)
  for (const role of ['about', 'quit', 'cut', 'copy', 'paste', 'undo', 'redo', 'selectAll', 'close', 'togglefullscreen']) {
    expect(release.some(item => item.role === role)).toBe(true)
  }
  expect(release.filter(item => item.accelerator === 'Command+R')).toHaveLength(1)
  expect(release.find(item => item.id === 'reload')?.role).toBeUndefined()
  expect(release.some(item => item.label === '开发者工具')).toBe(false)
  expect(items(true).some(item => item.label === '开发者工具')).toBe(true)
})

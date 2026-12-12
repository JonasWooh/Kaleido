import { Menu, type MenuItemConstructorOptions } from 'electron'

export interface MenuActions {
  /** Opens 设置 → 关于, where the version, the data folder and the update check are. */
  about(): void
}

/** The Mac menu bar as a template; a function of its own so that it can be checked without Electron's menu. */
export function macMenuTemplate(actions: MenuActions): MenuItemConstructorOptions[] {
  return [
    { label: 'Kaleido', submenu: [
      // The system's own About panel would show Electron's copyright and nothing of ours; the app has a page for it.
      { label: '关于 Kaleido', click: () => actions.about() },
      // Where a Mac user looks for it. The check itself stays on the page: it says what it asks GitHub and is never automatic.
      { label: '检查更新…', click: () => actions.about() },
      { type: 'separator' },
      { role: 'hide', label: '隐藏 Kaleido' },
      { role: 'hideOthers', label: '隐藏其他应用' },
      { role: 'unhide', label: '全部显示' },
      { type: 'separator' },
      { role: 'quit', label: '退出 Kaleido' },
    ] },
    { label: '编辑', submenu: [
      { role: 'undo', label: '撤销' },
      { role: 'redo', label: '重做' },
      { type: 'separator' },
      { role: 'cut', label: '剪切' },
      { role: 'copy', label: '复制' },
      { role: 'paste', label: '粘贴' },
      { role: 'selectAll', label: '全选' },
    ] },
  ]
}

export function installApplicationMenu(actions: MenuActions): void {
  if (process.platform !== 'darwin') {
    // Electron's default English menu would appear on Alt, and its Ctrl+W would close the window without any question.
    Menu.setApplicationMenu(null)
    return
  }
  Menu.setApplicationMenu(Menu.buildFromTemplate(macMenuTemplate(actions)))
}

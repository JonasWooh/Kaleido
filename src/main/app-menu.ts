import { Menu, type MenuItemConstructorOptions } from 'electron'

export function installApplicationMenu(): void {
  if (process.platform !== 'darwin') {
    Menu.setApplicationMenu(null)
    return
  }

  const template: MenuItemConstructorOptions[] = [
    { label: 'LapChat Nexus', submenu: [
      { role: 'hide', label: '隐藏 LapChat Nexus' },
      { role: 'hideOthers', label: '隐藏其他应用' },
      { role: 'unhide', label: '全部显示' },
      { type: 'separator' },
      { role: 'quit', label: '退出 LapChat Nexus' },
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
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

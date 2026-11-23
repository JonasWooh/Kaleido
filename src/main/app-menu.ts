import type { MenuItemConstructorOptions } from 'electron'

interface MenuActions {
  settings(): void
  reload(ignoreCache: boolean): void
  devTools(): void
}

export function appMenuTemplate(actions: MenuActions, development: boolean): MenuItemConstructorOptions[] {
  return [
    { label: 'LapChat Nexus', submenu: [
      { role: 'about', label: '关于 LapChat Nexus' },
      { type: 'separator' },
      { id: 'settings', label: '设置…', accelerator: 'Command+,', click: actions.settings },
      { type: 'separator' },
      { role: 'hide', label: '隐藏 LapChat Nexus' }, { role: 'hideOthers', label: '隐藏其他' },
      { role: 'unhide', label: '全部显示' },
      { type: 'separator' }, { role: 'quit', label: '退出 LapChat Nexus' },
    ] },
    { label: '编辑', submenu: [
      { role: 'undo', label: '撤销' }, { role: 'redo', label: '重做' }, { type: 'separator' },
      { role: 'cut', label: '剪切' }, { role: 'copy', label: '复制' }, { role: 'paste', label: '粘贴' },
      { role: 'selectAll', label: '全选' },
    ] },
    { label: '显示', submenu: [
      { id: 'reload', label: '重新载入', accelerator: 'Command+R', click: () => actions.reload(false) },
      { id: 'force-reload', label: '强制重新载入', accelerator: 'Command+Shift+R', click: () => actions.reload(true) },
      { role: 'togglefullscreen', label: '切换全屏', accelerator: 'Control+Command+F' },
      ...(development ? [{ label: '开发者工具', accelerator: 'Alt+Command+I', click: actions.devTools }] : []),
    ] },
    { label: '窗口', role: 'windowMenu', submenu: [
      { role: 'minimize', label: '最小化' }, { role: 'zoom', label: '缩放' },
      { type: 'separator' }, { role: 'close', label: '关闭窗口' },
    ] },
  ]
}

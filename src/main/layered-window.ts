import { BaseWindow, BrowserWindow, Menu, WebContentsView, type WebContents, type BaseWindowConstructorOptions, type WebPreferences } from 'electron'

/** A native container with the video below a transparent, independently interactive UI. */
export type UiWindow = BaseWindow & Pick<BrowserWindow, 'webContents' | 'loadURL' | 'loadFile'>

export function createLayeredWindow(options: BaseWindowConstructorOptions & { webPreferences: WebPreferences }, trace?: (stage: string) => void): UiWindow {
  const { webPreferences, ...native } = options
  const win = new BaseWindow(native) as UiWindow
  trace?.('窗口创建')
  const ui = new WebContentsView({ webPreferences })
  trace?.('界面视图创建')
  ui.setBackgroundColor('#00000000')
  win.contentView.addChildView(ui)
  ui.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && (input.control || input.meta) && input.code === 'KeyR') {
      event.preventDefault()
      if (input.shift) ui.webContents.reloadIgnoringCache()
      else ui.webContents.reload()
    }
  })
  Object.defineProperties(win, {
    webContents: { value: ui.webContents },
    loadURL: { value: ui.webContents.loadURL.bind(ui.webContents) },
    loadFile: { value: ui.webContents.loadFile.bind(ui.webContents) },
  })
  const contents = ui.webContents
  contents.on('context-menu', (_event, params) => {
    if (!params.isEditable) return
    const flags = params.editFlags
    Menu.buildFromTemplate([
      { id: 'undo', label: '撤销', enabled: flags.canUndo, click: () => contents.undo() },
      { id: 'redo', label: '重做', enabled: flags.canRedo, click: () => contents.redo() },
      { type: 'separator' },
      { id: 'cut', label: '剪切', enabled: flags.canCut, click: () => contents.cut() },
      { id: 'copy', label: '复制', enabled: flags.canCopy, click: () => contents.copy() },
      { id: 'paste', label: '粘贴', enabled: flags.canPaste, click: () => contents.paste() },
      { type: 'separator' },
      { id: 'selectAll', label: '全选', enabled: flags.canSelectAll, click: () => contents.selectAll() },
    ]).popup({ window: win, frame: params.frame ?? undefined, sourceType: params.menuSourceType })
  })
  const resize = () => {
    if (win.isDestroyed() || win.isMinimized() || contents.isDestroyed()) return
    const [width, height] = win.getContentSize()
    // Windows can report an empty client area while minimizing. Keep the last usable UI surface.
    if (width <= 0 || height <= 0) return
    ui.setBounds({ x: 0, y: 0, width, height })
  }
  let restoreFrame: ReturnType<typeof setImmediate> | undefined
  const restoreUi = () => {
    clearImmediate(restoreFrame)
    // Native restore/show is emitted before Windows finishes updating the client area.
    restoreFrame = setImmediate(() => {
      restoreFrame = undefined
      if (win.isDestroyed() || win.isMinimized() || contents.isDestroyed()) return
      resize()
      ui.setVisible(true)
      if (win.contentView.children.at(-1) !== ui) win.contentView.addChildView(ui)
      contents.invalidate()
      if (win.isFocused()) contents.focus()
    })
  }
  resize()
  win.on('resize', resize)
  win.on('restore', restoreUi)
  win.on('show', restoreUi)
  win.once('closed', () => { clearImmediate(restoreFrame); if (!contents.isDestroyed()) contents.close() })
  return win
}

/** Accept only registered UI renderers, never a video or arbitrary child renderer. */
export function uiWindow(contents: WebContents): UiWindow | null {
  return uiWindows().find(win => win.webContents === contents) ?? null
}
export function uiWindows(): UiWindow[] { return BaseWindow.getAllWindows().filter(win => 'webContents' in win) as UiWindow[] }

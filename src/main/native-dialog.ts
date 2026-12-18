import { dialog, type BaseWindow, type OpenDialogOptions, type SaveDialogOptions } from 'electron'

// Native dialogs can disable the main window without changing the renderer's visibility or hit tests.
let open = 0
export function nativeDialogOpen(): boolean { return open > 0 }

export async function withNativeDialog<T>(show: () => Promise<T>): Promise<T> {
  open++
  try { return await show() }
  finally { open-- }
}

export function pickFile(parent: BaseWindow | null, options: OpenDialogOptions) {
  return withNativeDialog(() => parent && !parent.isDestroyed() ? dialog.showOpenDialog(parent, options) : dialog.showOpenDialog(options))
}

export function pickSavePath(parent: BaseWindow | null, options: SaveDialogOptions) {
  return withNativeDialog(() => parent && !parent.isDestroyed() ? dialog.showSaveDialog(parent, options) : dialog.showSaveDialog(options))
}

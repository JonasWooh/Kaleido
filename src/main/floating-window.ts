import type { BaseWindow, BaseWindowConstructorOptions } from 'electron'

export const floatingWindowOptions: BaseWindowConstructorOptions = process.platform === 'darwin'
  ? { acceptFirstMouse: true }
  : {}

export const pictureWindowOptions: BaseWindowConstructorOptions = process.platform === 'darwin'
  ? { ...floatingWindowOptions, type: 'panel' }
  : floatingWindowOptions

export function configureFloatingWindow(window: BaseWindow): void {
  window.setAlwaysOnTop(true, 'screen-saver')
  if (process.platform === 'darwin') {
    // Preserve the app's Dock presence while the auxiliary window joins fullscreen Spaces.
    window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
  }
}

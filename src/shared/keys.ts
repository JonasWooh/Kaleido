const labels = {
  join: ['Ctrl+L', '⌘L'],
  settings: ['Ctrl+,', '⌘,'],
  nextRoom: ['Ctrl+Tab', '⌃Tab'],
  previousRoom: ['Ctrl+Shift+Tab', '⌃⇧Tab'],
  layout: ['Ctrl+Shift+', '⌃⇧'],
  composer: ['Alt+1…9', '⌥1…9'],
  reconnect: ['Alt+R', '⌥R'],
  focus: ['Alt+F', '⌥F'],
  lock: ['Ctrl+Alt+L', '⌃⌥L'],
  reload: ['Ctrl+R', '⌘R'],
  forceReload: ['Ctrl+Shift+R', '⇧⌘R'],
} as const

export type ShortcutId = keyof typeof labels
export const isMac = (platform: string): boolean => platform === 'darwin'
export const shortcutLabel = (id: ShortcutId, platform: string): string => labels[id][isMac(platform) ? 1 : 0]
export function hasMod(event: { ctrlKey: boolean; metaKey: boolean }, platform: string): boolean {
  return isMac(platform) ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
}

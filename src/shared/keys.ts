const labels = {
  join: ['Ctrl+L', '⌘L'],
  settings: ['Ctrl+,', '⌘,'],
  reload: ['Ctrl+R', '⌘R'],
  forceReload: ['Ctrl+Shift+R', '⇧⌘R'],
  nextRoom: ['Ctrl+Tab', '⌃Tab'],
  layout: ['Ctrl+Shift+', '⌃⇧'],
  composer: ['Alt+1…9', '⌥⌘1…9'],
  reconnect: ['Alt+R', '⌥⌘R'],
  focus: ['Alt+F', '⌥⌘F'],
  wall: ['Alt+W', '⌥⌘W'],
  dynamics: ['Alt+D', '⇧⌘D'],
  lock: ['Ctrl+Alt+L', '⌥⌘L'],
  publish: ['Ctrl+Enter', '⌘Enter'],
} as const

export type ShortcutId = keyof typeof labels
export const shortcutLabel = (id: ShortcutId, platform: string): string => labels[id][platform === 'darwin' ? 1 : 0]

type Modifiers = { ctrlKey: boolean; altKey: boolean; metaKey: boolean; shiftKey: boolean }
export function primaryShortcut(event: Modifiers, platform: string): boolean {
  return !event.altKey && (platform === 'darwin' ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)
}

export function roomShortcut(event: Modifiers, platform: string): boolean {
  return event.altKey && !event.ctrlKey && !event.shiftKey && event.metaKey === (platform === 'darwin')
}

export function dynamicsShortcut(event: Modifiers, platform: string): boolean {
  return platform === 'darwin' ? primaryShortcut(event, platform) && event.shiftKey : roomShortcut(event, platform)
}

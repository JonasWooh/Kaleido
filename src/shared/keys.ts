const labels = {
  find: ['Ctrl+F', '⌘F'],
  reopen: ['Ctrl+Shift+T', '⇧⌘T'],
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

/** The Windows names, longest first, so that `Ctrl+Shift+R` is not read as `Ctrl+Shift+` followed by an R. */
const WINDOWS_NAMES = new RegExp(Object.values(labels).map(([windows]) => windows).sort((a, b) => b.length - a.length)
  .map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g')
const MAC_NAME = new Map<string, string>(Object.values(labels).map(([windows, mac]) => [windows, mac]))

/**
 * A text written with the Windows key names, as this platform shows it. For texts kept word for word as `main` has them
 * (the guide): they stay one string that the wording checks can read, and the names are swapped where the text is shown.
 * Anything else names its keys with `shortcutLabel`.
 */
export const platformKeys = (text: string, platform: string): string =>
  platform === 'darwin' ? text.replace(WINDOWS_NAMES, name => MAC_NAME.get(name) ?? name) : text

type Modifiers ={ ctrlKey: boolean; altKey: boolean; metaKey: boolean; shiftKey: boolean }
export function primaryShortcut(event: Modifiers, platform: string): boolean {
  return !event.altKey && (platform === 'darwin' ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)
}

export function roomShortcut(event: Modifiers, platform: string): boolean {
  return event.altKey && !event.ctrlKey && !event.shiftKey && event.metaKey === (platform === 'darwin')
}

export function dynamicsShortcut(event: Modifiers, platform: string): boolean {
  return platform === 'darwin' ? primaryShortcut(event, platform) && event.shiftKey : roomShortcut(event, platform)
}

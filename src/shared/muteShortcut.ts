// Only combinations a viewer can pick in Settings can reach the system shortcut registry.
export const muteKeys = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', ...Array.from({ length: 12 }, (_, i) => 'F' + (i + 1))]
export const muteModifiers = (mac: boolean): [string, string][] => mac ? [
  ['Alt+Command', '⌥⌘'], ['Shift+Command', '⇧⌘'], ['Control+Alt', '⌃⌥'], ['Control+Shift', '⌃⇧'],
  ['Control+Command', '⌃⌘'], ['Control+Alt+Shift', '⌃⌥⇧'], ['Alt+Shift+Command', '⌥⇧⌘'],
] : [
  ['Control+Alt', 'Ctrl+Alt'], ['Control+Shift', 'Ctrl+Shift'], ['Alt+Shift', 'Alt+Shift'], ['Control+Alt+Shift', 'Ctrl+Alt+Shift'],
]

export function validMuteShortcut(value: unknown, mac: boolean): value is string | null {
  if (value === null) return true
  if (typeof value !== 'string' || value.length > 26) return false
  const at = value.lastIndexOf('+'), chord = value.slice(0, at), key = value.slice(at + 1)
  if (at < 0 || !muteModifiers(mac).some(([name]) => name === chord) || !muteKeys.includes(key)) return false
  // Keep the layout slots, room commands, overlay lock, reload and reopen gestures available.
  if (chord === 'Control+Shift' && /^[1-9]$/.test(key)) return false
  if (mac) return !(chord === 'Alt+Command' && /^[1-9FRWL]$/.test(key) || chord === 'Shift+Command' && /^[DRT]$/.test(key))
  return !(chord === 'Control+Alt' && key === 'L' || chord === 'Control+Shift' && /^[RT]$/.test(key))
}

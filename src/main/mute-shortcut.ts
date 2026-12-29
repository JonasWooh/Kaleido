import { validMuteShortcut } from '../shared/muteShortcut'

interface Shortcuts {
  register(key: string, callback: () => void): boolean
  unregister(key: string): void
}

/** Reserve a new key before saving. Until the write succeeds only the original binding can change the sound. */
export class MuteShortcut {
  private active: string | null = null
  private pending?: string | null
  private disposed = false

  constructor(private shortcuts: Shortcuts, private toggle: () => void, private mac = process.platform === 'darwin') {}

  private reserve(key: string): boolean {
    try {
      return this.shortcuts.register(key, () => { if (this.active === key && !this.disposed) this.toggle() })
    } catch { return false }
  }

  start(key?: string | null): void {
    if (key && !this.disposed && !this.active && validMuteShortcut(key, this.mac) && this.reserve(key)) this.active = key
  }

  unavailable(key?: string | null): boolean { return !!key && key !== this.active }

  async change<T>(key: string | null, save: () => Promise<T>): Promise<T> {
    if (this.disposed || this.pending !== undefined) throw new Error('静音快捷键正在更改')
    if (!validMuteShortcut(key, this.mac)) throw new Error('请选择其他静音快捷键')
    const previous = this.active
    if (key !== previous && key && !this.reserve(key)) throw new Error('静音快捷键不可用，请换一组按键')
    this.pending = key
    try {
      const result = await save()
      if (!this.disposed && previous !== key) {
        this.active = key
        if (previous) this.shortcuts.unregister(previous)
      }
      return result
    } finally {
      if (!this.disposed && key && this.active !== key) this.shortcuts.unregister(key)
      this.pending = undefined
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    if (this.pending && this.pending !== this.active) this.shortcuts.unregister(this.pending)
    if (this.active) this.shortcuts.unregister(this.active)
    this.active = null
  }
}

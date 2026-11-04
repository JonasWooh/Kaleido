import { useEffect, useRef } from 'react'

/** Shown in Settings. Ctrl+R / Ctrl+Shift+R are left alone: Electron's default menu reloads the window with them. */
export const SHORTCUTS: [keys: string, action: string][] = [
  ['Ctrl+L', '定位到房间号输入框；聚焦模式下打开左侧直播导航'],
  ['Alt+1 … 9', '定位到第 1–9 个直播间的弹幕输入框'],
  ['Alt+R', '重新连接当前直播间'],
  ['Ctrl+Shift+1 … 9', '切换到第 1–9 个布局方案'],
  ['Alt+F', '聚焦当前直播间（画面在左、弹幕在右），再按一次或 Esc 退出'],
  ['Ctrl+Alt+L', '锁定／解锁置顶弹幕窗（全局，置顶弹幕窗打开时有效）'],
  ['Esc', '关闭面板、对话框或表情框'],
]

/** Window-level shortcuts. `closeTop` returns whether it closed something. */
export function useShortcuts(actions: {
  focusJoin: () => void
  closeTop: () => boolean
  switchLayout: (index: number) => void
  /** The room of the column holding keyboard focus, otherwise the first one. */
  toggleFocus: (roomId: number) => void
}): void {
  const latest = useRef(actions)
  latest.current = actions
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.isComposing) return
      // Native popovers handle Escape first; it must not also exit focus mode behind them.
      if (event.key === 'Escape' && document.querySelector(':popover-open')) return
      const plainCtrl = event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey
      const plainAlt = event.altKey && !event.ctrlKey && !event.shiftKey && !event.metaKey
      if (plainCtrl && event.code === 'KeyL') {
        event.preventDefault()
        latest.current.focusJoin()
        return
      }
      const layoutDigit = event.ctrlKey && event.shiftKey && !event.altKey && !event.metaKey ? /^Digit([1-9])$/.exec(event.code) : null
      if (layoutDigit) {
        event.preventDefault()
        latest.current.switchLayout(Number(layoutDigit[1]) - 1)
        return
      }
      const digit = plainAlt ? /^Digit([1-9])$/.exec(event.code) : null
      if (digit) {
        const field = document.querySelectorAll<HTMLTextAreaElement>('.room-slot:not(.is-leaving) .danmaku-input textarea')[Number(digit[1]) - 1]
        if (field && !field.disabled) { event.preventDefault(); field.focus() }
        return
      }
      if (plainAlt && event.code === 'KeyF') {
        const slot = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('.room-slot') ?? document.querySelector<HTMLElement>('.room-slot.is-focused, .room-slot')
        const roomId = Number(slot?.dataset.roomId)
        if (Number.isSafeInteger(roomId) && roomId > 0) { event.preventDefault(); latest.current.toggleFocus(roomId) }
        return
      }
      if (plainAlt && event.code === 'KeyR') {
        // The column that has focus, otherwise the first one.
        const slot = (document.activeElement as HTMLElement | null)?.closest('.room-slot') ?? document.querySelector('.room-slot')
        const refresh = slot?.querySelector<HTMLButtonElement>('[aria-label="刷新直播间连接"]')
        if (refresh && !refresh.disabled) { event.preventDefault(); refresh.click() }
        return
      }
      // Panels close themselves when focus is inside them; this covers Esc pressed elsewhere.
      if (event.key === 'Escape' && !event.ctrlKey && !event.altKey && latest.current.closeTop()) event.preventDefault()
    }
    const offPlayer = window.api.player.onShortcut(key => {
      const slot = key.roomId ? document.querySelector<HTMLElement>(`.room-slot[data-room-id="${key.roomId}"]`) : null
      slot?.querySelector<HTMLTextAreaElement>('.danmaku-input textarea')?.focus({ preventScroll: true })
      onKey(new KeyboardEvent('keydown', key))
    })
    window.addEventListener('keydown', onKey)
    return () => { offPlayer(); window.removeEventListener('keydown', onKey) }
  }, [])
}

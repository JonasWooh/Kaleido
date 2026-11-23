import { hasMod, isMac } from '../../shared/keys'
import { keyLabel } from './keyLabel'
import { useEffect, useRef } from 'react'
import { focusRoomComposer } from './composerFocus'

/** Shown in Settings. Ctrl+R / Ctrl+Shift+R reload the window in the main process, which asks first when work would be lost. */
export const shortcuts = (): [keys: string, action: string][] => [
  [keyLabel('join'), '定位到房间号输入框；聚焦模式下打开左侧直播导航'],
  [keyLabel('nextRoom'), `转到下一个直播间（${keyLabel('previousRoom')} 转到上一个）；聚焦模式下切换聚焦的房间`],
  [keyLabel('composer'), '定位到第 1–9 个直播间的弹幕输入框，收起时自动展开；聚焦模式下同时切换到那个房间'],
  ['↑ / ↓', '在弹幕输入框里调出刚发过的内容'],
  [keyLabel('settings'), '打开设置'],
  [keyLabel('reconnect'), '重新连接当前直播间'],
  [`${keyLabel('layout')}1…9`, '切换到第 1–9 个布局方案'],
  [keyLabel('focus'), '聚焦当前直播间（画面在左、弹幕在右），再按一次或 Esc 退出'],
  [keyLabel('lock'), '锁定／解锁置顶弹幕窗（全局，置顶弹幕窗打开时有效）'],
  [`${keyLabel('reload')} / ${keyLabel('forceReload')}`, '重新载入／强制重新载入窗口'],
  ['Esc', '关闭最上层的面板、对话框或表情框'],
]

/** Window-level shortcuts. `closeTop` returns whether it closed something. */
export function useShortcuts(actions: {
  focusJoin: () => void
  closeTop: () => boolean
  switchLayout: (index: number) => void
  /** The room of the column holding keyboard focus, otherwise the first one. */
  toggleFocus: (roomId: number) => void
  cycleRoom: (step: 1 | -1) => void
  openSettings: () => void
  /** Focuses the input of the room at `index` (expanding its composer); false when there is no such room. */
  focusComposer: (index: number) => boolean
}): void {
  const latest = useRef(actions)
  latest.current = actions
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.isComposing) return
      // A settings write/import owns its dialog until persistence and recovery have finished.
      if (document.querySelector('.settings-layout[aria-busy="true"]')) return
      // Shortcuts forwarded from the video view arrive here without passing the guide's own key handling.
      if (document.querySelector('.tour')) return
      // Native popovers handle Escape first; it must not also exit focus mode behind them.
      if (event.key === 'Escape' && document.querySelector(':popover-open:not(.app-tooltip)')) return
      // A modal dialog owns Escape too. Handling it here would close something behind the dialog (or leave focus
      // mode) and, by preventing the default, keep the dialog itself open.
      if (event.key === 'Escape' && document.querySelector('dialog:modal')) return
      const mac = isMac(window.api.platform)
      const plainMod = hasMod(event, window.api.platform) && !event.altKey && !event.shiftKey
      const plainAlt = event.altKey && !event.ctrlKey && !event.shiftKey && !event.metaKey
      if (plainMod && event.code === 'KeyL') {
        event.preventDefault()
        latest.current.focusJoin()
        return
      }
      if (event.ctrlKey && !event.altKey && !event.metaKey && event.code === 'Tab') {
        event.preventDefault()
        latest.current.cycleRoom(event.shiftKey ? -1 : 1)
        return
      }
      if (!mac && plainMod && event.code === 'Comma') {
        event.preventDefault()
        latest.current.openSettings()
        return
      }
      const layoutDigit = event.ctrlKey && event.shiftKey && !event.altKey && !event.metaKey ? /^Digit([1-9])$/.exec(event.code) : null
      if (layoutDigit) {
        event.preventDefault()
        latest.current.switchLayout(Number(layoutDigit[1]) - 1)
        return
      }
      const digit = plainAlt ? /^Digit([1-9])$/.exec(event.code) : null
      if (mac && (digit || (plainAlt && (event.code === 'KeyF' || event.code === 'KeyR')))) event.preventDefault()
      if (digit) {
        if (latest.current.focusComposer(Number(digit[1]) - 1)) event.preventDefault()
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
      focusRoomComposer(slot)
      onKey(new KeyboardEvent('keydown', key))
    })
    window.addEventListener('keydown', onKey)
    return () => { offPlayer(); window.removeEventListener('keydown', onKey) }
  }, [])
}

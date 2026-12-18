import { dynamicsShortcut, primaryShortcut, roomShortcut } from '@shared/keys'
import { keyLabel } from './keyLabel'
import { useEffect, useRef } from 'react'
import { focusRoomComposer } from './composerFocus'

/** Shown in Settings. Ctrl+R / Ctrl+Shift+R reload the window in the main process, which asks first when work would be lost. */
export const shortcutList = (): [keys: string, action: string][] => [
  [keyLabel('join'), '定位到房间号输入框；聚焦时打开直播导航'],
  [keyLabel('nextRoom'), '切换到下一个直播间，加 Shift 切换到上一个'],
  [keyLabel('composer'), '定位到第 1–9 个直播间的输入框'],
  ['↑ / ↓', '在输入框里调出发过的内容'],
  [keyLabel('settings'), '打开设置'],
  [keyLabel('reconnect'), '重新连接当前直播间'],
  [`${keyLabel('layout')}1…9`, '切换到第 1–9 个布局方案'],
  [keyLabel('focus'), '聚焦当前直播间，再按一次退出'],
  [keyLabel('wall'), '进入或退出监控室'],
  [keyLabel('dynamics'), '打开或关闭收藏动态'],
  ['监控室：1…9 / 方向键 / Enter / F', '切换声音、移动选择、进入聚焦、全屏'],
  ['监控室：Shift+方向键', '和相邻格子换位（一大多小里换到大画面）'],
  [`监控室：T / ${keyLabel('composer')}`, '在选中的格子、第 1–9 个格子里发弹幕'],
  ['回看进度条：← / → / Home / End', '后退或前进 5 秒、到开头、回到最新'],
  [keyLabel('lock'), '锁定或解锁置顶弹幕窗（全局）'],
  [keyLabel('reload'), '重新加载界面'],
  [keyLabel('forceReload'), '忽略缓存重新加载界面'],
  ['Esc', '关闭最上层的面板或对话框'],
]

/** Window-level shortcuts. `closeTop` returns whether it closed something. */
export function useShortcuts(actions: {
  focusJoin: () => void
  toggleWall: () => void
  refreshWall: (roomId: number) => void
  /** Opens the 动态 tab, or closes the drawer when that tab is showing. */
  toggleDynamics: () => void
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
      // The dialog owns the keyboard. Reopening settings here would replace its unsaved draft.
      if (document.querySelector('dialog:modal')) return
      // Shortcuts forwarded from the video view arrive here without passing the guide's own key handling.
      if (document.querySelector('.tour')) return
      // Native popovers handle Escape first; it must not also exit focus mode behind them. A wall tile's input card
      // and its emoticon panel are popovers only to escape the tile's clipping: they close through the dismiss stack.
      if (event.key === 'Escape' && document.querySelector(':popover-open:not(.app-tooltip, .wall-send, .emoticon-float)')) return
      const plainPrimary = primaryShortcut(event, window.api.platform) && !event.shiftKey
      const roomKey = roomShortcut(event, window.api.platform)
      if (roomKey && event.code === 'KeyW') {
        // A panel that is closing (its container already hidden and inert, still on screen for its exit) blocks nothing:
        // counting it kept Alt+W from working for a while after the room list drawer was closed.
        const modalOpen = [...document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]')].some(element => {
          const bounds = element.getBoundingClientRect()
          return bounds.width > 0 && bounds.height > 0 && getComputedStyle(element).visibility !== 'hidden' && !element.closest('[hidden], [inert]')
        })
        if (modalOpen) return
        event.preventDefault()
        latest.current.toggleWall()
        return
      }
      // The drawer is itself a modal panel, so only a real dialog (settings, confirmations) blocks this one.
      if (event.code === 'KeyD' && dynamicsShortcut(event, window.api.platform)) {
        event.preventDefault()
        latest.current.toggleDynamics()
        return
      }
      if (plainPrimary && event.code === 'KeyL') {
        event.preventDefault()
        latest.current.focusJoin()
        return
      }
      if (event.ctrlKey && !event.altKey && !event.metaKey && event.code === 'Tab') {
        event.preventDefault()
        latest.current.cycleRoom(event.shiftKey ? -1 : 1)
        return
      }
      if (plainPrimary && event.code === 'Comma') {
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
      const digit = roomKey ? /^Digit([1-9])$/.exec(event.code) : null
      if (digit) {
        if (latest.current.focusComposer(Number(digit[1]) - 1)) event.preventDefault()
        return
      }
      if (roomKey && event.code === 'KeyF') {
        const slot = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('.room-slot') ?? document.querySelector<HTMLElement>('.room-slot.is-focused, .room-slot')
        const roomId = Number(slot?.dataset.roomId)
        if (Number.isSafeInteger(roomId) && roomId > 0) { event.preventDefault(); latest.current.toggleFocus(roomId) }
        return
      }
      if (roomKey && event.code === 'KeyR') {
        const wall = document.querySelector('.app.is-wall')
        if (wall) {
          const id = Number(wall.querySelector<HTMLElement>('.wall-tile.is-selected')?.dataset.roomId)
          if (Number.isSafeInteger(id) && id > 0) {
            event.preventDefault()
            if (!event.repeat) latest.current.refreshWall(id)
          }
          return
        }
        const slot = document.querySelector('.room-slot.is-focused') ?? document.activeElement?.closest('.room-slot') ?? document.querySelector('.room-slot')
        const refresh = slot?.querySelector<HTMLButtonElement>('[aria-label="刷新直播间连接"]')
        if (refresh && !refresh.disabled) { event.preventDefault(); refresh.click() }
        return
      }
      // Panels close themselves when focus is inside them; this covers Esc pressed elsewhere.
      if (event.key === 'Escape' && !event.ctrlKey && !event.altKey && latest.current.closeTop()) event.preventDefault()
    }
    const offPlayer = window.api.player.onShortcut(key => {
      if (document.querySelector('dialog:modal')) return
      const slot = key.roomId ? document.querySelector<HTMLElement>(`.room-slot[data-room-id="${key.roomId}"]`) : null
      // The wall and the dynamics drawer belong to the window, not to the room whose picture had the keyboard.
      if (key.code !== 'KeyW' && key.code !== 'KeyD') focusRoomComposer(slot)
      onKey(new KeyboardEvent('keydown', key))
    })
    window.addEventListener('keydown', onKey)
    return () => { offPlayer(); window.removeEventListener('keydown', onKey) }
  }, [])
}

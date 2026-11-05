import { AppWindow, Lock, MonitorPlay, X } from '@icons'
import type { ReactNode } from 'react'
import { PopMenu } from './PopMenu'
import { errorMessage, toast } from './toasts'
import { useOverlayState } from './useOverlayState'

/**
 * Closed: opens the window. Locked: unlocks it, the one way back that needs no global shortcut. Otherwise a small menu,
 * so that opening the window and closing it are never the same click.
 */
export function OverlayControl({ roomId, className, children }: { roomId: number; className: string; children?: ReactNode }) {
  const overlay = useOverlayState()
  const here = !!overlay?.open && overlay.roomId === roomId
  const fail = (err: unknown): void => toast(`置顶弹幕窗：${errorMessage(err)}`)
  const label = !here ? '打开置顶弹幕窗' : overlay?.locked ? '解锁置顶弹幕窗' : '置顶弹幕窗选项'
  return <PopMenu className={`overlay-toggle ${className}`} label={label} pressed={here}
    title={!here ? '在置顶弹幕窗中显示这个直播间（玩游戏或看别的时候用）' : overlay?.locked ? '解锁置顶弹幕窗（可以移动和调整）' : '置顶弹幕窗选项'}
    expandedLabel="置顶弹幕窗"
    onTriggerClick={() => {
      if (!here) { window.api.overlay.open(roomId).catch(fail); return true }
      if (overlay?.locked) { window.api.overlay.setLocked(false).catch(fail); return true }
      return false
    }}
    items={[
      { label: '锁定（鼠标穿透）', ariaLabel: '锁定置顶弹幕窗', icon: <Lock size={14}/>, onSelect: () => { window.api.overlay.setLocked(true).catch(fail) } },
      { label: '显示直播画面', ariaLabel: '在置顶弹幕窗显示画面', icon: <MonitorPlay size={14}/>, checked: overlay?.preferences.showVideo ?? false, onSelect: () => { window.api.overlay.update({ showVideo: !overlay?.preferences.showVideo }).catch(fail) } },
      { label: '关闭置顶弹幕窗', ariaLabel: '关闭置顶弹幕窗', danger: true, icon: <X size={14}/>, onSelect: () => { window.api.overlay.close().catch(fail) } },
    ]}>
    <AppWindow size={children ? 14 : 16} aria-hidden/>{children}
  </PopMenu>
}

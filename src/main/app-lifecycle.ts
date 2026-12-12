import { app, dialog, type Notification } from 'electron'
import { setReloadGuard, type UiWindow } from './layered-window'
import { describeActiveWork } from './exit-guard'
import type { AutoSendService } from './auto-send'
import type { ScReservationService } from './sc-reservations'
import type { RevenueService } from './bili/revenue'
import type { PlayerViewService } from './player-view'
import type { StreamProxy } from './stream-proxy'
import type { OverlayService } from './overlay'
import type { PopoutService } from './popout'
import type { LotteryService } from './lottery'
import type { LiveMonitor } from './live-monitor'
import type { DynamicsMonitor } from './dynamics-monitor'
import type { DynamicsStore } from './dynamics-store'
import type { RiskPlannerService } from './risk-planner'
import type { RoomManager } from './rooms'
import type { BufferedArchive } from './buffered-archive'
import type { ArchiveClient } from './archive-client'
import type { LedgerService } from './ledger'
import type { RecorderService } from './recorder/service'

const QUIT_SAVE_TIMEOUT_MS = 15_000

interface Services {
  mainWindow: UiWindow
  onClosed: () => void
  /** The page is being replaced (a reload, or a reload after a crash): what only the old page knew about is let go. */
  onPageReplaced: () => void
  manualSendRooms: Map<number, object>
  autoSend: AutoSendService
  reservations: ScReservationService
  revenue: RevenueService
  playerView: PlayerViewService
  streams: StreamProxy
  overlay: OverlayService
  popout: PopoutService
  lottery: LotteryService
  liveMonitor: LiveMonitor
  dynamics: DynamicsMonitor
  dynamicsStore: DynamicsStore
  riskPlanner: RiskPlannerService
  notifications: Set<Notification>
  rooms: RoomManager
  archive: BufferedArchive
  archiveClient: ArchiveClient
  ledger: LedgerService
  recorder: Pick<RecorderService, 'active' | 'stopAll'>
}

/** Close, reload, crash and quit must cancel the same tasks in a predictable order. */
export function installAppLifecycle({ mainWindow, onClosed, onPageReplaced, manualSendRooms, autoSend, reservations, revenue, playerView,
  streams, overlay, popout, lottery, liveMonitor, dynamics, dynamicsStore, riskPlanner, notifications, rooms, archive, archiveClient, ledger, recorder }: Services): { relaunch: () => Promise<boolean> } {
  /**
   * A native dialog on purpose: it must still work when the page is hung, and closing is where a stuck page matters most.
   * `exitConfirmed` keeps the close and quit paths from asking twice.
   */
  let exitConfirmed = false
  let asking: Promise<boolean> | undefined
  const confirmLeaving = (action: string, proceed: string): Promise<boolean> => {
    const lines = describeActiveWork({ reservations: reservations.list(), paying: revenue.isAnyPaying(), recordings: recorder.active() })
    if (!lines.length) return Promise.resolve(true)
    asking ??= dialog.showMessageBox(mainWindow, { type: 'warning', title: 'Kaleido', message: `${action}会中断正在进行的任务`, detail: `${lines.join('\n')}\n\n这些任务不会在之后自动恢复。`,
      buttons: [proceed, '取消'], defaultId: 1, cancelId: 1, noLink: true }).then(({ response }) => response === 0).finally(() => { asking = undefined })
    return asking
  }
  const suspendPageSends = (reason: string): void => {
    revenue.invalidateConfirmations()
    manualSendRooms.clear()
    autoSend.reset()
    reservations.reset(reason)
  }
  const reloadReason = '界面已刷新，预约已取消'
  setReloadGuard(mainWindow, async () => {
    const leave = await confirmLeaving('刷新窗口', '仍然刷新')
    if (leave) suspendPageSends(reloadReason)
    return leave
  })
  mainWindow.on('close', (event) => {
    if (exitConfirmed || !describeActiveWork({ reservations: reservations.list(), paying: revenue.isAnyPaying(), recordings: recorder.active() }).length) return
    event.preventDefault()
    void confirmLeaving('关闭窗口', '仍然关闭').then(leave => {
      if (!leave || mainWindow.isDestroyed()) return
      exitConfirmed = true
      mainWindow.close()
    })
  })
  // Reloads/crashes never leave a sender running without its visible controls.
  // Reservations too: their countdown (the last chance to cancel) must always be on screen.
  mainWindow.webContents.on('did-start-navigation', (details) => {
    if (!details.isMainFrame || details.isSameDocument) return
    suspendPageSends(reloadReason)
    onPageReplaced()
  })
  mainWindow.webContents.on('did-navigate', () => { streams.dispose() })
  let recovering = false
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    suspendPageSends('界面异常退出，预约已取消')
    // A crashed page takes no keys, so Ctrl+R cannot bring it back; the way back is offered from here. With pictures
    // in the page (option B) they stopped with it, and its picture window and leases are already taken back.
    if (details.reason === 'clean-exit' || recovering || closing || mainWindow.isDestroyed()) return
    recovering = true
    void dialog.showMessageBox(mainWindow, { type: 'error', title: 'Kaleido', message: '界面意外退出', detail: '重新加载后，已打开的直播间会重新连接；进行中的独轮车和预约已取消。',
      buttons: ['重新加载界面', '退出应用'], defaultId: 0, cancelId: 0, noLink: true }).then(({ response }) => {
      if (response === 1) { app.quit(); return }
      if (!mainWindow.isDestroyed()) mainWindow.webContents.reload()
    }).catch(error => console.error('[recovery]', error)).finally(() => { recovering = false })
  })
  mainWindow.on('closed', () => {
    onClosed()
    // Closing the window ends 独轮车 right away, without waiting for the app to finish quitting.
    autoSend.reset()
    // The overlay and picture window would otherwise keep the app alive with no main window.
    overlay.dispose()
    popout.dispose()
  })

  let quitting = false
  let closing = false
  app.on('before-quit', (event) => {
    if (quitting) return
    event.preventDefault()
    if (closing) return
    // The native macOS Quit command reaches before-quit before the window's close guard.
    if (process.platform === 'darwin' && !exitConfirmed && !mainWindow.isDestroyed() &&
        describeActiveWork({ reservations: reservations.list(), paying: revenue.isAnyPaying() }).length) {
      if (asking) return
      void confirmLeaving('退出应用', '仍然退出').then(leave => {
        if (leave) { exitConfirmed = true; app.quit() }
      })
      return
    }
    closing = true
    revenue.reset()
    autoSend.dispose()
    riskPlanner.dispose()
    reservations.dispose()
    playerView.dispose()
    streams.dispose()
    overlay.dispose()
    popout.dispose()
    lottery.dispose()
    liveMonitor.dispose()
    dynamics.dispose()
    for (const notification of notifications) notification.close()
    notifications.clear()
    rooms.dispose()
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`本地记录在 ${QUIT_SAVE_TIMEOUT_MS / 1000} 秒内未完成保存`)), QUIT_SAVE_TIMEOUT_MS)
    })
    // The dynamics cache is small and its write never fails the quit; it only waits for the coalescing delay.
    const dynamicsSaved = dynamicsStore.flush()
    // Recordings end on a whole tag or segment: what was received is written out and the files are closed.
    const recordingsClosed = recorder.stopAll().catch(error => { throw new Error(`等待录像或录像文件保存失败：${String(error)}`) })
    void Promise.race([Promise.allSettled([archive.close(), dynamicsSaved, recordingsClosed]).then(results => {
      for (const result of results) if (result.status === 'rejected') throw result.reason
    }), timeout]).catch((error) => {
      console.error('[archive] final save failed', error)
      dialog.showErrorBox('本地记录未能全部保存', `请检查磁盘空间或权限。尚未写入的消息可能丢失。\n${String(error)}`)
    }).finally(async () => {
      clearTimeout(timer)
      // An unresponsive worker must never keep the app alive.
      await archiveClient.terminate().catch(() => {})
      // A payment still in flight stays `submitting` on disk and is shown as 待核实 next time.
      ledger.close()
      quitting = true
      app.quit()
    })
  })

  return {
    /**
     * Restarting ends the same tasks as closing the window, so it asks the same question first. Quitting cancels them
     * before the window gets to ask, which is why the question cannot be left to the window's own close.
     */
    relaunch: async () => {
      if (!exitConfirmed && !await confirmLeaving('重启应用', '仍然重启')) return false
      exitConfirmed = true
      app.relaunch()
      app.quit()
      return true
    },
  }
}

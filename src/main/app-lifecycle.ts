import { app, dialog, powerMonitor, type Notification } from 'electron'
import { installSessionEnd } from './session-end'
import { replacesPage } from './reconnect'
import { setReloadGuard, type UiWindow } from './layered-window'
import { describeActiveWork } from './exit-guard'
import { withNativeDialog } from './native-dialog'
import type { AutoSendService } from './auto-send'
import type { ScReservationService } from './sc-reservations'
import type { RevenueService } from './bili/revenue'
import type { PaymentConsentStore } from './payment-consent'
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
  saveSession?: () => Promise<void>
  onClosed: () => void
  /** The page is being replaced (a reload, or a reload after a crash): what only the old page knew about is let go. */
  onPageReplaced: () => void
  /** The window is full screen because the page asked for it (its 窗口全屏 buttons), and has not left it since. */
  fullscreenByPage: () => boolean
  manualSendRooms: Map<number, object>
  autoSend: AutoSendService
  reservations: ScReservationService
  revenue: RevenueService
  paymentConsent: PaymentConsentStore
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
export function installAppLifecycle({ mainWindow, saveSession, onClosed, onPageReplaced, fullscreenByPage, manualSendRooms, autoSend, reservations, revenue, paymentConsent, playerView,
  streams, overlay, popout, lottery, liveMonitor, dynamics, dynamicsStore, riskPlanner, notifications, rooms, archive, archiveClient, ledger, recorder }: Services): { relaunch: () => Promise<boolean>; reopenAfterQuit: () => boolean } {
  /**
   * A native dialog on purpose: it must still work when the page is hung, and closing is where a stuck page matters most.
   * `exitConfirmed` keeps the close and quit paths from asking twice.
   */
  let exitConfirmed = false
  let asking = false
  const activeWork = () => describeActiveWork({ reservations: reservations.list(), paying: revenue.hasSubmitted(),
    checking: revenue.isAnyPaying(), recordings: recorder.active() })
  const resume = () => { revenue.resume(); reservations.resume() }
  /**
   * The question is owned by the window: from a minimized window (closed from the taskbar) it would stay out of sight,
   * with reservations and payments paused until someone found it. Restoring and showing activate the window themselves;
   * a window already on screen is left alone (the modal question comes to the front with it).
   */
  const bringForward = (): void => {
    if (mainWindow.isDestroyed()) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    if (!mainWindow.isVisible()) mainWindow.show()
  }
  const confirmLeaving = async (action: string, proceed: string): Promise<boolean> => {
    if (asking || closing) return false
    const lines = activeWork()
    if (!lines.length) return true
    asking = true
    reservations.pause()
    revenue.pause()
    let leave = false
    try {
      bringForward()
      const result = await withNativeDialog(() => dialog.showMessageBox(mainWindow, { type: 'warning', title: 'Kaleido', message: `${action}会中断正在进行的任务`, detail: `${lines.join('\n')}\n\n中断的任务不会自动恢复。`,
        buttons: [proceed, '取消'], defaultId: 1, cancelId: 1, noLink: true }))
      leave = result.response === 0
      return leave
    } finally {
      asking = false
      if (!leave) resume()
    }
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
    if (exitConfirmed || (!asking && !activeWork().length)) return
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
    if (!details.isMainFrame || details.isSameDocument || !replacesPage(mainWindow.webContents, details.url)) return
    suspendPageSends(reloadReason)
    if (!asking && !closing) resume()
    // Window full screen is entered and left from the focus stage and the wall, and the page that asked for it is the
    // one that leaves it. The new page opens on the room strip, which has no way out of it. A full screen the page did
    // not ask for stays: on a Mac the window's green button (or the system's full screen key) enters it and leaves it
    // from any page, and a reload that threw the window back out of it took away what the user had set up.
    if (!mainWindow.isDestroyed() && mainWindow.isFullScreen() && fullscreenByPage()) mainWindow.setFullScreen(false)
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
    void dialog.showMessageBox(mainWindow, { type: 'error', title: 'Kaleido', message: '界面意外退出', detail: '重新加载后会恢复直播间。进行中的独轮车和预约已取消。',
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
  /** Windows is shutting down or signing out: nobody is there to answer a dialog. */
  let sessionEnding = false
  /** `app.relaunch` starts one more copy for each call; the restart button and a start during the final save share one. */
  let relaunchQueued = false
  const queueRelaunch = (): void => {
    if (relaunchQueued) return
    relaunchQueued = true
    app.relaunch()
  }
  const checkSleep = () => playerView.checkSleep()
  powerMonitor.on('resume', checkSleep)
  installSessionEnd({ window: mainWindow, power: powerMonitor, closing: () => closing, flushRooms: () => rooms.flushForArchive(),
    archive, flushFiles: () => dynamicsStore.flush(),
    quit: () => { sessionEnding = true; exitConfirmed = true; app.quit() } })
  app.on('before-quit', (event) => {
    if (quitting) return
    event.preventDefault()
    if (closing) return
    if (!exitConfirmed && !mainWindow.isDestroyed() && (asking || activeWork().length)) {
      void confirmLeaving('退出应用', '仍然退出').then(leave => {
        if (!leave) return
        exitConfirmed = true
        app.quit()
      })
      return
    }
    exitConfirmed = true
    closing = true
    revenue.pause()
    revenue.reset()
    autoSend.dispose()
    riskPlanner.dispose()
    reservations.dispose()
    powerMonitor.off('resume', checkSleep)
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
    const recordingsClosed = recorder.stopAll().catch(error => { throw new Error(`录像保存失败：${String(error)}`) })
    let paymentSaved = false
    const consent = paymentConsent.flush().then(() => { paymentSaved = true })
    void Promise.race([Promise.allSettled([consent, archive.close(), dynamicsSaved, recordingsClosed, saveSession?.()]).then(results => {
      const failures = results.flatMap(result => result.status === 'rejected' ? [String(result.reason)] : [])
      if (failures.length) throw new Error(failures.join('\n'))
    }), timeout]).catch((error) => {
      console.error('[archive] final save failed', error)
      if (sessionEnding) return
      const warning = paymentSaved ? '' : '付款设置可能未保存，重启后请先检查付款开关。\n'
      dialog.showErrorBox('本地记录未能全部保存', `${warning}请检查磁盘空间或权限。尚未写入的消息可能丢失。\n${String(error)}`)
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
      queueRelaunch()
      app.quit()
      return true
    },
    /**
     * The app was started again while this copy is saving before it quits (up to 15 s, a recording closing its file):
     * the new copy has already gone, since only one may run. This one opens again once it is done, so the click is not
     * lost. `false`: not quitting, the caller brings the window forward as usual.
     */
    reopenAfterQuit: (): boolean => {
      if (!closing || sessionEnding) return false
      queueRelaunch()
      return true
    },
  }
}

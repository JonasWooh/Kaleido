import { IPC } from './ipc'
import type { BiliApi } from './types'

/**
 * The pages other than the main window: the legacy picture page (`#player`, one per room), the overlay (`#overlay`) and
 * the picture window (`#popout`). They show outside data (danmaku, names, pictures, the stream) and never need the
 * rest of the app: what each one may call is listed here, for the preload (what it hands the page) and the main process
 * (what it answers, ipcRefusal in src/main/ipc-handler.ts).
 */
export const VIEW_PAGES = ['player', 'overlay', 'popout'] as const
export type ViewPage = typeof VIEW_PAGES[number]

/** `<group>.<method>` of `window.api`. */
export type ApiPath = { [K in keyof BiliApi]: BiliApi[K] extends (...args: never[]) => unknown ? never : `${K}.${keyof BiliApi[K] & string}` }[keyof BiliApi]

/** The page a renderer that is not the main window is, by the hash it was loaded with (as main.tsx and mount.tsx read it). */
export function viewPage(hash: string): ViewPage | undefined {
  const page = hash.replace(/^#/, '')
  return (VIEW_PAGES as readonly string[]).includes(page) ? page as ViewPage : undefined
}

/**
 * What each page uses. tests/ipc-handler.test.ts reads every module a page loads (from PlayerHostApp, OverlayApp and
 * PopoutApp; main.tsx and mount.tsx call window.api only on the main window's path and are not read) and fails when one
 * uses something not listed here, or when an entry is no longer used. Lists what the code can reach, not only what it calls at run time
 * (the picture page reaches `declareHost`, which only the main window's page calls): the main process checks those
 * calls itself.
 */
export const VIEW_API: Record<ViewPage, readonly ApiPath[]> = {
  player: [
    'appWindow.onVisibility',
    'overlay.onChanged', 'overlay.state',
    'player.attach', 'player.claim', 'player.command', 'player.declareHost', 'player.detach', 'player.forwardKey', 'player.info',
    'player.onChanged', 'player.onCommand', 'player.onTimelinesChanged', 'player.onUiChanged', 'player.onViewChanged',
    'player.release', 'player.reportUi', 'player.shift', 'player.shiftNext', 'player.signal', 'player.timelines', 'player.viewState',
    'recorder.get', 'recorder.onChanged', 'recorder.reveal',
  ],
  overlay: [
    'appWindow.info', 'appWindow.onVisibility', 'appWindow.openRoomPage',
    'auth.onChanged', 'auth.status',
    'clipboard.copy',
    'lottery.onChanged', 'lottery.state',
    'overlay.close', 'overlay.onChanged', 'overlay.onEvents', 'overlay.onReset', 'overlay.previewVideoPosition', 'overlay.resize',
    'overlay.setLocked', 'overlay.state', 'overlay.update',
    'player.attach', 'player.command', 'player.declareHost', 'player.detach', 'player.diagnostics', 'player.onCommand',
    'player.onPlaybackChanged', 'player.onTimelinesChanged', 'player.onUiChanged', 'player.onViewChanged', 'player.playbackState',
    'player.shiftFrame', 'player.timelines', 'player.uiState', 'player.viewState',
    'popout.close', 'popout.onChanged', 'popout.open', 'popout.state',
    'recorder.get', 'recorder.onChanged', 'recorder.reveal',
    'rooms.onEvents',
  ],
  popout: [
    'appWindow.info', 'appWindow.onVisibility', 'appWindow.openRoomPage',
    'clipboard.copy',
    'lottery.onChanged', 'lottery.state',
    'overlay.onChanged', 'overlay.state', 'overlay.update',
    'player.attach', 'player.command', 'player.declareHost', 'player.detach', 'player.diagnostics', 'player.onCommand',
    'player.onPlaybackChanged', 'player.onTimelinesChanged', 'player.onUiChanged', 'player.onViewChanged', 'player.playbackState',
    'player.setLimit', 'player.setMode', 'player.shiftFrame', 'player.timelines', 'player.uiState', 'player.viewState',
    'popout.close', 'popout.onChanged', 'popout.open', 'popout.state',
    'recorder.get', 'recorder.onChanged', 'recorder.reveal',
    'rooms.onEvents',
  ],
}

/** The channel each of those calls goes through; subscriptions (`on…`) only listen and have none. The test checks it against the preload. */
export const VIEW_CALL_CHANNELS: Partial<Record<ApiPath, string>> = {
  'appWindow.info': IPC.appInfo,
  'appWindow.openRoomPage': IPC.openRoomPage,
  'auth.status': IPC.authStatus,
  'clipboard.copy': IPC.clipboardCopy,
  'lottery.state': IPC.lotteryState,
  'overlay.close': IPC.overlayClose,
  'overlay.previewVideoPosition': IPC.overlayVideoPreview,
  'overlay.resize': IPC.overlayResize,
  'overlay.setLocked': IPC.overlayLock,
  'overlay.state': IPC.overlayState,
  'overlay.update': IPC.overlayUpdate,
  'player.attach': IPC.playerAttach,
  'player.claim': IPC.playerClaim,
  'player.command': IPC.playerCommand,
  'player.declareHost': IPC.playerHost,
  'player.detach': IPC.playerDetach,
  'player.diagnostics': IPC.playerDiagnostics,
  'player.forwardKey': IPC.playerKey,
  'player.info': IPC.playerInfo,
  'player.playbackState': IPC.playbackState,
  'player.release': IPC.playerRelease,
  'player.reportUi': IPC.playerUiReport,
  'player.setLimit': IPC.playbackLimit,
  'player.setMode': IPC.playbackMode,
  'player.shift': IPC.playerShift,
  'player.shiftFrame': IPC.playerShiftFrame,
  'player.shiftNext': IPC.playerShiftNext,
  'player.signal': IPC.playerSignal,
  'player.timelines': IPC.playerTimelines,
  'player.uiState': IPC.playerUiState,
  'player.viewState': IPC.playerViewState,
  'popout.close': IPC.popoutClose,
  'popout.open': IPC.popoutOpen,
  'popout.state': IPC.popoutState,
  'recorder.get': IPC.recorderGet,
  'recorder.reveal': IPC.recorderReveal,
}

/** The channels the main process answers for a page. */
export function viewChannels(page: ViewPage): Set<string> {
  return new Set(VIEW_API[page].flatMap(path => VIEW_CALL_CHANNELS[path] ?? []))
}

/** The part of the API a page gets: only what it uses. A page that is none of the three gets nothing. */
export function pickViewApi(api: BiliApi, page: ViewPage | undefined): Record<string, Record<string, unknown>> {
  const picked: Record<string, Record<string, unknown>> = {}
  for (const path of page ? VIEW_API[page] : []) {
    const [group, method] = path.split('.') as [keyof BiliApi, string]
    ;(picked[group] ??= {})[method] = (api[group] as unknown as Record<string, unknown>)[method]
  }
  return picked
}

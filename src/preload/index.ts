import type { RiskDictionary } from '../shared/textPlan'
import { IPC } from '../shared/ipc'
import { pickViewApi, viewPage } from '../shared/ipcAccess'
import type { AuthStatus, BiliApi, SessionStorageStatus, IpcResult, RoomEventBatch, RoomStatus, UpdateProgress } from '@shared/types'
import type { LiveRoomSnapshot, LiveStartedNotice } from '@shared/live'
import type { DynamicNotice, DynamicsState } from '@shared/dynamics'
import type { AutoSendState } from '@shared/autoSend'
import type { ScReservation } from '@shared/scReservation'
import type { LedgerUpdate } from '@shared/ledger'
import type { OverlayState } from '@shared/overlay'
import type { LotteryState } from '@shared/lottery'
import type { RecorderSnapshot, ShiftTimeline } from '@shared/recorder'
import type { PlaybackState, PlayerUiState, PlayerCommand, PlayerViewState, PopoutState } from '@shared/player'
import type { ChatEvent } from '@shared/types'
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'

async function invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
  const result = (await ipcRenderer.invoke(channel, ...args)) as IpcResult<T>
  if (!result.ok) throw new Error(result.error)
  return result.data
}

function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const wrapped = (_event: IpcRendererEvent, payload: T): void => listener(payload)
  ipcRenderer.on(channel, wrapped)
  return () => ipcRenderer.removeListener(channel, wrapped)
}

const api: BiliApi = {
  platform: process.platform,
  startup: stage => ipcRenderer.send(IPC.startup, stage),
  riskDictionary: { get: () => invoke(IPC.riskDictionaryGet), preview: (text, limit, mode) => invoke(IPC.riskDictionaryPreview, text, limit, mode), update: value => invoke(IPC.riskDictionaryUpdate, value), onChanged: listener => subscribe<RiskDictionary>(IPC.riskDictionaryChanged, listener) },
  autoSend: {
    state: (roomId) => invoke(IPC.autoSendState, roomId),
    list: () => invoke(IPC.autoSendList),
    start: (request) => invoke(IPC.autoSendStart, request),
    control: (roomId, action) => invoke(IPC.autoSendControl, roomId, action),
    onChanged: (listener) => subscribe<AutoSendState>(IPC.autoSendChanged, listener),
  },
  live: {
    watch: (favorites) => invoke(IPC.liveWatch, favorites),
    recent: uid => invoke(IPC.liveRecent, uid),
    onRooms: (listener) => subscribe<LiveRoomSnapshot[]>(IPC.liveRooms, listener),
    onStarted: (listener) => subscribe<LiveStartedNotice>(IPC.liveStarted, listener),
    onOpen: (listener) => subscribe<number>(IPC.liveOpen, listener),
  },
  dynamics: {
    state: () => invoke(IPC.dynamicsState),
    watch: open => invoke(IPC.dynamicsState, open),
    onChanged: (listener) => subscribe<DynamicsState | number>(IPC.dynamicsChanged, listener),
    onNotice: (listener) => subscribe<DynamicNotice>(IPC.dynamicsNotice, listener),
    onOpen: (listener) => subscribe<void>(IPC.dynamicsOpen, () => listener()),
    read: (uid) => invoke(IPC.dynamicsRead, uid),
    refresh: (uid) => invoke(IPC.dynamicsRefresh, uid),
    more: (uid, filter) => invoke(IPC.dynamicsMore, uid, filter),
    author: (uid) => invoke(IPC.dynamicsAuthor, uid),
    detail: (id) => invoke(IPC.dynamicsDetail, id),
    like: (id, liked) => invoke(IPC.dynamicsLike, id, liked),
    stats: (ids) => invoke(IPC.dynamicsStats, ids),
  },
  replies: {
    list: (target, sort, page) => invoke(IPC.repliesList, target, sort, page),
    children: (target, root, page) => invoke(IPC.repliesChildren, target, root, page),
    like: (target, rpid, liked) => invoke(IPC.repliesLike, target, rpid, liked),
    post: (target, message, reply) => invoke(IPC.repliesPost, target, message, reply),
    emotes: refresh => invoke(IPC.repliesEmotes, refresh),
    chargeEmotes: (up, refresh) => invoke(IPC.repliesChargeEmotes, up, refresh),
  },
  community: {
    discover: (scope, intent, query) => invoke(IPC.communityDiscover, scope, intent, query),
    cancelDiscovery: (scope, intent) => invoke(IPC.communityCancelDiscovery, scope, intent),
    room: (input, refresh, background) => invoke(IPC.communityRoom, input, refresh, background),
    roomStates: (roomIds, refresh) => invoke(IPC.communityRoomStates, roomIds, refresh),
    following: (refresh) => invoke(IPC.communityFollowing, refresh),
    followingPage: (page) => invoke(IPC.communityFollowingPage, page),
    user: (roomId, uid) => invoke(IPC.communityUser, roomId, uid),
    medals: (roomId, page, refresh) => invoke(IPC.communityMedals, roomId, page, refresh),
    wear: (roomId, medalId) => invoke(IPC.communityWear, roomId, medalId),
    rank: (roomId, kind, refresh) => invoke(IPC.communityRank, roomId, kind, refresh),
    sessionRank: (roomId) => invoke(IPC.sessionRank, roomId),
  },
  lottery: {
    state: (roomId) => invoke(IPC.lotteryState, roomId),
    onChanged: (listener) => subscribe<LotteryState>(IPC.lotteryChanged, listener),
  },
  recorder: {
    get: () => invoke(IPC.recorderGet),
    start: (roomId, options) => invoke(IPC.recorderStart, roomId, options),
    recordings: query => invoke(IPC.recordings, query),
    recordingFiles: (id, after) => invoke(IPC.recordingFiles, id, after),
    recordingReveal: id => invoke(IPC.recordingReveal, id),
    findRecordings: () => invoke(IPC.findRecordings),
    saveClip: (roomId, tape) => invoke(IPC.recorderSaveClip, roomId, tape),
    replay: (roomId, seconds, expected) => invoke(IPC.recorderReplay, roomId, seconds, expected),
    stop: roomId => invoke(IPC.recorderStop, roomId),
    auto: (roomId, on, fromNext) => invoke(IPC.recorderAuto, roomId, on, fromNext),
    configure: patch => invoke(IPC.recorderConfigure, patch),
    chooseFolder: () => invoke(IPC.recorderChooseFolder),
    resetFolder: () => invoke(IPC.recorderResetFolder),
    reveal: (roomId, clipId) => invoke(IPC.recorderReveal, roomId, clipId),
    preview: roomId => invoke(IPC.recorderPreview, roomId),
    onChanged: listener => subscribe<RecorderSnapshot>(IPC.recorderChanged, listener),
  },
  settings: {
    get: () => invoke(IPC.settingsGet),
    update: (patch) => invoke(IPC.settingsUpdate, patch),
    recordRoom: (roomId, on) => invoke(IPC.settingsRecordRoom, roomId, on),
    keepRoom: (roomId, days) => invoke(IPC.settingsKeepRoom, roomId, days),
  },
  preferences: {
    exportFile: file => invoke(IPC.preferencesExport, file),
    importFile: () => invoke(IPC.preferencesImport),
    backup: file => invoke(IPC.preferencesBackup, file),
    readBackup: () => invoke(IPC.preferencesReadBackup),
  },
  history: {
    rooms: () => invoke(IPC.historyRooms),
    onCleared: (callback) => subscribe(IPC.historyCleared, callback),
    page: (roomId, query) => invoke(IPC.historyPage, roomId, query),
    clear: (roomId) => invoke(IPC.historyClear, roomId),
    search: (query) => invoke(IPC.historySearch, query),
    context: (roomId, seq, around) => invoke(IPC.historyContext, roomId, seq, around),
    sessions: (roomId) => invoke(IPC.historySessions, roomId),
    exportFile: (options) => invoke(IPC.historyExport, options),
    exportState: () => invoke(IPC.historyExportState),
    onExportChanged: listener => subscribe(IPC.historyExportChanged, listener),
    cancelExport: id => invoke(IPC.historyExportCancel, id),
    expiredCount: (days) => invoke(IPC.historyExpiredCount, days),
    onError: (listener) => subscribe<string>(IPC.archiveError, listener),
  },
  clipboard: { copy: (text) => invoke(IPC.clipboardCopy, text), read: () => invoke(IPC.clipboardRead) },
  auth: {
    onStorageChanged: listener => subscribe<SessionStorageStatus>(IPC.authStorageChanged, listener),
    onChanged: listener => subscribe<AuthStatus>(IPC.authChanged, listener),
    status: () => invoke(IPC.authStatus),
    startQr: () => invoke(IPC.authStartQr),
    pollQr: (key) => invoke(IPC.authPollQr, key),
    cancelQr: key => invoke(IPC.authCancelQr, key),
    logout: () => invoke(IPC.authLogout),
  },
  rooms: {
    join: (input, wallOnly) => invoke(IPC.roomJoin, input, wallOnly === true),
    setWallOnly: (roomId, on) => invoke(IPC.roomWallOnly, roomId, on),
    leave: (roomId) => invoke(IPC.roomLeave, roomId),
    reconcile: (keep) => invoke(IPC.roomReconcile, keep),
    refresh: (roomId) => invoke(IPC.roomRefresh, roomId),
    sendConfig: (roomId) => invoke(IPC.roomSendConfig, roomId),
    sendDanmaku: (roomId, text, reply) => invoke(IPC.roomSendDanmaku, roomId, text, reply),
    emoticons: (roomId, refresh) => invoke(IPC.roomEmoticons, roomId, refresh),
    sendEmoticon: (roomId, unique) => invoke(IPC.roomSendEmoticon, roomId, unique),
    onEvents: (listener) => subscribe<RoomEventBatch[]>(IPC.roomEvents, listener),
    onStatus: (listener) => subscribe<RoomStatus>(IPC.roomStatus, listener),
  },
  assets: {
    get: retry => invoke(IPC.assetsGet, retry === true),
  },
  revenue: {
    catalog: (roomId, source, fresh) => invoke(IPC.revenueCatalog, roomId, source, fresh),
    prepare: (request) => invoke(IPC.revenuePrepare, request),
    confirm: (quoteId, amountText, direct) => invoke(IPC.revenueConfirm, quoteId, amountText, direct),
    cancel: (quoteId) => invoke(IPC.revenueCancel, quoteId),
  },
  payments: {
    get: (uid) => invoke(IPC.paymentsGet, uid),
    set: (uid, on) => invoke(IPC.paymentsSet, uid, on),
    confirmations: (uid) => invoke(IPC.paymentsConfirmations, uid),
    setConfirmations: (uid, value) => invoke(IPC.paymentsSetConfirmations, uid, value),
  },
  scReservations: {
    visible: (ids) => invoke(IPC.scReservationVisible, ids),
    list: () => invoke(IPC.scReservationList),
    create: (request) => invoke(IPC.scReservationCreate, request),
    cancel: (id) => invoke(IPC.scReservationCancel, id),
    dismiss: (id) => invoke(IPC.scReservationDismiss, id),
    onChanged: (listener) => subscribe<ScReservation[]>(IPC.scReservationChanged, listener),
  },
  ledger: {
    onUpdate: listener => subscribe<LedgerUpdate>(IPC.ledgerUpdate, listener),
    get: () => invoke(IPC.ledgerGet),
    preferences: (patch) => invoke(IPC.ledgerPreferences, patch),
    mark: (id, verdict, note) => invoke(IPC.ledgerMark, id, verdict, note),
    clear: (uid) => invoke(IPC.ledgerClear, uid),
    exportCsv: (filter) => invoke(IPC.ledgerExport, filter),
    onError: (listener) => subscribe<string>(IPC.ledgerError, listener),
  },
  player: {
    reportUi: state => invoke(IPC.playerUiReport, state),
    uiState: roomId => invoke(IPC.playerUiState, roomId),
    onUiChanged: listener => subscribe<PlayerUiState | undefined>(IPC.playerUiChanged, listener),
    command: command => invoke(IPC.playerCommand, command),
    onCommand: listener => subscribe<PlayerCommand>(IPC.playerCommand, listener),
    attach: spec => invoke(IPC.playerAttach, spec),
    detach: id => invoke(IPC.playerDetach, id),
    viewState: roomId => invoke(IPC.playerViewState, roomId),
    onViewChanged: listener => subscribe<PlayerViewState>(IPC.playerViewChanged, listener),
    claim: (owner, roomId) => invoke(IPC.playerClaim, owner, roomId),
    release: owner => invoke(IPC.playerRelease, owner),
    onChanged: listener => subscribe<string[]>(IPC.playerChanged, listener),
    playbackState: () => invoke(IPC.playbackState),
    setMode: mode => invoke(IPC.playbackMode, mode),
    setLimit: limit => invoke(IPC.playbackLimit, limit),
    recording: (id, status) => invoke(IPC.playbackRecording, id, status),
    muteAll: restore => invoke(IPC.playbackMuteAll, restore),
    sleep: (request, current) => invoke(IPC.playbackSleep, request, current),
    onPlaybackChanged: listener => subscribe<PlaybackState>(IPC.playbackChanged, listener),
    info: (roomId, qn, decoders, options) => invoke(IPC.playerInfo, roomId, qn, decoders, options),
    diagnostics: (roomId, knownRevision) => invoke(IPC.playerDiagnostics, roomId, knownRevision),
    signal: (roomId, owner, kind) => invoke(IPC.playerSignal, roomId, owner, kind),
    shift: (roomId, owner, at, tape) => invoke(IPC.playerShift, roomId, owner, at, tape),
    shiftNext: (roomId, owner, tape, startMs) => invoke(IPC.playerShiftNext, roomId, owner, tape, startMs),
    timelines: () => invoke(IPC.playerTimelines),
    onTimelinesChanged: listener => subscribe<ShiftTimeline[]>(IPC.playerTimelinesChanged, listener),
    shiftFrame: (roomId, at, tape) => invoke(IPC.playerShiftFrame, roomId, at, tape),
    declareHost: () => invoke(IPC.playerHost),
  },
  appWindow: {
    onVisibility: listener => subscribe<boolean>(IPC.windowVisibility, listener),
    fullscreen: (on) => on === undefined ? invoke(IPC.windowFullscreen) : invoke(IPC.windowFullscreen, on),
    onFullscreen: listener => subscribe<boolean>(IPC.windowFullscreenChanged, listener),
    openRoomPage: (roomId) => invoke(IPC.openRoomPage, roomId),
    openLiveSearch: keyword => invoke(IPC.openLiveSearch, keyword),
    info: () => invoke(IPC.appInfo),
    openDataFolder: () => invoke(IPC.openDataFolder),
    storage: () => invoke(IPC.storageInfo),
    storageProblem: () => invoke(IPC.storageProblem),
    clearCache: () => invoke(IPC.storageClearCache),
    compactRecords: () => invoke(IPC.storageCompact),
    chooseRecordsFolder: () => invoke(IPC.storageChooseRecords),
    resetRecordsFolder: () => invoke(IPC.storageResetRecords),
    relaunch: () => invoke(IPC.appRelaunch),
    checkUpdate: (repository, force) => invoke(IPC.appCheckUpdate, repository, force),
    notifyUpdate: version => invoke(IPC.appNotifyUpdate, version),
    onUpdateOpen: listener => subscribe<void>(IPC.appUpdateOpen, () => listener()),
    downloadUpdate: (repository, tag) => invoke(IPC.appDownloadUpdate, repository, tag),
    cancelUpdate: () => invoke(IPC.appCancelUpdate),
    onUpdateProgress: listener => subscribe<UpdateProgress>(IPC.appUpdateProgress, listener),
    onOpenSettings: listener => subscribe<'about'>(IPC.appOpenSettings, listener),
  },
  popout: {
    state: () => invoke(IPC.popoutState),
    open: (roomId) => invoke(IPC.popoutOpen, roomId),
    drag: (roomId, dx, dy, first) => invoke(IPC.popoutDrag, roomId, dx, dy, first),
    close: () => invoke(IPC.popoutClose),
    onChanged: (listener) => subscribe<PopoutState>(IPC.popoutChanged, listener),
  },
  overlay: {
    setDisplay: value => invoke(IPC.displayUpdate, value),
    state: () => invoke(IPC.overlayState),
    open: (roomId) => invoke(IPC.overlayOpen, roomId),
    close: () => invoke(IPC.overlayClose),
    setLocked: (locked) => invoke(IPC.overlayLock, locked),
    update: (patch) => invoke(IPC.overlayUpdate, patch),
    previewVideoPosition: position => invoke(IPC.overlayVideoPreview, position),
    resize: (width, height) => invoke(IPC.overlayResize, width, height),
    onChanged: (listener) => subscribe<OverlayState>(IPC.overlayChanged, listener),
    onEvents: (listener) => subscribe<ChatEvent[]>(IPC.overlayEvents, listener),
    onReset: (listener) => subscribe<void>(IPC.overlayReset, () => listener()),
  },
}

// The overlay shares this bundle but gets only what it uses (shared/ipcAccess.ts); the main process refuses it the
// rest too (ipc-handler.ts). Any other page that is not the main window gets nothing.
if (process.isMainFrame && process.argv.includes('--kaleido-main-ui')) {
  contextBridge.exposeInMainWorld('api', api)
} else {
  const page = viewPage((globalThis as { location?: { hash: string } }).location?.hash ?? '')
  // The platform's name is a value, not a call: these pages name keys and read the keyboard by it (shared/keys.ts).
  contextBridge.exposeInMainWorld('api', page ? { platform: api.platform, ...pickViewApi(api, page) } : pickViewApi(api, page))
}

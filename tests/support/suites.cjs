exports.background = ['storage', 'startup', 'shell', 'egg', 'chat', 'important', 'live-reply', 'history', 'history-export', 'follow', 'fit', 'hover', 'rooms', 'recordspace', 'toasts', 'favorites', 'dynamics', 'recent', 'interaction', 'payment', 'preferences', 'player', 'wall', 'wall-quality', 'sleep', 'alignment', 'hoverplayer', 'overlay', 'round', 'hls', 'nopicture', 'stall', 'retry', 'video-loss', 'wake', 'shift', 'shiftlive', 'shifthls', 'shiftspeed', 'seek', 'replay', 'recordings']
// Run the design review explicitly.
exports.onRequest = process.platform === 'darwin' ? ['tour', 'mac-audio'] : ['tour']

// Offline research. Four-stream motion and the SQLite soak have separate workloads and clocks.
exports.onRequest.push('motion', 'weak-start', 'archive-watch', 'idle-watch', 'shift-preview', 'shiftspeedhls', 'replayhls', 'replay-cost', 'wakehls', 'alignmenthls')

// The entry points in integration.cjs sometimes use a different name or share a helper.
// Only background scenarios are eligible here. A unit test never selects an Electron scenario.
const helpers = [
  [/^flv-fixture$/, ['player', 'round', 'hls', 'shift', 'shifthls', 'replay']],
  [/^research\/player-round-local$/, ['round']],
  [/^integration\/hover-player$/, ['hoverplayer']],
  [/^integration\/recovery$/, ['stall', 'retry', 'video-loss']],
  [/^integration\/(payment-(safety|visibility)|reservation-setup)$/, ['payment']],
  [/^(archive|ledger|worker)-integration$/, ['storage']],
  [/^main-entry-integration$/, ['startup']],
  [/^composer-integration$/, ['chat']],
  [/^(room-timeline|(?:native-)?history-scroll|history-marks|timeline-visibility)-integration$/, ['history']],
  [/^scroll-follow-integration$/, ['follow']],
  [/^(text-fit-integration|support\/fit)$/, ['fit']],
  [/^support\/hover$/, ['hover', 'dynamics', 'hoverplayer']],
  // The look for covered controls runs in every scenario's waits; the hover walk looks at every surface, chat is quick.
  [/^support\/cover$/, ['chat', 'hover']],
  [/^room-strip-integration$/, ['rooms']],
  [/^(player|overlay-video|reorder|wall-[\w-]+)-integration$/, ['player']],
]
// Each rule names one feature boundary. Overlaps are intentional, e.g. the tape reader
// supplies preview frames as well as the two real playback formats.
const source = [
  [/^renderer\/src\/useColumnWidths\.ts$/, ['player']],
  [/^main\/archive-export\.ts$/, ['storage', 'history-export']],
  [/^main\/(archive|archive-client|archive-worker|data-ipc)\.ts$|^renderer\/src\/HistoryToolsPanel\.tsx$|^shared\/history\.ts$/, ['history-export']],
  [/^renderer\/src\/(toasts\.tsx|toastPosition\.ts)$/, ['recordspace', 'toasts', 'dynamics']],
  [/^renderer\/src\/styles\/(app-shell|activity)\.css$/, ['toasts']],
  [/^main\/recorder\/(recorder|space|service)\.ts$|^shared\/recorder\.ts$|^renderer\/src\/(recorder(Room)?\.ts|(RecordVideoButton|RecorderSettings)\.tsx)$/, ['recordspace']],
  [/^main\/recorder\/service\.ts$/, ['startup', 'replay', 'recordings']],
  [/^main\/(recordings-worker|recording-library|recorder\/(recorder|media|transport-index)|player-view)\.ts$|^shared\/recordingLibrary\.ts$|^renderer\/src\/(Recording(Panel|Player)\.tsx|styles\/recordings\.css)$/, ['recordings']],
  [/^renderer\/src\/mediaPlayers\.ts$/, ['player', 'hls', 'shift', 'shifthls', 'recordings']],
  [/^main\/(recorder\/(replay|clip)|shared-flv|shared-segments)\.ts$|^renderer\/src\/RecordVideoButton\.tsx$/, ['replay']],
  // Waiting for permissions and returning the keyboard on denial are checked with real wall shortcuts.
  [/^renderer\/src\/(DanmakuInput|WallSend)\.tsx$/, ['interaction', 'player']],
  [/^renderer\/src\/(DanmakuInput|RoomComposer)\.tsx$/, ['chat']],
  [/^renderer\/src\/(liveReply|ImportantPanel|MessageActions|MessageMenu|DanmakuInput|WallSend|drafts|sendEcho)\.tsx?$|^main\/(bili\/danmaku|room-replies)\.ts$/, ['live-reply']],
  [/^renderer\/src\/(ImportantPanel|importantMessages|highlightAlerts|useRooms)\.tsx?$|^shared\/display\.ts$/, ['important']],
  [/^main\/player-view\.ts$|^shared\/player\.ts$|^renderer\/src\/((AlignmentForm|DomPlayers|LivePlayer|PlaybackMenu)\.tsx|latencyController\.ts)$/, ['alignment']],
  [/^renderer\/src\/(SleepTimerForm|PlaybackMenu)\.tsx$|^shared\/sleep\.ts$/, ['sleep']],
  [/^renderer\/src\/(MonitorWall|PlayerSurface(InDom)?|LivePlayer|wallPreferences|playerRegistry|playerQuality|recorder)\.tsx?$|^shared\/wallLayout\.ts$/, ['wall-quality']],
  [/^renderer\/src\/(MonitorWall\.tsx|wallPeek\.ts)$|^shared\/wallAdmission\.ts$/, ['wall']],
  [/^main\/update-/, ['egg']],
  [/^renderer\/src\/(SettingsAbout|automaticUpdates|UpdateNotice|updateDownload)\./, ['egg']],
  [/^main\/(bili\/revenue(-api)?|payment-consent|sc-reservations)\.ts$/, ['payment']],
  [/^shared\/(payments|money|superChatEligibility|scReservation)\.ts$/, ['payment']],
  [/^renderer\/src\/(PaymentSetting|paymentLock|paymentGuard|RevenueDialog|RevenuePanel|ScReservationSetup)\.tsx?$/, ['payment']],
  [/^renderer\/src\/(SuperChatBoard|PlayerVolume)\.tsx$/, ['interaction']],
  [/^renderer\/src\/onboarding\.ts$/, ['shell']],
  [/^main\/(bili\/stream|stream-proxy)\.ts$|^renderer\/src\/streamRetry\.ts$/, ['hls']],
  [/^renderer\/src\/streamRetry\.ts$/, ['stall', 'retry']],
  [/^renderer\/src\/(LivePlayer|PlayerChrome)\.tsx$|^shared\/(player|shift-scale)\.ts$/, ['shiftspeed']],
  [/^main\/(recorder\/(capture|part|shift)|shift-playback|player-view)\.ts$/, ['shift', 'shifthls']],
  // 回到最新 from the recording's connection: the tap the capture feeds, and the proxy's start from it.
  [/^main\/(live-tap|stream-proxy|shared-flv)\.ts$|^renderer\/src\/LivePlayer\.tsx$/, ['video-loss']],
  [/^main\/(player-view|app-lifecycle)\.ts$|^renderer\/src\/LivePlayer\.tsx$/, ['wake']],
  [/^main\/(live-tap|live-stitch|flv-tags)\.ts$/, ['shift', 'shiftlive']],
  [/^main\/(stream-proxy|recorder\/capture)\.ts$/, ['shiftlive']],
  [/^shared\/(player|recorder)\.ts$|^renderer\/src\/(LivePlayer\.tsx|shiftPlayback\.ts)$/, ['shift', 'shifthls']],
  [/^main\/(recorder\/flv|playback)\.ts$|^renderer\/src\/mediaKeys\.ts$/, ['shift']],
  [/^main\/(recorder\/(fmp4|preview|ts-preview)|hls-playlist)\.ts$/, ['shifthls']],
  [/^main\/recorder\/shift\.ts$|^shared\/shift-scale\.ts$/, ['seek']],
  [/^renderer\/src\/(PlayerSeek\.tsx|PlayerChrome\.tsx|recorder\.ts|seekCadence\.ts)$/, ['seek']],
  [/^main\/player-(runtime|gates)\.ts$/, ['startup']],
  // The player IPC's checks, which the player scenarios load in place of player-runtime.ts.
  [/^main\/player-gates\.ts$/, ['player', 'hls']],
  // The pictures in the page: the player scenario moves a room's one player through every place that shows it (the
  // picture window and the overlay's picture are pages the main page opens, childWindow.ts); the overlay scenario, a
  // picture shown by a window that does not place it (the overlay's controls).
  [/^main\/(player-view|player-dom|overlay)\.ts$|^renderer\/src\/(PlayerSurfaceRemote|PlayerSurfaceInDom|DomPlayers)\.tsx$|^renderer\/src\/(playerRegistry|overlayPictureWindow|childWindow)\.ts$/, ['player', 'overlay']],
  // Only the startup scenario runs the real main entry and preload; every other one is wired by tests/support/app.cjs.
  [/^main\/(index|app-lifecycle|app-window|settings|startup|start-failure|data-ipc|ipc-handler|storage|user-data|boot|code-bundle|diagnostics|exit-guard|window-state|preferences-files|room-reconcile)\.ts$|^preload\/|^shared\/ipc(Access)?\.ts$|^renderer\/index\.html$/, ['startup']],
  // What the main page and the overlay are handed by the real preload, in every scenario that opens one of them.
  [/^shared\/ipcAccess\.ts$|^preload\//, ['rooms', 'player', 'hoverplayer', 'overlay', 'shift']],
  // The modules the integration build compiles (INTEGRATION_MODULES) run in the scenarios that load them.
  [/^main\/(archive|archive-client|archive-worker|archive-errors|buffered-archive|ledger|ledger-db|risk-planner|risk-worker|bili\/cookies)\.ts$/, ['storage']],
  [/^main\/(ledger|ledger-db)\.ts$|^shared\/ledger\.ts$|^renderer\/src\/(useLedger|revenueCatalog|scReservations)\.ts$/, ['payment']],
  [/^main\/(auto-send|risk-(planner|worker|dictionary))\.ts$|^shared\/(autoSend|riskMatcher|textPlan|danmaku)\.ts$|^shared\/risk-data\//, ['chat']],
  [/^renderer\/src\/(sendCooldown|sendEcho|sentHistory|quickPhrases|drafts|composerFocus|danmakuLength|selfName)\.ts$/, ['chat']],
  [/^main\/preferences-files\.ts$|^shared\/preferences\.ts$|^renderer\/src\/preferencesTransfer\.ts$/, ['preferences']],
  // The always-on-top window: its list and 飞过 modes are in rooms, its picture in player and overlay.
  [/^main\/(overlay|overlay-window|layered-window)\.ts$/, ['rooms', 'player']],
  [/^main\/(overlay-window|layered-window)\.ts$/, ['overlay']],
  [/^shared\/overlay\.ts$|^renderer\/src\/(OverlayApp\.tsx|scrollingLanes\.ts|useOverlayState\.ts)$/, ['rooms']],
  [/^main\/popout\.ts$|^renderer\/src\/(popoutWindow|usePopoutState)\.ts$/, ['player']],
  [/^renderer\/src\/(useRoomTimeline|chatWindow|historyWindow|historyJump|historyMarks|foldRepeated|useStagedRows|roomEvents)\.ts$|^shared\/(history|messageMemory|appendLimited)\.ts$/, ['history']],
  [/^renderer\/src\/(arrivalMotion|followScroll|listScroll|useFollowEnd)\.ts$/, ['follow', 'history']],
  [/^renderer\/src\/(useRooms|roomFill|roomMenu|useColumn\w+|useRoomColumnResize|useOpeningRooms|giftTickerLines|highlightAlerts|spotlight|displayPreferences|compactCount|favorites|favoriteLookups|useLiveMonitor|layouts)\.ts$/, ['rooms']],
  [/^shared\/(roomInput|display|giftDisplay|lottery|favorites|community|liveDiscovery|live|layouts)\.ts$/, ['rooms']],
  [/^renderer\/src\/(LiveDirectory|FavoriteOrder)\.tsx$|^shared\/favorites\.ts$/, ['rooms', 'favorites']],
  [/^renderer\/src\/(RecentReminders|useDynamicDetail|CommunityPanel)\.tsx$|^main\/recent-notices\.ts$/, ['dynamics', 'recent']],
  [/^renderer\/src\/(useDynamics|dynamicsState|replyDrafts|replyEmotes|replyThreads|focusTrap)\.ts$|^shared\/dynamics\.ts$/, ['dynamics']],
  [/^renderer\/src\/(wallMorph|wallList|focusMorph|player[A-Z]\w*|playbackStart|usePlayback|usePlayerTransfer|windowFullscreen\w*|wallPreferences|latencyController|videoEnhancement|enhancementPolicy|interpolationPolicy|frameInterpolation)\.ts$|^shared\/wall\w+\.ts$/, ['player']],
  [/^renderer\/src\/roundPlayback\.ts$/, ['round']],
  [/^renderer\/src\/(dismissStack|useToolbarMenu|shortcuts|toastLimits|useTransient|usePresence|crossFade|useFlip|useSwapIn|panelPosition|idleMotion|titleHold)\.ts$|^renderer\/src\/TitleTooltip\.tsx$/, ['interaction']],
  [/^renderer\/src\/theme\.ts$|^shared\/palette\.ts$/, ['hover']],
]
function suitesFor(file, fallback = true) {
  if (file.startsWith('tests/') && file.endsWith('.cjs')) {
    const name = file.slice(6, -4)
    const direct = name.match(/^integration\/([^/]+)$/)?.[1]
    if (exports.background.includes(direct)) return [direct]
    return helpers.find(([pattern]) => pattern.test(name))?.[1] ?? []
  }
  if (!file.startsWith('src/')) return []
  const path = file.slice(4)
  const selected = source.filter(([pattern]) => pattern.test(path)).flatMap(([, names]) => names)
  if (path.startsWith('renderer/')) {
    // The standard walks start after the guide, with the follow card already marked as seen.
    if (path === 'renderer/src/FollowEgg.tsx') selected.push('egg')
    else if (path === 'renderer/src/OnboardingTour.tsx') selected.push('shell')
    // Only dynamics opens the comments and image viewer and checks their hover states.
    else if (/^renderer\/src\/((DynamicDetail|ReplyEmotePicker|ImageViewer)\.tsx|styles\/viewer\.css)$/.test(path)) selected.push('dynamics')
    // fit never enters focus mode. interaction drags both dividers and resets them.
    else if (path === 'renderer/src/FocusDivider.tsx') selected.push('hover', 'interaction')
    // The menu/layout tour has no running video. Controls over a real picture live in hoverplayer.
    else if (/\/(PlayerChrome|PlayerVolume|WallSend|EnhancementMenu|PictureDanmaku)\.tsx$/.test(path)) selected.push('hoverplayer')
    else if (/\/(MonitorWall\.tsx|icons\.ts)$/.test(path) || path.endsWith('.css')) selected.push('hover', 'hoverplayer')
    else if (path.endsWith('.tsx') && !/\/(LivePlayer|PlayerSeek)\.tsx$/.test(path)) selected.push('fit', 'hover')
  }
  // Any other application file at least starts the real app: its main entry, preload and first page.
  if (!selected.length && fallback) selected.push('startup')
  return selected
}
exports.explicitSuites = file => suitesFor(file, false)
/** The main-process modules tests/run-tests.cjs compiles for the scenarios, besides the preload. */
exports.INTEGRATION_MODULES = ['index', 'archive', 'archive-client', 'archive-worker', 'archive-export', 'buffered-archive', 'settings', 'bili/cookies',
  'ledger', 'ledger-db', 'risk-planner', 'risk-worker', 'auto-send', 'sc-reservations', 'payment-consent', 'preferences-files', 'bili/revenue',
  'bili/revenue-api', 'overlay', 'overlay-window', 'layered-window', 'startup', 'player-view', 'player-dom', 'playback', 'stream-proxy', 'popout',
  'shift-playback', 'recording-library', 'recordings-worker', 'recorder/service', 'recorder/capture', 'recorder/shift', 'recorder/flv', 'recorder/fmp4', 'live-tap', 'player-gates']
/**
 * How long one run of a scenario may take inside the integration process. The design review photographs some sixty
 * surfaces; everything else is a check and gets 45 s. 回看 (shift about 55 s) gets twice that. The player suite took
 * about 40 s on a quiet machine, and on a busy one 45 s cut it off mid-step (2026-12-13: twice in six runs); since it
 * tests the pictures in the page with their windows (2026-12-18) it takes about 70 s, and gets 120 s.
 */
exports.limitFor = name => name === 'archive-watch' ? 240000 + require('../research/archive-watch.cjs').options.seconds * 1000
  : name === 'replay-cost' ? 90000 + require('../research/replay-cost.cjs').seconds * 1000
  : name === 'weak-start' ? require('../research/weak-start.cjs').budget()
  : name === 'idle-watch' ? 60000 + require('../integration/idle-watch.cjs').seconds * 1000
  : name.startsWith('replay') ? process.env.KALEIDO_CLIP_MINUTE === '1' ? 175000 : process.env.KALEIDO_REPLAY_PAUSE === '1' ? 135000 : 90000
  : name === 'shift-preview' ? 90000
  : name.startsWith('shiftspeed') ? 90000 + require('../integration/shiftspeed.cjs').away * (name === 'shiftspeedhls' ? 5000 : 3000)
  : name === 'tour' ? 240000 : name === 'player' ? 120000 : (name === 'motion' || name === 'sleep' || name.startsWith('shift')) ? 90000 : 45000
/** The integration process as a whole: every scenario's own limit, once per repeat, plus Electron and Vite starting. */
exports.integrationBudget = ({ suites, repeat }) => suites.reduce((sum, name) => sum + exports.limitFor(name), 0) * repeat + 30000
exports.suiteReasons = files => {
  const matches = files.map(file => [file, suitesFor(file)])
  const bySuite = {}
  for (const suite of exports.background) {
    const paths = matches.filter(([, names]) => names.includes(suite)).map(([file]) => file)
    if (paths.length) bySuite[suite] = paths
  }
  return bySuite
}
exports.forChanges = files => Object.keys(exports.suiteReasons(files))
exports.options = (args, mode) => {
  let repeat = 1, suites = mode === 'desktop' ? ['desktop'] : [...exports.background]
  for (const arg of args.filter(arg => arg !== '--')) {
    if (arg.startsWith('--suite=')) suites = arg.slice(8).split(',')
    else if (/^--repeat=\d+$/.test(arg)) repeat = Number(arg.slice(9))
    else throw Error(`Unknown option: ${arg}. Use --suite=chat,player or --repeat=20.`)
  }
  if (!Number.isSafeInteger(repeat) || repeat < 1 || repeat > 100) throw Error('--repeat must be between 1 and 100')
  const allowed = mode === 'desktop' ? ['desktop'] : [...exports.background, ...exports.onRequest]
  if (!suites.length || suites.some(name => !allowed.includes(name)) || new Set(suites).size !== suites.length) throw Error(`Choose distinct suites from: ${allowed.join(', ')}`)
  return { suites, repeat }
}

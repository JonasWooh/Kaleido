exports.background = ['storage', 'startup', 'shell', 'egg', 'chat', 'history', 'follow', 'fit', 'hover', 'rooms', 'dynamics', 'interaction', 'payment', 'preferences', 'player', 'hoverplayer', 'overlay', 'round', 'hls', 'nopicture', 'stall', 'retry', 'shift', 'shiftlive', 'shifthls', 'seek']
// Run the design review and the standalone decoder's alternate replay path explicitly.
exports.onRequest = ['tour', 'shiftnative']

// The entry points in integration.cjs sometimes use a different name or share a helper.
// Only background scenarios are eligible here. A unit test never selects an Electron scenario.
const helpers = [
  [/^research\/player-round-local$/, ['round']],
  [/^integration\/hover-player$/, ['hoverplayer']],
  [/^integration\/recovery$/, ['stall', 'retry']],
  [/^integration\/(payment-(safety|visibility)|reservation-setup)$/, ['payment']],
  [/^(archive|ledger|worker)-integration$/, ['storage']],
  [/^main-entry-integration$/, ['startup']],
  [/^composer-integration$/, ['chat']],
  [/^(room-timeline|(?:native-)?history-scroll|history-marks|timeline-visibility)-integration$/, ['history']],
  [/^scroll-follow-integration$/, ['follow']],
  [/^(text-fit-integration|support\/fit)$/, ['fit']],
  [/^support\/hover$/, ['hover', 'dynamics', 'hoverplayer']],
  [/^room-strip-integration$/, ['rooms']],
  [/^(player|overlay-video|reorder|wall-[\w-]+)-integration$/, ['player']],
]
// Each rule names one feature boundary. Overlaps are intentional, e.g. the tape reader
// supplies preview frames as well as the two real playback formats.
const source = [
  [/^main\/update-/, ['egg']],
  [/^renderer\/src\/(SettingsAbout|automaticUpdates|FollowEgg)\./, ['egg']],
  [/^main\/(bili\/revenue(-api)?|payment-consent|sc-reservations)\.ts$/, ['payment']],
  [/^shared\/(payments|money|superChatEligibility|scReservation)\.ts$/, ['payment']],
  [/^renderer\/src\/(PaymentSetting|paymentLock|paymentGuard|RevenueDialog|RevenuePanel|ScReservationSetup)\.tsx?$/, ['payment']],
  [/^renderer\/src\/(SuperChatBoard|PlayerVolume)\.tsx$/, ['interaction']],
  [/^renderer\/src\/(onboarding\.ts|OnboardingTour\.tsx)$/, ['shell']],
  [/^main\/(bili\/stream|stream-proxy)\.ts$|^renderer\/src\/streamRetry\.ts$/, ['hls']],
  [/^main\/(recorder\/(capture|part|shift)|shift-playback|player-view)\.ts$/, ['shift', 'shifthls']],
  // 回到最新 from the recording's connection: the tap the capture feeds, and the proxy's start from it.
  [/^main\/(live-tap|live-stitch|flv-tags)\.ts$/, ['shift', 'shiftlive']],
  [/^main\/(stream-proxy|recorder\/capture)\.ts$/, ['shiftlive']],
  [/^shared\/(player|recorder)\.ts$|^renderer\/src\/(LivePlayer\.tsx|shiftPlayback\.ts)$/, ['shift', 'shifthls']],
  [/^main\/(recorder\/flv|playback)\.ts$|^renderer\/src\/mediaKeys\.ts$/, ['shift']],
  [/^main\/(recorder\/fmp4|hls-playlist)\.ts$/, ['shifthls']],
  [/^main\/recorder\/shift\.ts$|^shared\/shift-scale\.ts$/, ['seek']],
  [/^renderer\/src\/(PlayerSeek\.tsx|PlayerChrome\.tsx|recorder\.ts)$/, ['seek']],
  [/^main\/player-runtime\.ts$/, ['startup']],
  // A picture shown by a window that does not place it (the overlay's controls), in the default page mode.
  [/^main\/(player-view|player-dom|overlay)\.ts$|^renderer\/src\/(PlayerSurfaceRemote|PlayerSurfaceInDom|DomPlayers)\.tsx$|^renderer\/src\/playerRegistry\.ts$/, ['overlay']],
]
function suitesFor(file) {
  if (file.startsWith('tests/') && file.endsWith('.cjs')) {
    const name = file.slice(6, -4)
    const direct = name.match(/^integration\/([^/]+)$/)?.[1]
    if (exports.background.includes(direct)) return [direct]
    return helpers.find(([pattern]) => pattern.test(name))?.[1] ?? []
  }
  if (!file.startsWith('src/')) return []
  const path = file.slice(4)
  const selected = source.filter(([pattern]) => pattern.test(path)).flatMap(([, names]) => names)
  if (!path.startsWith('renderer/')) return selected
  // The menu/layout tour has no running video. Controls over a real picture live in hoverplayer.
  if (/\/(PlayerChrome|PlayerVolume|WallSend|EnhancementMenu|PictureDanmaku)\.tsx$/.test(path)) selected.push('hoverplayer')
  else if (/\/(MonitorWall\.tsx|icons\.ts)$/.test(path) || path.endsWith('.css')) selected.push('hover', 'hoverplayer')
  else if (path.endsWith('.tsx') && !/\/(LivePlayer|PlayerSeek)\.tsx$/.test(path)) selected.push('fit', 'hover')
  return selected
}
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

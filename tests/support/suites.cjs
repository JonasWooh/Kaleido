exports.background = ['storage', 'startup', 'shell', 'egg', 'chat', 'history', 'follow', 'fit', 'hover', 'rooms', 'dynamics', 'interaction', 'payment', 'preferences', 'player', 'hoverplayer', 'round', 'hls', 'nopicture', 'stall', 'retry', 'shift', 'shifthls', 'seek']
// Run the design review and the standalone decoder's alternate replay path explicitly.
exports.onRequest = ['tour', 'shiftnative']
// Which suites a change calls for (`bun run test:changed`, run by the pre-push hook). A stylesheet can change how any
// control looks under the pointer, also over the picture; a component can change what is hovered and whether its
// text still fits.
const CHANGE_SUITES = [
  [/^src\/(main\/update-|renderer\/src\/(SettingsAbout|automaticUpdates))|^tests\/(integration\/egg\.cjs|update-.*\.test\.ts)$/, ['egg']],
  [/^(src\/(main\/(bili\/revenue|payment-consent)|shared\/(payments|money|superChatEligibility)|renderer\/src\/(PaymentSetting|paymentLock|RevenueDialog))|tests\/(integration\/payment|payments?\.test|revenue\.test))/, ['payment']],
  [/^src\/main\/(recorder\/|shift-playback|player-(runtime|view))/, ['shift', 'shifthls', 'seek']],
  [/^src\/(shared\/(shift-scale|player|recorder)|renderer\/src\/(LivePlayer|PlayerSeek|PlayerChrome|recorder|shiftPlayback|styles\/player\.css))/, ['shift', 'shifthls', 'seek']],
  [/^tests\/(integration\/(shift|seek)|shift.*\.test|player-integration)/, ['shift', 'shifthls', 'seek']],
  [/^src\/(main\/playback|renderer\/src\/(mediaKeys|PlayerVolume|MonitorWall))/, ['shift']],
  [/^src\/renderer\/src\/SuperChatBoard\.tsx$|^tests\/integration\/interaction\.cjs$/, ['interaction']],
  [/^tests\/room-strip-integration\.cjs$/, ['rooms']],
  [/^src\/renderer\/.*\.css$/, ['hover', 'hoverplayer']],
  [/^src\/renderer\/.*\.tsx$/, ['hover', 'fit']],
]
exports.forChanges = files => exports.background.filter(suite => CHANGE_SUITES.some(([pattern, suites]) => suites.includes(suite) && files.some(file => pattern.test(file))))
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

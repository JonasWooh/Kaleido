exports.background = ['storage', 'startup', 'shell', 'egg', 'chat', 'history', 'follow', 'fit', 'hover', 'rooms', 'dynamics', 'interaction', 'payment', 'preferences', 'player', 'hoverplayer', 'round', 'hls', 'nopicture', 'stall', 'retry']
// Not part of a normal run: the design review (integration/tour.cjs), asked for by name.
exports.onRequest = ['tour']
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

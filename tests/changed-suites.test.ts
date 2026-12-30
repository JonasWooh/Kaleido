import { expect, test } from 'bun:test'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { background, onRequest, explicitSuites, forChanges, integrationBudget, INTEGRATION_MODULES, limitFor, options } from './support/suites.cjs'
import { fingerprint, onlyVersion, planFor, reusable } from './support/changes.cjs'
import { baseFor, ranges } from './pre-push.cjs'

test('documentation, unit tests and version bumps have separate fast paths', () => {
  for (const files of [[], ['README.md', 'docs/images/wall.jpg', 'docs/说明.md', 'AGENTS.md']]) {
    expect(planFor(files)).toMatchObject({ typecheck: false, version: false, logic: [], suites: [] })
  }
  const before = { version: '1.0.0', build: { icon: 'app.ico' } }
  expect(onlyVersion(before, { ...before, version: '1.0.1' })).toBe(true)
  expect(onlyVersion(before, { version: '1.0.1', build: {} })).toBe(false)
  expect(planFor(['package.json', 'README.md'], { versionOnly: true })).toMatchObject({ version: true, typecheck: false, logic: [] })
  const files = ['tests/shift-scale.test.ts', 'tests/update-mirror.test.ts']
  expect(planFor([...files, 'docs/features.md'])).toMatchObject({ logic: files, suites: [], typecheck: false })
  expect(planFor(files, { deleted: files.slice(0, 1) }).logic).toBe('all')
  for (const file of ['package.json', 'bun.lock', 'scripts/release.mts', 'src/main/archive.ts', 'tests/support/changes.cjs', 'docs/example.ts']) {
    expect(planFor([file])).toMatchObject({ typecheck: true, logic: 'all' })
  }
})

test('renderer edits keep web checks, file readers and mixed tests, with a full fallback across layers', () => {
  const ui = 'src/renderer/src/useRooms.ts'
  const plan = planFor([ui, 'README.md'])
  expect(plan).toMatchObject({ typecheck: true, full: [], suites: ['important', 'rooms'] })
  expect(plan.logic).not.toBe('all')
  for (const name of ['room-fill', 'ipc-handler', 'style-surface', 'ui-text-rules', 'palette']) {
    expect(plan.logic).toContain('tests/' + name + '.test.ts')
  }
  expect(plan.logic).not.toContain('tests/update-mirror.test.ts')
  const unit = 'tests/rooms.test.ts'
  expect(plan.logic).not.toContain(unit)
  const mixed = planFor(['src/renderer/src/ErrorBoundary.tsx', 'src/renderer/src/displayPreferences.ts', unit])
  for (const name of ['error-boundary', 'community', 'app-shell']) expect(mixed.logic).toContain('tests/' + name + '.test.ts')
  expect(mixed.logic).toContain(unit)
  for (const file of ['src/shared/types.ts', 'src/main/rooms.ts', 'src/preload/index.ts', 'src/renderer/src/env.d.ts']) {
    expect(planFor([ui, file])).toMatchObject({ typecheck: true, logic: 'all', full: [file] })
  }
  expect(planFor([ui], { deleted: [ui] }).logic).toBe('all')
})

test('a renderer edit selects tests through indirect imports alone', () => {
  // app-shell imports sendEcho, which in turn imports roomEvents. It also imports displayPreferences directly.
  const plan = planFor(['src/renderer/src/roomEvents.ts'])
  expect(plan.logic).toContain('tests/app-shell.test.ts')
})

test('dedicated test inputs select their consumers once and do not start unrelated scenarios', () => {
  const inputs = ['tests/fixtures/dynamics/feed.json', 'tests/dynamics.test.ts', 'tests/ui-text-known.json',
    'tests/research/stream-prefix.ts', 'tests/research/video-in-dom/summary.cjs', 'tests/support/page-probe.cjs']
  expect(planFor(inputs)).toMatchObject({ typecheck: false, suites: [],
    logic: ['dynamics', 'stream-prefix-research', 'test-support', 'ui-text-rules', 'video-in-dom-summary'].map(name => 'tests/' + name + '.test.ts') })
})

test('styles retain file-based checks and both hover passes without recording video', () => {
  const css = 'src/renderer/src/styles/player.css'
  const plan = planFor([css, 'tests/style-scale.test.ts'])
  expect(plan.typecheck).toBe(false)
  expect(plan.logic).toEqual(['tests/palette.test.ts', 'tests/style-rules.test.ts', 'tests/style-scale.test.ts',
    'tests/style-surface.test.ts', 'tests/ui-text-rules.test.ts'])
  expect(plan.suites).toEqual(['hover', 'hoverplayer'])
  const mix = planFor(['src/renderer/src/App.tsx', css, 'tests/integration/hover.cjs'])
  expect(mix).toMatchObject({ typecheck: true, full: [], suites: ['fit', 'hover', 'hoverplayer'] })
  expect(mix.logic).toContain('tests/ipc-handler.test.ts')
  expect(mix.logic).toEqual([...new Set(mix.logic)])
  expect(mix.reasons.hover).toEqual(['src/renderer/src/App.tsx', css, 'tests/integration/hover.cjs'])
})

test('video controls, seek, capture and shared replay have different scenarios', () => {
  expect(forChanges(['src/main/recording-library.ts'])).toEqual(['recordings'])
  expect(forChanges(['src/renderer/src/RecordingPanel.tsx'])).toEqual(['fit', 'hover', 'recordings'])
  expect(forChanges(['src/main/recorder/shift.ts'])).toEqual(['shift', 'shifthls', 'seek'])
  expect(forChanges(['src/main/recorder/capture.ts'])).toEqual(['shift', 'shiftlive', 'shifthls'])
  // 回到最新 from the recording's connection: the tap, the start from it, and the tags both read.
  expect(forChanges(['src/main/live-tap.ts'])).toEqual(['video-loss', 'shift', 'shiftlive'])
  for (const file of ['live-stitch', 'flv-tags']) expect(forChanges([`src/main/${file}.ts`])).toEqual(['shift', 'shiftlive'])
  expect(forChanges(['src/main/stream-proxy.ts'])).toEqual(['hls', 'video-loss', 'shiftlive'])
  expect(forChanges(['src/renderer/src/streamRetry.ts'])).toEqual(['hls', 'stall', 'retry'])
  expect(forChanges(['src/main/recorder/flv.ts'])).toEqual(['shift'])
  expect(forChanges(['src/main/recorder/fmp4.ts'])).toEqual(['shifthls'])
  expect(forChanges(['tests/flv-fixture.cjs'])).toEqual(['player', 'round', 'hls', 'shift', 'shifthls', 'replay'])
  expect(forChanges(['src/main/recorder/service.ts'])).toEqual(['startup', 'recordspace', 'replay', 'recordings'])
  expect(forChanges(['src/renderer/src/toastPosition.ts'])).toEqual(['recordspace', 'toasts', 'dynamics'])
  expect(forChanges(['src/main/recorder/space.ts'])).toEqual(['recordspace'])
  for (const file of ['recorder/replay', 'recorder/clip', 'shared-segments']) expect(forChanges([`src/main/${file}.ts`])).toEqual(['replay'])
  expect(forChanges(['src/main/shared-flv.ts'])).toEqual(['video-loss', 'replay'])
  expect(forChanges(['src/renderer/src/PlayerSeek.tsx'])).toEqual(['seek'])
  expect(forChanges(['src/renderer/src/PlayerChrome.tsx'])).toEqual(['hoverplayer', 'shiftspeed', 'seek'])
  expect(forChanges(['src/renderer/src/MonitorWall.tsx'])).toEqual(['hover', 'wall', 'wall-quality', 'hoverplayer'])
  expect(forChanges(['src/renderer/src/PlayerVolume.tsx'])).toEqual(['interaction', 'hoverplayer'])
  expect(forChanges(['src/renderer/src/mediaKeys.ts'])).toEqual(['shift'])
  expect(forChanges(['src/renderer/src/shiftPlayback.ts'])).toEqual(['shift', 'shifthls'])
  // The pictures in the page: every place a room's player goes (player), and the overlay's controls over a picture the
  // main page places (overlay).
  expect(forChanges(['src/main/player-view.ts'])).toEqual(['player', 'alignment', 'overlay', 'wake', 'shift', 'shifthls', 'recordings'])
  expect(forChanges(['src/renderer/src/latencyController.ts'])).toEqual(['player', 'alignment'])
  expect(forChanges(['src/renderer/src/AlignmentForm.tsx'])).toEqual(['fit', 'hover', 'alignment'])
  expect(forChanges(['src/renderer/src/PlayerSurfaceRemote.tsx'])).toEqual(['fit', 'hover', 'player', 'overlay'])
  expect(forChanges(['src/renderer/src/playerRegistry.ts'])).toEqual(['player', 'wall-quality', 'overlay'])
  expect(forChanges(['src/renderer/src/playerQuality.ts'])).toEqual(['player', 'wall-quality'])
  expect(forChanges(['src/renderer/src/childWindow.ts'])).toEqual(['player', 'overlay'])
})

test('the main entry, preload, compiled main modules and renderer logic each run a scenario', () => {
  for (const file of ['src/main/index.ts', 'src/preload/index.ts', 'src/shared/ipc.ts', 'src/main/app-lifecycle.ts', 'src/main/settings.ts', 'src/main/data-ipc.ts']) {
    expect(forChanges([file]), file).toContain('startup')
  }
  for (const file of ['src/main/archive-worker.ts', 'src/main/archive-export.ts']) expect(forChanges([file])).toEqual(['storage', 'history-export'])
  expect(forChanges(['src/renderer/src/HistoryToolsPanel.tsx'])).toEqual(['history-export', 'fit', 'hover'])
  expect(forChanges(['src/main/ledger.ts'])).toEqual(['storage', 'payment'])
  expect(forChanges(['src/main/auto-send.ts'])).toEqual(['chat'])
  expect(forChanges(['src/main/risk-worker.ts'])).toEqual(['storage', 'chat'])
  expect(forChanges(['src/main/overlay-window.ts'])).toEqual(['rooms', 'player', 'overlay'])
  // The list of what each view page gets: the real entry, and every scenario that opens a view page with the real preload.
  expect(forChanges(['src/shared/ipcAccess.ts'])).toEqual(['startup', 'rooms', 'player', 'hoverplayer', 'overlay', 'shift'])
  expect(forChanges(['src/preload/index.ts'])).toEqual(['startup', 'rooms', 'player', 'hoverplayer', 'overlay', 'shift'])
  expect(forChanges(['src/main/popout.ts'])).toEqual(['player'])
  expect(forChanges(['src/renderer/src/useRoomTimeline.ts'])).toEqual(['history'])
  expect(forChanges(['src/renderer/src/useRooms.ts'])).toEqual(['important', 'rooms'])
  expect(forChanges(['src/renderer/src/wallMorph.ts'])).toEqual(['player'])
  expect(forChanges(['src/renderer/src/preferencesTransfer.ts'])).toEqual(['preferences'])
  expect(forChanges(['src/renderer/src/OverlayApp.tsx'])).toEqual(['fit', 'hover', 'rooms'])
  // Every module compiled for the scenarios is chosen for its own sake, not only by the fallback below.
  for (const name of INTEGRATION_MODULES) expect(explicitSuites(`src/main/${name}.ts`), name).not.toEqual([])
  // Nothing under src/ is left without a scenario: an unlisted file at least starts the real app.
  expect(forChanges(['src/main/recorder/part-unlisted.ts'])).toEqual(['startup'])
  const tracked = execFileSync('git', ['ls-files', 'src'], { cwd: join(import.meta.dir, '..'), encoding: 'utf8' }).split('\n').filter(Boolean)
  expect(tracked.filter(file => !forChanges([file]).length)).toEqual([])
})

test('the integration process gets the sum of its scenarios’ own limits', () => {
  expect(limitFor('chat')).toBe(45000)
  expect(limitFor('player')).toBe(120000)
  for (const name of ['shift', 'shiftlive', 'shifthls']) expect(limitFor(name)).toBe(90000)
  expect(limitFor('tour')).toBe(240000)
  // src/main/recorder/capture.ts selects three 回看 scenarios: 270 s of their own, not 3 × 45 s.
  expect(integrationBudget({ suites: forChanges(['src/main/recorder/capture.ts']), repeat: 1 })).toBe(3 * 90000 + 30000)
  expect(integrationBudget({ suites: ['chat', 'player'], repeat: 3 })).toBe((45000 + 120000) * 3 + 30000)
  for (const name of [...background, ...onRequest]) expect(integrationBudget({ suites: [name], repeat: 1 })).toBeGreaterThan(limitFor(name))
})

test('ordinary components keep layout, hover and relevant feature coverage', () => {
  expect(forChanges(['src/renderer/src/SuperChatBoard.tsx'])).toEqual(['fit', 'hover', 'interaction'])
  expect(forChanges(['src/renderer/src/SettingsDialog.tsx'])).toEqual(['fit', 'hover'])
  expect(forChanges(['src/renderer/src/SettingsAbout.tsx'])).toEqual(['egg', 'fit', 'hover'])
  expect(forChanges(['src/main/update-check.ts', 'tests/integration/egg.cjs'])).toEqual(['egg'])
  expect(forChanges(['src/renderer/src/PaymentSetting.tsx'])).toEqual(['fit', 'hover', 'payment'])
  expect(forChanges(['src/main/bili/revenue.ts', 'src/main/sc-reservations.ts'])).toEqual(['payment'])
})

test('specialized surfaces select the scenarios that actually open them', () => {
  const renderer = 'src/renderer/src/'
  expect(forChanges([renderer + 'FollowEgg.tsx'])).toEqual(['egg'])
  expect(forChanges([renderer + 'OnboardingTour.tsx'])).toEqual(['shell'])
  expect(forChanges([renderer + 'FocusDivider.tsx'])).toEqual(['hover', 'interaction'])
  for (const file of ['DynamicDetail.tsx', 'ReplyEmotePicker.tsx', 'ImageViewer.tsx', 'styles/viewer.css']) {
    expect(forChanges([renderer + file]), file).toEqual(['dynamics'])
  }
  // The feed and shared styles still need the general walks, including in a mixed change.
  expect(forChanges([renderer + 'DynamicsFeed.tsx', renderer + 'DynamicDetail.tsx'])).toEqual(['fit', 'hover', 'dynamics'])
  expect(forChanges([renderer + 'styles/onboarding.css', renderer + 'FollowEgg.tsx'])).toEqual(['egg', 'hover', 'hoverplayer'])
})

test('each background scenario selects itself, including shared and differently named entries', () => {
  const entries = readdirSync(join(import.meta.dir, 'integration')).map(file => 'tests/integration/' + file)
  entries.push('tests/research/player-round-local.cjs')
  const helpers = readdirSync(import.meta.dir).filter(file => file.endsWith('-integration.cjs')).map(file => 'tests/' + file)
  for (const file of [...entries, ...helpers]) {
    const own = file.split('/').at(-1)!.slice(0, -4)
    if (own === 'desktop' || onRequest.includes(own)) { expect(forChanges([file])).toEqual([]); continue }
    const plan = planFor([file])
    expect(plan.suites.length, file).toBeGreaterThan(0)
    expect(plan.logic, file).toEqual([])
    if (background.includes(own)) expect(plan.suites).toEqual([own])
  }
  expect(forChanges([...entries, ...helpers])).toEqual(background)
  expect(options([], 'all').suites).toEqual(background)
  expect(forChanges(['tests/integration/recovery.cjs'])).toEqual(['stall', 'retry', 'video-loss'])
  expect(forChanges(['tests/integration/hover-player.cjs'])).toEqual(['hoverplayer'])
  expect(forChanges(['tests/wall-send-integration.cjs', 'tests/player-integration.cjs'])).toEqual(['player'])
  expect(forChanges(['tests/integration/history.cjs', 'tests/integration/rooms.cjs'])).toEqual(['history', 'rooms'])
})

test('the look for covered controls and the hover walk run their own unit tests beside their scenarios', () => {
  expect(planFor(['tests/support/cover.cjs'])).toMatchObject({ typecheck: false, logic: ['tests/test-support.test.ts'], suites: ['chat', 'hover'] })
  expect(planFor(['tests/support/hover.cjs'])).toMatchObject({ typecheck: false, logic: ['tests/test-support.test.ts'], suites: ['hover', 'dynamics', 'hoverplayer'] })
})

test('push ranges follow the remote branch, skip deletions and tags, and preserve new branches', () => {
  const zero = '0'.repeat(40), tip = '1'.repeat(40), old = '2'.repeat(40)
  expect(ranges([
    ['HEAD', tip, 'refs/heads/main', old], ['refs/heads/new', tip, 'refs/heads/new', zero],
    ['(delete)', zero, 'refs/heads/old', old], ['refs/tags/v1', tip, 'refs/tags/v1', zero],
  ].map(line => line.join(' ')).join('\n'))).toEqual([{ tip, old }, { tip, old: null }])
})

test('only recent successful checks on identical inputs can be reused', () => {
  const now = Date.now()
  const report = { mode: 'changed', finishedAt: new Date(now).toISOString(), ok: true, key: 'key' }
  expect(reusable(report, 'key', now)).toBe(true)
  expect(reusable(report, 'key', now + 31 * 60_000)).toBe(false)
  expect(reusable({ ...report, ok: false }, 'key', now)).toBe(false)
  expect(reusable({ ...report, mode: 'all' }, 'key', now)).toBe(false)
  expect(reusable(report, 'other', now)).toBe(false)
  expect(reusable(report, null, now)).toBe(false)
  const dir = mkdtempSync(join(tmpdir(), 'kaleido-key-'))
  try {
    const plan = { files: ['a.ts'], base: 'first' }
    writeFileSync(join(dir, 'package.json'), '{}')
    writeFileSync(join(dir, 'a.ts'), 'one')
    const key = fingerprint(dir, plan, {})
    expect(key).toBeTruthy()
    const withDocs = { ...plan, files: [...plan.files, 'README.md', 'AGENTS.md', 'docs/notes.md'] }
    expect(fingerprint(dir, withDocs, {})).toBe(key)
    expect(fingerprint(dir, { ...withDocs, version: true }, {})).toBeNull()
    expect(fingerprint(dir, plan, { KALEIDO_TEST_GPU: '1' })).toBeNull()
    expect(fingerprint(dir, { ...plan, base: 'other' }, {})).not.toBe(key)
    writeFileSync(join(dir, 'a.ts'), 'two')
    expect(fingerprint(dir, plan, {})).not.toBe(key)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('a remote commit this clone has not fetched falls back to origin/main instead of failing the push with a stack', () => {
  const root = join(import.meta.dir, '..'), head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
  expect(baseFor(root, { tip: head, old: head })).toBe(head)
  const missing = 'f'.repeat(40), base = baseFor(root, { tip: head, old: missing })
  expect(base).not.toBe(missing)
  expect(base).toMatch(/^[0-9a-f]{40}$/)
})

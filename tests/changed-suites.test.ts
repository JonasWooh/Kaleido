// `bun run test:changed` (and the pre-push hook) picks integration suites from the changed files.
import { expect, test } from 'bun:test'
import { forChanges } from './support/suites.cjs'

test('changes select layout, hover and feature scenarios without running unrelated suites', () => {
  expect(forChanges(['src/renderer/src/styles/player.css'])).toEqual(['hover', 'hoverplayer', 'shift', 'shifthls', 'seek'])
  expect(forChanges(['src/main/recorder/shift.ts'])).toEqual(['shift', 'shifthls', 'seek'])
  expect(forChanges(['src/renderer/src/PlayerSeek.tsx'])).toEqual(['fit', 'hover', 'shift', 'shifthls', 'seek'])
  expect(forChanges(['src/renderer/src/mediaKeys.ts'])).toEqual(['shift'])
  expect(forChanges(['src/renderer/src/SuperChatBoard.tsx'])).toEqual(['fit', 'hover', 'interaction'])
  expect(forChanges(['src/renderer/src/SettingsDialog.tsx'])).toEqual(['fit', 'hover'])
  expect(forChanges(['src/renderer/src/SettingsAbout.tsx'])).toEqual(['egg', 'fit', 'hover'])
  expect(forChanges(['src/main/update-check.ts', 'tests/integration/egg.cjs'])).toEqual(['egg'])
  expect(forChanges(['src/renderer/src/PaymentSetting.tsx'])).toEqual(['fit', 'hover', 'payment'])
  expect(forChanges(['src/main/bili/revenue.ts'])).toEqual(['payment'])
  expect(forChanges(['src/main/archive.ts', 'docs/features.md', 'tests/parse.test.ts'])).toEqual([])
  expect(forChanges(['src/renderer/src/App.tsx', 'src/renderer/src/styles/base.css'])).toEqual(['fit', 'hover', 'hoverplayer'])
})

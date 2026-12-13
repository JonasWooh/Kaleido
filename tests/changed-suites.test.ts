// `bun run test:changed` (and the pre-push hook) picks integration suites from the changed files.
import { expect, test } from 'bun:test'
import { forChanges } from './support/suites.cjs'

test('a stylesheet brings the hover suites, a component the hover and fit suites, anything else none', () => {
  expect(forChanges(['src/renderer/src/styles/player.css'])).toEqual(['hover', 'hoverplayer'])
  expect(forChanges(['src/renderer/src/SettingsDialog.tsx'])).toEqual(['fit', 'hover'])
  expect(forChanges(['src/main/archive.ts', 'docs/features.md', 'tests/parse.test.ts'])).toEqual([])
  expect(forChanges(['src/renderer/src/App.tsx', 'src/renderer/src/styles/base.css'])).toEqual(['fit', 'hover', 'hoverplayer'])
})

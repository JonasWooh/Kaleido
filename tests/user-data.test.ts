import { afterEach, expect, test } from 'bun:test'
import * as fs from 'node:fs'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DATA_FOLDER, LEGACY_DATA_FOLDER, chooseUserData } from '../src/main/user-data'

const dirs: string[] = []
const appData = () => { const dir = mkdtempSync(join(tmpdir(), 'kaleido-appdata-')); dirs.push(dir); return dir }
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

test('a fresh install uses the Kaleido folder', () => {
  const root = appData()
  expect(chooseUserData(root)).toEqual({ path: join(root, DATA_FOLDER), moved: false })
})

test('the first start after the rename moves the old folder with everything in it', () => {
  const root = appData(), legacy = join(root, LEGACY_DATA_FOLDER)
  mkdirSync(join(legacy, 'Local Storage'), { recursive: true })
  writeFileSync(join(legacy, 'session.bin'), 'login'); writeFileSync(join(legacy, 'Local Storage', 'x.ldb'), 'ui')
  expect(chooseUserData(root)).toEqual({ path: join(root, DATA_FOLDER), moved: true })
  expect(existsSync(legacy)).toBe(false)
  expect(readFileSync(join(root, DATA_FOLDER, 'session.bin'), 'utf8')).toBe('login')
  expect(readFileSync(join(root, DATA_FOLDER, 'Local Storage', 'x.ldb'), 'utf8')).toBe('ui')
  // Next start: nothing left to move.
  expect(chooseUserData(root)).toEqual({ path: join(root, DATA_FOLDER), moved: false })
})

test('an empty Kaleido folder does not block the move', () => {
  const root = appData()
  mkdirSync(join(root, DATA_FOLDER)); mkdirSync(join(root, LEGACY_DATA_FOLDER)); writeFileSync(join(root, LEGACY_DATA_FOLDER, 'settings.json'), '{}')
  expect(chooseUserData(root).moved).toBe(true)
  expect(existsSync(join(root, DATA_FOLDER, 'settings.json'))).toBe(true)
})

test('when both folders hold data the new one wins and the old one is untouched', () => {
  const root = appData()
  for (const name of [DATA_FOLDER, LEGACY_DATA_FOLDER]) { mkdirSync(join(root, name)); writeFileSync(join(root, name, 'settings.json'), name) }
  expect(chooseUserData(root)).toEqual({ path: join(root, DATA_FOLDER), moved: false })
  expect(readFileSync(join(root, LEGACY_DATA_FOLDER, 'settings.json'), 'utf8')).toBe(LEGACY_DATA_FOLDER)
})

test('a failed move (old version still running) keeps the old folder for this run', () => {
  const root = appData()
  mkdirSync(join(root, LEGACY_DATA_FOLDER))
  const busy = { ...fs, renameSync: () => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }) } }
  expect(chooseUserData(root, busy)).toEqual({ path: join(root, LEGACY_DATA_FOLDER), moved: false })
  expect(existsSync(join(root, LEGACY_DATA_FOLDER))).toBe(true)
})

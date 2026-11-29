import { existsSync, readdirSync, renameSync, rmdirSync } from 'node:fs'
import { join } from 'node:path'

/** Where login, settings, history and the ledger live, under `%APPDATA%`. */
export const DATA_FOLDER = 'Kaleido'
/** The folder every version before the Kaleido rename (2026-11-29) used. */
export const LEGACY_DATA_FOLDER = 'laplace-chat-local'

type Fs = Pick<typeof import('node:fs'), 'existsSync' | 'readdirSync' | 'renameSync' | 'rmdirSync'>

/**
 * Picks the data folder. On the first start after the rename the old folder is moved to the new name in one rename:
 * same volume, so it is atomic and takes no time however large the history is, and nothing inside changes (the
 * encryption key for the login sits in the folder with it). If the move fails, usually because an older version is
 * still running and holds its files, this run keeps the old folder, so the single-instance lock still finds that copy;
 * the move is tried again next start. When both folders hold data the new one wins and the old one is left as it is.
 */
export function chooseUserData(appData: string, fs: Fs = { existsSync, readdirSync, renameSync, rmdirSync }): { path: string; moved: boolean } {
  const target = join(appData, DATA_FOLDER), legacy = join(appData, LEGACY_DATA_FOLDER)
  if (!fs.existsSync(legacy)) return { path: target, moved: false }
  try {
    if (fs.existsSync(target)) {
      if (fs.readdirSync(target).length) return { path: target, moved: false }
      fs.rmdirSync(target)
    }
    fs.renameSync(legacy, target)
    return { path: target, moved: true }
  } catch {
    return { path: legacy, moved: false }
  }
}

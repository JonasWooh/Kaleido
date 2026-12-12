import { app } from 'electron'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { type BootInfo, type ChosenBundle, chooseBundle, confirmBundle, plainFs, rejectBundle } from './code-bundle'
import { UPDATE_PUBLIC_KEY } from './update-key'
import { chooseUserData } from './user-data'

/** Set at build time by electron.vite.config.ts from scripts/runtime-id.mjs. */
declare const __RUNTIME_ID__: string
/** Passed to the restart after a bundle could not be loaded: that run uses the installed code, whatever the files say. */
const BUILT_IN = '--kaleido-built-in-code'

/**
 * The start-up entry (`main` in package.json). It decides which code runs: a newer code bundle from the data folder if
 * there is a valid one (code-bundle.ts), otherwise the code this package was installed with, and then loads it.
 *
 * Everything else is in index.ts, which a bundle replaces. This file and what it imports stay as installed, so they are
 * kept small, and a change here makes the next release one that has to be installed (see scripts/runtime-id.mjs).
 */
function start(): void {
  // Data lives in %APPDATA%\Kaleido; the first start after the rename moves the old folder there (see user-data.ts).
  // Explicit test / --user-data-dir overrides are left alone. Before anything reads the data folder, bundles included.
  const originalUserData = app.getPath('userData')
  const originalSessionData = app.getPath('sessionData')
  if (originalUserData === join(app.getPath('appData'), app.getName()) && !app.commandLine.hasSwitch('user-data-dir')) {
    const { path: userData } = chooseUserData(app.getPath('appData'))
    mkdirSync(userData, { recursive: true })
    app.setPath('userData', userData)
    if (originalSessionData === originalUserData) app.setPath('sessionData', userData)
  }
  app.setName('Kaleido')
  // A second copy only brings the first forward (index.ts). It must not touch the bundles' state: the first copy may
  // be in the middle of trying a new one, which a second reader would take for a failed start.
  if (!app.requestSingleInstanceLock()) { app.exit(0); return }

  const fs = plainFs(), baseVersion = app.getVersion()
  // A development run has no package to fall back to and no release to compare with.
  const updates = app.isPackaged ? join(app.getPath('userData'), 'updates') : undefined
  let chosen: ChosenBundle = {}
  if (updates && !process.argv.includes(BUILT_IN)) {
    try { chosen = chooseBundle({ dir: updates, baseVersion, runtime: __RUNTIME_ID__, publicKey: UPDATE_PUBLIC_KEY, fs }) }
    catch (error) { console.error('[update] 读取已下载的更新失败，使用安装包自带的版本', error) }
  }
  const running = chosen.version
  const info: BootInfo = {
    api: 1, runtime: __RUNTIME_ID__, baseVersion, updates, failed: chosen.failed,
    confirm: () => {
      if (!updates) return
      try { confirmBundle(updates, running ?? baseVersion, fs) } catch (error) { console.error('[update] 记录更新状态失败', error) }
    },
  }
  ;(globalThis as { __kaleidoBoot?: BootInfo }).__kaleidoBoot = info

  if (updates && running && chosen.archive) {
    // Not in Electron's typings. The code reads its own version (version.ts); this only keeps Electron's idea of it in step.
    ;(app as { setVersion?: (version: string) => void }).setVersion?.(running)
    try { require(join(chosen.archive, 'out', 'main', 'index.js')); return }
    catch (error) {
      // Part of it may have run. Start over with the installed code, and let the next ordinary start drop this bundle.
      console.error(`[update] ${running} 无法加载，回到安装包自带的版本`, error)
      try { rejectBundle(updates, running, fs) } catch { /* the restart below does not depend on it */ }
      app.relaunch({ args: [...process.argv.slice(1).filter(arg => arg !== BUILT_IN), BUILT_IN] })
      app.exit(1)
      return
    }
  }
  require(join(__dirname, 'index.js'))
}

start()

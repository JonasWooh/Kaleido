// Temporary profiles of the Electron research scripts.
//
// Chromium keeps files of its profile open until the process ends, so on Windows a script cannot remove its own profile
// from inside Electron: `rmSync` fails with EBUSY and the directory stays in %TEMP% (2026-12-02: 350 of them, 4.4 GB).
// `removeAfterExit` hands the removal to a small detached process that waits for this one to end, which also covers a
// run that timed out, crashed or was killed.
const { spawn } = require('node:child_process')
const { existsSync, rmSync } = require('node:fs')

/** Removes `dir` once the calling process is gone. Returns `dir`. */
function removeAfterExit(dir) {
  // Electron's own binary runs this file as plain Node; under Bun the variable does nothing. `windowsHide`: no console window.
  const child = spawn(process.execPath, [__filename, String(process.pid), dir],
    { detached: true, stdio: 'ignore', windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
  child.on('error', error => console.error(`[temp-dir] ${dir} will not be removed:`, error.message))
  child.unref()
  return dir
}

if (require.main === module) {
  const pid = Number(process.argv[2]), dir = process.argv[3]
  const alive = () => { try { process.kill(pid, 0); return true } catch (error) { return error.code === 'EPERM' } }
  // The longest experiment (E4) runs about three hours; a helper never outlives that by much.
  const giveUp = Date.now() + 6 * 60 * 60 * 1000
  const tick = () => {
    if (alive() && Date.now() < giveUp) return void setTimeout(tick, 500)
    // Child processes of the app (GPU, renderers) may take a moment longer to let go of their files.
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 }) } catch { /* left for the next cleanup of %TEMP% */ }
    process.exit(existsSync(dir) ? 1 : 0)
  }
  if (Number.isSafeInteger(pid) && pid > 0 && dir) tick()
}

module.exports = { removeAfterExit }

export interface RecordingAwakeDeps {
  /** Asks the system to keep the app running (Electron's `powerSaveBlocker`, `prevent-app-suspension`); returns its id. */
  start: () => number
  stop: (id: number) => void
  platform?: NodeJS.Platform
}

/**
 * Keeps a Mac from sleeping for lack of input while a recording is being saved.
 *
 * 录像 needs no picture on screen and no sound, and that is exactly the app macOS puts away: with nobody at the keyboard
 * the computer goes to sleep after a few minutes (sooner on battery) and the stream's connection ends with it, and an
 * app whose windows are hidden and silent is slowed by App Nap before that. Playing a picture with sound keeps the
 * system up by itself; a recording alone does not. So for as long as at least one recording is saving, the app holds
 * the system's own assertion against idle sleep, which also makes it ineligible for App Nap, and lets go of it with the
 * last recording. The display may still turn off, closing the lid still sleeps the computer, and a room that only
 * waits for its broadcast holds nothing: waiting can last days, and that is the user's power setting to decide.
 *
 * macOS only. Elsewhere this does nothing, which is how recordings have run there so far.
 */
export function createRecordingAwake(deps: RecordingAwakeDeps) {
  const platform = deps.platform ?? process.platform
  let held: number | undefined
  return {
    /** `active`: recordings that are connecting or saving now (not rooms waiting for a broadcast, not failed ones). */
    update(active: number): void {
      if (platform !== 'darwin') return
      if (active > 0 && held === undefined) held = deps.start()
      else if (active <= 0 && held !== undefined) { const id = held; held = undefined; deps.stop(id) }
    },
    get held(): boolean { return held !== undefined },
  }
}

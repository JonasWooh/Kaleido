import { app } from 'electron'

/** Set at build time by electron.vite.config.ts from package.json. */
declare const __APP_VERSION__: string | undefined

/**
 * The version of the code that is running. Not `app.getVersion()`: that is the installed package's, and this code may
 * be a newer bundle run in its place (code-bundle.ts). The build writes the version into the code itself; only a build
 * without it (the test builds) asks Electron.
 */
export const appVersion = (): string => typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : app.getVersion()

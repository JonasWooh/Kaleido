import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Plugin } from 'vite'

/** Cache the curated icon entry, but invalidate it when its exports change, including between dev runs. */
export function rendererIcons(entry: string, cacheDir: string): Plugin {
  return {
    name: 'laplace:icons',
    apply: 'serve',
    config() {
      const revision = createHash('sha256').update(readFileSync(entry)).digest('hex').slice(0, 12)
      return { cacheDir: resolve(cacheDir, revision) }
    },
    configureServer(server) {
      const changed = (file: string): void => {
        if (resolve(file) === entry) void server.restart()
      }
      server.watcher.add(entry)
      server.watcher.on('change', changed)
      server.httpServer?.once('close', () => server.watcher.off('change', changed))
    },
  }
}

import { ipcMain } from 'electron'
import type { IpcResult } from '@shared/types'

export type IpcHandler = <A extends unknown[], R>(channel: string, fn: (...args: A) => Promise<R> | R) => void

/** All service IPC waits for persisted session loading and uses the same result envelope. */
export function createIpcHandler(ready: () => Promise<void>): IpcHandler {
  return function handle<A extends unknown[], R>(channel: string, fn: (...args: A) => Promise<R> | R): void {
    ipcMain.handle(channel, async (_event, ...args): Promise<IpcResult<R>> => {
      try {
        // Render the window immediately, but never let an IPC request race persisted login loading.
        await ready()
        return { ok: true, data: await fn(...(args as A)) }
      } catch (err) {
        console.error(`[ipc ${channel}]`, err)
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    })
  }
}

import { ipcMain, type WebContents } from 'electron'
import type { IpcResult } from '@shared/types'
import { SUPER_CHAT_CLOSED } from '../shared/superChatEligibility'

export type IpcHandler = <A extends unknown[], R>(channel: string, fn: (...args: A) => Promise<R> | R) => void

/**
 * Refusals that are a plain answer about the room, shown to the user as such: returned like any failure, but not printed
 * as one. Matched by the whole sentence, which nothing else throws, so a real failure is never hidden by it. The payment
 * lock stays printed: the page asks before it calls, so reaching it says something got past that. An error marked `logged` was
 * printed where it happened and is not printed twice.
 */
const PLAIN_ANSWERS = new Set([SUPER_CHAT_CLOSED])

/** All service IPC waits for persisted session loading and uses the same result envelope. */
export function createIpcHandler(ready: () => Promise<void>, expected?: () => WebContents | undefined): IpcHandler {
  return function handle<A extends unknown[], R>(channel: string, fn: (...args: A) => Promise<R> | R): void {
    ipcMain.handle(channel, async (event, ...args): Promise<IpcResult<R>> => {
      try {
        // Render the window immediately, but never let an IPC request race persisted login loading.
        await ready()
        if (expected && (event.sender !== expected() || event.sender.isDestroyed() ||
          !event.senderFrame || event.senderFrame !== event.sender.mainFrame)) throw new Error('此操作只能在主窗口进行')
        return { ok: true, data: await fn(...(args as A)) }
      } catch (err) {
        const text = err instanceof Error ? err.message : String(err)
        if (!PLAIN_ANSWERS.has(text) && (err as { logged?: unknown } | null)?.logged !== true) console.error(`[ipc ${channel}]`, err)
        return { ok: false, error: text }
      }
    })
  }
}

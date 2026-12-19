import { ipcMain, type IpcMainInvokeEvent, type WebContents } from 'electron'
import type { IpcResult } from '@shared/types'
import { SUPER_CHAT_CLOSED } from '../shared/superChatEligibility'
import { VIEW_PAGES, viewChannels, type ViewPage } from '../shared/ipcAccess'

export type IpcHandler = <A extends unknown[], R>(channel: string, fn: (...args: A) => Promise<R> | R) => void

/**
 * Refusals that are a plain answer about the room, shown to the user as such: returned like any failure, but not printed
 * as one. Matched by the whole sentence, which nothing else throws, so a real failure is never hidden by it. The payment
 * lock stays printed: the page asks before it calls, so reaching it says something got past that. An error marked `logged` was
 * printed where it happened and is not printed twice.
 */
const PLAIN_ANSWERS = new Set([SUPER_CHAT_CLOSED])

export type IpcPage = 'main' | ViewPage

/** Which page each window's contents is, set where the window is made and before its page loads. */
const pages = new WeakMap<WebContents, IpcPage>()
const allowed = new Map<ViewPage, ReadonlySet<string>>(VIEW_PAGES.map(page => [page, viewChannels(page)]))
/** A refused channel is logged once per page, so a page that keeps asking cannot fill the log. */
const reported = new WeakMap<WebContents, Set<string>>()
export const MAIN_WINDOW_ONLY = '此操作只能在主窗口进行'

export function markIpcPage(contents: WebContents, page: IpcPage): void { pages.set(contents, page) }

/**
 * Every invoke passes here first. The main window's page may call everything; the overlay only what it uses
 * (shared/ipcAccess.ts). The picture window and the overlay's picture are documents of the main page and call through
 * it. Anything else (a page no window marked, a frame inside a page, one already gone) nothing. Returns the refusal,
 * after logging it.
 */
export function ipcRefusal(event: Pick<IpcMainInvokeEvent, 'sender' | 'senderFrame'>, channel: string): string | undefined {
  const sender = event.sender as WebContents | undefined
  const page = sender ? pages.get(sender) : undefined
  const ok = !!sender && !!page && !sender.isDestroyed() && !!event.senderFrame && event.senderFrame === sender.mainFrame &&
    (page === 'main' || allowed.get(page)!.has(channel))
  if (ok) return undefined
  if (sender) {
    const seen = reported.get(sender) ?? new Set<string>()
    reported.set(sender, seen)
    if (!seen.has(channel)) {
      seen.add(channel)
      console.error(`[ipc ${channel}] 已拒绝：${page ? `${page} 页面不能调用` : '不是应用自己的页面'}`)
    }
  }
  return MAIN_WINDOW_ONLY
}

/** All service IPC waits for persisted session loading and uses the same result envelope. */
export function createIpcHandler(ready: () => Promise<void>, expected?: () => WebContents | undefined): IpcHandler {
  return function handle<A extends unknown[], R>(channel: string, fn: (...args: A) => Promise<R> | R): void {
    ipcMain.handle(channel, async (event, ...args): Promise<IpcResult<R>> => {
      const refused = ipcRefusal(event, channel)
      if (refused) return { ok: false, error: refused }
      try {
        // Render the window immediately, but never let an IPC request race persisted login loading.
        await ready()
        if (expected && (event.sender !== expected() || event.sender.isDestroyed() ||
          !event.senderFrame || event.senderFrame !== event.sender.mainFrame)) throw new Error(MAIN_WINDOW_ONLY)
        return { ok: true, data: await fn(...(args as A)) }
      } catch (err) {
        const text = err instanceof Error ? err.message : String(err)
        if (!PLAIN_ANSWERS.has(text) && (err as { logged?: unknown } | null)?.logged !== true) console.error(`[ipc ${channel}]`, err)
        return { ok: false, error: text }
      }
    })
  }
}

/** For handlers that need the event (who asked) and answer in the envelope themselves: the same page check first. */
export function handleWithEvent(channel: string, fn: (event: IpcMainInvokeEvent, ...args: any[]) => IpcResult<unknown> | Promise<IpcResult<unknown>>): void {
  ipcMain.handle(channel, (event, ...args) => {
    const refused = ipcRefusal(event, channel)
    return refused ? { ok: false, error: refused } : fn(event, ...args)
  })
}

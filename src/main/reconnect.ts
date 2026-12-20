const MAX_BACKOFF_MS = 30_000
const RISK_BACKOFF_MS = 120_000
const MAX_RISK_BACKOFF_MS = 480_000
/** Refused for asking too often (risk control, HTTP 412/429): asking again every 30 s per room only prolongs it. */
export const RISK_CODES: ReadonlySet<number> = new Set([-352, -412, 412, 429])

/**
 * How long to wait before reconnect number `attempt` (0 is the first). The wait is spread by ±30 %: after a network
 * drop every open room fails in the same second, and without the spread they would all ask for a token together at
 * each step. A refusal for asking too often waits minutes instead, growing to eight.
 */
export function reconnectDelay(attempt: number, refused: boolean, random = Math.random()): number {
  const base = refused ? Math.min(MAX_RISK_BACKOFF_MS, RISK_BACKOFF_MS * 2 ** attempt) : Math.min(MAX_BACKOFF_MS, 1000 * 2 ** attempt)
  return Math.round(base * (0.7 + 0.6 * random))
}

/** A reload of the page already shown (the dev server asks for one) is the only navigation the main window accepts. */
export function samePage(current: string, target: string): boolean {
  const page = (url: string): string | undefined => { try { const parsed = new URL(url); parsed.hash = ''; return parsed.href } catch { return undefined } }
  const shown = page(current)
  return shown !== undefined && shown !== 'about:blank' && shown === page(target)
}

/**
 * Whether a main-frame navigation that has just started replaces the page. Electron emits `did-start-navigation` before
 * `will-navigate`, also for a navigation app-window.ts then refuses there (a file dropped on the window, a stray link):
 * that page stays, and nothing that goes with it may end. The first load (nothing shown yet) and a reload of the page
 * shown, the only ones that go ahead, pass.
 */
export function replacesPage(contents: { getURL(): string }, url: string): boolean {
  const shown = contents.getURL()
  return !shown || samePage(shown, url)
}

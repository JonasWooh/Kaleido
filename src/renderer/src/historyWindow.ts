import type { HistorySearchHit, HistorySearchQuery, HistorySearchResult } from '@shared/history'

/** Keep the current page and three neighbours. Everything else is read by sequence, never by offset. */
export const HISTORY_HIT_LIMIT = 200
interface Edge { cursor: number; reached?: number; idle?: boolean }
export interface HistoryWindow {
  query: HistorySearchQuery
  hits: HistorySearchHit[]
  indexing: boolean
  /** The newest match at the original read. Later writes must not move the top when paging back. */
  newest?: number
  older?: Edge
  newer?: Edge
}

export function joinHistoryPage(query: HistorySearchQuery, page: HistorySearchResult, previous?: HistoryWindow, newer = false): HistoryWindow {
  const old = previous?.hits ?? []
  const combined = newer ? page.hits.concat(old) : old.concat(page.hits)
  const dropped = combined.length > HISTORY_HIT_LIMIT
  const hits = dropped ? newer ? combined.slice(0, HISTORY_HIT_LIMIT) : combined.slice(-HISTORY_HIT_LIMIT) : combined
  const cursor = newer ? page.after : page.before
  const edge = page.hasMore && cursor !== undefined ? { cursor, reached: page.reached, idle: !page.hits.length } : undefined
  return {
    query, hits, indexing: page.indexing, newest: previous?.newest ?? hits[0]?.seq,
    older: !newer ? edge : dropped ? { cursor: hits[hits.length - 1].seq } : previous?.older,
    newer: newer ? edge : dropped ? { cursor: hits[0].seq } : previous?.newer,
  }
}

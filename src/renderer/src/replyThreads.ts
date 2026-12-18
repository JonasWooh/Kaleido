import type { ReplyItem } from '@shared/dynamics'

/** The replies under one comment on the comments page, as far as they were read. `page` 0: none read yet. */
export interface Thread { items: ReplyItem[]; page: number; hasMore: boolean; total: number; open: boolean; loading: boolean; error?: string }

/**
 * The thread after the user's own reply `created` was published under `root`. A thread never read shows the preview
 * with the new reply at its end and still offers the rest (更多回复 then reads from the first page); a thread read
 * before keeps its place.
 */
export function threadWithReply(thread: Thread | undefined, root: ReplyItem | undefined, created: ReplyItem): Thread {
  const read = thread !== undefined && thread.page > 0
  // An unread thread that already holds items holds the preview plus the user's earlier replies; keep them.
  const before = read || thread?.items.length ? thread!.items : root?.preview ?? []
  return {
    items: [...before.filter(item => item.id !== created.id), created],
    page: read ? thread.page : 0,
    hasMore: read ? thread.hasMore : (root?.replies ?? 0) > before.length,
    total: (thread?.total ?? root?.replies ?? 0) + 1,
    open: true, loading: false,
  }
}

import type { ReplyChildPage, ReplyItem } from '@shared/dynamics'

/**
 * The replies under one comment on the comments page, as far as they were read. `page` 0: none read yet, `items` is the
 * preview. `own`: the user's replies published here, shown after `items` while no page read so far holds them.
 */
export interface Thread { items: ReplyItem[]; own?: ReplyItem[]; page: number; hasMore: boolean; total: number; open: boolean; loading: boolean; error?: string }

/** What the thread shows: the pages read (or the preview), then the user's own replies that none of them holds. */
export function threadReplies(thread: Thread): ReplyItem[] {
  const own = thread.own?.filter(reply => !thread.items.some(item => item.id === reply.id))
  return own?.length ? [...thread.items, ...own] : thread.items
}

/**
 * The thread after the user's own reply `created` was published under `root`. A thread never read shows the preview
 * with the new reply at its end and still offers the rest (更多回复 then reads from the first page); a thread read
 * before keeps its place.
 */
export function threadWithReply(thread: Thread | undefined, root: ReplyItem | undefined, created: ReplyItem): Thread {
  const read = thread !== undefined && thread.page > 0
  // An unread thread that already holds items holds the preview; keep it with the user's earlier replies.
  const items = read || thread?.items.length ? thread!.items : root?.preview ?? []
  const earlier = (thread?.own ?? []).filter(item => item.id !== created.id)
  const shown = items.length + earlier.filter(reply => !items.some(item => item.id === reply.id)).length
  return {
    items, own: [...earlier, created],
    page: read ? thread.page : 0,
    hasMore: read ? thread.hasMore : (root?.replies ?? 0) > shown,
    total: (thread?.total ?? root?.replies ?? 0) + 1,
    open: true, loading: false,
  }
}

/**
 * The thread once `page` of its replies came. The first page replaces the preview (or a reread from the start), later
 * pages add what is new. Bilibili lists replies oldest first, so the user's own replies are usually on a page not read
 * yet: they stay, after the rest, until that page brings them.
 */
export function threadWithPage(thread: Thread | undefined, page: number, result: ReplyChildPage, total: number): Thread {
  const before = page === 1 ? [] : thread?.items ?? []
  return {
    items: [...before, ...result.items.filter(next => !before.some(item => item.id === next.id))],
    ...(thread?.own ? { own: thread.own } : {}),
    page, hasMore: result.hasMore, total: result.total || total, open: true, loading: false,
  }
}

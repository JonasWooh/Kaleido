import type { DynamicItem } from '@shared/dynamics'
import { MessageCircle, ThumbsUp } from '@icons'
import { useEffect, useRef, useState } from 'react'
import { compactCount } from './compactCount'
import { errorMessage, toast } from './toasts'

/**
 * Like for a dynamic. The click shows at once; the cached card catches up when the main process publishes, and the
 * local value is dropped only then, so the number never flickers back. A failed request puts it back as it was.
 */
export function DynamicLikeButton({ item }: { item: DynamicItem }) {
  const stat = item.stat
  const [override, setOverride] = useState<{ liked: boolean; like: number }>()
  const [busy, setBusy] = useState(false)
  const [pop, setPop] = useState(0)
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  useEffect(() => { if (override && stat?.liked === override.liked) setOverride(undefined) }, [stat?.liked, stat?.like])
  const liked = override?.liked ?? stat?.liked ?? false
  const count = override?.like ?? stat?.like

  async function toggle(): Promise<void> {
    if (busy) return
    setBusy(true)
    try {
      let current = { liked, like: count ?? 0 }
      // A card cached before counts were kept: ask first, so a like already given is not taken back by mistake.
      if (!stat && !override) {
        const fresh = await window.api.dynamics.detail(item.id)
        current = { liked: fresh.stat?.liked ?? false, like: fresh.stat?.like ?? 0 }
        if (current.liked) { if (alive.current) setOverride(current); return }
      }
      const next = !current.liked
      if (alive.current) { setOverride({ liked: next, like: Math.max(0, current.like + (next ? 1 : -1)) }); if (next) setPop(value => value + 1) }
      await window.api.dynamics.like(item.id, next)
    } catch (error) {
      if (alive.current) setOverride(undefined)
      toast(`点赞没有成功：${errorMessage(error)}`)
    } finally { if (alive.current) setBusy(false) }
  }

  return <button type="button" className="dynamic-action dynamic-like" aria-pressed={liked} disabled={busy && !override}
    aria-label={`${liked ? '取消点赞' : '点赞'}${count ? `，${count} 个赞` : ''}`} title={liked ? '取消点赞' : '点赞'} onClick={() => void toggle()}>
    <ThumbsUp key={pop} size={14} aria-hidden className={pop && liked ? 'is-popping' : undefined}/>
    <span>{count ? compactCount(count) : '点赞'}</span>
  </button>
}

export function DynamicCommentButton({ item, onOpen }: { item: DynamicItem; onOpen: (item: DynamicItem) => void }) {
  const count = item.stat?.comment
  return <button type="button" className="dynamic-action" aria-label={`评论${count ? `，${count} 条` : ''}`} title="查看评论" onClick={() => onOpen(item)}>
    <MessageCircle size={14} aria-hidden/><span>{count ? compactCount(count) : '评论'}</span>
  </button>
}

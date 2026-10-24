import { ChevronDown, History, Zap } from 'lucide-react'
import { type CSSProperties, useEffect, useMemo, useState } from 'react'
import { formatCny, SuperChatCard } from './ChatItem'
import { type PinnedSuperChat, splitSuperChats, superChatColors, superChatRemaining } from './superChats'

/**
 * SCs pinned above the chat like on the web: a strip of amount chips (larger amounts first, newer first within
 * an amount) whose two-tone background drains as the display time runs out. Clicking a chip opens that SC; when
 * its time is over (or it is deleted) it moves into a collapsible history kept for this run of the app.
 */
export function SuperChatBoard({ superChats }: { superChats: PinnedSuperChat[] }) {
  const [now, setNow] = useState(Date.now)
  const [openId, setOpenId] = useState<string>()
  const [historyOpen, setHistoryOpen] = useState(false)
  const { active, history } = useMemo(() => splitSuperChats(superChats, now), [superChats, now])
  const hasActive = active.length > 0
  const open = active.find((item) => item.event.id === openId)

  // Re-evaluate on arrival, then tick once a second only while something is counting down.
  useEffect(() => setNow(Date.now()), [superChats])
  useEffect(() => {
    if (!hasActive) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [hasActive])

  if (superChats.length === 0) return null

  return (
    <section className="sc-board" aria-label="醒目留言">
      <div className="sc-board-head">
        <span className="sc-board-label"><Zap size={13} aria-hidden />SC</span>
        <div className="sc-chips" role="list">
          {hasActive ? active.map(({ event }) => {
            const colors = superChatColors(event)
            return (
              <button key={event.id} type="button" role="listitem" className="sc-chip"
                aria-pressed={event.id === openId} aria-label={`${formatCny(event.price)} ${event.uname} 的醒目留言`}
                title={`${event.uname}：${event.text}`}
                style={{ '--chip-fill': colors.body, '--chip-rest': colors.header,
                  '--chip-ratio': superChatRemaining(event, now) } as CSSProperties}
                onClick={() => setOpenId((id) => (id === event.id ? undefined : event.id))}>
                {formatCny(event.price)}
              </button>
            )
          }) : <span className="sc-idle">暂无进行中的醒目留言</span>}
        </div>
        {history.length > 0 && (
          <button type="button" className="sc-history-toggle" aria-expanded={historyOpen} title="本次运行的历史 SC"
            onClick={() => setHistoryOpen((v) => !v)}>
            <History size={13} aria-hidden />历史<span className="sc-count">{history.length}</span>
            <ChevronDown size={14} className="chevron" aria-hidden />
          </button>
        )}
      </div>

      {open && (
        <ol className="sc-detail">
          <SuperChatCard event={open.event} mode="pinned" now={now} />
        </ol>
      )}

      {historyOpen && history.length > 0 && (
        <ol className="sc-history-list">
          {history.map(({ event, deleted }) => <SuperChatCard key={event.id} event={event} mode="history" now={now} deleted={deleted} />)}
        </ol>
      )}
    </section>
  )
}

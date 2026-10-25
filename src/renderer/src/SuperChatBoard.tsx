import { ChevronDown, History, Zap } from 'lucide-react'
import { type CSSProperties, useEffect, useMemo, useRef, useState } from 'react'
import { formatCny, SuperChatCard } from './ChatItem'
import { compareSuperChats, type PinnedSuperChat, splitSuperChats, superChatColors, superChatEndsAt, superChatRemaining, superChatStartsAt } from './superChats'
import { useFlip } from './useFlip'

/** Matches the sc-chip-out animation in styles.css. */
const CHIP_EXIT_MS = 220

/**
 * SCs pinned above the chat like on the web: a strip of amount chips (larger amounts first, newer first within
 * an amount) whose two-tone background drains as the display time runs out. Clicking a chip opens that SC; when
 * its time is over (or it is deleted) it shrinks out of the strip into a collapsible history kept for this run.
 */
export function SuperChatBoard({ superChats }: { superChats: PinnedSuperChat[] }) {
  const [now, setNow] = useState(Date.now)
  const [openId, setOpenId] = useState<string>()
  const [historyOpen, setHistoryOpen] = useState(false)
  const { active, history } = useMemo(() => splitSuperChats(superChats, now), [superChats, now])
  const hasActive = active.length > 0
  const open = active.find((item) => item.event.id === openId)
  // Chips that just left the active set stay briefly with an exit animation; the others then slide over (FLIP).
  // The removal timer is not cancelled by later changes, so a busy strip cannot keep a chip around.
  const [exiting, setExiting] = useState<PinnedSuperChat[]>([])
  const previousActive = useRef(active)
  useEffect(() => {
    const ids = new Set(active.map(({ event }) => event.id))
    const gone = previousActive.current.filter(({ event }) => !ids.has(event.id))
    previousActive.current = active
    if (!gone.length || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    setExiting((list) => [...list, ...gone])
    setTimeout(() => setExiting((list) => list.filter((item) => !gone.includes(item))), CHIP_EXIT_MS)
  }, [active])
  const shown = useMemo(() => [...active, ...exiting.filter((item) => !active.some((a) => a.event.id === item.event.id))].sort(compareSuperChats),
    [active, exiting])
  const chipShownAt = useRef(new Map<string, number>())
  useEffect(() => {
    const ids = new Set(shown.map(({ event }) => event.id))
    for (const id of chipShownAt.current.keys()) if (!ids.has(id)) chipShownAt.current.delete(id)
  })
  const chipsRef = useRef<HTMLDivElement>(null)
  useFlip(chipsRef, '.sc-chip', 'scId', shown.map(({ event }) => event.id).join(','), 220)

  // Chips drain through a CSS animation; React only wakes when the next SC ends (to move it to history), and once a
  // second while an SC is open for its countdown text.
  const nextEnd = hasActive ? Math.min(...active.map(({ event }) => superChatEndsAt(event))) : 0
  useEffect(() => setNow(Date.now()), [superChats])
  useEffect(() => {
    if (!nextEnd) return
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, nextEnd - Date.now()) + 20)
    return () => clearTimeout(timer)
  }, [nextEnd, now])
  useEffect(() => {
    if (!open) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [Boolean(open)])

  if (superChats.length === 0) return null

  return (
    <section className="sc-board" aria-label="醒目留言">
      <div className="sc-board-head">
        <span className="sc-board-label"><Zap size={13} aria-hidden />SC</span>
        <div className="sc-chips" role="list" ref={chipsRef}>
          {shown.length ? shown.map(({ event }) => {
            const leaving = !active.some((item) => item.event.id === event.id)
            const colors = superChatColors(event)
            const startsAt = superChatStartsAt(event)
            const total = Math.max(1, superChatEndsAt(event) - startsAt)
            // A chip's animation starts when its element is created; existing chips never move (their sort keys are
            // fixed), so the share used at that moment stays the right offset for the element's whole life.
            let shownAt = chipShownAt.current.get(event.id)
            if (shownAt === undefined) chipShownAt.current.set(event.id, shownAt = Date.now())
            return (
              <button key={event.id} type="button" role="listitem" className={`sc-chip ${leaving ? 'is-leaving' : ''}`} data-sc-id={event.id}
                disabled={leaving} aria-hidden={leaving || undefined}
                aria-pressed={event.id === openId} aria-label={`${formatCny(event.price)} ${event.uname} 的醒目留言`}
                title={`${event.uname}：${event.text}`}
                // `--chip-ratio` is the static value (used if animations are off); the drain animation starts from
                // the share already used, via a negative delay, and runs to the end without React re-rendering.
                style={{ '--chip-fill': colors.body, '--chip-rest': colors.header,
                  '--chip-ratio': superChatRemaining(event, now),
                  '--chip-duration': `${total}ms`, '--chip-delay': `${-Math.max(0, shownAt - startsAt)}ms` } as CSSProperties}
                onClick={() => setOpenId((id) => (id === event.id ? undefined : event.id))}>
                {formatCny(event.price)}
              </button>
            )
          }) : <span className="sc-idle">暂无 SC</span>}
        </div>
        {history.length > 0 && (
          <button type="button" className="sc-history-toggle" aria-expanded={historyOpen} title="本次打开后结束或被删除的 SC"
            onClick={() => setHistoryOpen((v) => !v)}>
            {/* Keyed by the count, so it bumps whenever an SC moves into history. */}
            <History size={13} aria-hidden />历史<span key={history.length} className="sc-count">{history.length}</span>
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

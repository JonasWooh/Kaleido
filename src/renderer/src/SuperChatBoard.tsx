import { Segmented } from './Segmented'
import { ChevronDown, History, Zap } from '@icons'
import { type CSSProperties, memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { cnyFigure, formatCny, SuperChatCard } from './ChatItem'
import { Yen } from './Yen'
import { compareSuperChats, type PinnedSuperChat, sortSuperChatHistory, splitSuperChats, superChatColors, superChatEndsAt, superChatRemaining, superChatStartsAt } from './superChats'
import { useFlip } from './useFlip'
import { usePresence } from './usePresence'
import { useDismissable } from './dismissStack'

/** Matches the sc-chip-out animation in styles.css. */
const CHIP_EXIT_MS = 220
/** Matches the height transition of `.sc-detail` and `.sc-history-panel`. */
const SC_FOLD_EXIT_MS = 200
const HISTORY_SORTS = [{ value: 'price', label: '金额', title: '金额大的在前' }, { value: 'time', label: '时间', title: '最新发送的在前' }] as const
type HistorySort = typeof HISTORY_SORTS[number]['value']

/** Cards slide from their old place when the order changes, so switching reads as a re-sort rather than a new list. */
function useHistoryReorder(list: { current: HTMLOListElement | null }, order: HistorySort, ids: string, visible: boolean): void {
  const tops = useRef(new Map<string, number>()), lastOrder = useRef(order)
  useLayoutEffect(() => {
    const element = list.current
    if (!element) { tops.current.clear(); lastOrder.current = order; return }
    const reordered = lastOrder.current !== order
    lastOrder.current = order
    if (reordered) element.scrollTop = 0
    const rows = [...element.querySelectorAll<HTMLElement>(':scope > [data-event-id]')]
    const next = new Map(rows.map(row => [row.dataset.eventId!, row.offsetTop]))
    if (reordered && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const viewport = element.getBoundingClientRect()
      // Only visible cards need a transition. Read their bounds before starting any animations.
      const visibleRows = rows.filter(row => { const rect = row.getBoundingClientRect(); return rect.bottom > viewport.top && rect.top < viewport.bottom })
      for (const row of visibleRows) {
        const before = tops.current.get(row.dataset.eventId!), after = next.get(row.dataset.eventId!)!
        if (before !== undefined && before !== after) row.animate([{ transform: `translateY(${before - after}px)` }, { transform: 'none' }], { duration: 280, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' })
      }
    }
    tops.current = next
  }, [list, order, ids, visible])
}

/**
 * SCs pinned above the chat like on the web: a strip of amount chips (larger amounts first, newer first within
 * an amount) whose two-tone background drains as the display time runs out. Clicking a chip opens that SC; when
 * its time is over (or it is deleted) it shrinks out of the strip into a collapsible history kept for this run.
 */
export const SuperChatBoard = memo(function SuperChatBoard({ superChats, historySort, onHistorySort }: { superChats: PinnedSuperChat[]; historySort: HistorySort; onHistorySort: (order: HistorySort) => void }) {
  const [now, setNow] = useState(Date.now)
  const [openId, setOpenId] = useState<string>()
  const [historyOpen, setHistoryOpen] = useState(false)
  const { active, history } = useMemo(() => splitSuperChats(superChats, now, { sortHistory: false }), [superChats, now])
  // Both folds stay mounted while they close, so the chat below is not released in one jump.
  const historyFold = usePresence(historyOpen && history.length > 0, SC_FOLD_EXIT_MS)
  const sortedHistory = useMemo(() => historyFold.mounted ? sortSuperChatHistory(history, historySort) : [], [history, historySort, historyFold.mounted])
  const historyList = useRef<HTMLOListElement>(null)
  useHistoryReorder(historyList, historySort, sortedHistory.map(({ event }) => event.id).join(','), historyOpen)
  const hasActive = active.length > 0
  const activeIds = useMemo(() => new Set(active.map(({ event }) => event.id)), [active])
  const open = active.find((item) => item.event.id === openId)
  const detailFold = usePresence(open !== undefined, SC_FOLD_EXIT_MS)
  // The SC being folded away may already have left the strip (it ended); keep showing it until the fold is done.
  const lastOpen = useRef(open)
  if (open) lastOpen.current = open
  const detail = open ?? (detailFold.closing ? lastOpen.current : undefined)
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
  const shown = useMemo(() => [...active, ...exiting.filter((item) => !activeIds.has(item.event.id))].sort(compareSuperChats),
    [active, activeIds, exiting])
  const chipShownAt = useRef(new Map<string, number>())
  useEffect(() => {
    const ids = new Set(shown.map(({ event }) => event.id))
    for (const id of chipShownAt.current.keys()) if (!ids.has(id)) chipShownAt.current.delete(id)
  })
  const chipsRef = useRef<HTMLDivElement>(null)
  const detailRef = useRef<HTMLOListElement>(null)
  const detailOpen = open !== undefined
  useEffect(() => {
    if (!detailOpen) return
    const close = (): void => setOpenId(undefined)
    const outside = (event: MouseEvent): void => {
      const target = event.target
      if (!(target instanceof Element) || detailRef.current?.contains(target)) return
      // A chip in this room handles its own toggle or switch. Let other controls receive the click before
      // the folding card moves the list under the pointer.
      if (chipsRef.current?.contains(target) && target.closest('.sc-chip')) return
      close()
    }
    document.addEventListener('click', outside, true)
    window.addEventListener('blur', close)
    return () => {
      document.removeEventListener('click', outside, true)
      window.removeEventListener('blur', close)
    }
  }, [detailOpen])
  // Esc closes it in the app's order (dismissStack.ts). Focus inside the card goes back to its chip, not to the page.
  useDismissable(detailOpen, () => {
    const id = openId
    setOpenId(undefined)
    if (id && detailRef.current?.contains(document.activeElement)) chipsRef.current?.querySelector<HTMLElement>(`[data-sc-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true })
  })
  useFlip(chipsRef, '.sc-chip', 'scId', shown.map(({ event }) => event.id).join(','), 220)

  // CSS drains the chips. The board only needs another clock update when an SC ends.
  const nextEnd = hasActive ? Math.min(...active.map(({ event }) => superChatEndsAt(event))) : 0
  useEffect(() => setNow(Date.now()), [superChats])
  useEffect(() => {
    if (!nextEnd) return
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, nextEnd - Date.now()) + 20)
    return () => clearTimeout(timer)
  }, [nextEnd, now])

  if (superChats.length === 0) return null

  return (
    <section className="sc-board" aria-label="醒目留言">
      <div className="sc-board-head">
        <span className="sc-board-label"><Zap size={14} aria-hidden />SC</span>
        {/* Plain buttons: a list role on each would hide that they can be pressed and whether their SC is open. */}
        <div className="sc-chips" ref={chipsRef}>
          {shown.length ? shown.map(({ event }) => {
            const leaving = !activeIds.has(event.id)
            const colors = superChatColors(event)
            const startsAt = superChatStartsAt(event)
            const total = Math.max(1, superChatEndsAt(event) - startsAt)
            // A chip's animation starts when its element is created; existing chips never move (their sort keys are
            // fixed), so the share used at that moment stays the right offset for the element's whole life.
            let shownAt = chipShownAt.current.get(event.id)
            if (shownAt === undefined) chipShownAt.current.set(event.id, shownAt = Date.now())
            return (
              <button key={event.id} type="button" className={`sc-chip ${leaving ? 'is-leaving' : ''}`} data-sc-id={event.id}
                disabled={leaving} aria-hidden={leaving || undefined}
                aria-expanded={event.id === openId} aria-label={`${formatCny(event.price)} ${event.uname} 的醒目留言`}
                title={`${event.uname}：${event.text}`}
                // `--chip-ratio` is the static value (used if animations are off); the drain animation starts from
                // the share already used, via a negative delay, and runs to the end without React re-rendering.
                style={{ '--chip-fill': colors.body, '--chip-rest': colors.header,
                  '--chip-ratio': superChatRemaining(event, now),
                  '--chip-duration': `${total}ms`, '--chip-delay': `${-Math.max(0, shownAt - startsAt)}ms` } as CSSProperties}
                onClick={() => setOpenId((id) => (id === event.id ? undefined : event.id))}>
                <span><Yen/>{cnyFigure(event.price)}</span>
              </button>
            )
          }) : <span className="sc-idle">暂无 SC</span>}
        </div>
        {history.length > 0 && (
          <button type="button" className="sc-history-toggle" aria-expanded={historyOpen} title="本次打开后结束或被删除的 SC"
            onClick={() => setHistoryOpen((v) => !v)}>
            {/* Keyed by the count, so it bumps whenever an SC moves into history. */}
            <History size={14} aria-hidden />历史<span key={history.length} className="sc-count">{history.length}</span>
            <ChevronDown size={14} className="chevron" aria-hidden />
          </button>
        )}
      </div>

      {detail && (
        <ol ref={detailRef} className="sc-detail" data-closing={detailFold.closing || undefined} inert={detailFold.closing}>
          <PinnedSuperChatDetail key={detail.event.id} item={detail} running={!detailFold.closing} />
        </ol>
      )}

      {historyFold.mounted && history.length > 0 && (
        <div className="sc-history-panel" data-closing={historyFold.closing || undefined} inert={historyFold.closing}>
          {history.length > 1 && <div className="sc-sort-row">
            <span>排序</span>
            <Segmented small className="sc-sort" label="历史 SC 排序" value={historySort} options={HISTORY_SORTS} onChange={onHistorySort}/>
          </div>}
          <ol className="sc-history-list" ref={historyList}>
            {sortedHistory.map(({ event, deleted }) => <SuperChatCard key={event.id} event={event} mode="history" deleted={deleted} />)}
          </ol>
        </div>
      )}
    </section>
  )
})

function PinnedSuperChatDetail({ item, running }: { item: PinnedSuperChat; running: boolean }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [running])
  return <SuperChatCard event={item.event} mode="pinned" now={now} />
}

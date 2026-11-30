import type { DisplayPreferences } from '@shared/community'
import { giftPlacement } from '@shared/giftDisplay'
import type { GiftEvent } from '@shared/types'
import { type CSSProperties, memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { displayFilter } from './displayPreferences'
import { onRoomEvents } from './roomEvents'
import { ageLines, enqueue, mergeIntoLines, nextAgeAt, pushLine, TICKER_PUSH_MS, tickerLine, type TickerLine } from './giftTickerLines'

/**
 * Brief gift hints, floating over the top of the chat. It never takes clicks or layout space, is capped at about
 * 1.3 danmaku rows however small the window is, and every line fades on its own timer.
 */
export const GiftTicker = memo(function GiftTicker({ roomId, selfUid, preferences, inactive }: {
  roomId: number; selfUid: number; preferences: DisplayPreferences; inactive?: boolean
}) {
  const [lines, setLines] = useState<readonly TickerLine[]>([])
  // The source of truth for the timers below; state only draws it.
  const current = useRef<readonly TickerLine[]>(lines)
  const commit = useCallback((next: readonly TickerLine[]) => {
    if (next !== current.current) { current.current = next; setLines(next) }
  }, [])
  const enabled = preferences.giftTicker && !inactive
  const { giftTickerFree, giftTickerSeconds: seconds, giftDisplayMode, giftInlineMinGold, blockedKeywords, blockedUsers } = preferences

  useLayoutEffect(() => {
    if (current.current.length) commit([])
    if (!enabled) return
    const filter = displayFilter(preferences)
    const routing = { giftDisplayMode, giftInlineMinGold, giftTicker: enabled, giftTickerFree }
    let waiting: TickerLine[] = [], lastPush = 0, turn: ReturnType<typeof setTimeout> | undefined
    const pump = (): void => {
      clearTimeout(turn); turn = undefined
      if (!waiting.length) return
      const wait = lastPush + TICKER_PUSH_MS - Date.now()
      if (wait > 0) { turn = setTimeout(pump, wait); return }
      const [next, ...rest] = waiting
      waiting = rest; lastPush = Date.now()
      // The wait must not eat into the time the line is on screen.
      commit(pushLine(current.current, { ...next, expiresAt: lastPush + seconds * 1000 }))
      if (waiting.length) turn = setTimeout(pump, TICKER_PUSH_MS)
    }
    const off = onRoomEvents(({ events }) => {
      const gifts = events.filter((event): event is GiftEvent => event.kind === 'gift')
      if (!gifts.length) return
      const now = Date.now()
      let next = current.current
      for (const gift of gifts) {
        if (giftPlacement(gift, selfUid, routing) !== 'ticker' || !filter.event(gift)) continue
        const merged = mergeIntoLines(next, gift, now, seconds)
        if (merged === next) waiting = enqueue(waiting, tickerLine(gift, now, seconds))
        next = merged
      }
      commit(next)
      pump()
    }, roomId)
    return () => { off(); clearTimeout(turn) }
  }, [roomId, selfUid, enabled, giftTickerFree, giftDisplayMode, giftInlineMinGold, seconds, blockedKeywords, blockedUsers, commit])

  useEffect(() => {
    const at = nextAgeAt(lines)
    if (at === undefined) return
    const timer = setTimeout(() => commit(ageLines(current.current, Date.now())), Math.max(0, at - Date.now()) + 10)
    return () => clearTimeout(timer)
  }, [lines, commit])

  if (!lines.length) return null
  return <div className="gift-ticker" aria-hidden="true">
    {lines.map((line, index) => <div key={line.key} className={`gift-ticker-line${line.leaving ? ' is-leaving' : ''}`} data-price-tier={line.priceTier} style={{ '--i': index } as CSSProperties}>
      <span className="gift-ticker-name">{line.name}</span>
      <span className="gift-ticker-rest">赠送了 <b>{line.gift}</b> <span key={line.num} className="gift-ticker-count">×{line.num}</span></span>
    </div>)}
  </div>
})

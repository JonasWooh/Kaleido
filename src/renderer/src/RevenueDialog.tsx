import type { GiftOption, GiftTab, RevenueQuote, RevenueReceipt, RevenueRequest, RevenueSource, RoomInfo, SuperChatTier } from '@shared/types'
import { Yen } from './Yen'
import { amountMatches, formatGold, paymentChecks, yuan } from '@shared/money'
import { customSuperChat, isDailySuperChatTier, superChatBlockedReason, superChatEligibilityLabel, SUPER_CHAT_CLOSED } from '@shared/superChatEligibility'
import { AlarmClock, ExternalLink } from '@icons'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { RevenueFrame } from './RevenuePanel'
import type { CachedCatalog, Catalogs, RevenueCatalogCache } from './revenueCatalog'
import { beginPayment } from './paymentGuard'
import { usePaymentLock } from './paymentLock'
import { ScReservationSetup } from './ScReservationSetup'
import { GiftImage } from './ThumbnailImage'
import { useSwapIn } from './useSwapIn'
import { superChatTierStyle as tierStyle } from './superChats'

const message = (error: unknown): string => error instanceof Error ? error.message : String(error)
const duration = (seconds: number): string => seconds < 60 || seconds % 60 ? `${seconds} 秒`
  : seconds < 3600 || seconds % 3600 ? `${seconds / 60} 分钟` : `${seconds / 3600} 小时`
/** Shown before the first gold catalog arrives; replaced by the server's 礼物 / 粉丝团 / 航海 pages. */
const DEFAULT_GOLD_TABS: GiftTab[] = [{ id: 'gift', name: '礼物', giftIds: [] }]
/** A cached tab older than this is shown at once and re-read in the background; payments re-read on the server anyway. */
const STALE_MS = 30_000
/** The user confirmed offline SC by a real order on 2026-11-06. It stays a warning: the server still decides each order. */
const OFFLINE_SC_WARNING = '主播未开播，发送 SC 可能被 B 站拒绝，或主播无法看到。'

interface Props {
  room: RoomInfo
  uid: number
  profile?: { uname: string; face?: string }
  initialSource: RevenueSource
  initialRead: Promise<CachedCatalog | undefined>
  cache: RevenueCatalogCache
  frame: RevenueFrame
}

export function RevenueDialog({ room, uid, profile, initialSource, initialRead, cache, frame }: Props) {
  const payments = usePaymentLock()
  const [source, setSource] = useState(initialSource)
  const [page, setPage] = useState(() => cache.snapshot().gold?.value.tabs[0]?.id ?? 'gift')
  const [goldTabs, setGoldTabs] = useState(() => cache.snapshot().gold?.value.tabs.length ? cache.snapshot().gold!.value.tabs : DEFAULT_GOLD_TABS)
  const [catalogs, setCatalogs] = useState<Catalogs>(() => cache.snapshot())
  const [pending, setPending] = useState<Partial<Record<RevenueSource, boolean>>>({ [initialSource]: true })
  const [selection, setSelection] = useState('')
  /** The gift ID of the sub-option chosen under the selected card; none means the card's own gift. */
  const [variant, setVariant] = useState<number>()
  const [quantity, setQuantity] = useState('1')
  const [text, setText] = useState('')
  /** An SC amount typed in by hand, in 电池; it takes the place of a chosen tier while it is not empty. */
  const [customText, setCustomText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  /** Why the last quiet re-read of the visible tab failed; its old content stays on screen. */
  const [refreshFailure, setRefreshFailure] = useState<string>()
  const [guardNotice, setGuardNotice] = useState<string>()
  const [quote, setQuote] = useState<RevenueQuote>()
  const [receipt, setReceipt] = useState<RevenueReceipt>()
  const [now, setNow] = useState(Date.now())
  const [amountText, setAmountText] = useState('')
  /** A snapshot of the tier and text being reserved, so a background catalog refresh cannot change them. */
  const [reserving, setReserving] = useState<{ tier: SuperChatTier; text: string }>()
  const lock = useRef(false)
  const alive = useRef(true)
  const sourceRef = useRef(initialSource)
  const requests = useRef<Record<RevenueSource, number>>({ gold: 0, bag: 0, superchat: 0 })
  const quoteRef = useRef<RevenueQuote | undefined>(undefined)
  const modal = frame.modal
  const cancelButton = useRef<HTMLButtonElement>(null)
  const title = receipt ? '赠送结果' : quote ? '确认赠送' : reserving ? '预约 SC' : source === 'superchat' ? '发送醒目留言 SC' : '赠送礼物'
  useLayoutEffect(() => { frame.canClose.current = () => !lock.current; frame.setTitle(title); frame.onSourceChange(source) }, [frame, title, source])

  // The native dialog restores focus when it closes; an unconfirmed quote is released on unmount.
  useEffect(() => {
    alive.current = true
    cancelButton.current?.focus()
    return () => { alive.current = false; if (quoteRef.current) void window.api.revenue.cancel(quoteRef.current.id).catch(() => {}) }
  }, [])

  useEffect(() => { cancelButton.current?.focus() }, [quote, receipt])

  const store = (target: RevenueSource, entry: CachedCatalog) => {
    const value = entry.value
    setCatalogs((current) => ({ ...current, [target]: entry }))
    if (value.source === 'gold' && value.tabs.length) {
      setGoldTabs(value.tabs)
      setPage((current) => value.tabs.some((tab) => tab.id === current) ? current : value.tabs[0].id)
    }
  }

  /** Only the newest request per tab lands; a quiet read never reports errors (the cached view stays). */
  const load = async (target: RevenueSource, quiet = false, fresh = false, openingRead?: Promise<CachedCatalog | undefined>): Promise<boolean> => {
    const id = ++requests.current[target]
    const current = () => alive.current && id === requests.current[target]
    setPending((value) => ({ ...value, [target]: true }))
    if (sourceRef.current === target) setRefreshFailure(undefined)
    try {
      const entry = await (openingRead ?? cache.read(target, fresh))
      if (current() && entry) store(target, entry)
      return true
    } catch (err) {
      if (current() && !quiet && sourceRef.current === target) setError(message(err))
      // Only the failure is kept: the words are chosen when shown, from the page actually on screen (see refreshNotice).
      if (current() && quiet && sourceRef.current === target) setRefreshFailure(message(err))
      return false
    } finally {
      if (current()) setPending((value) => ({ ...value, [target]: false }))
    }
  }

  // Show the room/account cache on the first render, then revalidate without replacing its content.
  useEffect(() => {
    void load(initialSource, !!cache.snapshot()[initialSource], false, initialRead)
  }, [room.roomId])

  /** Re-reads the visible tab and marks the others stale (balance and bag may have changed). */
  const refresh = () => {
    setError(undefined)
    cache.invalidate()
    setCatalogs((current) => Object.fromEntries(Object.entries(current).map(([key, entry]) => [key, { ...entry, stale: true }])))
    void load(source, false, true)
  }

  useEffect(() => {
    if (!quote || receipt) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [quote, receipt])

  const cached = catalogs[source]
  const catalog = cached?.value
  const loading = !catalog && !!pending[source]
  const refreshing = !!catalog && !!pending[source]
  // Balance is shared by all tabs: show the most recently read one.
  const wallet = Object.values(catalogs).reduce<CachedCatalog | undefined>((best, entry) => !best || entry.at > best.at ? entry : best, undefined)?.value.wallet
  const card = catalog?.gifts.find((item) => `${item.id}:${item.bagId ?? 0}` === selection)
  // A card's sub-options are gifts of their own; the one chosen is what gets priced, counted and sent.
  const options: GiftOption[] = card?.variants?.length && catalog
    ? [card, ...card.variants.flatMap((item) => catalog.gifts.find((g) => g.id === item.giftId && !g.bagId) ?? [])] : []
  const gift = variant === undefined ? card : options.find((item) => item.id === variant)
  const visibleGifts: GiftOption[] = (() => {
    if (!catalog) return []
    if (source !== 'gold') return catalog.gifts
    const tab = catalog.tabs.find((item) => item.id === page) ?? catalog.tabs[0]
    if (!tab) return catalog.gifts
    const byId = new Map(catalog.gifts.map((item) => [item.id, item]))
    return tab.giftIds.flatMap((id) => byId.get(id) ?? [])
  })()
  const openingOfficial = useRef(false)
  const openOfficialPage = async (roomId: number, guard: boolean): Promise<void> => {
    if (openingOfficial.current) return
    openingOfficial.current = true
    setError(undefined)
    setSelection('')
    setVariant(undefined)
    setGuardNotice(undefined)
    try {
      await window.api.appWindow.openRoomPage(roomId)
      if (alive.current) setGuardNotice(guard ? '已在浏览器打开直播间，请在礼物栏开通大航海。' : '已在浏览器打开直播间，请在 B 站操作该礼物。')
    } catch (error) {
      if (alive.current) setError(`无法打开浏览器：${message(error)}`)
    } finally { openingOfficial.current = false }
  }
  const selectPage = (nextSource: RevenueSource, nextPage = page) => {
    if (busy) return
    setGuardNotice(undefined)
    if (nextSource !== source) {
      setSource(nextSource)
      sourceRef.current = nextSource
      setError(undefined)
      // A notice belongs to the page it was about: one asking for 刷新 must not follow onto the closed SC page.
      setRefreshFailure(undefined)
      const entry = catalogs[nextSource]
      // Cached tabs show at once; old ones re-read quietly, missing ones load (again, if a background read failed). A
      // closed SC page offers nothing to retry, so coming to it always asks again, however new the answer was.
      if (!entry) void load(nextSource)
      else if (entry.stale || entry.value.superChatClosed || Date.now() - entry.at > STALE_MS) void load(nextSource, true)
    }
    setPage(nextPage)
    setSelection('')
    setVariant(undefined)
    setCustomText('')
    setQuantity('1')
  }
  const customBatteries = /^\d{1,7}$/.test(customText.trim()) ? Number(customText.trim()) : undefined
  const custom = source === 'superchat' && catalog && customText.trim()
    ? customBatteries === undefined ? { error: '请输入电池数量（整数）' } : customSuperChat(catalog.tiers, customBatteries) : undefined
  const customTier = custom && 'tier' in custom ? custom.tier : undefined
  const tier = custom ? customTier : catalog?.tiers.find((item) => String(item.id) === selection)
  const receiptTier = receipt?.superChatTiers?.find(item => item.id === tier?.id) ?? tier
  const receiptHasEligibility = !!receiptTier && (isDailySuperChatTier(receiptTier) || !!receiptTier.eligibility)
  const count = Number(quantity)
  const validCount = Number.isSafeInteger(count) && count > 0 && !!gift && !gift.disabledReason && count <= gift.maxQuantity
  const totalGold = source === 'superchat' ? (custom ? ('totalGold' in custom ? custom.totalGold : 0) : (tier?.price ?? 0) * 1000) : source === 'gold' ? (gift?.unitGold ?? 0) * count : 0
  const balance = wallet?.gold ?? 0
  const enough = wallet !== undefined && balance >= totalGold
  const textLength = text.trim().length
  const valid = enough && (source === 'superchat' ? !!tier && !superChatBlockedReason(tier) && textLength > 0 && textLength <= tier.maxLength : validCount)
  const closed = source === 'superchat' && !!catalog?.superChatClosed
  const scEditing = source === 'superchat' && !quote && !receipt && !reserving && !!catalog && !closed
  // Worded for the page on screen, not for the shared cache a hover preload may have changed meanwhile: the closed SC
  // page has no 刷新, so it names the ways it is asked again instead.
  const refreshNotice = refreshFailure && (closed
    ? `刷新失败（${refreshFailure}），当前显示上次结果。`
    : `更新失败（${refreshFailure}），当前显示上次内容，请刷新。`)
  const expired = quote !== undefined && now >= quote.expiresAt
  const amountConfirmed = !quote?.requiresAmountInput || amountMatches(amountText, quote.totalGold)
  // The button the user actually clicks determines whether this action can pay. A later preference read cannot
  // turn a "下一步" click into a payment. The main process checks the same policy again with its own price.
  const direct = payments.uid === uid && payments.enabled && paymentChecks(payments.confirmations, totalGold).canPayDirectly

  const submitSelection = async () => {
    if (lock.current || !valid) return
    lock.current = true
    setBusy(true)
    setError(undefined)
    const release = direct ? beginPayment(room.roomId) : undefined
    try {
      const request: RevenueRequest = source === 'superchat'
        ? (customTier ? { source, roomId: room.roomId, customBatteries: customBatteries!, text } : { source, roomId: room.roomId, tierId: tier!.id, text })
        : { source, roomId: room.roomId, giftId: gift!.id, bagId: gift!.bagId, quantity: count }
      const value = await window.api.revenue.prepare(request)
      if (!alive.current || value.uid !== uid || value.room.roomId !== room.roomId || value.room.anchorUid !== room.anchorUid) {
        void window.api.revenue.cancel(value.id).catch(() => {})
        if (alive.current) setError('账号或收件主播已变化，请重新打开面板。')
        return
      }
      quoteRef.current = value
      setAmountText('')
      if (direct && value.canPayDirectly && !value.requiresAmountInput) {
        // prepare() refreshes a possibly stale catalog. Only proceed with the exact item shown at click time.
        const matches = value.source === source && value.totalGold === totalGold && (source === 'superchat'
          ? value.text === text.trim() : value.description === gift!.name && value.quantity === count && value.unitGold === gift!.unitGold)
        if (matches) {
          await submit(value, true)
          return
        }
        setError('赠送内容或金额有变化，请核对订单。')
      }
      setQuote(value)
    } catch (err) {
      const refusal = message(err)
      // SC closed since the page was read: a state of the room, not a failure. The re-read below turns the page into the
      // plain closed notice; only if that read fails too does the refusal stay on screen, over the old tiers.
      const closedNow = source === 'superchat' && refusal === SUPER_CHAT_CLOSED
      if (!closedNow) setError(refusal)
      // Reflect eligibility changes discovered while preparing; this only reads and never retries a payment.
      if (source === 'superchat' && alive.current) {
        // Quiet: keep the original failure on screen and let the user refresh explicitly if this read fails too. Fresh, so
        // a read already under way from before the refusal is not taken as the answer.
        const read = await load('superchat', true, true)
        if (closedNow && !read && alive.current && sourceRef.current === 'superchat') setError(refusal)
      }
    }
    finally { release?.(); lock.current = false; setBusy(false) }
  }

  /** A reservation refused because SC closed since the page was read: as for 下一步 above, it ends on the plain notice. */
  const reservationClosed = (refusal: string) => {
    setReserving(undefined)
    void load('superchat', true, true).then((read) => { if (!read && alive.current && sourceRef.current === 'superchat') setError(refusal) })
  }

  const edit = () => {
    if (quote) void window.api.revenue.cancel(quote.id).catch(() => {})
    quoteRef.current = undefined
    setQuote(undefined)
    refresh()
  }

  const confirm = async () => {
    if (lock.current || !quote || expired || quote.uid !== uid || !amountConfirmed) return
    lock.current = true
    setBusy(true)
    setError(undefined)
    const release = beginPayment(room.roomId)
    try { await submit(quote, false) }
    finally { release(); lock.current = false; setBusy(false) }
  }

  const submit = async (order: RevenueQuote, fromSelection: boolean) => {
    try {
      const result = await window.api.revenue.confirm(order.id, fromSelection ? '' : amountText, fromSelection)
      // A rejection before submission has no receipt-side refresh from the main service.
      if (source === 'superchat' && !result.superChatTiers && !result.superChatEligibilityError && alive.current) {
        try { result.superChatTiers = (await window.api.revenue.catalog(room.roomId, source, true)).tiers }
        catch { result.superChatEligibilityError = 'SC 资格刷新失败，请手动刷新；订单状态以上方为准' }
      }
      cache.paid(result)
      if (alive.current) setReceipt(result)
    } catch (err) {
      // IPC itself may have disconnected after the main process submitted the payment.
      cache.invalidate()
      setReceipt({ state: 'unknown', message: `${message(err)}。请先核对 B 站余额和订单，勿重复付款` })
    } finally {
      // Direct orders only show their details together with the receipt, never an intervening pay button.
      if (alive.current) setQuote(order)
      quoteRef.current = undefined
    }
  }

  const refreshReceiptEligibility = async () => {
    if (lock.current) return
    lock.current = true; setBusy(true)
    try {
      const fresh = await window.api.revenue.catalog(room.roomId, 'superchat', true)
      if (alive.current) setReceipt(current => current && ({ ...current, superChatTiers: fresh.tiers, superChatEligibilityError: undefined }))
    } catch (err) {
      if (alive.current) setReceipt(current => current && ({ ...current, superChatTiers: undefined,
        superChatEligibilityError: `资格查询失败（${message(err)}），请稍后刷新。` }))
    } finally { lock.current = false; if (alive.current) setBusy(false) }
  }

  // Each step of a payment, and each gift category, fades in where it stands. Nothing shifts under the pointer.
  const content = useRef<HTMLDivElement>(null), giftGrid = useRef<HTMLDivElement>(null)
  useSwapIn(content, receipt ? 'receipt' : quote ? 'quote' : reserving ? 'reserving' : 'choose', 0)
  useSwapIn(giftGrid, `${source}:${page}`, 0)

  return (
      <div className="revenue-content" ref={content} aria-busy={loading || refreshing || busy} onKeyDown={(event) => {
          // A payment always requires an intentional click (or Space); Enter never pays.
          if (event.key === 'Enter' && (event.target as HTMLElement).dataset.payment === 'true') event.preventDefault()
        }}>

        {reserving && catalog ? (
          <ScReservationSetup room={catalog.room} tier={reserving.tier} text={reserving.text} profile={profile} uid={uid} balance={balance}
            onBack={() => setReserving(undefined)} onDone={() => modal.current?.close()} onClosed={reservationClosed}/>
        ) : receipt ? (
          <div className={`revenue-receipt receipt-${receipt.state}`} role="status">
            <p>{receipt.message}</p>
            {receipt.orderId && <p>订单号：<code>{receipt.orderId}</code></p>}
            {quote && <p>{quote.description} ×{quote.quantity} · {formatGold(quote.totalGold)}</p>}
            {receipt.wallet && <p>最新余额：{formatGold(receipt.wallet.gold)}</p>}
            {receipt.bagRemaining !== undefined && <p>此背包礼物剩余 {receipt.bagRemaining} 个</p>}
            {receipt.sessionSpentGold !== undefined && <p>本次运行已确认支出：¥{yuan(receipt.sessionSpentGold)}</p>}
            {!!receipt.unsettledGold && <p>另有 ¥{yuan(receipt.unsettledGold)} 的赠送结果待核实。</p>}
            {receipt.ledger && <p>账本：本月已支出 ¥{yuan(receipt.ledger.spentGold)}</p>}
            {!!receipt.ledger?.reminderGold && !!quote?.totalGold && receipt.ledger.spentGold >= receipt.ledger.reminderGold &&
              <p className="revenue-warning ledger-reminder">本月支出已达到提醒线 ¥{yuan(receipt.ledger.reminderGold)}。</p>}
            {receipt.refreshWarning && <p>{receipt.refreshWarning}</p>}
            {source === 'superchat' && receiptHasEligibility && <>
              <SuperChatEligibility tiers={receipt.superChatTiers} selectedTier={tier}/>
              {receipt.superChatEligibilityError && <p className="revenue-warning">{receipt.superChatEligibilityError}</p>}
              <button type="button" aria-label="刷新 SC 资格" disabled={busy} onClick={() => void refreshReceiptEligibility()}>刷新 SC 资格</button>
            </>}
            <p className="hint">可在 B 站直播间与消费记录中核实结果。</p>
          </div>
        ) : quote ? (
          <>
            <dl className="revenue-summary">
              <dt>付款账号 UID</dt><dd>{quote.uid}</dd>
              <dt>收件主播</dt><dd><b className="revenue-payee">{quote.room.anchorName || '主播'}</b>（UID {quote.room.anchorUid}）</dd>
              <dt>直播间</dt><dd>{quote.room.roomId}</dd>
              <dt>赠送内容</dt><dd>{quote.description} ×{quote.quantity}</dd>
              <dt>单价</dt><dd>{quote.source === 'bag' ? '使用背包礼物' : formatGold(quote.unitGold)}</dd>
              <dt>扣除余额</dt><dd className="revenue-amount">{formatGold(quote.totalGold)}</dd>
              <dt>当前余额</dt><dd>{formatGold(quote.wallet.gold)}</dd>
              <dt>预计剩余</dt><dd>{formatGold(quote.wallet.gold - quote.totalGold)}</dd>
              {quote.source === 'bag' && <><dt>背包数量</dt><dd>{quote.bagRemaining} → {(quote.bagRemaining ?? 0) - quote.quantity} 个</dd></>}
              <dt>本次已确认支出</dt><dd>¥{yuan(quote.sessionSpentGold)}</dd>
              {!!quote.unsettledGold && <><dt>另有待核实支出</dt><dd>¥{yuan(quote.unsettledGold)}</dd></>}
              {quote.ledger && <><dt>本月已支出</dt><dd>¥{yuan(quote.ledger.spentGold)}（账本）</dd></>}
            </dl>
            {quote.text && <blockquote className="sc-preview" style={tierStyle(quote.totalGold / 1000)}>
              <span className="sc-preview-head">{profile?.uname ?? `UID ${quote.uid}`}<b><Yen/>{yuan(quote.totalGold)}</b></span>
              <span className="sc-preview-body">{quote.text}</span>
            </blockquote>}
            {quote.notices?.map((notice) => <p key={notice} className="revenue-warning">{notice}</p>)}
            {!!quote.ledger?.reminderGold && quote.totalGold > 0 && quote.ledger.spentGold + quote.totalGold >= quote.ledger.reminderGold &&
              <p className="revenue-warning ledger-reminder">付款后本月支出将达 ¥{yuan(quote.ledger.spentGold + quote.totalGold)}，已达到提醒线 ¥{yuan(quote.ledger.reminderGold)}。</p>}
            <p className={quote.requiresAmountInput ? 'revenue-danger' : 'revenue-warning'}>{quote.source === 'bag'
              ? '消耗背包礼物，不扣电池余额。'
              : '确认后将直接扣除电池余额，无需支付密码。'}</p>
            {quote.room.liveStatus !== 1 && <p className="revenue-warning">{quote.source === 'superchat' ? OFFLINE_SC_WARNING : '主播未开播，能否送出以 B 站返回结果为准。'}</p>}
            {quote.requiresAmountInput && <label className="revenue-field">请输入金额 {yuan(quote.totalGold)} 元以确认
              <input value={amountText} inputMode="decimal" autoComplete="off" disabled={busy} placeholder="请手动输入金额" onChange={(e) => setAmountText(e.target.value)} />
            </label>}
            <p className="hint">{expired ? '确认已过期，请返回刷新。' : `请在 ${Math.max(0, Math.ceil((quote.expiresAt - now) / 1000))} 秒内确认。`}</p>
          </>
        ) : (
          <>
            <div className="revenue-tabs" role="group" aria-label="礼物分类">
              {goldTabs.map((tab) => (
                <button key={tab.id} type="button" aria-pressed={source === 'gold' && page === tab.id} disabled={busy}
                  onClick={() => selectPage('gold', tab.id)}>{tab.name}</button>
              ))}
              <button type="button" aria-pressed={source === 'bag'} disabled={busy} onClick={() => selectPage('bag')}>包裹</button>
              <button type="button" className="tab-sc" aria-pressed={source === 'superchat'} disabled={busy} onClick={() => selectPage('superchat')}>醒目留言 SC</button>
            </div>
            {loading ? <p className="revenue-loading" role="status">加载中…</p> : catalog && (
              <>
                {source === 'superchat' && catalog.superChatClosed ? (
                  // The room's own state, as the web shows it by having no SC entry at all: said plainly, with nothing to fill in or retry.
                  <p className="revenue-closed" role="status"><strong>{SUPER_CHAT_CLOSED}</strong><span>主播未开启醒目留言，礼物和包裹可正常赠送。</span></p>
                ) : source === 'superchat' ? (
                  <>
                    {catalog.room.liveStatus !== 1 && <p className="revenue-warning">{OFFLINE_SC_WARNING}</p>}
                    <SuperChatComposer tier={tier} price={tier ? totalGold / 1000 : undefined} profile={profile} uid={uid} text={text} length={textLength} disabled={busy} onChange={setText}/>
                    <div className="sc-tier-grid" role="group" aria-label="SC 价格档位">
                      {catalog.tiers.map((item) => <SuperChatTierButton key={item.id} tier={item} selected={!custom && selection === String(item.id)}
                        disabled={busy} onSelect={() => { setCustomText(''); setSelection(String(item.id)) }}/>)}
                    </div>
                    {catalog.customAmount !== false && catalog.tiers.length > 0 && <div className={`sc-custom${custom ? ' is-active' : ''}`}>
                      <label>其他金额
                        <input value={customText} inputMode="numeric" autoComplete="off" maxLength={7} disabled={busy} aria-label="自定义 SC 金额（电池）"
                          aria-invalid={custom && 'error' in custom ? true : undefined} placeholder="整十的电池数量"
                          onChange={event => { setCustomText(event.target.value.replace(/\D/g, '')); setSelection('') }}/>
                        电池</label>
                      {custom && ('error' in custom
                        ? <small className="sc-custom-note is-error" role="alert">{custom.error}</small>
                        : <small className="sc-custom-note">¥{yuan(custom.totalGold)} · 按 ¥{custom.tier.price} 档位发送：{duration(custom.tier.seconds)} · {custom.tier.maxLength} 字</small>)}
                    </div>}
                    <div className="sc-availability" role="status">
                      {catalog.room.superChatCapability === 'disabled' && <p>房间信息显示未开启 SC，实际能否发送以 B 站校验为准。</p>}
                      {!catalog.tiers.length ? <p>未获取到 SC 档位，请刷新或到 B 站核实。</p>
                        : !catalog.tiers.some(isDailySuperChatTier) ? <p>未获取到每日优惠档位，无法确认今日剩余次数。</p>
                        : catalog.tiers.filter(isDailySuperChatTier).map(item => <p key={item.id}>每日档位 ¥{item.price}：{superChatEligibilityLabel(item)}{item.eligibility?.reason ? ' · ' + item.eligibility.reason : ''}</p>)}
                      {error && <p>查询失败，上方可能为旧配置，请刷新。</p>}
                    </div>
                    {tier?.eligibility?.description && <p className="sc-tier-note">{tier.eligibility.description}</p>}
                  </>
                ) : (
                  <>
                    <div className="revenue-balance">电池余额：{formatGold(balance)}
                      <button type="button" disabled={busy || refreshing} aria-label="刷新余额" onClick={refresh}>{refreshing ? '刷新中…' : '刷新'}</button>
                    </div>
                    <div className="gift-grid" ref={giftGrid} role="group" aria-label={source === 'bag' ? '包裹' : goldTabs.find((tab) => tab.id === page)?.name ?? '礼物'}>
                      {visibleGifts.map((item) => {
                        const guard = item.officialAction === 'guard' || !!item.guardDescription
                        const official = guard || item.officialAction === 'special'
                        const officialLabel = guard ? '去 B 站开通' : '去 B 站操作'
                        return <button type="button"
                          className={`gift-card ${guard ? 'gift-guard' : ''} ${official ? 'gift-handoff' : ''} ${item.disabledReason ? 'gift-locked' : item.warning ? 'gift-flagged' : ''}`}
                          key={`${item.id}:${item.bagId ?? 0}`} aria-pressed={official ? undefined : selection === `${item.id}:${item.bagId ?? 0}`}
                          disabled={busy || (!official && !!item.disabledReason)} title={official ? item.guardDescription ?? item.disabledReason ?? officialLabel : item.disabledReason ?? item.warning ?? item.name}
                          onClick={event => {
                            if (official) { if (event.detail < 2) void openOfficialPage(catalog.room.roomId, guard); return }
                            setGuardNotice(undefined); setSelection(`${item.id}:${item.bagId ?? 0}`); setVariant(undefined); setQuantity('1')
                          }}>
                          {item.corner && <span className="gift-corner">{item.corner}</span>}
                          {item.image ? <GiftImage src={item.image} still pixels={96} alt="" loading="lazy" /> : <span className="gift-img-placeholder" />}
                          <span className="gift-name">{item.name}</span>
                          <small>{source === 'bag' ? `${item.availableQuantity ?? item.maxQuantity} 个` : `${item.unitGold / 100} 电池`}</small>
                          {!!item.variants?.length && !item.disabledReason && <small className="gift-more">{item.variants.length + 1} 款可选</small>}
                          {official ? <small className="gift-official"><ExternalLink size={12} aria-hidden/>{officialLabel}</small>
                            : (item.disabledReason ?? item.warning) && <small className="gift-reason">{item.disabledReason ?? item.warning}</small>}
                        </button>
                      })}
                    </div>
                    {!visibleGifts.length && <p className="hint">{source === 'bag' ? '包裹里暂无可赠送的礼物。' : '这一页暂无礼物。'}</p>}
                    {guardNotice && <p className="hint guard-notice" role="status">{guardNotice}</p>}
                    {options.length > 1 && <div className="gift-variants" role="group" aria-label="款式">
                      {options.map((item, index) => {
                        const label = index ? card!.variants!.find((entry) => entry.giftId === item.id)?.label ?? item.name : item.name
                        return <button type="button" key={item.id} data-gift-id={item.id} aria-pressed={gift?.id === item.id} disabled={busy || !!item.disabledReason}
                          title={item.disabledReason ?? item.name} onClick={() => { setVariant(index ? item.id : undefined); setQuantity('1') }}>
                          {item.image ? <GiftImage src={item.image} still pixels={96} alt="" loading="lazy" /> : <span className="gift-img-placeholder" />}
                          <span>{label}</span>
                          <small>{item.disabledReason ?? (index ? `${item.unitGold / 100} 电池` : `默认 · ${item.unitGold / 100} 电池`)}</small>
                        </button>
                      })}
                    </div>}
                    {gift && <div className="gift-detail">
                      {gift.image && <GiftImage src={gift.image} still pixels={96} alt="" />}
                      <span>{gift.name}{gift.expiresAt ? ` · ${new Date(gift.expiresAt).toLocaleString()} 到期` : ''}</span>
                    </div>}
                    {gift?.warning && <p className="revenue-warning">B 站提示：{gift.warning}（能否送出以 B 站校验为准）</p>}
                    {gift?.notice && <p className="revenue-warning">{gift.notice}</p>}
                    {gift && <label className="revenue-field">数量
                      <input type="number" min={1} max={gift?.maxQuantity} step={1} value={quantity} disabled={busy || !gift} onChange={(e) => setQuantity(e.target.value)} />
                    </label>}
                    {gift && <div className="gift-presets">{gift.presets?.filter((num) => num <= gift.maxQuantity).map((num) =>
                      <button type="button" key={num} disabled={busy} aria-pressed={count === num} onClick={() => setQuantity(String(num))}>{num}</button>)}</div>}
                    {gift && <p className="hint">最多 {gift.maxQuantity} 个</p>}
                  </>
                )}
                {source !== 'superchat' && gift && <p className="revenue-amount">{source === 'bag'
                  ? `使用背包礼物：${validCount ? count : '—'} 个 · 不扣电池`
                  : `本次扣除：${Number.isSafeInteger(totalGold) && totalGold >= 0 ? formatGold(totalGold) : '—'}`}</p>}
                {source !== 'superchat' && !enough && <p className="error">电池余额不足</p>}
              </>
            )}
          </>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        {busy && <p className="hint" role="status">{receipt ? '正在刷新 SC 资格…' : quote ? '正在核对并提交，请勿关闭或重复付款…' : '正在核对赠送信息…'}</p>}
        {!quote && !receipt && refreshNotice && <p className="hint" role="status">{refreshNotice}</p>}
        {scEditing && <div className={`sc-wallet${enough ? '' : ' sc-wallet-short'}`}>
          <span>余额 <b>{balance / 100}</b> 电池<small>¥{yuan(balance)}</small></span>
          {tier && <span className="sc-wallet-after">{enough ? <>发送后剩余 <b>{(balance - totalGold) / 100}</b> 电池</> : '余额不足'}</span>}
          <button type="button" disabled={busy || refreshing} aria-label="刷新余额与 SC 资格" onClick={refresh}>{refreshing ? '刷新中…' : '刷新'}</button>
        </div>}
        {scEditing ? <div className="modal-actions sc-actions">
          <button type="button" ref={cancelButton} disabled={busy} onClick={() => modal.current?.close()}>取消</button>
          <button type="button" className="sc-reserve" title={custom ? "预约只支持固定档位" : "开播时或定时自动发这条 SC"} disabled={busy || !valid || !!custom}
            onClick={() => { setError(undefined); setReserving({ tier: tier!, text: text.trim() }) }}><AlarmClock size={16} aria-hidden/>预约</button>
          <button key={direct ? 'direct' : 'review'} type="button" data-payment={direct || undefined} className="primary sc-submit" disabled={busy || !valid} onClick={() => void submitSelection()}>
            {busy ? '处理中…' : tier ? <>{direct ? '支付并发送 SC' : '下一步：核对订单'}<small>{totalGold / 100} 电池 · ¥{yuan(totalGold)}</small></> : custom ? '请检查自定义金额' : '请选择价格档位'}
          </button>
        </div> : !reserving && <div className="modal-actions">
          <button type="button" ref={cancelButton} disabled={busy} onClick={() => modal.current?.close()}>{receipt ? '关闭' : '取消'}</button>
          {!receipt && (quote ? <>
            <button type="button" disabled={busy} onClick={edit}>返回修改</button>
            <button type="button" data-payment="true" className={quote.requiresAmountInput ? 'payment-danger' : 'primary'} disabled={busy || expired || quote.uid !== uid || !amountConfirmed} onClick={() => void confirm()}>
              {busy ? '处理中…' : quote.source === 'bag' ? '确认使用背包礼物' : `确认支付 ¥${yuan(quote.totalGold)}`}
            </button>
          </> : closed ? null : <>
            {!loading && <button type="button" disabled={busy || refreshing} onClick={refresh}>重新加载</button>}
            <button key={direct ? 'direct' : 'review'} type="button" data-payment={direct || undefined} className="primary" disabled={loading || busy || !valid} onClick={() => void submitSelection()}>
              {busy ? '处理中…' : !direct ? '下一步：核对订单' : !validCount ? '选择礼物和数量' : source === 'bag' ? `送出 ×${count}` : `支付 ¥${yuan(totalGold)}`}
            </button>
          </>)}
        </div>}
      </div>
  )
}

interface ComposerProps {
  tier?: SuperChatTier
  /** What is charged, in yuan: the tier's price, or an amount typed in by hand. */
  price?: number
  profile?: { uname: string; face?: string }
  uid: number
  text: string
  length: number
  disabled: boolean
  onChange: (text: string) => void
}

/** Writes the message inside a preview of the SC card, colored by the selected tier. */
function SuperChatComposer({ tier, price = tier?.price, profile, uid, text, length, disabled, onChange }: ComposerProps) {
  const name = profile?.uname || `UID ${uid}`
  return <div className={`sc-composer${tier ? '' : ' sc-composer-idle'}`} style={tier ? tierStyle(price ?? tier.price) : undefined}>
    <div className="sc-composer-head">
      {profile?.face
        ? <img className="sc-composer-avatar" src={profile.face} alt="" draggable={false}/>
        : <span className="sc-composer-avatar">{name.slice(0, 1)}</span>}
      <span className="sc-composer-name">{name}</span>
      {tier && <span className="sc-composer-price"><Yen/>{price ?? tier.price}</span>}
    </div>
    <textarea aria-label="留言内容" value={text} disabled={disabled} rows={3}
      placeholder={tier ? '输入留言内容，传递你的心意吧' : '先在下方选择价格档位'} onChange={(e) => onChange(e.target.value)}/>
    <span className={`sc-composer-count${tier && length > tier.maxLength ? ' over' : ''}`}>{length}/{tier?.maxLength ?? '—'}</span>
  </div>
}

function SuperChatTierButton({ tier, selected, disabled, onSelect }: { tier: SuperChatTier; selected: boolean; disabled: boolean; onSelect: () => void }) {
  const blocked = superChatBlockedReason(tier)
  const badge = tier.eligibility?.badge ?? (isDailySuperChatTier(tier) ? superChatEligibilityLabel(tier) : undefined)
  return <button type="button" className={`sc-tier${blocked ? ' sc-tier-blocked' : ''}`} style={tierStyle(tier.price)} data-tier-id={tier.id}
    aria-pressed={selected} disabled={disabled || !!blocked} title={blocked} onClick={onSelect}>
    {badge && <span className="sc-tier-badge">{badge}</span>}
    <span className="sc-tier-price"><Yen/>{tier.price}</span>
    <small>{duration(tier.seconds)} · {tier.maxLength} 字</small>
    {blocked && blocked !== badge && <small className="sc-tier-reason">{blocked}</small>}
  </button>
}

function SuperChatEligibility({ tiers, selectedTier }: { tiers?: SuperChatTier[]; selectedTier?: SuperChatTier }) {
  // The order result must never inherit an unrelated tier's daily-quota warning.
  if (!selectedTier) return null
  const current = tiers?.find(item => item.id === selectedTier.id)
  const relevant = current ?? selectedTier
  if (!isDailySuperChatTier(relevant) && !relevant.eligibility) return null
  if (!tiers) return <p className="hint sc-eligibility-unknown">SC 资格待确认，请点击刷新重试。</p>
  if (!current) return <p className="hint">所选 ¥{selectedTier.price} 档位当前不可用，可刷新重试。</p>
  const visible = [current]
  return <div className="sc-eligibility-list">
    {visible.map(item => <div key={item.id} className={`sc-eligibility eligibility-${item.eligibility?.status ?? 'unknown'}`} data-tier-id={item.id} role="status">
      <div className="sc-eligibility-heading"><strong>{isDailySuperChatTier(item) ? '¥2 SC 今日资格' : `¥${item.price} SC 资格`}</strong><span>{superChatEligibilityLabel(item)}</span></div>
      {item.eligibility?.badge && <small>{item.eligibility.badge}</small>}
      {superChatBlockedReason(item) && <p>{superChatBlockedReason(item)}</p>}
      {item.eligibility?.description && <p>{item.eligibility.description}</p>}
    </div>)}
  </div>
}

import type { GiftOption, GiftTab, RevenueCatalog, RevenueQuote, RevenueReceipt, RevenueRequest, RevenueSource, RoomInfo } from '@shared/types'
import { amountMatches, yuan } from '@shared/money'
import { useEffect, useId, useRef, useState } from 'react'

export const formatGold = (gold: number): string => `${gold / 100} 电池（¥${yuan(gold)}）`
const message = (error: unknown): string => error instanceof Error ? error.message : String(error)
/** Shown before the first gold catalog arrives; replaced by the server's 礼物 / 粉丝团 / 航海 pages. */
const DEFAULT_GOLD_TABS: GiftTab[] = [{ id: 'gift', name: '礼物', giftIds: [] }]

interface Props {
  room: RoomInfo
  uid: number
  initialSource: RevenueSource
  onClose: () => void
}

export function RevenueDialog({ room, uid, initialSource, onClose }: Props) {
  const [source, setSource] = useState(initialSource)
  const [page, setPage] = useState('gift')
  const [goldTabs, setGoldTabs] = useState(DEFAULT_GOLD_TABS)
  const [catalog, setCatalog] = useState<RevenueCatalog>()
  const [selection, setSelection] = useState('')
  const [quantity, setQuantity] = useState('1')
  const [text, setText] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [quote, setQuote] = useState<RevenueQuote>()
  const [receipt, setReceipt] = useState<RevenueReceipt>()
  const [revision, setRevision] = useState(0)
  const [now, setNow] = useState(Date.now())
  const [amountText, setAmountText] = useState('')
  const lock = useRef(false)
  const quoteRef = useRef<RevenueQuote | undefined>(undefined)
  const panel = useRef<HTMLDivElement>(null)
  const cancelButton = useRef<HTMLButtonElement>(null)
  const titleId = useId()

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    cancelButton.current?.focus()
    return () => { previous?.focus(); if (quoteRef.current) void window.api.revenue.cancel(quoteRef.current.id).catch(() => {}) }
  }, [])

  useEffect(() => { cancelButton.current?.focus() }, [quote, receipt])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setCatalog(undefined)
    setSelection('')
    setError(undefined)
    window.api.revenue.catalog(room.roomId, source)
      .then((value) => {
        if (cancelled) return
        setCatalog(value)
        if (value.source === 'gold' && value.tabs.length) {
          setGoldTabs(value.tabs)
          setPage((current) => value.tabs.some((tab) => tab.id === current) ? current : value.tabs[0].id)
        }
      })
      .catch((err) => { if (!cancelled) setError(message(err)) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [room.roomId, source, revision])

  useEffect(() => {
    if (!quote) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [quote])

  const gift = catalog?.gifts.find((item) => `${item.id}:${item.bagId ?? 0}` === selection)
  const visibleGifts: GiftOption[] = (() => {
    if (!catalog) return []
    if (source !== 'gold') return catalog.gifts
    const tab = catalog.tabs.find((item) => item.id === page) ?? catalog.tabs[0]
    if (!tab) return catalog.gifts
    const byId = new Map(catalog.gifts.map((item) => [item.id, item]))
    return tab.giftIds.flatMap((id) => byId.get(id) ?? [])
  })()
  const selectPage = (nextSource: RevenueSource, nextPage = page) => {
    if (busy) return
    if (nextSource !== source) setSource(nextSource)
    setPage(nextPage)
    setSelection('')
    setQuantity('1')
  }
  const tier = catalog?.tiers.find((item) => String(item.id) === selection)
  const count = Number(quantity)
  const validCount = Number.isSafeInteger(count) && count > 0 && !!gift && !gift.disabledReason && count <= gift.maxQuantity
  const totalGold = source === 'superchat' ? (tier?.price ?? 0) * 1000 : source === 'gold' ? (gift?.unitGold ?? 0) * count : 0
  const enough = catalog !== undefined && catalog.wallet.gold >= totalGold
  const valid = enough && (source === 'superchat' ? !!tier && text.trim().length > 0 && text.trim().length <= tier.maxLength : validCount)
  const expired = quote !== undefined && now >= quote.expiresAt
  const amountConfirmed = !quote?.requiresAmountInput || amountMatches(amountText, quote.totalGold)

  const review = async () => {
    if (lock.current || !valid) return
    lock.current = true
    setBusy(true)
    setError(undefined)
    try {
      const request: RevenueRequest = source === 'superchat'
        ? { source, roomId: room.roomId, tierId: tier!.id, text }
        : { source, roomId: room.roomId, giftId: gift!.id, bagId: gift!.bagId, quantity: count }
      const value = await window.api.revenue.prepare(request)
      quoteRef.current = value
      setAmountText('')
      setQuote(value)
    } catch (err) { setError(message(err)) }
    finally { lock.current = false; setBusy(false) }
  }

  const edit = () => {
    if (quote) void window.api.revenue.cancel(quote.id).catch(() => {})
    quoteRef.current = undefined
    setQuote(undefined)
    setError(undefined)
    setRevision((value) => value + 1)
  }

  const confirm = async () => {
    if (lock.current || !quote || expired || quote.uid !== uid || !amountConfirmed) return
    lock.current = true
    setBusy(true)
    setError(undefined)
    try {
      setReceipt(await window.api.revenue.confirm(quote.id, amountText))
    } catch (err) {
      // IPC itself may have disconnected after the main process submitted the payment.
      setReceipt({ state: 'unknown', message: `${message(err)}。若请求已发出，请先核实 B 站余额和订单，勿直接重复付款` })
    } finally {
      quoteRef.current = undefined
      lock.current = false
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop revenue-backdrop" onClick={() => { if (!lock.current) onClose() }}>
      <div className="modal revenue-modal" ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={titleId}
        onClick={(event) => event.stopPropagation()} onKeyDown={(event) => {
          // A payment always requires an intentional click (or Space); Enter never pays.
          if (event.key === 'Enter' && (event.target as HTMLElement).dataset.payment === 'true') event.preventDefault()
          if (event.key === 'Escape' && !lock.current) { event.stopPropagation(); onClose() }
          if (event.key !== 'Tab') return
          const items = panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled)')
          if (!items?.length) { event.preventDefault(); return }
          const first = items[0], last = items[items.length - 1]
          if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) { event.preventDefault(); last.focus() }
          else if (!event.shiftKey && (document.activeElement === last || document.activeElement === panel.current)) { event.preventDefault(); first.focus() }
        }}>
        <h2 id={titleId}>{receipt ? '赠送结果' : quote ? '确认赠送' : source === 'superchat' ? '发送醒目留言 SC' : '赠送礼物'}</h2>
        <p className="revenue-target">{room.anchorName || `主播 UID ${room.anchorUid}`} · 房间 {room.roomId}</p>

        {receipt ? (
          <div className={`revenue-receipt receipt-${receipt.state}`} role="status">
            <p>{receipt.message}</p>
            {receipt.orderId && <p>订单号：<code>{receipt.orderId}</code></p>}
            {quote && <p>{quote.description} ×{quote.quantity} · {formatGold(quote.totalGold)}</p>}
            {receipt.wallet && <p>最新余额：{formatGold(receipt.wallet.gold)}</p>}
            {receipt.bagRemaining !== undefined && <p>此背包礼物剩余 {receipt.bagRemaining} 个</p>}
            {receipt.sessionSpentGold !== undefined && <p>本次打开应用以来已确认支出：¥{yuan(receipt.sessionSpentGold)}</p>}
            {!!receipt.unsettledGold && <p>另有 ¥{yuan(receipt.unsettledGold)} 的赠送结果待核实。</p>}
            {receipt.refreshWarning && <p>{receipt.refreshWarning}</p>}
            <p className="hint">可在 B 站直播间与消费记录中核实结果。</p>
          </div>
        ) : quote ? (
          <>
            <dl className="revenue-summary">
              <dt>付款账号 UID</dt><dd>{quote.uid}</dd>
              <dt>收件主播</dt><dd>{quote.room.anchorName || '主播'}（UID {quote.room.anchorUid}）</dd>
              <dt>直播间</dt><dd>{quote.room.roomId}</dd>
              <dt>赠送内容</dt><dd>{quote.description} ×{quote.quantity}</dd>
              <dt>单价</dt><dd>{quote.source === 'bag' ? '使用背包礼物' : formatGold(quote.unitGold)}</dd>
              <dt>扣除余额</dt><dd className="revenue-amount">{formatGold(quote.totalGold)}</dd>
              <dt>当前余额</dt><dd>{formatGold(quote.wallet.gold)}</dd>
              <dt>预计剩余</dt><dd>{formatGold(quote.wallet.gold - quote.totalGold)}</dd>
              {quote.source === 'bag' && <><dt>背包数量</dt><dd>{quote.bagRemaining} → {(quote.bagRemaining ?? 0) - quote.quantity} 个</dd></>}
              <dt>本次已确认支出</dt><dd>¥{yuan(quote.sessionSpentGold)}</dd>
              {!!quote.unsettledGold && <><dt>另有待核实支出</dt><dd>¥{yuan(quote.unsettledGold)}</dd></>}
            </dl>
            {quote.text && <blockquote className="sc-preview">{quote.text}</blockquote>}
            {quote.notices?.map((notice) => <p key={notice} className="revenue-warning">{notice}</p>)}
            <p className={quote.requiresAmountInput ? 'revenue-danger' : 'revenue-warning'}>{quote.source === 'bag'
              ? '将消耗背包里的礼物，不扣电池余额。'
              : '确认后将直接扣除电池余额，无需支付密码。'}</p>
            {quote.room.liveStatus !== 1 && <p className="revenue-warning">主播当前未开播，能否赠送由 B 站服务器决定。</p>}
            {quote.requiresAmountInput && <label className="revenue-field">大额支付：输入人民币金额 {yuan(quote.totalGold)} 以确认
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
            {loading ? <p role="status">正在加载礼物与余额…</p> : catalog && (
              <>
                <div className="revenue-balance">电池余额：{formatGold(catalog.wallet.gold)}
                  <button type="button" disabled={busy} onClick={() => setRevision((v) => v + 1)}>刷新</button>
                </div>
                {source === 'superchat' ? (
                  <>
                    {catalog.room.liveStatus !== 1 && <p className="revenue-warning">当前未开播。入口保持可用，服务器仍可能拒绝发送。</p>}
                    <label className="revenue-field">价格档位
                      <select value={selection} disabled={busy} onChange={(e) => setSelection(e.target.value)}>
                        <option value="">请选择价格档位</option>
                        {catalog.tiers.map((item) => <option key={item.id} value={item.id}>¥{item.price} · {item.maxLength} 字 · {item.seconds} 秒</option>)}
                      </select>
                    </label>
                    {!catalog.tiers.length && <p className="hint">当前房间没有可用的 SC 档位。</p>}
                    <label className="revenue-field">留言内容
                      <textarea value={text} disabled={busy} rows={4} placeholder="输入醒目留言内容" onChange={(e) => setText(e.target.value)} />
                    </label>
                    <p className="hint">{text.trim().length}/{tier?.maxLength ?? '—'} 字</p>
                  </>
                ) : (
                  <>
                    <div className="gift-grid" role="group" aria-label={source === 'bag' ? '包裹' : goldTabs.find((tab) => tab.id === page)?.name ?? '礼物'}>
                      {visibleGifts.map((item) => <button type="button"
                        className={`gift-card ${item.guardDescription ? 'gift-guard' : ''} ${item.disabledReason ? 'gift-locked' : item.warning ? 'gift-flagged' : ''}`}
                        key={`${item.id}:${item.bagId ?? 0}`} aria-pressed={selection === `${item.id}:${item.bagId ?? 0}`}
                        disabled={busy || !!item.disabledReason} title={item.disabledReason ?? item.warning ?? item.name}
                        onClick={() => { setSelection(`${item.id}:${item.bagId ?? 0}`); setQuantity('1') }}>
                        {item.corner && <span className="gift-corner">{item.corner}</span>}
                        {item.image ? <img src={item.image} alt="" loading="lazy" /> : <span className="gift-img-placeholder" />}
                        <span className="gift-name">{item.name}</span>
                        <small>{source === 'bag' ? `${item.availableQuantity ?? item.maxQuantity} 个` : `${item.unitGold / 100} 电池`}</small>
                        {(item.disabledReason ?? item.warning) && <small className="gift-reason">{item.disabledReason ?? item.warning}</small>}
                      </button>)}
                    </div>
                    {!visibleGifts.length && <p className="hint">{source === 'bag' ? '包裹里暂无可赠送的礼物。' : '这一页暂无礼物。'}</p>}
                    {gift && <div className="gift-detail">
                      {gift.image && <img src={gift.image} alt="" />}
                      <span>{gift.name}{gift.expiresAt ? ` · ${new Date(gift.expiresAt).toLocaleString()} 到期` : ''}</span>
                    </div>}
                    {gift?.warning && <p className="revenue-warning">B 站提示：{gift.warning}。可以尝试赠送，由服务器决定是否接受。</p>}
                    {gift?.notice && <p className="revenue-warning">{gift.notice}</p>}
                    {gift && <label className="revenue-field">数量
                      <input type="number" min={1} max={gift?.maxQuantity} step={1} value={quantity} disabled={busy || !gift} onChange={(e) => setQuantity(e.target.value)} />
                    </label>}
                    {gift && <div className="gift-presets">{gift.presets?.filter((num) => num <= gift.maxQuantity).map((num) =>
                      <button type="button" key={num} disabled={busy} aria-pressed={count === num} onClick={() => setQuantity(String(num))}>{num}</button>)}</div>}
                    {gift && <p className="hint">最多 {gift.maxQuantity} 个</p>}
                  </>
                )}
                {(source === 'superchat' ? tier : gift) && <p className="revenue-amount">{source === 'bag'
                  ? `使用背包礼物：${validCount ? count : '—'} 个 · 不扣电池`
                  : `本次扣除：${Number.isSafeInteger(totalGold) && totalGold >= 0 ? formatGold(totalGold) : '—'}`}</p>}
                {!enough && <p className="error">电池余额不足</p>}
              </>
            )}
          </>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        {busy && <p className="hint" role="status">{quote ? '正在核对并提交，请勿关闭或重复付款…' : '正在核对赠送信息…'}</p>}
        <div className="modal-actions">
          <button type="button" ref={cancelButton} disabled={busy} onClick={onClose}>{receipt ? '关闭' : '取消'}</button>
          {!receipt && (quote ? <>
            <button type="button" disabled={busy} onClick={edit}>返回修改</button>
            <button type="button" data-payment="true" className={quote.requiresAmountInput ? 'payment-danger' : 'primary'} disabled={busy || expired || quote.uid !== uid || !amountConfirmed} onClick={() => void confirm()}>
              {busy ? '处理中…' : quote.source === 'bag' ? '确认使用背包礼物' : `确认支付 ¥${yuan(quote.totalGold)}`}
            </button>
          </> : <>
            {!loading && <button type="button" disabled={busy} onClick={() => setRevision((v) => v + 1)}>重新加载</button>}
            <button type="button" className="primary" disabled={loading || busy || !valid} onClick={() => void review()}>
              {busy ? '核对中…' : '下一步：核对赠送信息'}
            </button>
          </>)}
        </div>
      </div>
    </div>
  )
}

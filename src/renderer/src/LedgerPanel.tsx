import {
  anchorTotals, dayKey, filterLedger, LEDGER_SOURCE_LABEL, LEDGER_STATE_LABEL, LEDGER_VERDICT_LABEL, ledgerStatus, ledgerTotals, paidGoldByDay,
  type LedgerEntry, type LedgerFilter, type LedgerSnapshot, type LedgerStatus, type LedgerTotals, type LedgerVerdict, MAX_LEDGER_NOTE, monthKey,
} from '@shared/ledger'
import { parseYuan, yuan } from '@shared/money'
import { Yen } from './Yen'
import type { RevenueSource } from '@shared/types'
import { Copy, Download, Trash2 } from '@icons'
import { useEffect, useId, useMemo, useState } from 'react'
import { FloatingPanel } from './FloatingPanel'
import { superChatTierStyle } from './superChats'
import { errorMessage, toast } from './toasts'
import { readLedger, setLedgerSnapshot, useLedger } from './useLedger'

const PAGE = 100
const STATUS_LABEL: Record<LedgerStatus, string> = { paid: '已支出', unknown: '待核实', none: '未扣费' }
const time = (ts: number): string => new Date(ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
const fullTime = (ts: number): string => new Date(ts).toLocaleString('zh-CN', { hour12: false })
const dayLabel = (ts: number): string => new Date(ts).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' })
const monthLabel = (key: string): string => `${key.slice(0, 4)} 年 ${Number(key.slice(5))} 月`
const stateLabel = (entry: LedgerEntry): string => entry.verdict ? LEDGER_VERDICT_LABEL[entry.verdict] : LEDGER_STATE_LABEL[entry.state]

/** Runs a ledger action and puts its returned snapshot into the store; failures become a toast. */
async function act(run: () => Promise<LedgerSnapshot>, failure: string): Promise<boolean> {
  try { setLedgerSnapshot(await run()); return true }
  catch (err) { toast(`${failure}：${errorMessage(err)}`); return false }
}

function TotalCard({ label, totals, active, onClick }: { label: string; totals: LedgerTotals; active?: boolean; onClick?: () => void }) {
  const body = <>
    <span>{label}</span>
    <b><Yen/>{yuan(totals.paidGold)}</b>
    <small>{totals.paidCount} 笔{totals.bagValueGold ? ` · 背包 ¥${yuan(totals.bagValueGold)}` : ''}</small>
  </>
  return onClick
    ? <button type="button" className="ledger-card" aria-pressed={active} onClick={onClick}>{body}</button>
    : <div className="ledger-card">{body}</div>
}

function Detail({ entry }: { entry: LedgerEntry }) {
  const [note, setNote] = useState(entry.note ?? '')
  const [busy, setBusy] = useState(false)
  useEffect(() => setNote(entry.note ?? ''), [entry.note])
  const mark = async (verdict?: LedgerVerdict | null, text?: string): Promise<void> => {
    setBusy(true)
    await act(() => window.api.ledger.mark(entry.id, verdict, text), '保存失败')
    setBusy(false)
  }
  const copy = (text: string): void => {
    window.api.clipboard.copy(text).then(() => toast('订单号已复制', 'ok')).catch((err) => toast(`复制失败：${errorMessage(err)}`))
  }
  return <div className="ledger-detail">
    {entry.text && <blockquote className="sc-preview" style={superChatTierStyle(entry.totalGold / 1000)}>
      <span className="sc-preview-head">醒目留言<b><Yen/>{yuan(entry.totalGold)}</b></span>
      <span className="sc-preview-body">{entry.text}</span>
    </blockquote>}
    <dl>
      <dt>时间</dt><dd>{fullTime(entry.at)}</dd>
      <dt>收件主播</dt><dd>{entry.anchorName || '主播'}（UID {entry.anchorUid}）· 房间 {entry.roomId}</dd>
      <dt>付款账号</dt><dd>UID {entry.uid}</dd>
      {entry.orderId && <><dt>订单号</dt><dd><code>{entry.orderId}</code>
        <button type="button" className="icon-btn" aria-label="复制订单号" title="复制订单号" onClick={() => copy(entry.orderId!)}><Copy size={14}/></button></dd></>}
      {entry.balanceBefore !== undefined && <><dt>余额</dt>
        <dd>¥{yuan(entry.balanceBefore)} → {entry.balanceAfter !== undefined ? `¥${yuan(entry.balanceAfter)}` : '未刷新'}</dd></>}
      {!!entry.bagValueGold && <><dt>背包礼物价值</dt><dd>¥{yuan(entry.bagValueGold)}（不扣电池，不计入支出）</dd></>}
      {entry.message && <><dt>结果</dt><dd>{entry.message}</dd></>}
    </dl>
    {entry.state === 'unknown' && <div className="ledger-verdict" role="group" aria-label="核实结果">
      <span>到 B 站核实后：</span>
      {entry.verdict
        ? <button type="button" disabled={busy} onClick={() => void mark(null)}>撤销核实</button>
        : <>
          <button type="button" disabled={busy} onClick={() => void mark('charged')}>已扣费</button>
          <button type="button" disabled={busy} onClick={() => void mark('not-charged')}>未扣费</button>
        </>}
    </div>}
    <form className="ledger-note" onSubmit={(event) => { event.preventDefault(); void mark(undefined, note) }}>
      <input value={note} maxLength={MAX_LEDGER_NOTE} placeholder="备注（只保存在本机）" aria-label="备注" disabled={busy}
        onChange={(event) => setNote(event.target.value)}/>
      <button type="submit" disabled={busy || note === (entry.note ?? '')}>保存备注</button>
    </form>
  </div>
}

/** Local record of payments made from this app; it never contacts Bilibili. */
export function LedgerPanel({ onClose }: { onClose: () => void }) {
  const titleId = useId()
  const { snapshot: ledger, error: readError } = useLedger()
  const [filter, setFilter] = useState<LedgerFilter>({})
  const [limit, setLimit] = useState(PAGE)
  const [expanded, setExpanded] = useState<string>()
  const [clearing, setClearing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [reminder, setReminder] = useState<string>()
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => setLimit(PAGE), [filter])

  const entries = ledger?.entries ?? []
  const preferences = ledger?.preferences
  const view = useMemo(() => {
    const scoped = filter.uid === undefined ? entries : filterLedger(entries, { uid: filter.uid })
    const filtered = filterLedger(entries, filter)
    const anchors = new Map<number, string>()
    for (const entry of entries) if (!anchors.has(entry.anchorUid)) anchors.set(entry.anchorUid, entry.anchorName || `UID ${entry.anchorUid}`)
    return {
      today: ledgerTotals(scoped.filter((e) => dayKey(e.at) === dayKey(now))),
      month: ledgerTotals(filterLedger(scoped, { month: monthKey(now) })),
      all: ledgerTotals(scoped),
      filtered, totals: ledgerTotals(filtered), ranking: anchorTotals(filtered).slice(0, 5), paidByDay: paidGoldByDay(filtered),
      months: [...new Set(entries.map((e) => monthKey(e.at)))].sort().reverse(),
      accounts: [...new Set(entries.map((e) => e.uid))],
      anchors: [...anchors].sort((a, b) => a[1].localeCompare(b[1], 'zh-CN')),
    }
  }, [entries, filter, now])
  const shown = view.filtered.slice(0, limit)
  const days: { key: string; at: number; entries: LedgerEntry[] }[] = []
  for (const entry of shown) {
    const key = dayKey(entry.at)
    if (days.at(-1)?.key !== key) days.push({ key, at: entry.at, entries: [] })
    days.at(-1)!.entries.push(entry)
  }
  const filtering = Object.values(filter).some((value) => value !== undefined)
  const topGold = view.ranking[0]?.paidGold || 1
  const reminderText = reminder ?? (preferences?.monthlyReminderGold ? yuan(preferences.monthlyReminderGold) : '')
  const reminderGold = reminderText.trim() ? parseYuan(reminderText) : 0

  const pick = <K extends keyof LedgerFilter>(key: K, value: LedgerFilter[K] | undefined): void =>
    setFilter((current) => ({ ...current, [key]: value }))
  const run = async (task: () => Promise<boolean>): Promise<void> => {
    setBusy(true)
    try { await task() } finally { setBusy(false) }
  }
  const exportCsv = (): Promise<void> => run(async () => {
    try {
      const path = await window.api.ledger.exportCsv(filter)
      if (path) toast(`已导出 ${view.filtered.length} 条记录：${path}`, 'ok', { duration: 6000 })
      return true
    } catch (err) { toast(`导出失败：${errorMessage(err)}`); return false }
  })

  return <FloatingPanel className="ledger-panel" titleId={titleId} storageKey="kaleido.ledgerPanel.position" title="消费账本"
    subtitle="仅记录本应用内的送礼和 SC，保存在本机" onClose={onClose}>
    {readError && <div className="revenue-warning"><p role="alert">读取账本失败：{readError}</p><button type="button" onClick={readLedger}>重新读取</button></div>}
    {!ledger ? !readError && <p className="hint" role="status">正在读取…</p> : <>
      {!preferences?.enabled && <p className="revenue-warning">记账已关闭，新的付款不会记录。</p>}
      <div className="ledger-cards">
        <TotalCard label="今日" totals={view.today}/>
        <TotalCard label="本月" totals={view.month} active={filter.month === monthKey(now) && !filter.status}
          onClick={() => setFilter((current) => ({ ...current, month: monthKey(now), status: undefined }))}/>
        <TotalCard label="全部" totals={view.all}/>
        {view.all.unknownCount > 0 && <button type="button" className="ledger-card ledger-card-unknown" aria-pressed={filter.status === 'unknown'}
          onClick={() => pick('status', filter.status === 'unknown' ? undefined : 'unknown')}>
          <span>待核实</span><b><Yen/>{yuan(view.all.unknownGold)}</b><small>{view.all.unknownCount} 笔，点此查看</small>
        </button>}
      </div>

      {entries.length > 0 && <div className="ledger-filters">
        <select aria-label="按月份筛选" value={filter.month ?? ''} onChange={(e) => pick('month', e.target.value || undefined)}>
          <option value="">全部月份</option>
          {view.months.map((key) => <option key={key} value={key}>{monthLabel(key)}</option>)}
        </select>
        {view.accounts.length > 1 && <select aria-label="按账号筛选" value={filter.uid ?? ''}
          onChange={(e) => pick('uid', e.target.value ? Number(e.target.value) : undefined)}>
          <option value="">全部账号</option>
          {view.accounts.map((uid) => <option key={uid} value={uid}>UID {uid}</option>)}
        </select>}
        <select aria-label="按主播筛选" value={filter.anchorUid ?? ''} onChange={(e) => pick('anchorUid', e.target.value ? Number(e.target.value) : undefined)}>
          <option value="">全部主播</option>
          {view.anchors.map(([uid, name]) => <option key={uid} value={uid}>{name}</option>)}
        </select>
        <select aria-label="按类型筛选" value={filter.source ?? ''} onChange={(e) => pick('source', (e.target.value || undefined) as RevenueSource | undefined)}>
          <option value="">全部类型</option>
          {(Object.keys(LEDGER_SOURCE_LABEL) as RevenueSource[]).map((key) => <option key={key} value={key}>{LEDGER_SOURCE_LABEL[key]}</option>)}
        </select>
        <select aria-label="按状态筛选" value={filter.status ?? ''} onChange={(e) => pick('status', (e.target.value || undefined) as LedgerStatus | undefined)}>
          <option value="">全部状态</option>
          {(Object.keys(STATUS_LABEL) as LedgerStatus[]).map((key) => <option key={key} value={key}>{STATUS_LABEL[key]}</option>)}
        </select>
        {filtering && <button type="button" className="ledger-reset" onClick={() => setFilter({})}>清除筛选</button>}
      </div>}

      {filtering && <p className="ledger-result" role="status">
        {view.filtered.length} 笔 · 支出 ¥{yuan(view.totals.paidGold)}
        {view.totals.unknownCount > 0 && ` · 待核实 ¥${yuan(view.totals.unknownGold)}`}
        {view.totals.bagValueGold > 0 && ` · 背包 ¥${yuan(view.totals.bagValueGold)}`}
      </p>}

      {view.ranking.length > 1 && <ol className="ledger-ranking" aria-label="按主播合计">
        {view.ranking.map((row) => <li key={row.anchorUid}>
          <span className="ledger-ranking-name">{row.anchorName || `UID ${row.anchorUid}`}</span>
          <span className="ledger-ranking-bar"><i style={{ width: `${Math.max(2, (row.paidGold / topGold) * 100)}%` }}/></span>
          <span className="ledger-ranking-value"><Yen/>{yuan(row.paidGold)}</span>
        </li>)}
      </ol>}

      {!entries.length ? <p className="ledger-empty">暂无记录。在本应用内送礼或发 SC 后会自动记在这里。</p>
        : !view.filtered.length ? <p className="ledger-empty">没有符合筛选条件的记录。</p>
        : <ol className="ledger-days">
          {days.map((day) => <li key={day.key}>
            <h3><span>{dayLabel(day.at)}</span><span><Yen/>{yuan(view.paidByDay.get(day.key) ?? 0)}</span></h3>
            <ul>
              {day.entries.map((entry) => {
                const status = ledgerStatus(entry)
                const open = expanded === entry.id
                return <li key={entry.id} className={`ledger-row status-${status}`} data-ledger-id={entry.id}>
                  <button type="button" className="ledger-row-main" aria-expanded={open} onClick={() => setExpanded(open ? undefined : entry.id)}>
                    <time dateTime={new Date(entry.at).toISOString()}>{time(entry.at)}</time>
                    <span className="ledger-what">
                      <b>{entry.item}{entry.quantity > 1 ? ` ×${entry.quantity}` : ''}</b>
                      <small>{entry.anchorName || `UID ${entry.anchorUid}`} · {LEDGER_SOURCE_LABEL[entry.source]}{entry.origin === 'reservation' ? ' · 预约' : ''}{entry.note ? ' · 有备注' : ''}</small>
                    </span>
                    <span className="ledger-amount">{entry.source === 'bag' ? '背包' : <><Yen/>{yuan(entry.totalGold)}</>}</span>
                    <span className="ledger-state">{stateLabel(entry)}</span>
                  </button>
                  {open && <Detail entry={entry}/>}
                </li>
              })}
            </ul>
          </li>)}
        </ol>}
      {view.filtered.length > shown.length && <button type="button" className="ledger-more" onClick={() => setLimit((n) => n + PAGE)}>
        显示更多（余 {view.filtered.length - shown.length} 条）</button>}

      <footer className="ledger-footer">
        <label className="settings-toggle ledger-toggle">
          <input type="checkbox" checked={!!preferences?.enabled} disabled={busy}
            onChange={(e) => void run(() => act(() => window.api.ledger.preferences({ enabled: e.target.checked }), '保存失败'))}/>
          记录新的付款
        </label>
        <form className="ledger-reminder-form" onSubmit={(event) => {
          event.preventDefault()
          if (reminderGold === undefined) return
          void run(async () => {
            const ok = await act(() => window.api.ledger.preferences({ monthlyReminderGold: reminderGold }), '保存失败')
            if (ok) { setReminder(undefined); toast(reminderGold ? `已设置月度提醒线 ¥${yuan(reminderGold)}` : '已关闭月度提醒', 'ok') }
            return ok
          })
        }}>
          <label>月度提醒线 ¥
            <input value={reminderText} inputMode="decimal" placeholder="不提醒" aria-label="月度提醒线（元）" disabled={busy}
              aria-invalid={reminderGold === undefined} onChange={(e) => setReminder(e.target.value)}/>
          </label>
          <button type="submit" disabled={busy || reminder === undefined || reminderGold === undefined}>保存</button>
        </form>
        <p className="hint">本月支出达到提醒线时在付款确认页提示，不阻止付款。</p>
        <div className="ledger-actions">
          <button type="button" disabled={busy || !view.filtered.length} onClick={() => void exportCsv()}>
            <Download size={14} aria-hidden/>导出 CSV{filtering ? '（当前筛选）' : ''}</button>
          {clearing
            ? <span className="ledger-clear-confirm" role="group" aria-label="确认清空">
              清空全部 {entries.length} 条记录，不能撤销？
              <button type="button" onClick={() => setClearing(false)}>取消</button>
              <button type="button" className="payment-danger" disabled={busy}
                onClick={() => void run(async () => { const ok = await act(() => window.api.ledger.clear(), '清空失败'); if (ok) setClearing(false); return ok })}>确认清空</button>
            </span>
            : <button type="button" className="ledger-clear" disabled={busy || !entries.length} onClick={() => setClearing(true)}>
              <Trash2 size={14} aria-hidden/>清空账本</button>}
        </div>
        <p className="hint">仅记录本应用内的付款，不含网页端和手机端，以 B 站记录为准。</p>
      </footer>
    </>}
  </FloatingPanel>
}

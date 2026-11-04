import {
  DEFAULT_RESERVATION_DELAY_SECONDS, DEFAULT_RESERVATION_POLL_SECONDS, MAX_RESERVATION_DELAY_SECONDS, MAX_RESERVATION_POLL_SECONDS,
  MAX_TITLE_KEYWORDS, MIN_RESERVATION_LEAD_MS, MIN_RESERVATION_POLL_SECONDS, parseTitleKeywords, RESERVATION_VALID_HOURS,
  type ScReservationTrigger,
} from '@shared/scReservation'
import { useState } from 'react'

const pad = (n: number): string => String(n).padStart(2, '0')
/** `datetime-local` works in local time without seconds. */
const localInput = (ms: number): string => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

type Kind = ScReservationTrigger['kind']

/**
 * The trigger part of a reservation (SC or danmaku): 开播时 / 改标题时 / 定时. Returns the trigger being built and its
 * form. "开播时" needs an offline room; while live the form starts on "改标题时".
 */
export function useReservationTrigger(live: boolean, currentTitle: string) {
  const [kind, setKind] = useState<Kind>(live ? 'title' : 'live')
  const [delay, setDelay] = useState(String(DEFAULT_RESERVATION_DELAY_SECONDS))
  const [validHours, setValidHours] = useState<number>(24)
  const [poll, setPoll] = useState(String(DEFAULT_RESERVATION_POLL_SECONDS))
  const [at, setAt] = useState(() => localInput(Date.now() + 10 * 60_000))
  const [requireLive, setRequireLive] = useState(true)
  const [keywords, setKeywords] = useState('')
  const [orLive, setOrLive] = useState(!live)

  const watch = { delaySeconds: Number(delay), pollSeconds: Number(poll), validHours }
  const trigger: ScReservationTrigger = kind === 'live' ? { kind, ...watch }
    : kind === 'anchor' ? { kind, ...watch }
    : kind === 'title' ? { kind, ...watch, keywords: parseTitleKeywords(keywords), orLive: orLive && !live }
    : { kind, at: new Date(at).getTime(), requireLive }
  const blocked = kind === 'live' && live

  const render = (busy: boolean) => <>
    <div className="revenue-tabs sc-trigger-tabs" role="group" aria-label="触发方式">
      <button type="button" aria-pressed={kind === 'live'} disabled={busy || live} onClick={() => setKind('live')}>开播时</button>
      <button type="button" aria-pressed={kind === 'title'} disabled={busy} onClick={() => setKind('title')}>改标题时</button>
      <button type="button" aria-pressed={kind === 'anchor'} disabled={busy} onClick={() => setKind('anchor')}>主播发弹幕时</button>
      <button type="button" aria-pressed={kind === 'time'} disabled={busy} onClick={() => setKind('time')}>定时</button>
    </div>
    {live && kind !== 'time' && <p className="hint">主播正在直播，「开播时」不可用；改标题仍可检测。</p>}

    {kind === 'title' && <>
      <p className="hint sc-reserve-title">当前标题：<b>{currentTitle || '（空）'}</b>。标题变成别的就触发。</p>
      <label className="revenue-field">新标题包含（可选，最多 {MAX_TITLE_KEYWORDS} 个，用逗号或空格分隔）
        <input aria-label="新标题包含" value={keywords} placeholder="留空：任何改动都触发" disabled={busy} onChange={(e) => setKeywords(e.target.value)}/>
      </label>
      {!live && <label className="settings-toggle"><input type="checkbox" checked={orLive} disabled={busy} onChange={(e) => setOrLive(e.target.checked)}/>
        开播也算（改标题和开播，先到先发）</label>}
    </>}

    {kind !== 'time' ? <>
      <div className="sc-reserve-fields">
        <label className="revenue-field">{kind === 'live' ? '开播后延迟（秒）' : '检测到后延迟（秒）'}
          <input type="number" aria-label={kind === 'live' ? '开播后延迟（秒）' : '检测到后延迟（秒）'} min={0} max={MAX_RESERVATION_DELAY_SECONDS} step={1}
            value={delay} disabled={busy} onChange={(e) => setDelay(e.target.value)}/>
        </label>
        <label className="revenue-field">有效期
          <select aria-label="预约有效期" value={validHours} disabled={busy} onChange={(e) => setValidHours(Number(e.target.value))}>
            {RESERVATION_VALID_HOURS.map((hours) => <option key={hours} value={hours}>{hours} 小时</option>)}
          </select>
        </label>
        {kind !== 'anchor' && <label className="revenue-field">备用检测间隔（秒）
          <input type="number" aria-label="备用检测间隔（秒）" min={MIN_RESERVATION_POLL_SECONDS} max={MAX_RESERVATION_POLL_SECONDS} step={1}
            value={poll} disabled={busy} onChange={(e) => setPoll(e.target.value)}/>
        </label>}
      </div>
      {kind === 'anchor' ? <p className="hint">仅实时收到主播 UID 对应的普通弹幕时触发一次；历史记录、昵称相同或掉线期间的发言不会补触发。</p> : <p className="hint">预约期间在后台保持这个直播间的实时连接，{kind === 'live' ? '开播' : '改标题和开播'}推送通常 1–2 秒内到达；另按上面的间隔查询一次作为备用。检测到后会再查询一次确认。</p>}
    </> : <div className="sc-reserve-fields">
      <label className="revenue-field">发送时间
        <input type="datetime-local" aria-label="发送时间" value={at} min={localInput(Date.now() + MIN_RESERVATION_LEAD_MS)} disabled={busy} onChange={(e) => setAt(e.target.value)}/>
      </label>
      <label className="settings-toggle"><input type="checkbox" checked={requireLive} disabled={busy} onChange={(e) => setRequireLive(e.target.checked)}/>仅在主播直播中才发送</label>
    </div>}
  </>

  return { trigger, blocked, render }
}

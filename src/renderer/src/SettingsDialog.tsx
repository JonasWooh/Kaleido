import type { AppSettings } from '@shared/types'
import { MIN_SAVE_INTERVAL_SECONDS, MAX_SAVE_INTERVAL_SECONDS } from '@shared/settings'
import { type ComponentType, type CSSProperties, type KeyboardEvent, useEffect, useId, useRef, useState } from 'react'
import { CHAT_FONT_SIZE, GIFT_TICKER_SECONDS, SENT_HISTORY_LIMIT, type DisplayPreferences } from '@shared/community'
import { HistoryManager } from './HistoryManager'
import { Modal, type ModalHandle } from './Modal'
import { SettingsAbout } from './SettingsAbout'
import { SettingsGuide } from './SettingsGuide'
import { SettingsTransfer } from './SettingsTransfer'
import { bubbleTextColor, normalizeDisplay, validBubbleColor } from './displayPreferences'
import { Bell, BookOpen, Check, Database, Gift, Info, Keyboard, Layers3, MessageSquareText, Monitor, MonitorPlay, Moon, Newspaper, Palette, ShieldCheck, Sparkles, Sun, Timer } from '@icons'
import { SHORTCUTS } from './shortcuts'
import { MAX_LIVE_POLL_SECONDS, MIN_LIVE_POLL_SECONDS, normalizeLiveReminders, type LiveReminderPosition } from '@shared/live'
import { MAX_DYNAMIC_POLL_SECONDS, MIN_DYNAMIC_POLL_SECONDS, REMINDABLE_KINDS, REMINDABLE_LABELS, normalizeDynamicReminders } from '@shared/dynamics'
import { DEFAULT_LIVE_MESSAGE_LIMIT, estimateMessageMemory, liveMessageLimit, MAX_LIVE_MESSAGE_LIMIT, MIN_LIVE_MESSAGE_LIMIT, memoryRange, validLiveMessageLimit } from '@shared/messageMemory'
import { liveMemorySample } from './useRooms'
import type { Theme, ThemePreference } from './theme'
import { PALETTES, type Palette as PaletteId } from '@shared/palette'

export type SettingsSection = 'appearance' | 'chat' | 'filters' | 'player' | 'reminders' | 'storage' | 'transfer' | 'guide' | 'shortcuts' | 'about'
type SectionId = SettingsSection
const SECTIONS: { id: SectionId; label: string; icon: ComponentType<{ size?: number; 'aria-hidden'?: boolean }> }[] = [
  { id: 'appearance', label: '外观', icon: Palette },
  { id: 'chat', label: '弹幕与礼物', icon: MessageSquareText },
  { id: 'filters', label: '屏蔽与高亮', icon: ShieldCheck },
  { id: 'player', label: '直播画面', icon: MonitorPlay },
  { id: 'reminders', label: '提醒', icon: Bell },
  { id: 'storage', label: '记录与缓存', icon: Database },
  { id: 'transfer', label: '设置搬运', icon: Layers3 },
  { id: 'guide', label: '使用说明', icon: BookOpen },
  { id: 'shortcuts', label: '快捷键', icon: Keyboard },
  { id: 'about', label: '关于', icon: Info },
]
const THEMES: { value: ThemePreference; label: string; icon: ComponentType<{ size?: number; 'aria-hidden'?: boolean }> }[] = [
  { value: 'system', label: '跟随系统', icon: Monitor }, { value: 'light', label: '浅色', icon: Sun }, { value: 'dark', label: '深色', icon: Moon },
]
/** Reopening returns to where the user last was, for this run of the app. */
let lastSection: SectionId = 'appearance'

const userLines = (users: readonly { uid: number; name: string }[]): string => users.map(u => `${u.uid}${u.name ? ` ${u.name}` : ''}`).join('\n')
const parseUsers = (value: string) => value.split('\n').map(s => s.trim()).filter(Boolean).map(line => {
  const match = /^([1-9]\d{0,15})(?:\s+(.{0,80}))?$/.exec(line)
  return match && Number.isSafeInteger(Number(match[1])) ? { uid: Number(match[1]), name: match[2] ?? '' } : undefined
})
const parseWords = (value: string): string[] => value.split('\n').map(s => s.trim()).filter(Boolean)
const knownUsers = (list: ReturnType<typeof parseUsers>) => list.filter((u): u is { uid: number; name: string } => !!u)

export function SettingsDialog({ settings, preferences, theme, appliedTheme, palette, section: requested, onTheme, onPalette, onSave, onImported, onReplayGuide, onClose }: {
  settings: AppSettings; preferences: DisplayPreferences; theme: ThemePreference; onTheme: (value: ThemePreference) => void
  /** What the window is showing right now: `theme` may be "follow the system". */
  appliedTheme: Theme
  palette: PaletteId; onPalette: (value: PaletteId) => void
  /** Opened from a specific place, such as a column's display button. */
  section?: SettingsSection
  onSave: (patch: Partial<AppSettings>, display: DisplayPreferences) => Promise<void>; onClose: () => void
  onImported: (settings: AppSettings) => void
  /** Called instead of `onClose`, once the dialog has left. */
  onReplayGuide: () => void
}) {
  const [section, setSection] = useState<SectionId>(requested ?? lastSection)
  const [blockedWords, setBlockedWords] = useState(preferences.blockedKeywords.join('\n')), [blockedPeople, setBlockedPeople] = useState(userLines(preferences.blockedUsers))
  const [markedWords, setMarkedWords] = useState(preferences.highlightKeywords.join('\n')), [markedPeople, setMarkedPeople] = useState(userLines(preferences.highlightUsers))
  const [chatFont, setChatFont] = useState(preferences.chatFontSize), [compact, setCompact] = useState(preferences.chatCompact), [showTime, setShowTime] = useState(preferences.showMessageTime)
  const [restorePlayers, setRestorePlayers] = useState(preferences.restorePlayers)
  const [sentLimit, setSentLimit] = useState(String(preferences.sentHistoryLimit))
  const [enabled, setEnabled] = useState(settings.saveDanmaku)
  const [seconds, setSeconds] = useState(String(settings.saveIntervalSeconds))
  const [messageLimit, setMessageLimit] = useState(() => String(liveMessageLimit(settings.liveMessageLimit)))
  const [memorySample, setMemorySample] = useState(liveMemorySample)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [hints,setHints]=useState(preferences.entryHints),[merge,setMerge]=useState(preferences.mergeRepeated)
  const [mergeSeconds,setMergeSeconds]=useState(String(preferences.mergeWindowSeconds)),[minCount,setMinCount]=useState(String(preferences.mergeMinCount))
  const [maxGap,setMaxGap]=useState(String(preferences.mergeMaxGap))
  const [ticker,setTicker]=useState(preferences.giftTicker),[tickerFree,setTickerFree]=useState(preferences.giftTickerFree),[tickerSeconds,setTickerSeconds]=useState(String(preferences.giftTickerSeconds))
  const [lotteryIcon,setLotteryIcon]=useState(preferences.lotteryIcon),[lotteryPopup,setLotteryPopup]=useState(preferences.lotteryPopup)
  const [customBubble, setCustomBubble] = useState(Boolean(preferences.selfBubbleColor))
  const [bubbleColor, setBubbleColor] = useState(preferences.selfBubbleColor || '#264a60')
  const [reminders,setReminders]=useState(()=>normalizeLiveReminders(settings.liveReminders))
  const [pollSeconds,setPollSeconds]=useState(()=>String(normalizeLiveReminders(settings.liveReminders).pollSeconds))
  const [dynamicReminders,setDynamicReminders]=useState(()=>normalizeDynamicReminders(settings.dynamicReminders))
  const [dynamicPoll,setDynamicPoll]=useState(()=>String(normalizeDynamicReminders(settings.dynamicReminders).pollSeconds))
  const cancel = useRef<HTMLButtonElement>(null)
  const modal = useRef<ModalHandle>(null)
  const nav = useRef<HTMLDivElement>(null)
  const busyRef = useRef(busy)
  busyRef.current = busy
  const title = useId()
  const memoryHint = useId()
  // The native dialog restores focus on close; start on 取消 so Enter never saves by accident.
  useEffect(() => { cancel.current?.focus() }, [])
  useEffect(() => { lastSection = section }, [section])
  const close = (): void => modal.current?.close()
  const interval = Number(seconds)
  const validInterval = Number.isInteger(interval) && interval >= MIN_SAVE_INTERVAL_SECONDS && interval <= MAX_SAVE_INTERVAL_SECONDS
  const validMerge=Number.isInteger(Number(mergeSeconds)) && Number(mergeSeconds)>=1 && Number(mergeSeconds)<=30 && Number.isInteger(Number(minCount)) && Number(minCount)>=2 && Number(minCount)<=20 && Number.isInteger(Number(maxGap)) && Number(maxGap)>=0 && Number(maxGap)<=20
  const validTicker=Number.isInteger(Number(tickerSeconds)) && Number(tickerSeconds)>=GIFT_TICKER_SECONDS.min && Number(tickerSeconds)<=GIFT_TICKER_SECONDS.max
  const validPoll=Number.isInteger(Number(pollSeconds)) && Number(pollSeconds)>=MIN_LIVE_POLL_SECONDS && Number(pollSeconds)<=MAX_LIVE_POLL_SECONDS
  const validDynamicPoll=dynamicPoll.trim()!=='' && Number.isInteger(Number(dynamicPoll)) && Number(dynamicPoll)>=MIN_DYNAMIC_POLL_SECONDS && Number(dynamicPoll)<=MAX_DYNAMIC_POLL_SECONDS
  const validMessageLimit = validLiveMessageLimit(Number(messageLimit))
  const validSentLimit = Number.isInteger(Number(sentLimit)) && Number(sentLimit) >= SENT_HISTORY_LIMIT.min && Number(sentLimit) <= SENT_HISTORY_LIMIT.max
  const memory = estimateMessageMemory(Number(messageLimit), memorySample)
  const parsedBlocked = parseUsers(blockedPeople), parsedMarked = parseUsers(markedPeople)
  const validRules = [parsedBlocked, parsedMarked].every(list => list.every(Boolean) && list.length <= 200) && [parseWords(blockedWords), parseWords(markedWords)].every(list => list.length <= 100 && list.every(word => word.length <= 100))
  // A problem may sit in a section that is not on screen, so the sidebar marks where it is.
  const problems: Partial<Record<SectionId, boolean>> = {
    appearance: customBubble && !validBubbleColor(bubbleColor),
    chat: (merge && !validMerge) || (ticker && !validTicker) || !validSentLimit,
    filters: !validRules,
    reminders: !validPoll || !validDynamicPoll,
    storage: !validInterval || !validMessageLimit,
  }
  const valid = !Object.values(problems).some(Boolean)
  const save = async () => {
    if (busy || !valid) return
    setBusy(true); setError(undefined)
    try { await onSave({ saveDanmaku: enabled, saveIntervalSeconds: interval, liveMessageLimit: Number(messageLimit), liveReminders:{...reminders,pollSeconds:Number(pollSeconds)}, dynamicReminders:{...dynamicReminders,kinds:{...dynamicReminders.kinds},pollSeconds:Number(dynamicPoll)} },normalizeDisplay({...preferences,selfBubbleColor:customBubble?bubbleColor:null,entryHints:hints,mergeRepeated:merge,mergeWindowSeconds:Number(mergeSeconds),mergeMinCount:Number(minCount),mergeMaxGap:Number(maxGap),giftTicker:ticker,giftTickerFree:tickerFree,giftTickerSeconds:validTicker?Number(tickerSeconds):preferences.giftTickerSeconds,lotteryIcon,lotteryPopup,chatFontSize:chatFont,chatCompact:compact,showMessageTime:showTime,restorePlayers,
      sentHistoryLimit:Number(sentLimit),blockedKeywords:parseWords(blockedWords),blockedUsers:knownUsers(parsedBlocked),highlightKeywords:parseWords(markedWords),highlightUsers:knownUsers(parsedMarked)})); close() }
    catch (err) { setError(err instanceof Error ? err.message : String(err)) }
    finally { setBusy(false) }
  }
  const moveSection = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    if (busyRef.current) return
    const at = SECTIONS.findIndex(item => item.id === section)
    const next = SECTIONS[(at + (event.key === 'ArrowDown' ? 1 : SECTIONS.length - 1)) % SECTIONS.length]
    setSection(next.id)
    nav.current?.querySelector<HTMLElement>(`[data-settings-tab="${next.id}"]`)?.focus()
  }
  const current = SECTIONS.find(item => item.id === section)!
  return <Modal ref={modal} className="modal settings-modal" labelledBy={title} canClose={() => !busyRef.current} onClose={onClose}>
    <div className="settings-layout" aria-busy={busy}>
      <aside className="settings-nav">
        <h2 id={title}>设置</h2>
        <div ref={nav} role="tablist" aria-orientation="vertical" aria-label="设置分类" onKeyDown={moveSection}>
          {/* One sliding marker instead of a background per tab, so moving between categories reads as one motion. */}
          <i className="settings-nav-marker" aria-hidden style={{ '--at': SECTIONS.findIndex(item => item.id === section) } as CSSProperties}/>
          {SECTIONS.map(item => <button type="button" role="tab" key={item.id} disabled={busy} data-settings-tab={item.id} aria-selected={section === item.id} tabIndex={section === item.id ? 0 : -1} onClick={() => setSection(item.id)}>
            <item.icon size={16} aria-hidden/><span>{item.label}</span>{problems[item.id] && <i className="settings-nav-alert" title="这里有需要修正的内容"/>}
          </button>)}
        </div>
      </aside>
      <div className="settings-content">
        <div className="settings-body" role="tabpanel" aria-label={current.label} key={section}>
          <h3 className="settings-title">{current.label}</h3>

          {section === 'appearance' && <>
            <section className="settings-group">
              <h4>主题</h4>
              <div className="theme-choices" role="radiogroup" aria-label="主题">
                {THEMES.map(item => <label key={item.value} className="theme-choice" data-checked={theme === item.value || undefined}>
                  <input type="radio" name="settings-theme" aria-label={item.label} checked={theme === item.value} onChange={() => onTheme(item.value)}/>
                  <item.icon size={18} aria-hidden/>{item.label}
                </label>)}
              </div>
              <p className="hint">主题选择后立即生效。</p>
            </section>
            <section className="settings-group">
              <h4>浅色配色</h4>
              <div className="palette-choices" role="radiogroup" aria-label="浅色配色">
                {PALETTES.map(item => <label key={item.id} className="palette-choice" data-palette-choice={item.id} data-checked={palette === item.id || undefined}>
                  <input type="radio" name="settings-palette" aria-label={item.label} checked={palette === item.id} onChange={() => onPalette(item.id)}/>
                  <span className="palette-swatches" aria-hidden>{item.swatches.map(color => <i key={color} style={{ background: color }}/>)}</span>
                  {palette === item.id && <span className="palette-check" aria-hidden><Check size={13}/></span>}
                  <span>{item.label}<small>{item.detail}</small></span>
                </label>)}
              </div>
              <p className="hint">{appliedTheme === 'light' ? '配色选择后立即生效。' : '现在是深色模式，配色会在切换到浅色时生效。'}</p>
            </section>
            <section className="settings-group self-bubble-setting">
              <h4>我的气泡</h4>
              <label className="settings-toggle"><input type="checkbox" aria-label="自定义我的气泡颜色" checked={customBubble} disabled={busy} onChange={e=>setCustomBubble(e.target.checked)}/>自定义我的气泡背景色</label>
              {customBubble && <div className="self-bubble-inputs">
                <input type="color" aria-label="我的气泡背景色" value={validBubbleColor(bubbleColor)?bubbleColor:'#264a60'} disabled={busy} onChange={e=>setBubbleColor(e.target.value)}/>
                <input type="text" aria-label="气泡颜色十六进制" value={bubbleColor} maxLength={7} placeholder="#264a60" disabled={busy} onChange={e=>setBubbleColor(e.target.value)}/>
                <button type="button" disabled={busy} onClick={()=>setCustomBubble(false)}>恢复默认</button>
              </div>}
              {customBubble && !validBubbleColor(bubbleColor) && <p className="error">请输入 # 加六位十六进制颜色。</p>}
              {customBubble && validBubbleColor(bubbleColor) && <div className="self-bubble-preview" style={{background:bubbleColor,color:bubbleTextColor(bubbleColor)}}>我：这是一条气泡预览</div>}
              <p className="hint">只改变本机自己消息的背景色，适用于所有房间和本地历史；文字自动使用深色或白色。</p>
            </section>
          </>}

          {section === 'chat' && <>
            <section className="settings-group">
              <h4>发送历史</h4>
              <label className="settings-interval">每房间保留条数<input type="number" aria-label="最近发送保留条数" min={SENT_HISTORY_LIMIT.min} max={SENT_HISTORY_LIMIT.max} step={1} value={sentLimit} disabled={busy} onChange={e=>setSentLimit(e.target.value)}/></label>
              {!validSentLimit && <p className="error" role="alert">请输入 {SENT_HISTORY_LIMIT.min}–{SENT_HISTORY_LIMIT.max} 之间的整数。</p>}
              <p className="hint">只保留本次运行中手动发送成功的文字，重复内容移到最新。↑ 调出最近发送，连续按三次 ↑ 展开完整列表，可滚动或用 ↑ ↓ 选择；Enter 填入，Esc 恢复原草稿。</p>
            </section>
            <section className="settings-group">
              <h4>阅读</h4>
              <label className="settings-range">弹幕字号 <output>{chatFont} px</output>
                <input type="range" aria-label="弹幕字号" min={CHAT_FONT_SIZE.min} max={CHAT_FONT_SIZE.max} step={1} value={chatFont} disabled={busy} onChange={e=>setChatFont(Number(e.target.value))}/>
              </label>
              <div className={`chat-preview${compact ? ' is-compact' : ''}`} style={{ fontSize: chatFont }} aria-hidden>
                <div><b>观众甲</b>：这是一条弹幕的样子{showTime && <time>20:30:15</time>}</div>
                <div><b>观众乙</b>：字号和间距在这里预览{showTime && <time>20:30:18</time>}</div>
              </div>
              <label className="settings-toggle"><input type="checkbox" aria-label="紧凑模式" checked={compact} disabled={busy} onChange={e=>setCompact(e.target.checked)}/>紧凑模式 <small>减小行距，标题区只保留一行，屏幕上能看到更多消息</small></label>
              <label className="settings-toggle"><input type="checkbox" aria-label="显示消息时间" checked={showTime} disabled={busy} onChange={e=>setShowTime(e.target.checked)}/>显示每条消息的时间</label>
            </section>
            <section className="settings-group">
              <h4>弹幕</h4>
              <label className="entry-setting"><span className="entry-setting-icon"><Layers3 size={19}/></span><span><strong>合并重复弹幕与表情</strong><small>相同内容显示为「原文／表情 ×数量」；自己发的弹幕不合并，每条单独显示</small></span><input type="checkbox" aria-label="合并重复弹幕与表情" checked={merge} disabled={busy} onChange={e=>setMerge(e.target.checked)}/></label>
              {merge && <div className="merge-options"><label>时间窗口（秒）<input type="number" aria-label="重复弹幕合并时间（秒）" value={mergeSeconds} min={1} max={30} disabled={busy} onChange={e=>setMergeSeconds(e.target.value)}/></label><label>至少几条<input type="number" aria-label="重复弹幕合并门槛" value={minCount} min={2} max={20} disabled={busy} onChange={e=>setMinCount(e.target.value)}/></label><label>允许间隔条数<input type="number" aria-label="重复弹幕允许间隔条数" value={maxGap} min={0} max={20} disabled={busy} onChange={e=>setMaxGap(e.target.value)}/></label><p className="hint">0 表示必须相邻；例如 2 表示两次相同内容之间可夹 2 条消息。时间从第一条算起，其他消息保留，本地记录仍逐条保存。</p>{!validMerge && <p className="error">时间 1–30 秒，门槛 2–20 条，间隔 0–20 条，均为整数。</p>}</div>}
              <label className="entry-setting"><span className="entry-setting-icon"><Sparkles size={19}/></span><span><strong>进场和关注提示</strong><small>在弹幕区上方显示</small></span><input type="checkbox" aria-label="设置进场与关注提示" checked={hints} disabled={busy} onChange={e=>setHints(e.target.checked)}/></label>
            </section>
            <section className="settings-group">
              <h4>礼物</h4>
              <label className="entry-setting"><span className="entry-setting-icon"><Gift size={19}/></span><span><strong>礼物提示</strong><small>他人赠送时，在弹幕上方短暂浮现一行小字；不进入弹幕列表</small></span><input type="checkbox" aria-label="礼物提示" checked={ticker} disabled={busy} onChange={e=>setTicker(e.target.checked)}/></label>
              {ticker && <div className="merge-options"><label>几秒后消隐<input type="number" aria-label="礼物提示消隐时间（秒）" value={tickerSeconds} min={GIFT_TICKER_SECONDS.min} max={GIFT_TICKER_SECONDS.max} disabled={busy} onChange={e=>setTickerSeconds(e.target.value)}/></label><label className="settings-toggle"><input type="checkbox" aria-label="礼物提示包含免费礼物" checked={tickerFree} disabled={busy} onChange={e=>setTickerFree(e.target.checked)}/>包含免费礼物</label><p className="hint">最多占约 1.3 条弹幕的高度，鼠标可以穿过去点下面的弹幕。</p>{!validTicker && <p className="error">请输入 {GIFT_TICKER_SECONDS.min}–{GIFT_TICKER_SECONDS.max} 的整数。</p>}</div>}
            </section>
          </>}

          {section === 'filters' && <>
            <section className="settings-group display-setting-section">
              <h4>屏蔽</h4>
              <label htmlFor="blocked-keywords">关键词 <small>每行一个，作用于弹幕和 SC</small></label>
              <textarea id="blocked-keywords" aria-label="屏蔽关键词" rows={4} value={blockedWords} disabled={busy} onChange={e=>setBlockedWords(e.target.value)}/>
              <label htmlFor="blocked-users">用户 <small>每行一个 UID，后面可以加备注</small></label>
              <textarea id="blocked-users" aria-label="屏蔽用户 UID" rows={3} value={blockedPeople} disabled={busy} onChange={e=>setBlockedPeople(e.target.value)} placeholder="123456 备注"/>
            </section>
            <section className="settings-group display-setting-section">
              <h4>高亮</h4>
              <label htmlFor="highlight-keywords">关键词 <small>每行一个，命中的弹幕会加底色并标出关键词</small></label>
              <textarea id="highlight-keywords" aria-label="高亮关键词" rows={3} value={markedWords} disabled={busy} onChange={e=>setMarkedWords(e.target.value)}/>
              <label htmlFor="highlight-users">用户 <small>每行一个 UID，后面可以加备注</small></label>
              <textarea id="highlight-users" aria-label="高亮用户 UID" rows={2} value={markedPeople} disabled={busy} onChange={e=>setMarkedPeople(e.target.value)} placeholder="123456 备注"/>
              {!validRules && <p className="error" role="alert">UID 格式不对，或超出上限（关键词 100 个、每个 100 字，用户 200 个）。</p>}
              <p className="hint">对所有直播间生效，只保存在本机，不会删除本地记录，也不会改动 B 站账号的屏蔽名单。在弹幕上右键也可以屏蔽或高亮某个人。</p>
            </section>
          </>}

          {section === 'player' && <section className="settings-group">
            <h4>启动</h4>
            <label className="entry-setting"><span className="entry-setting-icon"><MonitorPlay size={19}/></span><span><strong>重启后恢复打开的画面</strong><small>下次启动时自动打开上次开着的直播画面。每个画面都会立刻开始拉流，占用网络和解码资源</small></span><input type="checkbox" aria-label="重启后恢复打开的画面" checked={restorePlayers} disabled={busy} onChange={e=>setRestorePlayers(e.target.checked)}/></label>
            <p className="hint">布局方案会记住各房间的画面是否打开，切换方案时一起恢复。播放模式和同时播放上限在顶部的播放菜单里设置。</p>
          </section>}

          {section === 'reminders' && <>
            <section className="settings-group settings-notifications">
              <h4>开播提醒</h4>
              <label className="entry-setting"><span className="entry-setting-icon"><Bell size={19}/></span><span><strong>接收开播提醒</strong><small>约 7 秒后消失，不抢焦点、不播放声音</small></span><input type="checkbox" aria-label="启用开播提醒" checked={reminders.enabled} disabled={busy} onChange={e=>setReminders({...reminders,enabled:e.target.checked})}/></label>
              <fieldset className="reminder-options" disabled={busy||!reminders.enabled}>
                <legend>提醒范围与方式</legend>
                <label className="revenue-field">应用内弹出位置<select aria-label="开播提醒弹出位置" value={reminders.position} onChange={e=>setReminders({...reminders,position:e.target.value as LiveReminderPosition})}>
                  <option value="top-left">左上角（默认）</option><option value="top-right">右上角</option><option value="bottom-left">左下角</option><option value="bottom-right">右下角</option>
                </select></label>
                <label className="settings-toggle"><input type="checkbox" aria-label="收藏直播间开播提醒" checked={reminders.favorites} onChange={e=>setReminders({...reminders,favorites:e.target.checked})}/>我的收藏 <small>列表收起后仍检查</small></label>
                <label className="settings-toggle"><input type="checkbox" aria-label="已打开直播间开播提醒" checked={reminders.opened} onChange={e=>setReminders({...reminders,opened:e.target.checked})}/>已打开的直播间 <small>优先使用实时开播消息</small></label>
                <label className="settings-toggle"><input type="checkbox" aria-label="后台系统开播通知" checked={reminders.system} onChange={e=>setReminders({...reminders,system:e.target.checked})}/>应用在后台时，另发静音系统通知</label>
                <label className="revenue-field">检查间隔（秒）<input type="number" min={MIN_LIVE_POLL_SECONDS} max={MAX_LIVE_POLL_SECONDS} step={1} aria-label="开播检查间隔（秒）" value={pollSeconds} onChange={e=>setPollSeconds(e.target.value)}/></label>
              </fieldset>
              {!validPoll && <p className="error">检查间隔请输入 30–300 的整数。</p>}
              <p className="hint">首次读取时已在直播的房间不提醒；轮播不算开播。同一房间 5 分钟内最多提醒一次。应用需保持运行，退出后不检查；系统通知受安装方式及 Windows 通知设置影响。</p>
            </section>
            <section className="settings-group settings-dynamics">
              <h4>动态提醒</h4>
              <label className="entry-setting"><span className="entry-setting-icon"><Newspaper size={19}/></span><span><strong>收藏主播的动态</strong><small>用你的登录信息定时读取 B 站关注动态，只留下收藏主播的内容；只读，不代发任何内容</small></span><input type="checkbox" aria-label="启用动态提醒" checked={dynamicReminders.enabled} disabled={busy} onChange={e=>setDynamicReminders({...dynamicReminders,enabled:e.target.checked})}/></label>
              <fieldset className="reminder-options" disabled={busy||!dynamicReminders.enabled}>
                <legend>提醒方式与类型</legend>
                <label className="settings-toggle"><input type="checkbox" aria-label="后台系统动态通知" checked={dynamicReminders.system} onChange={e=>setDynamicReminders({...dynamicReminders,system:e.target.checked})}/>应用在后台时，另发静音系统通知</label>
                <label className="revenue-field">检查间隔（秒）<input type="number" min={MIN_DYNAMIC_POLL_SECONDS} max={MAX_DYNAMIC_POLL_SECONDS} step={1} aria-label="动态检查间隔（秒）" value={dynamicPoll} onChange={e=>setDynamicPoll(e.target.value)}/></label>
                <div className="dynamic-kind-options" role="group" aria-label="提醒的动态类型">
                  {REMINDABLE_KINDS.map(kind => <label key={kind} className="settings-toggle"><input type="checkbox" aria-label={`${REMINDABLE_LABELS[kind]}动态提醒`} checked={dynamicReminders.kinds[kind]} onChange={e=>setDynamicReminders({...dynamicReminders,kinds:{...dynamicReminders.kinds,[kind]:e.target.checked}})}/>{REMINDABLE_LABELS[kind]}</label>)}
                </div>
              </fieldset>
              {!validDynamicPoll && <p className="error">动态检查间隔请输入 60–600 的整数。</p>}
              <p className="hint">只覆盖已在 B 站关注的收藏主播。第一次读取只建立基线，不提醒；之后每轮的新动态合并成一条提示，弹出位置同开播提醒。开播产生的动态不提醒；关闭的类型仍会出现在「直播列表 → 动态」里。单个收藏的动态提醒可在「我的收藏」里关闭。遇到 B 站限制时自动暂停 10–60 分钟；退出登录或切换账号会清空缓存的动态。</p>
            </section>
            <section className="settings-group">
              <h4>抽奖</h4>
              <label className="entry-setting"><span className="entry-setting-icon"><Timer size={19}/></span><span><strong>抽奖图标</strong><small>天选时刻和人气红包：在画面右上角显示图标和倒计时，点击在 B 站打开</small></span><input type="checkbox" aria-label="抽奖图标" checked={lotteryIcon} disabled={busy} onChange={e=>setLotteryIcon(e.target.checked)}/></label>
              {lotteryIcon && <label className="settings-toggle settings-indent"><input type="checkbox" aria-label="抽奖文字提醒" checked={lotteryPopup} disabled={busy} onChange={e=>setLotteryPopup(e.target.checked)}/>出现时在图标左侧弹出文字提醒</label>}
            </section>
          </>}

          {section === 'storage' && <>
            <section className="settings-group settings-recording">
              <h4>本地记录</h4>
              <label className="settings-toggle"><input type="checkbox" aria-label="保存收到的消息" checked={enabled} disabled={busy} onChange={(e) => setEnabled(e.target.checked)} />保存收到的消息</label>
              <label className="revenue-field">写入间隔（秒）
                <input type="number" min={MIN_SAVE_INTERVAL_SECONDS} max={MAX_SAVE_INTERVAL_SECONDS} step={1} value={seconds} disabled={busy}
                  aria-label="自动保存间隔（秒）" onChange={(e) => setSeconds(e.target.value)} />
              </label>
              <p className="hint">5–300 秒，默认 30。间隔越长，程序意外退出时丢的消息越多；正常退出会先写完。</p>
              {!validInterval && <p className="error">请输入 5–300 的整数。</p>}
            </section>
            <section className="settings-group settings-memory">
              <h4>实时消息缓存</h4>
              <label className="revenue-field">每个房间保留条数<input type="number" min={MIN_LIVE_MESSAGE_LIMIT} max={MAX_LIVE_MESSAGE_LIMIT} step={1} disabled={busy}
                aria-label="每房间实时缓存条数" aria-describedby={memoryHint} value={messageLimit} onChange={e => setMessageLimit(e.target.value)}/></label>
              <div className="memory-presets">{[1000, DEFAULT_LIVE_MESSAGE_LIMIT, 10000, MAX_LIVE_MESSAGE_LIMIT].map(n => <button type="button" key={n} disabled={busy} aria-pressed={Number(messageLimit) === n} onClick={() => setMessageLimit(String(n))}>{n.toLocaleString()} 条{n === DEFAULT_LIVE_MESSAGE_LIMIT ? '（默认）' : ''}</button>)}</div>
              {!validMessageLimit && <p className="error">请输入 100–50,000 的整数。</p>}
              <div id={memoryHint} className="memory-estimate" aria-live="polite">
                {validMessageLimit && <><p>缓存满载后，每个房间约 <strong>{memoryRange(memory.perRoomLow, memory.perRoomHigh)}</strong>。</p>
                  <p>当前打开 {memorySample.roomCount} 个房间，满载合计约 <strong>{memoryRange(memory.allRoomsLow, memory.allRoomsHigh)}</strong>。</p></>}
                <p>当前实时缓存：{memorySample.currentMessages.toLocaleString()} 条。{memorySample.sampleCount ? `按 ${memorySample.sampleCount} 条实际消息样本估算` : '暂无消息样本，按普通文字消息模型估算'}。<button type="button" disabled={busy} onClick={() => setMemorySample(liveMemorySample())}>刷新样本</button></p>
              </div>
              <p className="hint">这是消息缓存的粗略范围，不代表应用总内存；界面、视频、图片、SC 板和历史阅读等还会占用内存。默认每房间 5,000 条，保存后立即生效；调低会移出较旧的实时缓存，调高不会恢复已丢弃的消息。</p>
            </section>
            <HistoryManager/>
          </>}

          {section === 'shortcuts' && <section className="settings-group settings-shortcuts">
            <dl className="shortcut-list">{SHORTCUTS.map(([keys, action]) => <div key={keys}><dt><kbd>{keys}</kbd></dt><dd>{action}</dd></div>)}</dl>
          </section>}

          {section === 'guide' && <SettingsGuide disabled={busy} onReplay={() => modal.current?.close(onReplayGuide)}/>}
          {section === 'about' && <SettingsAbout/>}
          {section === 'transfer' && <SettingsTransfer onBusy={setBusy} onApplied={value => { onImported(value); close() }}/>}
        </div>
        {error && <p className="error settings-save-error" role="alert">{error}</p>}
        <div className="modal-actions">
          {!valid && <span className="settings-invalid" role="status">左侧标记的分类里有内容需要修正</span>}
          <button type="button" ref={cancel} disabled={busy} onClick={close}>{section === 'transfer' ? '关闭' : '取消'}</button>
          {section !== 'transfer' && <button type="button" className="primary" disabled={!valid || busy} onClick={() => void save()}>{busy ? '保存中…' : '保存'}</button>}
        </div>
      </div>
    </div>
  </Modal>
}

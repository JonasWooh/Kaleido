import { muteKeys, muteModifiers, validMuteShortcut } from '@shared/muteShortcut'
import { StorageUsage } from './StorageUsage'
import type { AppSettings } from '@shared/types'
import { HISTORY_KEEP_DAYS, MIN_SAVE_INTERVAL_SECONDS, MAX_SAVE_INTERVAL_SECONDS, keepChangeRemoves } from '@shared/settings'
import { ConfirmActions } from './ConfirmActions'
import { type ComponentType, type KeyboardEvent, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { CHAT_FONT_SIZE, GIFT_TICKER_SECONDS, SENT_HISTORY_LIMIT, type DisplayPreferences } from '@shared/community'
import { giftThresholdYuan, parseGiftThresholdYuan } from '@shared/giftDisplay'
import { HistoryManager } from './HistoryManager'
import { RecorderSettings } from './RecorderSettings'
import { useWallPreferences, updateWallPreferences } from './wallPreferences'
import { Modal, type ModalHandle } from './Modal'
import { SettingsAbout } from './SettingsAbout'
import { UpdateMark } from './UpdateNotice'
import { SettingsFind } from './SettingsFind'
import { SettingsGuide } from './SettingsGuide'
import { SettingsTransfer } from './SettingsTransfer'
import { PaymentSetting } from './PaymentSetting'
import { bubbleTextColor, normalizeDisplay, validBubbleColor } from './displayPreferences'
import { Bell, BookOpen, Check, Database, Info, Keyboard, Layers3, ListFilter, MessageSquareText, Monitor, MonitorPlay, Moon, Palette, PanelTop, ShieldCheck, Sun } from '@icons'
import { followSystemPause, onMac, saveSystemPause } from './mediaKeys'
import { shortcutList } from './shortcuts'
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

export function SettingsDialog({ settings, muteUnavailable, preferences, theme, appliedTheme, palette, section: requested, onTheme, onPalette, onSave, onImported, onSettingsChange, onReplayGuide, onClose }: {
  settings: AppSettings; muteUnavailable: boolean; preferences: DisplayPreferences; theme: ThemePreference; onTheme: (value: ThemePreference) => void
  /** What the window is showing right now: `theme` may be "follow the system". */
  appliedTheme: Theme
  palette: PaletteId; onPalette: (value: PaletteId) => void
  /** Opened from a specific place, such as a column's display button. */
  section?: SettingsSection
  onSave: (patch: Partial<AppSettings>, display: DisplayPreferences) => Promise<void>; onClose: () => void
  onImported: (settings: AppSettings) => void
  onSettingsChange: (settings: AppSettings) => void
  /** Called instead of `onClose`, once the dialog has left. */
  onReplayGuide: () => void
}) {
  const [section, setSection] = useState<SectionId>(requested ?? lastSection)
  const [blockedWords, setBlockedWords] = useState(preferences.blockedKeywords.join('\n')), [blockedPeople, setBlockedPeople] = useState(userLines(preferences.blockedUsers))
  const [markedWords, setMarkedWords] = useState(preferences.highlightKeywords.join('\n')), [markedPeople, setMarkedPeople] = useState(userLines(preferences.highlightUsers))
  const [chatFont, setChatFont] = useState(preferences.chatFontSize), [compact, setCompact] = useState(preferences.chatCompact), [showTime, setShowTime] = useState(preferences.showMessageTime)
  const [systemPause, setSystemPause] = useState(followSystemPause)
  const [restorePlayers, setRestorePlayers] = useState(preferences.restorePlayers)
  const [mentions, setMentions] = useState(preferences.highlightMentions)
  const [alerts, setAlerts] = useState(preferences.highlightAlerts)
  const [muteKey, setMuteKey] = useState(settings.muteShortcut ?? null)
  const modifiers = muteKey?.slice(0, muteKey.lastIndexOf('+')) ?? ''
  const keyName = muteKey?.slice(muteKey.lastIndexOf('+') + 1) ?? 'M'
  const wall = useWallPreferences()
  const [smallQuality, setSmallQuality] = useState(wall.smallQuality)
  const [fullSpeed, setFullSpeed] = useState(settings.backgroundFullSpeed === true)
  const [sentLimit, setSentLimit] = useState(String(preferences.sentHistoryLimit))
  const [enabled, setEnabled] = useState(settings.saveDanmaku)
  const canBlockLotteryDanmaku = typeof settings.blockLotteryDanmaku === 'boolean'
  const [blockLotteryDanmaku, setBlockLotteryDanmaku] = useState(settings.blockLotteryDanmaku === true)
  const [seconds, setSeconds] = useState(String(settings.saveIntervalSeconds))
  const [keepDays, setKeepDays] = useState(settings.historyKeepDays ?? 0)
  const [messageLimit, setMessageLimit] = useState(() => String(liveMessageLimit(settings.liveMessageLimit)))
  const [memorySample, setMemorySample] = useState(liveMemorySample)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [hints,setHints]=useState(preferences.entryHints),[merge,setMerge]=useState(preferences.mergeRepeated)
  const [mergeSeconds,setMergeSeconds]=useState(String(preferences.mergeWindowSeconds)),[minCount,setMinCount]=useState(String(preferences.mergeMinCount))
  const [maxGap,setMaxGap]=useState(String(preferences.mergeMaxGap))
  const [giftMode, setGiftMode] = useState(preferences.giftDisplayMode)
  const [giftThreshold, setGiftThreshold] = useState(() => giftThresholdYuan(preferences.giftInlineMinGold))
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
  const marker = useRef<HTMLElement>(null)
  const busyRef = useRef(busy)
  busyRef.current = busy
  const title = useId()
  const memoryHint = useId()
  // The native dialog restores focus on close; start on 取消 so Enter never saves by accident.
  useEffect(() => { cancel.current?.focus() }, [])
  useEffect(() => { lastSection = section }, [section])
  useLayoutEffect(() => {
    const list = nav.current!, bar = marker.current!
    const viewport = list.parentElement!
    const tab = list.querySelector<HTMLButtonElement>('[aria-selected="true"]')!
    const place = () => {
      // Search, validation or zoom can move the active category out of view
      // without moving focus. Keep it visible in either layout.
      if (viewport.scrollHeight > viewport.clientHeight) tab.scrollIntoView({ block: 'nearest', behavior: 'instant' })
      // The wrapped layout highlights the button itself. Don't slide from its old row when the sidebar returns.
      const wrapped = getComputedStyle(list).flexDirection === 'row'
      list.setAttribute('aria-orientation', wrapped ? 'horizontal' : 'vertical')
      if (wrapped) { bar.removeAttribute('style'); return }
      // Offsets relative to the tab list include the gaps and ignore the dialog's entrance scale.
      const { offsetTop, offsetHeight } = tab
      bar.style.height = `${offsetHeight}px`
      bar.style.transform = `translateY(${offsetTop}px)`
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(viewport)
    observer.observe(list)
    observer.observe(tab)
    return () => observer.disconnect()
  }, [section])
  const close = (): void => modal.current?.close()
  const interval = Number(seconds)
  const validInterval = Number.isInteger(interval) && interval >= MIN_SAVE_INTERVAL_SECONDS && interval <= MAX_SAVE_INTERVAL_SECONDS
  const validMerge=Number.isInteger(Number(mergeSeconds)) && Number(mergeSeconds)>=1 && Number(mergeSeconds)<=30 && Number.isInteger(Number(minCount)) && Number(minCount)>=2 && Number(minCount)<=20 && Number.isInteger(Number(maxGap)) && Number(maxGap)>=0 && Number(maxGap)<=20
  const inlineMinGold = parseGiftThresholdYuan(giftThreshold)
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
    chat: (merge && !validMerge) || (ticker && !validTicker) || (giftMode === 'threshold' && inlineMinGold === undefined) || !validSentLimit,
    filters: !validRules,
    shortcuts: !validMuteShortcut(muteKey, onMac()),
    reminders: !validPoll || !validDynamicPoll,
    storage: !validInterval || !validMessageLimit,
  }
  const valid = !Object.values(problems).some(Boolean)
  // Everything 保存 writes, as typed. Esc or a click on the backdrop with any of it changed asks first (取消 does not:
  // it says what it does). Compared only when asked to close, so typing costs nothing.
  const draft = [blockedWords, blockedPeople, markedWords, markedPeople, chatFont, compact, showTime, restorePlayers, systemPause, mentions, alerts, fullSpeed, muteKey,
    smallQuality, sentLimit, enabled, blockLotteryDanmaku, seconds, keepDays, messageLimit, hints, merge, mergeSeconds, minCount, maxGap, giftMode, giftThreshold,
    ticker, tickerFree, tickerSeconds, lotteryIcon, lotteryPopup, customBubble, bubbleColor, reminders, pollSeconds, dynamicReminders, dynamicPoll]
  const [openedDraft] = useState(() => JSON.stringify(draft))
  const latestDraft = useRef(draft)
  latestDraft.current = draft
  const [leaving, setLeaving] = useState(false)
  // A shorter keep-for limit removes records for good once saved, so 保存 asks first, with how many there are now.
  // count null: the records' folder is not connected, and the limit reaches it once it is.
  const [asking, setAsking] = useState<{ days: number; count?: number | null }>()
  const countRequest = useRef(0)
  useEffect(() => () => { countRequest.current++ }, [])
  const stopAsking = (): void => { countRequest.current++; setAsking(undefined) }
  // The question's buttons go away with focus on them: 取消 or Esc puts it back where it was before the question
  // (保存, or the field being edited when Esc asked), not on the page.
  const saveButton = useRef<HTMLButtonElement>(null), actions = useRef<HTMLDivElement>(null), wasAsking = useRef(false), returnTo = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    const open = asking !== undefined || leaving
    if (wasAsking.current && !open && (!document.activeElement || document.activeElement === document.body)) {
      (returnTo.current?.isConnected ? returnTo.current : saveButton.current ?? cancel.current)?.focus()
    }
    if (!open) returnTo.current = null
    wasAsking.current = open
  }, [asking, leaving])
  const canClose = (): boolean => {
    if (busyRef.current) return false
    if (JSON.stringify(latestDraft.current) === openedDraft) return true
    const active = document.activeElement
    if (active instanceof HTMLElement && !actions.current?.contains(active) && actions.current?.closest('dialog')?.contains(active)) returnTo.current = active
    stopAsking()
    setLeaving(true)
    return false
  }
  const save = async (sure = false) => {
    if (busy || !valid) return
    setLeaving(false)
    if (!sure && keepChangeRemoves(settings.historyKeepDays ?? 0, keepDays)) {
      const days = keepDays, request = ++countRequest.current
      returnTo.current = saveButton.current
      setAsking({ days })
      // Without a count the question still stands, with the days only.
      window.api.history.expiredCount(days).then(count => { if (request === countRequest.current) setAsking({ days, count }) }, () => {})
      return
    }
    stopAsking()
    setBusy(true); setError(undefined)
    try {
      const patch: Partial<AppSettings> = {}
      if (muteKey !== (settings.muteShortcut ?? null) || (muteUnavailable && section === 'shortcuts')) patch.muteShortcut = muteKey
      if (enabled !== settings.saveDanmaku) patch.saveDanmaku = enabled
      if (canBlockLotteryDanmaku && blockLotteryDanmaku !== settings.blockLotteryDanmaku) patch.blockLotteryDanmaku = blockLotteryDanmaku
      if (interval !== settings.saveIntervalSeconds) patch.saveIntervalSeconds = interval
      if (keepDays !== (settings.historyKeepDays ?? 0)) patch.historyKeepDays = keepDays
      if (fullSpeed !== (settings.backgroundFullSpeed === true)) patch.backgroundFullSpeed = fullSpeed
      if (Number(messageLimit) !== liveMessageLimit(settings.liveMessageLimit)) patch.liveMessageLimit = Number(messageLimit)
      const live = { ...reminders, pollSeconds: Number(pollSeconds) }
      const dynamic = { ...dynamicReminders, pollSeconds: Number(dynamicPoll) }
      if (JSON.stringify(live) !== JSON.stringify(normalizeLiveReminders(settings.liveReminders))) patch.liveReminders = live
      if (JSON.stringify(dynamic) !== JSON.stringify(normalizeDynamicReminders(settings.dynamicReminders))) patch.dynamicReminders = dynamic
      await onSave(patch, normalizeDisplay({...preferences,selfBubbleColor:customBubble?bubbleColor:null,entryHints:hints,mergeRepeated:merge,mergeWindowSeconds:Number(mergeSeconds),mergeMinCount:Number(minCount),mergeMaxGap:Number(maxGap),giftDisplayMode:giftMode,giftInlineMinGold:inlineMinGold ?? preferences.giftInlineMinGold,giftTicker:ticker,giftTickerFree:tickerFree,giftTickerSeconds:validTicker?Number(tickerSeconds):preferences.giftTickerSeconds,lotteryIcon,lotteryPopup,chatFontSize:chatFont,chatCompact:compact,showMessageTime:showTime,restorePlayers,highlightMentions:mentions,highlightAlerts:alerts,
        sentHistoryLimit:Number(sentLimit),blockedKeywords:parseWords(blockedWords),blockedUsers:knownUsers(parsedBlocked),highlightKeywords:parseWords(markedWords),highlightUsers:knownUsers(parsedMarked)}))
      saveSystemPause(systemPause)
      if (smallQuality !== wall.smallQuality) updateWallPreferences({ smallQuality })
      close()
    } catch (err) { setError(err instanceof Error ? err.message : String(err)) }
    finally { setBusy(false) }
  }
  const moveSection = (event: KeyboardEvent<HTMLDivElement>): void => {
    const row = event.currentTarget.getAttribute('aria-orientation') === 'horizontal'
    const forward = event.key === 'ArrowDown' || (row && event.key === 'ArrowRight')
    const back = event.key === 'ArrowUp' || (row && event.key === 'ArrowLeft')
    if (!forward && !back && event.key !== 'Home' && event.key !== 'End') return
    event.preventDefault()
    if (busyRef.current) return
    const at = SECTIONS.findIndex(item => item.id === section)
    const next = SECTIONS[event.key === 'Home' ? 0 : event.key === 'End' ? SECTIONS.length - 1
      : (at + (forward ? 1 : SECTIONS.length - 1)) % SECTIONS.length]
    setSection(next.id)
    nav.current?.querySelector<HTMLElement>(`[data-settings-tab="${next.id}"]`)?.focus()
  }
  const current = SECTIONS.find(item => item.id === section)!
  return <Modal ref={modal} className="modal settings-modal" labelledBy={title} canClose={canClose} onClose={onClose}>
    <div className="settings-layout" aria-busy={busy}>
      <aside className="settings-nav">
        <h2 id={title}>设置</h2>
        <div ref={nav} role="tablist" aria-label="设置分类" onKeyDown={moveSection}>
          {/* One sliding marker instead of a background per tab, so moving between categories reads as one motion. */}
          <i ref={marker} className="settings-nav-marker" aria-hidden/>
          {SECTIONS.map(item => <button type="button" role="tab" key={item.id} disabled={busy} data-settings-tab={item.id} aria-selected={section === item.id} tabIndex={section === item.id ? 0 : -1} onClick={() => setSection(item.id)}>
            <item.icon size={16} aria-hidden/><span>{item.label}</span>{problems[item.id] && <i className="settings-nav-alert" title="有内容需要修改"/>}
            {item.id === 'about' && <UpdateMark/>}
          </button>)}
        </div>
      </aside>
      <div className="settings-content">
        <SettingsFind sections={SECTIONS} label={current.label} select={setSection} busy={busy}/>
        <div className="settings-body" role="tabpanel" aria-label={current.label} key={section}>

          {section === 'appearance' && <>
            <section className="settings-group">
              <h4>主题</h4>
              <div className="theme-choices" role="radiogroup" aria-label="主题">
                {THEMES.map(item => <label key={item.value} className="theme-choice" data-checked={theme === item.value || undefined}>
                  <input type="radio" name="settings-theme" aria-label={item.label} checked={theme === item.value} onChange={() => onTheme(item.value)}/>
                  <item.icon size={18} aria-hidden/>{item.label}
                </label>)}
              </div>
            </section>
            <section className="settings-group">
              <h4>浅色配色</h4>
              <div className="palette-choices" role="radiogroup" aria-label="浅色配色">
                {PALETTES.map(item => <label key={item.id} className="palette-choice" data-palette-choice={item.id} data-checked={palette === item.id || undefined}>
                  <input type="radio" name="settings-palette" aria-label={item.label} checked={palette === item.id} onChange={() => onPalette(item.id)}/>
                  <span className="palette-swatches" aria-hidden>{item.swatches.map(color => <i key={color} style={{ background: color }}/>)}</span>
                  {palette === item.id && <span className="palette-check" aria-hidden><Check size={14}/></span>}
                  <span>{item.label}<small>{item.detail}</small></span>
                </label>)}
              </div>
              <p className="hint">{appliedTheme === 'light' ? '选择后立即生效' : '当前为深色模式，切换到浅色后生效'}</p>
            </section>
            <section className="settings-group self-bubble-setting">
              <h4>我的气泡</h4>
              <label className="settings-toggle"><input type="checkbox" aria-label="自定义我的气泡颜色" checked={customBubble} disabled={busy} onChange={e=>setCustomBubble(e.target.checked)}/>自定义气泡颜色</label>
              {customBubble && <div className="self-bubble-inputs">
                <input type="color" aria-label="我的气泡背景色" value={validBubbleColor(bubbleColor)?bubbleColor:'#264a60'} disabled={busy} onChange={e=>setBubbleColor(e.target.value)}/>
                <input type="text" aria-label="气泡颜色十六进制" value={bubbleColor} maxLength={7} placeholder="#264a60" disabled={busy} onChange={e=>setBubbleColor(e.target.value)}/>
                <button type="button" disabled={busy} onClick={()=>setCustomBubble(false)}>恢复默认</button>
              </div>}
              {customBubble && !validBubbleColor(bubbleColor) && <p className="error">请输入六位十六进制颜色，如 #264a60</p>}
              {customBubble && validBubbleColor(bubbleColor) && <div className="self-bubble-preview" style={{background:bubbleColor,color:bubbleTextColor(bubbleColor)}}>我：气泡颜色预览</div>}
              <p className="hint">仅用于自己发的消息，文字颜色自动适配。</p>
            </section>
          </>}

          {section === 'chat' && <>
            <section className="settings-group">
              <h4>发送历史</h4>
              <label className="settings-interval">每房间保留条数<input type="number" aria-label="最近发送保留条数" min={SENT_HISTORY_LIMIT.min} max={SENT_HISTORY_LIMIT.max} step={1} value={sentLimit} disabled={busy} onChange={e=>setSentLimit(e.target.value)}/></label>
              {!validSentLimit && <p className="error" role="alert">请输入 {SENT_HISTORY_LIMIT.min}–{SENT_HISTORY_LIMIT.max} 的整数</p>}
              <p className="hint">记录本次运行中发出的内容。输入框按 ↑ 调出，连按三次展开。</p>
            </section>
            <section className="settings-group">
              <h4>阅读</h4>
              <label className="settings-range">弹幕字号 <output>{chatFont} px</output>
                <input type="range" aria-label="弹幕字号" min={CHAT_FONT_SIZE.min} max={CHAT_FONT_SIZE.max} step={1} value={chatFont} disabled={busy} onChange={e=>setChatFont(Number(e.target.value))}/>
              </label>
              <div className={`chat-preview${compact ? ' is-compact' : ''}`} style={{ fontSize: chatFont }} aria-hidden>
                <div><b>观众甲</b>：这是一条弹幕的样子{showTime && <time>20:30:15</time>}</div>
                <div><b>观众乙</b>：字号和行距会在这里预览{showTime && <time>20:30:18</time>}</div>
              </div>
              <label className="settings-toggle"><input type="checkbox" aria-label="紧凑模式" checked={compact} disabled={busy} onChange={e=>setCompact(e.target.checked)}/>紧凑模式 <small>行距更小，一屏显示更多消息</small></label>
              <label className="settings-toggle"><input type="checkbox" aria-label="显示消息时间" checked={showTime} disabled={busy} onChange={e=>setShowTime(e.target.checked)}/>显示消息时间</label>
            </section>
            <section className="settings-group">
              <h4>弹幕</h4>
              <label className="entry-setting"><span><strong>合并重复弹幕与表情</strong><small>相同内容合并为「内容 ×数量」，自己发的不合并</small></span><input type="checkbox" aria-label="合并重复弹幕与表情" checked={merge} disabled={busy} onChange={e=>setMerge(e.target.checked)}/></label>
              {merge && <div className="merge-options"><label>时间窗口（秒）<input type="number" aria-label="重复弹幕合并时间（秒）" value={mergeSeconds} min={1} max={30} disabled={busy} onChange={e=>setMergeSeconds(e.target.value)}/></label><label>至少出现几次<input type="number" aria-label="重复弹幕合并门槛" value={minCount} min={2} max={20} disabled={busy} onChange={e=>setMinCount(e.target.value)}/></label><label>中间最多隔几条<input type="number" aria-label="重复弹幕允许间隔条数" value={maxGap} min={0} max={20} disabled={busy} onChange={e=>setMaxGap(e.target.value)}/></label><p className="hint">填 0 表示必须连续出现。本地记录仍逐条保存。</p>{!validMerge && <p className="error">时间 1–30 秒，次数 2–20，间隔 0–20，均为整数</p>}</div>}
              <label className="entry-setting"><span><strong>进场和关注提示</strong><small>在弹幕区上方显示</small></span><input type="checkbox" aria-label="设置进场与关注提示" checked={hints} disabled={busy} onChange={e=>setHints(e.target.checked)}/></label>
            </section>
            <section className="settings-group">
              <h4>礼物</h4>
              <div className="gift-mode-choices" role="radiogroup" aria-label="礼物显示方式">
                {([['threshold', '按金额分流', '大额礼物进弹幕列表，小额礼物在左上角短暂提示', ListFilter],
                  ['compact', '左上角简洁提示', '所有礼物都在左上角短暂提示，弹幕列表只留弹幕', PanelTop]] as const).map(([value, name, text, Icon]) =>
                  <label key={value} className="gift-mode-choice" data-checked={giftMode === value || undefined}>
                    <input type="radio" name="gift-display-mode" value={value} checked={giftMode === value} disabled={busy} onChange={() => setGiftMode(value)}/>
                    <Icon size={18} aria-hidden/><span><strong>{name}</strong><small>{text}</small></span>
                  </label>)}
              </div>
              {giftMode === 'threshold' && <div className="gift-threshold">
                <label htmlFor="gift-threshold-input"><strong>进入弹幕列表的最低金额</strong><small>只对他人的礼物生效；自己送的礼物始终进入列表</small></label>
                <span className="gift-threshold-field" data-invalid={inlineMinGold === undefined || undefined}><i aria-hidden>¥</i>
                  <input id="gift-threshold-input" type="number" aria-label="他人礼物进入弹幕区的最低金额（元）" min={0} step={0.001} value={giftThreshold}
                    aria-invalid={inlineMinGold === undefined || undefined} disabled={busy} onChange={e=>setGiftThreshold(e.target.value)}/></span>
                {inlineMinGold === undefined ? <p className="error">请输入非负金额，最多三位小数。</p>
                  : <p className="hint">{inlineMinGold === 0 ? '他人的礼物全部进入弹幕列表，左上角不再显示。'
                    : `他人礼物满 ¥${giftThresholdYuan(inlineMinGold)} 进入弹幕列表，不足的${ticker ? '在左上角简洁显示' : '不显示（下方的礼物提示已关闭）'}。`}</p>}
              </div>}
              <label className="entry-setting"><span><strong>左上角礼物提示</strong><small>在弹幕区左上角短暂提示；单个房间可在标题栏单独开关</small></span><input type="checkbox" aria-label="礼物提示" checked={ticker} disabled={busy} onChange={e=>setTicker(e.target.checked)}/></label>
              {ticker && <div className="merge-options"><label>显示时长（秒）<input type="number" aria-label="礼物提示消隐时间（秒）" value={tickerSeconds} min={GIFT_TICKER_SECONDS.min} max={GIFT_TICKER_SECONDS.max} disabled={busy} onChange={e=>setTickerSeconds(e.target.value)}/></label><label className="settings-toggle"><input type="checkbox" aria-label="礼物提示包含免费礼物" checked={tickerFree} disabled={busy} onChange={e=>setTickerFree(e.target.checked)}/>包含免费礼物</label><p className="hint">不会挡住下方弹幕的点击。</p>{!validTicker && <p className="error">请输入 {GIFT_TICKER_SECONDS.min}–{GIFT_TICKER_SECONDS.max} 的整数</p>}</div>}
            </section>
            <PaymentSetting disabled={busy}/>
          </>}

          {section === 'filters' && <>
            <section className="settings-group display-setting-section">
              <h4>屏蔽</h4>
              <div>
                <label className="settings-toggle"><input type="checkbox" checked={blockLotteryDanmaku} disabled={busy || !canBlockLotteryDanmaku}
                  aria-describedby="lottery-filter-hint" onChange={e=>setBlockLotteryDanmaku(e.target.checked)}/>屏蔽抽奖弹幕</label>
                <p className="hint" id="lottery-filter-hint">{canBlockLotteryDanmaku
                  ? '跳过新收到的 B 站抽奖弹幕，不显示也不写入本地记录。'
                  : '请重启客户端以启用此功能。'}</p>
              </div>
              <label htmlFor="blocked-keywords">关键词 <small>每行一个，对弹幕和 SC 生效</small></label>
              <textarea id="blocked-keywords" aria-label="屏蔽关键词" rows={4} value={blockedWords} disabled={busy} onChange={e=>setBlockedWords(e.target.value)}/>
              <label htmlFor="blocked-users">用户 <small>每行一个 UID，可在后面加备注</small></label>
              <textarea id="blocked-users" aria-label="屏蔽用户 UID" rows={3} value={blockedPeople} disabled={busy} onChange={e=>setBlockedPeople(e.target.value)} placeholder="123456 备注"/>
            </section>
            <section className="settings-group display-setting-section">
              <h4>高亮</h4>
              <label className="settings-toggle"><input type="checkbox" aria-label="高亮提到我的弹幕" checked={mentions} disabled={busy} onChange={e=>setMentions(e.target.checked)}/>提到我的弹幕（内容里有我的昵称）</label>
              <label className="settings-toggle"><input type="checkbox" aria-label="高亮的弹幕不在眼前时提醒" checked={alerts} disabled={busy} onChange={e=>setAlerts(e.target.checked)}/>高亮的弹幕不在眼前时提醒我</label>
              <p className="hint">未在看的房间出现高亮消息时提醒，每个直播间每 30 秒最多一条</p>
              <label htmlFor="highlight-keywords">关键词 <small>每行一个，匹配的弹幕会加底色</small></label>
              <textarea id="highlight-keywords" aria-label="高亮关键词" rows={3} value={markedWords} disabled={busy} onChange={e=>setMarkedWords(e.target.value)}/>
              <label htmlFor="highlight-users">用户 <small>每行一个 UID，可在后面加备注</small></label>
              <textarea id="highlight-users" aria-label="高亮用户 UID" rows={2} value={markedPeople} disabled={busy} onChange={e=>setMarkedPeople(e.target.value)} placeholder="123456 备注"/>
              {!validRules && <p className="error" role="alert">UID 有误，或超出上限：关键词 100 个、各 100 字，用户 200 个</p>}
              <p className="hint">对所有直播间生效，仅保存在本机，不影响 B 站屏蔽列表</p>
            </section>
          </>}

          {section === 'player' && <><section className="settings-group">
            <h4>启动</h4>
            <label className="entry-setting"><span><strong>重启后恢复打开的画面</strong><small>启动时重新打开上次的画面，会立即占用网络和解码资源</small></span><input type="checkbox" aria-label="重启后恢复打开的画面" checked={restorePlayers} disabled={busy} onChange={e=>setRestorePlayers(e.target.checked)}/></label>
            <p className="hint">播放模式和同时播放数量在顶栏的播放菜单里设置。</p>
            {onMac() && <>
              <h4>音频设备</h4>
              <label className="entry-setting"><span><strong>直播响应系统暂停键</strong><small>开启后，摘下耳机也可能暂停直播</small></span><input type="checkbox" aria-label="直播响应系统暂停键" checked={systemPause} disabled={busy} onChange={e => setSystemPause(e.target.checked)}/></label>
            </>}
            {/* Windows only: elsewhere nothing slows an app for being in the background. */}
            {/Windows/.test(navigator.userAgent) && <>
              <h4>流畅度</h4>
              <label className="entry-setting"><span><strong>不在前台时保持全速</strong><small>窗口在后台静音掉帧时再开启；更费电，关闭后需重启生效</small></span><input type="checkbox" aria-label="不在前台时保持全速" checked={fullSpeed} disabled={busy} onChange={e=>setFullSpeed(e.target.checked)}/></label>
            </>}
            <h4>监控室</h4>
            <label className="entry-setting"><span><strong>静音小格起播时节省流量</strong><small>「一大多小」里的静音小格优先用超清，手选画质和录像不变</small></span>
              <input type="checkbox" aria-label="静音小格起播时节省流量" checked={smallQuality} disabled={busy} onChange={e => setSmallQuality(e.target.checked)}/></label>
          </section><RecorderSettings/></>}

          {section === 'reminders' && <>
            <section className="settings-group settings-notifications">
              <h4>开播提醒</h4>
              <label className="entry-setting"><span><strong>接收开播提醒</strong><small>在「我的收藏」点主播旁的「提醒」</small></span><input type="checkbox" aria-label="启用开播提醒" checked={reminders.enabled} disabled={busy} onChange={e=>setReminders({...reminders,enabled:e.target.checked})}/></label>
              <fieldset className="reminder-options" disabled={busy||!reminders.enabled}>
                <legend>范围与方式</legend>
                <label className="revenue-field">弹出位置<select aria-label="开播提醒弹出位置" value={reminders.position} onChange={e=>setReminders({...reminders,position:e.target.value as LiveReminderPosition})}>
                  <option value="top-left">左上角（默认）</option><option value="top-right">右上角</option><option value="bottom-left">左下角</option><option value="bottom-right">右下角</option>
                </select></label>
                <label className="settings-toggle"><input type="checkbox" aria-label="收藏直播间开播提醒" checked={reminders.favorites} onChange={e=>setReminders({...reminders,favorites:e.target.checked})}/>我的收藏</label>
                <label className="settings-toggle"><input type="checkbox" aria-label="已打开直播间开播提醒" checked={reminders.opened} onChange={e=>setReminders({...reminders,opened:e.target.checked})}/>已打开的直播间</label>
                <label className="settings-toggle"><input type="checkbox" aria-label="后台系统开播通知" checked={reminders.system} onChange={e=>setReminders({...reminders,system:e.target.checked})}/>窗口不在前台时，同时发送系统通知</label>
                <label className="revenue-field">检查间隔（秒）<input type="number" min={MIN_LIVE_POLL_SECONDS} max={MAX_LIVE_POLL_SECONDS} step={1} aria-label="开播检查间隔（秒）" value={pollSeconds} onChange={e=>setPollSeconds(e.target.value)}/></label>
              </fieldset>
              {!validPoll && <p className="error">检查间隔需为 30–300 秒的整数</p>}
              <p className="hint">轮播不算开播。同一直播间 5 分钟最多提醒一次。</p>
            </section>
            <section className="settings-group settings-dynamics">
              <h4>动态提醒</h4>
              <label className="entry-setting"><span><strong>接收动态提醒</strong><small>收藏的主播发新动态时弹出提醒</small></span><input type="checkbox" aria-label="启用动态提醒" checked={dynamicReminders.enabled} disabled={busy} onChange={e=>setDynamicReminders({...dynamicReminders,enabled:e.target.checked})}/></label>
              <fieldset className="reminder-options" disabled={busy||!dynamicReminders.enabled}>
                <legend>范围与方式</legend>
                <label className="settings-toggle"><input type="checkbox" aria-label="后台系统动态通知" checked={dynamicReminders.system} onChange={e=>setDynamicReminders({...dynamicReminders,system:e.target.checked})}/>窗口不在前台时，同时发送系统通知</label>
                <label className="revenue-field">检查间隔（秒）<input type="number" min={MIN_DYNAMIC_POLL_SECONDS} max={MAX_DYNAMIC_POLL_SECONDS} step={1} aria-label="动态检查间隔（秒）" value={dynamicPoll} onChange={e=>setDynamicPoll(e.target.value)}/></label>
                <div className="dynamic-kind-options" role="group" aria-label="提醒的动态类型"><span className="dynamic-kind-title">提醒这些类型</span>
                  {REMINDABLE_KINDS.map(kind => <label key={kind} className="settings-toggle"><input type="checkbox" aria-label={`${REMINDABLE_LABELS[kind]}动态提醒`} checked={dynamicReminders.kinds[kind]} onChange={e=>setDynamicReminders({...dynamicReminders,kinds:{...dynamicReminders.kinds,[kind]:e.target.checked}})}/>{REMINDABLE_LABELS[kind]}</label>)}
                </div>
              </fieldset>
              {!validDynamicPoll && <p className="error">检查间隔需为 60–600 秒的整数</p>}
              <p className="hint">仅提醒已在 B 站关注的收藏主播；未勾选类型仍会在「动态」里显示。</p>
            </section>
            <section className="settings-group">
              <h4>抽奖</h4>
              <label className="entry-setting"><span><strong>抽奖图标</strong><small>天选时刻和红包出现时，在画面右上角显示倒计时</small></span><input type="checkbox" aria-label="抽奖图标" checked={lotteryIcon} disabled={busy} onChange={e=>setLotteryIcon(e.target.checked)}/></label>
              {lotteryIcon && <label className="settings-toggle settings-indent"><input type="checkbox" aria-label="抽奖文字提醒" checked={lotteryPopup} disabled={busy} onChange={e=>setLotteryPopup(e.target.checked)}/>出现时显示文字提示</label>}
            </section>
          </>}

          {section === 'storage' && <>
            <StorageUsage/>
            <section className="settings-group settings-recording">
              <h4>本地记录</h4>
              <label className="settings-toggle"><input type="checkbox" aria-label="保存收到的消息" checked={enabled} disabled={busy} onChange={(e) => setEnabled(e.target.checked)} />所有房间都保存收到的消息</label>
              <p className="hint">单个房间可在标题栏单独开关；修改这里会统一覆盖所有房间。</p>
              <label className="revenue-field">写入间隔（秒）
                <input type="number" min={MIN_SAVE_INTERVAL_SECONDS} max={MAX_SAVE_INTERVAL_SECONDS} step={1} value={seconds} disabled={busy}
                  aria-label="自动保存间隔（秒）" onChange={(e) => setSeconds(e.target.value)} />
              </label>
              <p className="hint">默认 30 秒。间隔越长，意外退出时可能丢失的消息越多。</p>
              {!validInterval && <p className="error">请输入 5–300 的整数</p>}
              <label className="revenue-field">保留时间
                <select aria-label="弹幕记录保留时间" value={keepDays} disabled={busy} onChange={e => { stopAsking(); setKeepDays(Number(e.target.value)) }}>
                  {[...new Set([...HISTORY_KEEP_DAYS, keepDays])].sort((a, b) => a - b).map(days => <option key={days} value={days}>{days ? `最近 ${days} 天` : '全部保留'}</option>)}
                </select>
              </label>
              <p className="hint">{keepDays ? `保存后将永久删除 ${keepDays} 天前的记录。` : '默认全部保留，记录文件会持续变大。'}腾出磁盘空间请用上方「压缩记录文件」。</p>
            </section>
            <section className="settings-group settings-memory">
              <h4>实时消息缓存</h4>
              <label className="revenue-field">每个房间保留条数<input type="number" min={MIN_LIVE_MESSAGE_LIMIT} max={MAX_LIVE_MESSAGE_LIMIT} step={1} disabled={busy}
                aria-label="每房间实时缓存条数" aria-describedby={memoryHint} value={messageLimit} onChange={e => setMessageLimit(e.target.value)}/></label>
              <div className="memory-presets">{[1000, DEFAULT_LIVE_MESSAGE_LIMIT, 10000, MAX_LIVE_MESSAGE_LIMIT].map(n => <button type="button" key={n} disabled={busy} aria-pressed={Number(messageLimit) === n} onClick={() => setMessageLimit(String(n))}>{n.toLocaleString()} 条{n === DEFAULT_LIVE_MESSAGE_LIMIT ? '（默认）' : ''}</button>)}</div>
              {!validMessageLimit && <p className="error">请输入 100–50,000 的整数</p>}
              <div id={memoryHint} className="memory-estimate" aria-live="polite">
                {validMessageLimit && <><p>存满时每个房间约占 <strong>{memoryRange(memory.perRoomLow, memory.perRoomHigh)}</strong></p>
                  <p>当前 {memorySample.roomCount} 个房间合计约 <strong>{memoryRange(memory.allRoomsLow, memory.allRoomsHigh)}</strong></p></>}
                <p>现有 {memorySample.currentMessages.toLocaleString()} 条消息，{memorySample.sampleCount ? `按 ${memorySample.sampleCount} 条实际消息估算` : '暂无样本，按普通文字消息估算'}。<button type="button" disabled={busy} onClick={() => setMemorySample(liveMemorySample())}>重新估算</button></p>
              </div>
              <p className="hint">仅估算消息缓存，不含画面和图片；调低会清理较早消息。</p>
            </section>
            <HistoryManager keepDays={settings.historyKeepDays ?? 0}/>
          </>}

          {section === 'shortcuts' && <section className="settings-group">
            <h4>全局静音与恢复</h4>
            <div className="mute-shortcut" role="group" aria-label="全局静音与恢复">
              <select aria-label="静音组合键" disabled={busy} value={modifiers}
                onChange={e => { setMuteKey(e.target.value ? e.target.value + '+' + keyName : null); setError(undefined) }}>
                <option value="">不启用</option>
                {muteModifiers(onMac()).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
              {modifiers && <select aria-label="静音按键" disabled={busy} value={keyName}
                onChange={e => { setMuteKey(modifiers + '+' + e.target.value); setError(undefined) }}>
                {muteKeys.map(key => <option key={key} value={key}>{key}</option>)}
              </select>}
            </div>
            {problems.shortcuts ? <p className="error" role="alert">与已有快捷键冲突，请换一组按键</p>
              : muteUnavailable && muteKey === settings.muteShortcut ? <p className="error" role="alert">快捷键不可用。换一组按键或保存重试</p>
              : <p className="hint">{onMac() && muteKey
                ? '再按一次恢复收听。其他应用也可能响应这组按键'
                : '切到其他应用也生效。再按一次恢复收听'}</p>}
          </section>}
          {section === 'shortcuts' && <section className="settings-group settings-shortcuts">
            <dl className="shortcut-list">{shortcutList().map(([keys, action]) => <div key={keys}><dt><kbd>{keys}</kbd></dt><dd>{action}</dd></div>)}</dl>
          </section>}

          {section === 'guide' && <SettingsGuide disabled={busy} onReplay={() => modal.current?.close(onReplayGuide)}/>}
          {section === 'about' && <SettingsAbout auto={settings.checkUpdates === true} source={settings.updateSource ?? 'auto'} onSettingsChange={onSettingsChange}/>}
          {section === 'transfer' && <SettingsTransfer onBusy={setBusy} onApplied={value => { onImported(value); close() }}/>}
        </div>
        {error && <p className="error settings-save-error" role="alert">{error}</p>}
        <div ref={actions} className="modal-actions">
          {leaving ? <>
            <span className="settings-leave-confirm" role="status">有未保存的修改</span>
            <ConfirmActions label="放弃未保存的修改" action="放弃修改" cancel="继续编辑" onCancel={() => setLeaving(false)} onConfirm={() => { if (!busyRef.current) close() }}/>
          </> : asking && section !== 'transfer' ? <>
            <span className="settings-keep-confirm" role="status">早于 {asking.days} 天的记录会被删除，无法恢复{asking.count === undefined ? '' : asking.count === null ? '（原记录盘未连接，连接后也会删除）' : `（现有 ${asking.count.toLocaleString('zh-CN')} 条）`}</span>
            <ConfirmActions label="缩短记录保留时间" action="确认保存" onCancel={stopAsking} onConfirm={() => void save(true)}/>
          </> : <>
            {!valid && <span className="settings-invalid" role="status">请先修改标记的项目</span>}
            <button type="button" ref={cancel} disabled={busy} onClick={close}>{section === 'transfer' ? '关闭' : '取消'}</button>
            {section !== 'transfer' && <button type="button" ref={saveButton} className="primary" disabled={!valid || busy} onClick={() => void save()}>{busy ? '保存中…' : '保存'}</button>}
          </>}
        </div>
      </div>
    </div>
  </Modal>
}

import { keyLabel } from './keyLabel'
import { pageHidden } from './playerMode'
import { useRoomSummary, useStaggeredWake } from './useRooms'
import { useColumnVisibility } from './useColumnVisibility'
import { GiftTicker } from './GiftTicker'
import { LotteryBadges } from './LotteryBadges'
import { SessionRankPanel } from './SessionRankPanel'
import type { RevenueSource } from '@shared/types'
import { ChevronDown, Database, ExternalLink, Gift, GripVertical, Maximize2, Minimize2, MonitorPlay, RefreshCw, ShieldCheck, Trophy, X } from '@icons'
import type { DisplayPreferences } from '@shared/community'
import { bubbleTextColor, giftsHidden, withGiftsHidden } from './displayPreferences'
import { AutoSendControl } from './AutoSendControl'
import { DanmakuReservationButton } from './DanmakuReservation'
import { ListenButton } from './ListenButton'
import { RecordVideoButton, ReplayButton } from './RecordVideoButton'
import { EntryHint } from './EntryHint'
import { memo, Suspense, type CSSProperties, type Dispatch, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type SetStateAction, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { RoomMessages } from './RoomMessages'
import type { RepeatMessage } from './ChatItem'
import type { RepeatFeedback } from './MessageActions'
import { cooldownLeft, markSent } from './sendCooldown'
import { useTransient } from './useTransient'
import { useLingering } from './usePresence'
import { errorMessage } from './toasts'
import { MessageMenu, type MessageMenuState } from './MessageMenu'
import { OverlayControl } from './OverlayControl'
import { setPlayerOpen, usePlayerOpen } from './playerOpen'
import { type EchoWatch, SEND_PROBLEM_MS, UNCONFIRMED, UNCONFIRMED_SAME, UNCONFIRMED_WAIT, watchForEcho } from './sendEcho'
import { useRoomColumnResize } from './useRoomColumnResize'
import { FocusDivider } from './FocusDivider'
import { DanmakuInput, type Feedback } from './DanmakuInput'
import { RoomComposer, type ComposerControls } from './RoomComposer'
import { avatarInitial, ThumbnailImage } from './ThumbnailImage'
import { RevenuePanel, preloadRevenuePanel, type RevenuePanelHandle } from './RevenuePanel'
import { RevenueButtons } from './RevenueButtons'
import { paymentsLocked as isPaymentsLocked, paymentsOpen, usePaymentLock } from './paymentLock'
import { RevenueCatalogCache, type CachedCatalog } from './revenueCatalog'
import type { RoomView } from './useRooms'
import { MAX_COLUMN_WIDTH as MAX_WIDTH, MIN_COLUMN_WIDTH as MIN_WIDTH } from './useColumnWidths'
import { RoomPlayerView as RoomPlayer } from './roomPlayerLoader'
import { usePlayerHeight } from './playerPreferences'
import { ErrorBoundary } from './ErrorBoundary'
import { morphPlayer } from './focusMorph'
import { AudienceChip } from './AudienceChip'
import { CONN_TEXT } from './connectionText'

/** Matches the drawer's transition in styles.css. */
const FOLD_CLOSE_MS = 200

/**
 * The picture's place while its code loads (only the first picture of a session waits for it): the hold its surface
 * shows before a picture plays (PlayerSurfaceInDom.tsx), at the height pictures are set to, so the list does not move
 * once for a 200 px block and again for the picture. Its own component: only it reads that height, and only while shown.
 */
const PictureLoading = memo(function PictureLoading({ roomId }: { roomId: number }) {
  const [height] = usePlayerHeight(roomId)
  return <div className="player-surface variant-column" aria-busy="true">
    <span className="player-surface-hold" aria-hidden style={{ '--player-h': `${height}px` } as CSSProperties}><span/></span>
  </div>
})

interface Props {
  room: RoomView
  /** Closing: the slot folds away before the room is removed. */
  leaving: boolean
  /** Logged-in uid (0 when anonymous); own danmaku are highlighted. */
  selfUid: number
  /** This room's messages are being saved to this computer. */
  recording?: boolean
  onRecordingChange?: (roomId: number, on: boolean) => void
  /** Name and avatar for the SC composer preview. */
  selfProfile?: { uname: string; face?: string }
  preferences: DisplayPreferences
  onDisplayChange: Dispatch<SetStateAction<DisplayPreferences>>
  onUserCard: (roomId: number, uid: number) => void
  onFilters: () => void
  width: number
  onWidthChange: (roomId: number, width: number | undefined) => void
  onClose: (roomId: number) => void
  /** Force a fresh connection (and re-read room info). */
  onRefresh: (roomId: number) => Promise<void>
  dragging: boolean
  /** No other room is open (one that is closing does not count): there is no order to change, and the grip is folded away. */
  alone: boolean
  /** The grip answers: not alone, and the columns are what is on screen (no focus mode, no wall). */
  canReorder: boolean
  onReorderStart: (roomId: number, event: ReactPointerEvent<HTMLElement>) => void
  onReorderKey: (roomId: number, event: KeyboardEvent<HTMLElement>) => void
  /** Focus mode: this room fills the window, picture on the left, this column as the chat on the right. */
  inactive?: boolean
  focused: boolean
  onFocusChange: (roomId: number, focused: boolean) => void
  focusNavigation?: ReactNode
}

/**
 * Memoized: App renders for every room's status push and for its own dialogs, and a column holds up to a thousand rows.
 * Callbacks therefore take the room id and must be the same function between App renders; a column renders for its own
 * room (the `room` prop and its store subscription), not for its neighbours.
 */
export const RoomColumn = memo(function RoomColumn({ room: initialRoom, inactive, leaving, selfUid, recording, onRecordingChange, selfProfile, preferences, onDisplayChange, onUserCard, onFilters, width, onWidthChange, onClose, onRefresh, dragging: reordering, alone, canReorder, onReorderStart, onReorderKey, focused, onFocusChange, focusNavigation }: Props) {
  const roomId = initialRoom.info.roomId
  const [refreshing, setRefreshing] = useState(false)
  const [refreshError, setRefreshError] = useState<string>()
  const refresh = async (): Promise<void> => {
    if (refreshing) return
    setRefreshing(true)
    setRefreshError(undefined)
    const started = Date.now()
    try {
      await onRefresh(roomId)
    } catch (err) {
      setRefreshError(`重新连接失败：${errorMessage(err)}`)
    } finally {
      // Keep the spinner visible briefly so the click registers even when the reconnect is instant.
      setTimeout(() => setRefreshing(false), Math.max(0, 600 - (Date.now() - started)))
    }
  }
  const slotRef = useRef<HTMLDivElement>(null)
  const onScreen = useColumnVisibility(slotRef)
  const sleeping = useStaggeredWake(inactive === true, slotRef)
  // The room without its messages: those render RoomMessages below, not this component.
  const room = useRoomSummary(roomId, initialRoom)
  const { info, status } = room
  /** The rank fold; local records moved to the record switch in the header. */
  const [fold, setFold] = useState<'rank' | null>(null)
  const foldsRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!fold) return
    if (inactive || leaving) { setFold(null); return }
    const outside = (event: Event): void => { if (event.target instanceof Node && !foldsRef.current?.contains(event.target)) setFold(null) }
    const blur = (): void => setFold(null)
    document.addEventListener('click', outside)
    window.addEventListener('blur', blur)
    return () => { document.removeEventListener('click', outside); window.removeEventListener('blur', blur) }
  }, [fold, inactive, leaving])
  // The content stays until the drawer has finished closing.
  const [foldContent, setFoldContent] = useState<'rank' | null>(null)
  useEffect(() => {
    if (fold) { setFoldContent(fold); return }
    const timer = setTimeout(() => setFoldContent(null), FOLD_CLOSE_MS)
    return () => clearTimeout(timer)
  }, [fold])
  // Each open is a new dialog instance, so reopening during the previous one's exit transition is never swallowed.
  const [revenue, setRevenue] = useState<{ source: RevenueSource; id: number; uid: number; read: Promise<CachedCatalog | undefined>; anchor?: DOMRect }>()
  const revenueOpens = useRef(0)
  const revenuePanel = useRef<RevenuePanelHandle>(null)
  const [revenueSource, setRevenueSource] = useState<RevenueSource>('gold')
  const activeRevenue = revenue?.uid === selfUid ? revenueSource : undefined
  const revenueCache = useMemo(() => new RevenueCatalogCache((source, fresh) => window.api.revenue.catalog(info.roomId, source, fresh)), [info.roomId, selfUid])
  const payments = usePaymentLock()
  // Signed in, and this account has not switched payments on: the buttons are drawn locked and ask first.
  const paymentsLocked = isPaymentsLocked(payments, selfUid)
  const canPay = paymentsOpen(payments, selfUid)
  const warmRevenue = useCallback((source: RevenueSource): void => {
    // Nothing reads the wallet or the gift list before the account has switched payments on.
    if (!selfUid || leaving || !canPay) return
    preloadRevenuePanel()
    if (!revenueCache.fresh(source)) void revenueCache.read(source).catch(() => {})
  }, [selfUid, leaving, canPay, revenueCache])
  const showRevenue = useCallback((source: RevenueSource, trigger?: HTMLElement): void => {
    if (!selfUid || leaving) return
    if (revenue?.uid === selfUid) {
      if (!revenuePanel.current?.canClose()) return
      if ((revenueSource === 'superchat' ? 'superchat' : 'gold') === source) { revenuePanel.current.close(); return }
    }
    preloadRevenuePanel()
    const read = revenueCache.read(source)
    void read.catch(() => {}) // The content reports errors, including if its code chunk has not arrived yet.
    setRevenueSource(source)
    setRevenue({ source, id: ++revenueOpens.current, uid: selfUid, read, anchor: trigger?.isConnected ? trigger.getBoundingClientRect() : undefined })
  }, [selfUid, leaving, revenue, revenueSource, revenueCache])
  const latestShowRevenue = useRef(showRevenue), latestUid = useRef(selfUid)
  latestShowRevenue.current = showRevenue
  latestUid.current = selfUid
  const openRevenue = useCallback((source: RevenueSource, trigger?: HTMLElement): void => {
    if (!selfUid || leaving) return
    if (canPay) { showRevenue(source, trigger); return }
    // Once switched on, the panel the user asked for opens; the account must still be the one that was asked.
    const uid = selfUid
    void payments.requestUnlock().then(on => { if (on && uid === latestUid.current) latestShowRevenue.current(source, trigger) })
  }, [selfUid, leaving, canPay, payments, showRevenue])
  // Switched off (here or in the settings): an open panel goes, unless it is in the middle of a payment, whose result
  // stays; the main process refuses anything that was not yet sent.
  useEffect(() => {
    if (paymentsLocked && revenuePanel.current?.canClose()) revenuePanel.current.close()
  }, [paymentsLocked])
  const [faceFailed, setFaceFailed] = useState(false)
  // Opening the picture is what starts pulling a stream; see playerOpen.ts for what is remembered.
  const showPlayer = usePlayerOpen(info.roomId)
  const togglePicture = () => void morphPlayer(info.roomId, !showPlayer, () => setPlayerOpen(info.roomId, !showPlayer))
  const columnPicture = showPlayer && !leaving && !focused
  const [messageMenu, setMessageMenu] = useState<MessageMenuState>()
  const closeMessageMenu = useCallback(() => setMessageMenu(undefined), [])
  const [repeating, setRepeating] = useState(false)
  const repeatLock = useRef(false)
  const repeatSeq = useRef(0)
  // The composer and the originating button share one result and expiration time.
  const [repeatFeedback, setRepeatFeedback] = useTransient<RepeatFeedback>(2400)
  // A +1 of the previous account no longer reports here, so its waiting notice goes with it.
  useEffect(() => () => { repeatSeq.current++; setRepeatFeedback(undefined) }, [selfUid, setRepeatFeedback])
  const repeat = useCallback(async ({ eventId, text, emoteId }: RepeatMessage) => {
    if (repeatLock.current || !selfUid) return
    repeatLock.current = true
    const seq = ++repeatSeq.current
    const roomId = info.roomId
    setRepeating(true)
    const report = (tone: Feedback['tone'], message: string): void => {
      if (seq !== repeatSeq.current) return
      const duration = tone === 'pending' ? true : tone === 'ok' ? undefined : SEND_PROBLEM_MS
      setRepeatFeedback({ eventId, tone, text: message }, duration)
    }
    /** Kept until the echo answers when the send got no reply, so a second +1 cannot repeat what may have gone out. */
    let held = false
    let echo: EchoWatch | undefined
    try {
      // Inside the room's shared interval the +1 waits for it to end (one at a time; the list greys +1 meanwhile)
      // instead of being refused by the main process.
      for (let wait = cooldownLeft(roomId); wait > 0; wait = cooldownLeft(roomId)) {
        report('pending', '等待发送 +1…')
        await new Promise(resolve => setTimeout(resolve, wait))
        if (seq !== repeatSeq.current) return
      }
      // Stickers go through the emoticon sender, which re-checks that this account may use them.
      report('pending', '正在发送 +1…')
      echo = watchForEcho(roomId, selfUid, emoteId ? { emoteId } : { text })
      const result = emoteId ? await window.api.rooms.sendEmoticon(roomId, emoteId) : await window.api.rooms.sendDanmaku(roomId, text)
      markSent(roomId)
      if (seq !== repeatSeq.current) { echo.stop(); return }
      if (result.warning) { echo.stop(); report('warn', result.warning); return }
      // With no answer, one seen at any point since the send began counts, and the full wait runs from now.
      echo.answered()
      if (result.unconfirmed) {
        held = true
        report('pending', UNCONFIRMED_WAIT)
        void echo.seen.then(seen => {
          repeatLock.current = false; setRepeating(false)
          // Only this account's own copy says it went out; a hidden sender's same words leave it to check.
          if (seen === 'own') report('ok', '+1 已出现在直播间')
          else report('warn', seen ? UNCONFIRMED_SAME : UNCONFIRMED)
        })
      } else {
        report('pending', '已发送 +1，等待回显…')
        void echo.seen.then(seen => {
          // A +1 copies what the room is saying: someone hidden saying it too is no sign that this one came back.
          if (seen) report('ok', seen === 'own' ? '+1 已出现在直播间' : '已发送 +1')
          else report('warn', '已发送，暂未收到回显（可能延迟或被屏蔽）')
        })
      }
    } catch (err) { echo?.stop(); report('error', err instanceof Error ? err.message : String(err)) }
    finally { if (!held) { repeatLock.current = false; setRepeating(false) } }
  }, [info.roomId, selfUid, setRepeatFeedback])
  const columnRef = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!selfUid || inactive || leaving) return
    const timer = setTimeout(() => {
      const rect = columnRef.current?.getBoundingClientRect()
      if (!pageHidden() && rect && rect.width > 0 && rect.right > 0 && rect.left < innerWidth) preloadRevenuePanel()
    }, 800)
    return () => clearTimeout(timer)
  }, [selfUid, inactive, leaving])

  const { dragging, applyWidth, startResize, resizeByKey } = useRoomColumnResize({
    roomId: info.roomId, slotRef, columnRef, leaving, width, onWidthChange,
  })
  useEffect(() => setRevenue(undefined), [selfUid])
  // The header's trouble notices fade out with their last text instead of vanishing.
  const warning = useLingering(refreshError ?? status.message)
  const connection = useLingering(status.state !== 'connected' ? status.state : undefined)
  const live = status.liveStatus === 1
  const giftsOff = giftsHidden(preferences, info.roomId)
  const title = info.anchorName || `直播间 ${info.roomId}`
  const roomUrl = `https://live.bilibili.com/${info.shortId || info.roomId}`
  const composerLiveStatus = status.liveStatus ?? info.liveStatus
  const historyLimit = preferences.sentHistoryLimit
  /** Where the input's 常用语 button is drawn: in the row above it, beside 独轮车 and 预约, so the input row keeps to typing. */
  const [historySlot, setHistorySlot] = useState<HTMLElement | null>(null)
  const renderComposer = useCallback(({ collapsed, onInputState, onAutoSendState }: ComposerControls) => <>
    <AutoSendControl key={`auto-send:${selfUid}`} roomId={info.roomId} uid={selfUid} onStateChange={onAutoSendState}
      extra={<><span className="composer-history-slot" ref={setHistorySlot}/><DanmakuReservationButton room={{ ...info, liveStatus: composerLiveStatus }} uid={selfUid}/></>} />
    <DanmakuInput key={selfUid} roomId={info.roomId} selfUid={selfUid} historyLimit={historyLimit} collapsed={collapsed} onStateChange={onInputState} notice={repeatFeedback} historySlot={historySlot} roomName={title}/>
    <div className="revenue-actions">
      <RevenueButtons uid={selfUid} locked={paymentsLocked} active={activeRevenue} onIntent={warmRevenue} onOpen={openRevenue}/>
    </div>
  </>, [info, selfUid, composerLiveStatus, historyLimit, repeatFeedback, activeRevenue, paymentsLocked, warmRevenue, openRevenue, historySlot])

  return (
    // The slot owns the width so the resize handle can live in the gap next to the column, clear of its scrollbars.
    <div ref={slotRef} className={`room-slot ${reordering ? 'is-dragging' : ''} ${leaving ? 'is-leaving' : ''} ${focused ? 'is-focused' : ''}`} data-room-id={info.roomId}
      style={focused ? undefined : { flex: `0 0 ${width}px`, width }} inert={leaving}>
    {/* A stable slot before the column, so entering focus never remounts the column (its list, scroll and drafts). */}
    {/* A failure inside the stage leaves this room's chat on the right and the rest of the window as they are. */}
    {focused && <ErrorBoundary where="focus-stage" fallback={<div className="focus-stage focus-stage-error" role="alert"><p>聚焦画面出错</p>
      <button type="button" onClick={() => onFocusChange(roomId, false)}>返回</button></div>}>
      <Suspense fallback={<div className="focus-stage" aria-busy="true" />}><RoomPlayer focus={{ info, status, title, uid: selfUid, onRevenue: openRevenue, onRevenueIntent: warmRevenue, revenueSource: activeRevenue,
      onRefresh: () => void refresh(), refreshing, onExit: () => onFocusChange(roomId, false), navigation: focusNavigation }}/></Suspense></ErrorBoundary>}
    {focused && <FocusDivider axis="width"/>}
    <section ref={columnRef} className={`room-column ${live ? 'is-live' : ''}${preferences.chatCompact ? ' density-compact' : ''}${preferences.showMessageTime ? '' : ' hide-message-time'}`} data-custom-self-bubble={preferences.selfBubbleColor ? '' : undefined}
      style={{ '--chat-font': `${preferences.chatFontSize}px`, ...(preferences.selfBubbleColor ? { '--self-bubble-bg': preferences.selfBubbleColor, '--self-bubble-fg': bubbleTextColor(preferences.selfBubbleColor) } : {}) } as CSSProperties} onClick={event=>{
      const button=(event.target as HTMLElement).closest<HTMLButtonElement>('button[data-user-uid]')
      const uid=Number(button?.dataset.userUid)
      if(button && Number.isSafeInteger(uid) && uid>0)onUserCard(info.roomId,uid)
    }}>
      <header className="room-header" onDoubleClick={(event) => {
        // Double-clicking the header's empty space (not a button, link or the drag grip) toggles focus mode.
        if ((event.target as HTMLElement).closest('button, a, input, select')) return
        onFocusChange(roomId, !focused)
      }}>
        <div className="room-identity">
          {/* Always there, so it can fold away and back (`.drag-grip[data-alone]`) as the second room goes and comes. */}
          <button type="button" className="icon-btn drag-grip" data-alone={alone || undefined} inert={!canReorder} aria-label="拖动调整直播间顺序"
            title="拖动排序，或选中后按 ← / →" onPointerDown={event => onReorderStart(roomId, event)} onKeyDown={event => onReorderKey(roomId, event)}>
            <GripVertical size={16} />
          </button>
          <div className="room-avatar">
            {info.anchorFace && !faceFailed
              ? <ThumbnailImage src={info.anchorFace} pixels={96} alt="" draggable={false} onError={() => setFaceFailed(true)} />
              : <span className="room-avatar-fallback">{avatarInitial(title)}</span>}
            {live && <span className="live-badge">直播中</span>}
          </div>
          <div className="room-heading">
            <div className="room-name-row">
              <span className="room-name" title={`${title} · 房间 ${info.shortId || info.roomId}`}>{title}</span>
              <a className="room-open-web" href={roomUrl} target="_blank" rel="noreferrer" title="在浏览器中打开" aria-label="在浏览器中打开"><ExternalLink size={14}/></a>
            </div>
            <div className="room-sub" title={info.title}>{info.title || (live ? '直播中' : '未开播')}</div>
          </div>
          <div className="room-actions">
            <button type="button" className="icon-btn focus-toggle" aria-pressed={focused} onClick={() => onFocusChange(roomId, !focused)}
              title={focused ? '退出聚焦（Esc）' : `聚焦（${keyLabel('focus')} / 双击标题栏）`} aria-label={focused ? '退出聚焦' : '聚焦本直播间'}>
              {focused ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
            </button>
            <button type="button" className="icon-btn player-toggle" aria-pressed={showPlayer} onClick={togglePicture}
              title={showPlayer ? '收起直播画面（停止拉流）' : '显示直播画面'} aria-label={showPlayer ? '收起直播画面' : '显示直播画面'}>
              <MonitorPlay size={16} />
            </button>
            <OverlayControl roomId={info.roomId} className="icon-btn"/>
            <button type="button" className="icon-btn" onClick={() => void refresh()} disabled={refreshing}
              title={`重新连接（${keyLabel('reconnect')}）`} aria-label="刷新直播间连接">
              <RefreshCw size={16} className={refreshing ? 'spin' : undefined} />
            </button>
            <button type="button" className="icon-btn danger" onClick={() => onClose(roomId)} title="关闭直播间" aria-label="关闭直播间">
              <X size={16} />
            </button>
          </div>
        </div>
        <div className="room-meta">
          {/* Being connected is the normal case and says nothing; only trouble takes up room here. */}
          {connection.value && <span className={`chip conn conn-${connection.value}`} data-leaving={connection.leaving || undefined}><span className="dot" />{CONN_TEXT[connection.value]}</span>}
          {!focused && <ListenButton roomId={info.roomId}/>}
          <AudienceChip roomId={info.roomId}/>
          <button type="button" className="chip chip-toggle gift-ticker-toggle" aria-label="礼物提示" aria-pressed={!giftsOff} onClick={() => onDisplayChange(current => withGiftsHidden(current, info.roomId, !giftsOff))}
            title={giftsOff ? '已隐藏他人礼物，点击恢复' : '隐藏当前房间的他人礼物'}>
            <Gift size={12} aria-hidden /><span><span>礼物<span>提示</span>：</span>{giftsOff ? '关' : '开'}</span>
          </button>
          <button type="button" className="chip display-filter-trigger" aria-label="屏蔽与高亮设置" aria-haspopup="dialog" onClick={onFilters} title="屏蔽与高亮设置"><ShieldCheck size={12}/><span>屏蔽</span></button>
          {/* This room's own record switch: lit while its messages are being saved to this computer. */}
          <button type="button" className="chip chip-toggle record-toggle" aria-pressed={recording === true} aria-label={recording ? '停止存弹幕' : '存弹幕'}
            title={recording ? '正在保存弹幕，点击停止' : `保存弹幕（内存仅留 ${room.limit.toLocaleString()} 条）`}
            onClick={() => onRecordingChange?.(roomId, !recording)}><Database size={12} aria-hidden/><span>存弹幕</span></button>
          <div className="room-capture">
            <ReplayButton roomId={roomId} liveStatus={composerLiveStatus} showPicture={!focused && !showPlayer ? togglePicture : undefined}/>
            <RecordVideoButton roomId={roomId}/>
          </div>
        </div>
        {warning.value && <div className="room-warn" role="status" data-leaving={warning.leaving || undefined}>{warning.value}</div>}
      </header>

      {columnPicture && <Suspense fallback={<PictureLoading roomId={roomId}/>}><RoomPlayer column={{ roomId: info.roomId, liveStatus: status.liveStatus ?? info.liveStatus, title, subtitle: info.title }} /></Suspense>}
      <RoomMessages roomId={roomId} fallback={initialRoom} dormant={sleeping || !onScreen} held={sleeping} selfUid={selfUid} preferences={preferences}
        onDisplayChange={onDisplayChange} repeat={repeat} repeating={repeating} repeatFeedback={repeatFeedback} onMessageMenu={setMessageMenu}>
      <div className="room-folds" ref={foldsRef} onKeyDown={event => {
        // Escape in a lottery pill's details or list (popovers written inside this row) closes that, not the ranking.
        if (!fold || event.key !== 'Escape' || event.nativeEvent.isComposing || event.defaultPrevented || (event.target as Element).closest?.('[popover]')) return
        event.preventDefault(); event.stopPropagation()
        const trigger = foldsRef.current?.querySelector<HTMLButtonElement>('[aria-expanded="true"]')
        setFold(null); trigger?.focus({ preventScroll: true })
      }}>
        <div className="room-fold-bar">
          <button type="button" className="room-fold-toggle" aria-expanded={fold === 'rank'} onClick={() => setFold(current => current === 'rank' ? null : 'rank')}>
            <Trophy size={14} aria-hidden/><span>本场排行</span><ChevronDown size={14} className="chevron" aria-hidden/>
          </button>
          {/* Lotteries, when there is no picture to show them on: in this row's flow, beside the button (LotteryBadges.tsx). */}
          {!showPlayer && !focused && <LotteryBadges roomId={info.roomId} placement="chat"/>}
        </div>
        <div className="room-fold-drawer" data-open={fold !== null || undefined} inert={fold === null} aria-hidden={fold === null}><div className="room-fold-clip">
        {foldContent === 'rank' && <div className="room-fold-panel" key="rank"><SessionRankPanel roomId={info.roomId} selfUid={selfUid} inactive={inactive || leaving || !onScreen} onUserCard={uid => onUserCard(info.roomId, uid)}/></div>}
        </div></div>
      </div>
      <div className="entry-hint-anchor">
        <GiftTicker roomId={info.roomId} selfUid={selfUid} preferences={preferences} inactive={inactive || leaving || !onScreen}/>
        <EntryHint roomId={info.roomId} preferences={preferences} inactive={inactive || leaving || !onScreen}/>
      </div>
      </RoomMessages>

      {focused && <FocusDivider axis="height"/>}
      <RoomComposer key={info.roomId} roomId={info.roomId}>{renderComposer}</RoomComposer>
      {revenue && revenue.uid === selfUid && selfUid !== 0 && <RevenuePanel ref={revenuePanel} onSourceChange={setRevenueSource} key={`${selfUid}:${revenue.id}`} room={info} uid={selfUid} profile={selfProfile} initialSource={revenue.source} initialRead={revenue.read} cache={revenueCache} anchor={revenue.anchor} onClose={() => setRevenue(undefined)} />}
      {messageMenu && <MessageMenu state={messageMenu} selfUid={selfUid} preferences={preferences} repeating={repeating} onClose={closeMessageMenu} onRepeat={message => void repeat(message)} onUserCard={uid => onUserCard(info.roomId, uid)} onDisplayChange={onDisplayChange}/>}
    </section>
    <div className={`col-resizer ${dragging ? 'dragging' : ''}`} role="separator" aria-orientation="vertical" tabIndex={0}
      aria-label="调整栏宽" title="拖动调整宽度，双击恢复默认"
      aria-valuemin={MIN_WIDTH} aria-valuemax={MAX_WIDTH} aria-valuenow={width}
      onPointerDown={startResize} onDoubleClick={() => applyWidth(undefined)} onKeyDown={resizeByKey} />
    </div>
  )
})

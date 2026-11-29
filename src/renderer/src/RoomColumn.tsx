import { pageHidden } from './playerMode'
import { useRoomSnapshot, useStaggeredWake } from './useRooms'
import { useColumnVisibility } from './useColumnVisibility'
import { GiftTicker } from './GiftTicker'
import { LotteryBadges } from './LotteryBadges'
import { SessionRankPanel } from './SessionRankPanel'
import type { ConnState, RevenueSource } from '@shared/types'
import { ArrowDown, ChevronDown, Database, ExternalLink, Eye, Gift, GripVertical, Maximize2, Minimize2, MonitorPlay, RefreshCw, ShieldCheck, Trophy, X } from '@icons'
import type { DisplayPreferences } from '@shared/community'
import { bubbleTextColor } from './displayPreferences'
import { AutoSendControl } from './AutoSendControl'
import { DanmakuReservationButton } from './DanmakuReservation'
import { ListenButton } from './ListenButton'
import { EntryHint } from './EntryHint'
import { memo, Suspense, type CSSProperties, type Dispatch, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type SetStateAction, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MessageRows } from './MessageRows'
import type { RepeatMessage } from './ChatItem'
import { markSent } from './sendCooldown'
import { useTransient } from './useTransient'
import { useLingering, usePresence } from './usePresence'
import { errorMessage } from './toasts'
import { MessageMenu, type MessageMenuState } from './MessageMenu'
import { OverlayControl } from './OverlayControl'
import { setPlayerOpen, usePlayerOpen } from './playerOpen'
import { SEND_PROBLEM_MS, waitForEcho } from './sendEcho'
import { useRoomTimeline } from './useRoomTimeline'
import { useRoomColumnResize } from './useRoomColumnResize'
import { DanmakuInput, type Feedback } from './DanmakuInput'
import { RoomComposer, type ComposerControls } from './RoomComposer'
import { ThumbnailImage } from './ThumbnailImage'
import { RevenuePanel, preloadRevenuePanel, type RevenuePanelHandle } from './RevenuePanel'
import { RevenueButtons } from './RevenueButtons'
import { paymentsLocked as isPaymentsLocked, paymentsOpen, usePaymentLock } from './paymentLock'
import { RevenueCatalogCache, type CachedCatalog } from './revenueCatalog'
import { SuperChatBoard } from './SuperChatBoard'
import type { RoomView } from './useRooms'
import { MAX_COLUMN_WIDTH as MAX_WIDTH, MIN_COLUMN_WIDTH as MIN_WIDTH } from './useColumnWidths'
import { RoomPlayerView as RoomPlayer } from './roomPlayerLoader'
import { morphPlayer } from './focusMorph'
import { compactCount } from './compactCount'

const CONN_TEXT: Record<ConnState, string> = {
  connecting: '连接中',
  connected: '已连接',
  reconnecting: '重连中',
  closed: '已断开',
}

/** Matches the drawer's transition in styles.css. */
const FOLD_CLOSE_MS = 200
/** Matches the jump-out animation of `.jump-latest.is-leaving`. */
const JUMP_EXIT_MS = 120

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
export const RoomColumn = memo(function RoomColumn({ room: initialRoom, inactive, leaving, selfUid, recording, onRecordingChange, selfProfile, preferences, onDisplayChange, onUserCard, onFilters, width, onWidthChange, onClose, onRefresh, dragging: reordering, canReorder, onReorderStart, onReorderKey, focused, onFocusChange, focusNavigation }: Props) {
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
  const room = useRoomSnapshot(roomId, initialRoom, sleeping || !onScreen, sleeping)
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
  const [messageMenu, setMessageMenu] = useState<MessageMenuState>()
  const closeMessageMenu = useCallback(() => setMessageMenu(undefined), [])
  const [repeating, setRepeating] = useState(false)
  const repeatLock = useRef(false)
  const repeatSeq = useRef(0)
  useEffect(() => () => { repeatSeq.current++ }, [selfUid])
  // Every result fades on its own; only the wait for the echo stays until it ends.
  const [repeatFeedback, setRepeatFeedback] = useTransient<Feedback>(2400)
  const repeat = useCallback(async ({ text, emoteId }: RepeatMessage) => {
    if (repeatLock.current || !selfUid) return
    repeatLock.current = true
    const seq = ++repeatSeq.current
    setRepeating(true)
    setRepeatFeedback(undefined)
    try {
      // Stickers go through the emoticon sender, which re-checks that this account may use them.
      // Listen before sending: the copy can arrive while the send request is still returning.
      const echoed = waitForEcho(info.roomId, selfUid, emoteId ? { emoteId } : { text })
      const result = emoteId ? await window.api.rooms.sendEmoticon(info.roomId, emoteId) : await window.api.rooms.sendDanmaku(info.roomId, text)
      markSent(info.roomId)
      if (result.warning) setRepeatFeedback({ tone: 'warn', text: result.warning }, SEND_PROBLEM_MS)
      else {
        setRepeatFeedback({ tone: 'pending', text: '已发送 +1，等待回显…' }, true)
        void echoed.then(seen => {
          if (seq !== repeatSeq.current) return
          if (seen) setRepeatFeedback({ tone: 'ok', text: '+1 已出现在直播间' })
          else setRepeatFeedback({ tone: 'warn', text: '发送成功，但几秒内没有收到回显，可能被屏蔽或有延迟' }, SEND_PROBLEM_MS)
        })
      }
    } catch (err) { setRepeatFeedback({ tone: 'error', text: err instanceof Error ? err.message : String(err) }, SEND_PROBLEM_MS) }
    finally { repeatLock.current = false; setRepeating(false) }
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
  const { listRef, visible, visibleHistory, visibleSuperChats, freshIds, newBefore, ordinals,
    stuck, unseen, historyMore, historyLoading, historyError,
    loadHistory, jumpToLatest } = useRoomTimeline(room, selfUid, preferences)
  // The button fades out after returning to the latest message, still showing what it said when it was pressed.
  const jump = usePresence(!stuck, JUMP_EXIT_MS)
  const jumpLabel = useRef('')
  if (!stuck) jumpLabel.current = unseen > 0 ? `${unseen > 99 ? '99+' : unseen} 条新消息` : '回到最新'
  // The header's trouble notices fade out with their last text instead of vanishing.
  const warning = useLingering(refreshError ?? status.message)
  const connection = useLingering(status.state !== 'connected' ? status.state : undefined)
  const changeHistorySort = useCallback((order: DisplayPreferences['scHistorySort']) => onDisplayChange(current => ({ ...current, scHistorySort: order })), [onDisplayChange])
  const live = status.liveStatus === 1
  const title = info.anchorName || `直播间 ${info.roomId}`
  const roomUrl = `https://live.bilibili.com/${info.shortId || info.roomId}`
  const composerLiveStatus = status.liveStatus ?? info.liveStatus
  const historyLimit = preferences.sentHistoryLimit
  const renderComposer = useCallback(({ collapsed, onInputState, onAutoSendState }: ComposerControls) => <>
    <AutoSendControl key={`auto-send:${selfUid}`} roomId={info.roomId} uid={selfUid} onStateChange={onAutoSendState}
      extra={<DanmakuReservationButton room={{ ...info, liveStatus: composerLiveStatus }} uid={selfUid}/>} />
    <DanmakuInput key={selfUid} roomId={info.roomId} selfUid={selfUid} historyLimit={historyLimit} collapsed={collapsed} onStateChange={onInputState} notice={repeatFeedback}/>
    <div className="revenue-actions">
      <RevenueButtons uid={selfUid} locked={paymentsLocked} active={activeRevenue} onIntent={warmRevenue} onOpen={openRevenue}/>
    </div>
  </>, [info, selfUid, composerLiveStatus, historyLimit, repeatFeedback, activeRevenue, paymentsLocked, warmRevenue, openRevenue])

  return (
    // The slot owns the width so the resize handle can live in the gap next to the column, clear of its scrollbars.
    <div ref={slotRef} className={`room-slot ${reordering ? 'is-dragging' : ''} ${leaving ? 'is-leaving' : ''} ${focused ? 'is-focused' : ''}`} data-room-id={info.roomId}
      style={focused ? undefined : { flex: `0 0 ${width}px`, width }} inert={leaving}>
    {/* A stable slot before the column, so entering focus never remounts the column (its list, scroll and drafts). */}
    {focused && <Suspense fallback={<div className="focus-stage" aria-busy="true" />}><RoomPlayer focus={{ info, status, title, uid: selfUid, onRevenue: openRevenue, onRevenueIntent: warmRevenue, revenueSource: activeRevenue,
      onRefresh: () => void refresh(), refreshing, onExit: () => onFocusChange(roomId, false), navigation: focusNavigation }}/></Suspense>}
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
          {canReorder && (
            <button type="button" className="icon-btn drag-grip" aria-label="拖动调整直播间顺序"
              title="拖动调整顺序，或单击此手柄后按 ← / → 排序" onPointerDown={event => onReorderStart(roomId, event)} onKeyDown={event => onReorderKey(roomId, event)}>
              <GripVertical size={16} />
            </button>
          )}
          <div className="room-avatar">
            {info.anchorFace && !faceFailed
              ? <ThumbnailImage src={info.anchorFace} pixels={96} alt="" draggable={false} onError={() => setFaceFailed(true)} />
              : <span className="room-avatar-fallback">{title.slice(0, 1)}</span>}
            {live && <span className="live-badge">直播中</span>}
          </div>
          <div className="room-heading">
            <div className="room-name-row">
              <span className="room-name" title={`${title} · 房间 ${info.shortId || info.roomId}`}>{title}</span>
              <a className="room-open-web" href={roomUrl} target="_blank" rel="noreferrer" title="在浏览器中打开" aria-label="在浏览器中打开"><ExternalLink size={13}/></a>
            </div>
            <div className="room-sub" title={info.title}>{info.title || (live ? '直播中' : '未开播')}</div>
          </div>
          <div className="room-actions">
            <button type="button" className="icon-btn focus-toggle" aria-pressed={focused} onClick={() => onFocusChange(roomId, !focused)}
              title={focused ? '退出聚焦（Esc）' : '聚焦：画面在左、弹幕在右，占满窗口（Alt+F，或双击标题栏）'} aria-label={focused ? '退出聚焦' : '聚焦这个直播间'}>
              {focused ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
            </button>
            <button type="button" className="icon-btn player-toggle" aria-pressed={showPlayer} onClick={() => void morphPlayer(info.roomId, !showPlayer, () => setPlayerOpen(info.roomId, !showPlayer))}
              title={showPlayer ? '收起直播画面（停止拉流）' : '显示直播画面'} aria-label={showPlayer ? '收起直播画面' : '显示直播画面'}>
              <MonitorPlay size={16} />
            </button>
            <OverlayControl roomId={info.roomId} className="icon-btn"/>
            <button type="button" className="icon-btn" onClick={() => void refresh()} disabled={refreshing}
              title="重新连接（Alt+R）" aria-label="刷新直播间连接">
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
          {status.watched !== undefined && (
            <span className="chip" title={`${status.watched.toLocaleString('zh-CN')} 人看过`}><Eye size={12} aria-hidden />{compactCount(status.watched)}</span>
          )}
          <button type="button" className="chip chip-toggle gift-ticker-toggle" aria-pressed={preferences.giftTicker} onClick={() => onDisplayChange({ ...preferences, giftTicker: !preferences.giftTicker })}
            title={preferences.giftTicker ? '弹幕上方正在显示他人赠送的礼物，点击关闭（所有直播间）' : '点击在弹幕上方显示他人赠送的礼物（所有直播间）'}>
            <Gift size={12} aria-hidden />{preferences.giftTicker ? '礼物提示：开' : '礼物提示：关'}
          </button>
          <button type="button" className="chip display-filter-trigger" aria-label="打开显示设置" aria-haspopup="dialog" onClick={onFilters} title="屏蔽与高亮设置"><ShieldCheck size={12}/>屏蔽</button>
          {/* This room's own record switch: lit while its messages are being saved to this computer. */}
          <button type="button" className="chip chip-toggle record-toggle" aria-pressed={recording === true} aria-label={recording ? '停止保存这个房间的本地记录' : '保存这个房间的本地记录'}
            title={recording ? '正在把这个房间收到的消息保存到本机，点击停止。断线或休眠期间的消息不会补齐' : `没有保存这个房间的消息，点击开始保存。内存每房间最多保留 ${room.limit.toLocaleString()} 条，移出后找不回`}
            onClick={() => onRecordingChange?.(roomId, !recording)}><Database size={12} aria-hidden/></button>
        </div>
        {warning.value && <div className="room-warn" role="status" data-leaving={warning.leaving || undefined}>{warning.value}</div>}
      </header>

      {showPlayer && !leaving && !focused && <Suspense fallback={<div className="live-player-stage" aria-busy="true" />}><RoomPlayer column={{ roomId: info.roomId, liveStatus: status.liveStatus ?? info.liveStatus, title, subtitle: info.title }} /></Suspense>}
      <SuperChatBoard superChats={visibleSuperChats} historySort={preferences.scHistorySort} onHistorySort={changeHistorySort} />
      <div className="room-folds" ref={foldsRef} onKeyDown={event => {
        if (!fold || event.key !== 'Escape' || event.nativeEvent.isComposing || event.defaultPrevented) return
        event.preventDefault(); event.stopPropagation()
        const trigger = foldsRef.current?.querySelector<HTMLButtonElement>('[aria-expanded="true"]')
        setFold(null); trigger?.focus({ preventScroll: true })
      }}>
        <div className="room-fold-bar">
          <button type="button" className="room-fold-toggle" aria-expanded={fold === 'rank'} onClick={() => setFold(current => current === 'rank' ? null : 'rank')}>
            <Trophy size={13} aria-hidden/><span>本场排行</span><ChevronDown size={13} className="chevron" aria-hidden/>
          </button>
        </div>
        <div className="room-fold-drawer" data-open={fold !== null || undefined} inert={fold === null} aria-hidden={fold === null}><div className="room-fold-clip">
        {foldContent === 'rank' && <div className="room-fold-panel" key="rank"><SessionRankPanel roomId={info.roomId} selfUid={selfUid} inactive={inactive || leaving || !onScreen} onUserCard={uid => onUserCard(info.roomId, uid)}/></div>}
        </div></div>
      </div>
      <div className="entry-hint-anchor">
        <GiftTicker roomId={info.roomId} selfUid={selfUid} preferences={preferences} inactive={inactive || leaving}/>
        <EntryHint roomId={info.roomId} preferences={preferences} inactive={inactive || leaving || !onScreen}/>
        {!showPlayer && !focused && <LotteryBadges roomId={info.roomId} placement="chat"/>}
      </div>

      <ul className="event-list" ref={listRef} data-repeating={repeating || undefined} onContextMenu={event => {
        const row = (event.target as HTMLElement).closest<HTMLElement>('[data-event-id]')
        const found = row && [...visible, ...visibleHistory].find(item => item.id === row.dataset.eventId)
        if (!found) return
        event.preventDefault()
        const selected = getSelection()
        setMessageMenu({ x: event.clientX, y: event.clientY, event: found, selection: selected && !selected.isCollapsed && row.contains(selected.anchorNode) ? selected.toString().trim() : '' })
      }}>
        {/* Scrolling up loads earlier messages by itself; this is the same at the top, for a short list or the keyboard. */}
        {/* It keeps its height while a page loads, so the message being read never moves. */}
        {(historyMore || historyLoading || historyError) && <li className="history-more" role={historyError ? 'alert' : undefined}>
          {historyError ? <><span className="error">{historyError}</span><button type="button" onClick={() => void loadHistory()}>重试</button></>
            : <button type="button" disabled={historyLoading} onClick={() => void loadHistory()}>{historyLoading ? '正在加载…' : '加载更早记录'}</button>}
        </li>}
        {historyLoading && <li className="history-skeleton" aria-hidden><span /><span /><span /></li>}
        <MessageRows older={visibleHistory} live={visible} fresh={freshIds} newBefore={newBefore} selfUid={selfUid} repeat={repeat} preferences={preferences} ordinals={ordinals} />
      </ul>

      {jump.mounted && (
        <button
          type="button"
          className={`jump-latest${jump.closing ? ' is-leaving' : ''}`}
          inert={jump.closing}
          onClick={jumpToLatest}
        >
          <ArrowDown size={14} aria-hidden />
          {jumpLabel.current}
        </button>
      )}

      <RoomComposer key={info.roomId} roomId={info.roomId}>{renderComposer}</RoomComposer>
      {revenue && revenue.uid === selfUid && selfUid !== 0 && <RevenuePanel ref={revenuePanel} onSourceChange={setRevenueSource} key={`${selfUid}:${revenue.id}`} room={info} uid={selfUid} profile={selfProfile} initialSource={revenue.source} initialRead={revenue.read} cache={revenueCache} anchor={revenue.anchor} onClose={() => setRevenue(undefined)} />}
      {messageMenu && <MessageMenu state={messageMenu} selfUid={selfUid} preferences={preferences} onClose={closeMessageMenu} onRepeat={message => void repeat(message)} onUserCard={uid => onUserCard(info.roomId, uid)} onDisplayChange={onDisplayChange}/>}
    </section>
    <div className={`col-resizer ${dragging ? 'dragging' : ''}`} role="separator" aria-orientation="vertical" tabIndex={0}
      aria-label="调整栏宽" title="拖动调整宽度，双击恢复默认"
      aria-valuemin={MIN_WIDTH} aria-valuemax={MAX_WIDTH} aria-valuenow={width}
      onPointerDown={startResize} onDoubleClick={() => applyWidth(undefined)} onKeyDown={resizeByKey} />
    </div>
  )
})

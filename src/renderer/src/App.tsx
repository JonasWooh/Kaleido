import { keyLabel } from './keyLabel'
import { isPaying } from './paymentGuard'
import './styles.css'
import type { AppSettings, AuthStatus, SessionStorageStatus, UserInfo } from '@shared/types'
import { ArrowUpRight, Bell, Cctv, CircleAlert, Copy, Database, ExternalLink, Heart, History, Keyboard, LogOut, X, Medal, Monitor, Moon, Newspaper, PanelLeftOpen, QrCode, ReceiptText, RefreshCw, Search, Settings, Sparkles, Sun, Video, Wrench } from '@icons'
import { type KeyboardEvent, type PointerEvent as ReactPointerEvent, type SetStateAction, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { CommunityTab } from './CommunityPanel'
import type { DisplayPreferences } from '@shared/community'
import { keepUnchangedLists, normalizeDisplay, readDisplay, saveDisplay } from './displayPreferences'
import { configureSentHistory } from './sentHistory'
import { AssetsProvider } from './styleAssets'
import { readPalette, useTheme } from './theme'
import { useColumnReorder } from './useColumnReorder'
import { useColumnWidths } from './useColumnWidths'
import { type RoomView, liveMessageRoom, markRoomSeen, useRooms } from './useRooms'
import { setSelfName } from './selfName'
import { discardReplies, readReply } from './drafts'
import { avatarInitial } from './ThumbnailImage'
import { ImportantMessages } from './importantMessages'
import { columnWatched, createHighlightAlerter } from './highlightAlerts'
import { onRoomEvents } from './roomEvents'
import { hostHistoryJump } from './historyJump'
import { UpdateMark, UpdateNotice, UpdateProvider } from './UpdateNotice'
import { followEggSeen, isFirstLaunch, markFollowEggSeen } from './onboarding'
import { JoinForm } from './JoinForm'
import { RoomPlaceholder } from './RoomPlaceholder'
import { ScReservationCenter } from './ScReservationCenter'
import { LayoutMenu, type LayoutMenuHandle } from './LayoutMenu'
import type { SavedLayout } from './layouts'
import { useShortcuts } from './shortcuts'
import { watchRecordings } from './recorder'
import { errorMessage, toast, Toaster } from './toasts'
import { PaymentLockProvider } from './paymentLock'
import { ImageViewer } from './ImageViewer'
import { recordsRoom } from '@shared/settings'
import { useLiveMonitor } from './useLiveMonitor'
import { useDynamics, useDynamicsUnread } from './useDynamics'
import { PlaybackMenu } from './PlaybackMenu'
import { AutoSendCenter } from './AutoSendCenter'
import { closeTopPanel } from './FloatingPanel'
import { dismissAll, dismissTop } from './dismissStack'
import { focusReply } from './liveReply'
import { focusRoomComposer, openWallSend } from './composerFocus'
import { assignPlayers, setPlayerOpen } from './playerOpen'
import { ReminderSettings } from './favorites'
import { PopMenu } from './PopMenu'
import { ConfirmActions, useActionFocus } from './ConfirmActions'
import { readLogoutImpact, sameAuth } from './account'
import { RoomStrip } from './RoomStrip'
import type { SettingsSection } from './SettingsDialog'
import { spotlightRoom } from './spotlight'
import { ContextMenu } from './ContextMenu'
import { hostRoomMenu, requestRoomClose, type RoomMenuRequest } from './roomMenu'
import { TitleTooltip } from './TitleTooltip'
import { FADE_EXIT_MS, POPOVER_EXIT_MS, useLingering, usePresence } from './usePresence'
import { crossFade } from './crossFade'
import { morphFocus, warmFocusMorph } from './focusMorph'
import { loadMonitorWall, MonitorWallView } from './wallLoader'
import { ErrorBoundary, lazySection } from './ErrorBoundary'
import { morphWall, subscribeWallMorph, wallHeading, warmWallMorph } from './wallMorph'
import { useWallView } from './WallViewProvider'
import { releaseWindowFullscreen } from './windowFullscreen'
import { hideOnWall, keepOpenHidden, showOnWall, wallAddition, wallRemoval, wallTiles } from './wallList'

const RoomColumn = lazySection(async () => ({ default: (await import('./RoomColumn')).RoomColumn }))
const CommunityPanel = lazy(() => import('./CommunityPanel').then(m => ({ default: m.CommunityPanel })))
const UserCardDialog = lazy(() => import('./UserCardDialog').then(m => ({ default: m.UserCardDialog })))
const LoginDialog = lazy(() => import('./LoginDialog').then(m => ({ default: m.LoginDialog })))
const SettingsDialog = lazy(() => import('./SettingsDialog').then(m => ({ default: m.SettingsDialog })))
const LedgerPanel = lazy(() => import('./LedgerPanel').then(m => ({ default: m.LedgerPanel })))
const RecordingPanel = lazy(() => import('./RecordingPanel'))
const ImportantPanel = lazy(() => import('./ImportantPanel'))
const HistoryToolsPanel = lazy(() => import('./HistoryToolsPanel').then(m => ({ default: m.HistoryToolsPanel })))
const FocusNavigation = lazySection(async () => ({ default: (await import('./FocusNavigation')).FocusNavigation }))
const OnboardingTour = lazy(() => import('./OnboardingTour'))
const FollowEgg = lazy(() => import('./FollowEgg'))

let panelsWarmed = false
/**
 * The panels opened from the top bar are separate chunks. They are fetched once the pointer or focus gets there, so a
 * click opens the panel itself instead of a "正在打开面板…" line followed by the panel.
 */
const warmPanels = (): void => {
  if (panelsWarmed) return
  panelsWarmed = true
  for (const load of [() => import('./CommunityPanel'), () => import('./SettingsDialog'), () => import('./LedgerPanel'), () => import('./HistoryToolsPanel'), () => import('./ImportantPanel'), () => import('./LoginDialog'), () => import('./UserCardDialog')]) void load().catch(() => {})
}
const warmNavigation = (): void => { void import('./FocusNavigation').catch(() => {}) }
const warmWall = (): void => { void loadMonitorWall().catch(() => {}) }

/** Matches the column-out animation in styles.css. */
const COLUMN_EXIT_MS = 200
/** How long wall-only rooms stay connected after the wall is left. */
const WALL_ONLY_LINGER_MS = 120_000

const THEME_LABEL = { system: '跟随系统', dark: '深色', light: '浅色' } as const

export default function App() {
  // Read during the first render: this component's own effects write the preferences that mark an existing user.
  const [tourOpen, setTourOpen] = useState(() => isFirstLaunch())
  const closeTour = useCallback(() => setTourOpen(false), [])
  const [eggOpen, setEggOpen] = useState(false)
  const closeEgg = useCallback(() => setEggOpen(false), [])
  const [storageStatus, setStorageStatus] = useState<SessionStorageStatus>()
  const storageWarning = useLingering(storageStatus?.message)
  useEffect(() => window.api.auth.onStorageChanged(setStorageStatus), [])
  const [auth, setAuth] = useState<AuthStatus>()
  /** A push that changes nothing keeps the same state, so the whole window does not render again. */
  const applyAuth = useCallback((next: AuthStatus) => setAuth(current => sameAuth(current, next) ? current : next), [])
  // The main process tells every window when the login changes or is confirmed without being asked: a session that
  // expired, a stored login checked again after the start-up check failed.
  const authPushed = useRef(false)
  useEffect(() => window.api.auth.onChanged(status => { authPushed.current = true; applyAuth(status) }), [applyAuth])
  const selfName = auth?.loggedIn ? auth.user.uname : ''
  const selfUid = auth?.loggedIn ? auth.user.uid : 0
  useLayoutEffect(() => { setSelfName(selfName, selfUid) }, [selfName, selfUid])
  useLayoutEffect(() => { discardReplies() }, [selfUid])
  // Dialogs get a new id (and instance) per open, so reopening during an exit transition is never swallowed.
  const dialogOpens = useRef(0)
  const [loginId, setLoginId] = useState<number>()
  const showLogin = useCallback(() => setLoginId(++dialogOpens.current), [])
  const [settings, setSettings] = useState<AppSettings>()
  const [muteUnavailable, setMuteUnavailable] = useState(false)
  const [savingSettings, setSavingSettings] = useState(false)
  const [settingsId, setSettingsId] = useState<number>()
  const [settingsSection, setSettingsSection] = useState<SettingsSection>()
  const openSettings = useCallback((section?: SettingsSection) => { setSettingsSection(section); setSettingsId(++dialogOpens.current) }, [])
  const communityOpened = useRef(false)
  const [communityTab, setCommunityTab] = useState<CommunityTab>()
  const [communitySide,setCommunitySide] = useState<'left'|'right'>('left')
  const [preferences, setPreferences] = useState(readDisplay)
  useLayoutEffect(() => configureSentHistory(preferences.sentHistoryLimit), [preferences.sentHistoryLimit])
  const [card, setCard] = useState<{ roomId: number; uid: number }>()
  const [cardOpen, setCardOpen] = useState(false)
  useEffect(() => { saveDisplay(preferences); window.api.overlay.setDisplay(preferences).catch(err => toast(errorMessage(err))) }, [preferences])
  if (communityTab !== undefined) communityOpened.current = true
  const closeCommunity = useCallback(() => setCommunityTab(undefined), [])
  const loginFromCommunity = useCallback(() => { setCommunityTab(undefined);showLogin() }, [showLogin])
  const closeCard = useCallback(() => setCardOpen(false), [])
  const showCard = useCallback((roomId: number, uid: number) => { setCard({roomId,uid});setCardOpen(true) }, [])
  const openFilters = useCallback(() => openSettings('filters'), [openSettings])
  const updateDisplay = useCallback((next: SetStateAction<DisplayPreferences>) => setPreferences(current => keepUnchangedLists(current, normalizeDisplay(typeof next === 'function' ? next(current) : next))), [])
  const toggleBlock = useCallback((uid: number, name: string) => updateDisplay(current => ({ ...current,
    blockedUsers: current.blockedUsers.some(u=>u.uid===uid) ? current.blockedUsers.filter(u=>u.uid!==uid) : [...current.blockedUsers,{uid,name}],
  })), [updateDisplay])
  const [ledgerId, setLedgerId] = useState<number>()
  const [important, setImportant] = useState<{ id: number; roomId?: number }>()
  const openImportant = useCallback((roomId?: number) => {
    setCommunityTab(undefined)
    setNavigationRequest({ open: false })
    setImportant({ id: ++dialogOpens.current, roomId })
  }, [])
  const [recordingPanelId, setRecordingPanelId] = useState<number>()
  const [historyToolsId, setHistoryToolsId] = useState<number>()
  /** Focus mode: one room fills the window; the others stay connected but hidden. */
  const [focusRoom, setFocusRoom] = useState<number>()
  const { view, viewNow, showView } = useWallView()
  // The last action determines the transition, including when it interrupts one in the other direction.
  const [navigationRequest, setNavigationRequest] = useState<{ open: boolean; instant?: boolean; input?: boolean }>({ open: false })
  const navigationOpen = navigationRequest.open
  const navigationInput = useRef<HTMLInputElement>(null)
  const navigationTrigger = useRef<HTMLButtonElement>(null)
  const closeNavigation = useCallback((instant = false) => {
    setNavigationRequest({ open: false, instant })
    requestAnimationFrame(() => {
      // A quick reopen (especially Ctrl+L) may already have put the keyboard back in the panel.
      const trigger = navigationTrigger.current
      if (trigger?.getAttribute('aria-expanded') === 'false') trigger.focus()
    })
  }, [])
  // Pressing anywhere else in the window puts the panel away. Not what it opened itself (a menu, a user card, the login
  // dialog, a notice), and not its own toggle, which closes it by itself. The focus stays where the press went.
  useEffect(() => {
    if (!navigationOpen) return
    const outside = (event: PointerEvent): void => {
      const target = event.target
      if (!(target instanceof Element) || target.closest('.focus-navigation, .focus-navigation-toolbar, [popover], dialog, .toast-stack')) return
      setNavigationRequest({ open: false })
    }
    document.addEventListener('pointerdown', outside, true)
    return () => document.removeEventListener('pointerdown', outside, true)
  }, [navigationOpen])
  // The panel slides back out before it unmounts (`.focus-navigation[data-leaving]`).
  const navigation = usePresence(navigationOpen, navigationRequest.instant ? 0 : POPOVER_EXIT_MS)
  /** The room in focus and the order of the open rooms as last rendered, for handlers that outlive a render. */
  const focusedNow = useRef<number | undefined>(undefined), roomOrder = useRef<number[]>([])
  /**
   * Entering and leaving focus by hand is one movement (focusMorph.ts): the room's column, name and picture travel to
   * their new places. Going from one focused room to another moves nothing, so it cross-fades.
   */
  const switchFocus = useCallback((next: number | undefined) => {
    const from = focusedNow.current
    if (from === next) return
    if ((from === undefined || next === undefined) && viewNow.current === 'wall') crossFade(() => setFocusRoom(next))
    else if (from === undefined && next !== undefined) void morphFocus(next, true, () => setFocusRoom(next))
    else if (from !== undefined && next === undefined) void morphFocus(from, false, () => setFocusRoom(undefined))
    // Towards the room's side of the row: the next room comes in from the right, the previous one from the left.
    else crossFade(() => setFocusRoom(next), next !== undefined && from !== undefined ? (roomOrder.current.indexOf(next) > roomOrder.current.indexOf(from) ? 1 : -1) : 0)
  }, [])
  // Handed to the focused column, which is memoized: a new element only when the navigation opens or closes.
  const focusNavigation = useMemo(() => <><button type="button" ref={navigationTrigger} className="icon-btn focus-navigation-toolbar" aria-label="切换直播导航" title={`直播导航（${keyLabel('join')}）`} aria-controls="focus-navigation" aria-expanded={navigationOpen}
    onClick={e => navigationOpen ? closeNavigation(e.detail === 0) : setNavigationRequest({ open: true, instant: e.detail === 0 })}><PanelLeftOpen size={16}/></button><PlaybackMenu compact/></>, [navigationOpen, closeNavigation])
  const changeFocus = useCallback((roomId: number, on: boolean) => switchFocus(on ? roomId : undefined), [switchFocus])
  // Automatic recordings can be the only thing running, with no room open.
  useEffect(watchRecordings, [])
  useEffect(() => window.api.history.onError((message) => toast(message)), [])
  useEffect(() => window.api.ledger.onError((message) => toast(message)), [])
  useEffect(() => { window.api.settings.get().then(({ muteShortcutUnavailable, ...current }) => {
    setSettings(current)
    setMuteUnavailable(!!muteShortcutUnavailable)
    if (muteShortcutUnavailable) toast('静音快捷键不可用，请在设置中更换', 'error')
  }).catch((err) => toast(`读取设置失败：${errorMessage(err)}`)) }, [])
  /** All rooms at once; rooms set on their own follow it again. */
  const toggleHistory = async () => {
    if (!settings || savingSettings) return
    setSavingSettings(true)
    try { setSettings(await window.api.settings.update({ saveDanmaku: !settings.saveDanmaku })) }
    catch (err) { toast(`切换本地记录失败：${errorMessage(err)}`) }
    finally { setSavingSettings(false) }
  }
  /** One room's record switch in its header. */
  const recordRoom = useCallback((roomId: number, on: boolean) => {
    window.api.settings.recordRoom(roomId, on).then(setSettings)
      .catch(err => toast(`${on ? '开始' : '停止'}保存本地记录失败：${errorMessage(err)}`))
  }, [])
  const { rooms, wallRooms, parkedRooms, columns, join, reopen, joinWall, keepAsColumn, parkWallRooms, wakeWallRooms, leave, refresh, move, replace, dismissPending, retryFailed } = useRooms(preferences, settings?.liveMessageLimit, auth?.loggedIn ? auth.user.uid : 0)
  /** A wall-only room that gets a column may first have to connect again. */
  const keepWallRoom = useCallback((roomId: number) => keepAsColumn(roomId).catch(err => { toast(`加入房间栏失败：${errorMessage(err)}`); throw err }), [keepAsColumn])
  const keepFromWall = useCallback((roomId: number) => { void keepWallRoom(roomId).catch(() => {}) }, [keepWallRoom])
  /**
   * The wall's own list, for this run of the app: the columns minus the ones taken off the wall, plus the rooms opened
   * in the wall only. Taking a room off the wall or adding one there never touches the columns.
   */
  const [wallHidden, setWallHidden] = useState<ReadonlySet<number>>(() => new Set())
  const wallOnlyKey = wallRooms.map(room => room.info.roomId).join()
  const wallOnlyIds = useMemo(() => new Set(wallOnlyKey ? wallOnlyKey.split(',').map(Number) : []), [wallOnlyKey])
  const wallLists = useRef({ columns: [] as number[], wallOnly: wallOnlyIds })
  wallLists.current = { columns: rooms.map(room => room.info.roomId), wallOnly: wallOnlyIds }
  const anyRoom = rooms.length > 0 || wallRooms.length > 0
  const leaveWall = useCallback(() => morphWall('columns', showView), [showView])
  const anyRoomNow = useRef(anyRoom)
  anyRoomNow.current = anyRoom
  /**
   * In 单画面 the wall first asks to switch the playback mode, in place of its button in the top bar (or, from focus
   * mode, where the top bar is hidden, as a notice with the action). The switch stays after the wall is left, as the
   * question says. Until 2026-12-17 a `window.confirm`, which held the whole page while it was up.
   */
  const [wallAsk, setWallAsk] = useState(false)
  /** 取消 or Esc puts focus back on the 监控室 button; focus moving elsewhere (which also answers 取消) stays there. */
  const toolbarFocus = useActionFocus()
  const enterWall = useCallback(async (asked: boolean) => {
    setWallAsk(false)
    // Answered late (a notice stays up for a while): the wall may be up already, or every room closed.
    if ((wallHeading() ?? viewNow.current) === 'wall' || !anyRoomNow.current) return
    try {
      // The mode may have been changed in the playback menu since the question was put.
      const single = asked && (await window.api.player.playbackState()).mode === 'single'
      // Parked wall-only rooms start connecting as the switch begins, not once the wall is up; and only once it is
      // certain to begin, so declining the question connects nothing.
      wakeWallRooms()
      if (single) await window.api.player.setMode('multi-single')
      // Clear pop-ups before replacing the room controls with the wall.
      dismissAll()
      setCommunityTab(undefined)
      setNavigationRequest({ open: false })
      // From focus mode nothing lines up with the tiles, so the window cross-fades; from the columns each room travels.
      if (focusedNow.current !== undefined) crossFade(() => { setFocusRoom(undefined); showView('wall') })
      else morphWall('wall', showView)
    } catch (err) {
      toast(`进入监控室失败：${errorMessage(err)}`)
    }
  }, [showView, wakeWallRooms])
  const toggleWall = useCallback(async () => {
    if ((wallHeading() ?? viewNow.current) === 'wall') { leaveWall(); return }
    if (!anyRoom) return
    try {
      if ((await window.api.player.playbackState()).mode !== 'single') { await enterWall(false); return }
      // One question at a time in the top bar: Alt+W during the logout question puts this one in its place.
      if (focusedNow.current === undefined) { setLogoutNote(undefined); setWallAsk(true) }
      else toast('进入监控室需切换为「多画面 · 单声音」', 'info', { duration: 8000, action: { label: '切换并进入', run: () => void enterWall(true) } })
    } catch (err) {
      toast(`进入监控室失败：${errorMessage(err)}`)
    }
  }, [anyRoom, leaveWall, enterWall])
  const roomSignature = JSON.stringify(rooms.map(r => [r.info.roomId,r.info.anchorName,r.info.title,r.info.titleUnavailable,r.status.liveStatus??r.info.liveStatus]))
  const contexts = useMemo(() => rooms.map(r=>({roomId:r.info.roomId,name:r.info.anchorName||`直播间 ${r.info.roomId}`,title:r.info.title,titleUnavailable:r.info.titleUnavailable,liveStatus:r.status.liveStatus??r.info.liveStatus})), [roomSignature])
  // Over the wall, the drawer's 已打开 means "on the wall", and closing there takes a room off the wall.
  const wallSignature = JSON.stringify([[...wallHidden], wallRooms.map(r => [r.info.roomId,r.info.anchorName,r.info.title,r.info.titleUnavailable,r.status.liveStatus??r.info.liveStatus])])
  const wallContexts = useMemo(() => [...contexts.filter(room => !wallHidden.has(room.roomId)),
    ...wallRooms.map(r=>({roomId:r.info.roomId,name:r.info.anchorName||`直播间 ${r.info.roomId}`,title:r.info.title,titleUnavailable:r.info.titleUnavailable,liveStatus:r.status.liveStatus??r.info.liveStatus}))], [contexts, wallSignature])
  const addFollowedRoom = useCallback(async (roomId: number) => { await join(String(roomId)) }, [join])
  /** From the wall: a column taken off the wall comes back; any other room opens in the wall only. */
  const addToWall = useCallback(async (roomId: number) => {
    const canonical = wallAddition(roomId, wallLists.current.columns) === 'show' ? roomId : (await joinWall(String(roomId))).roomId
    setWallHidden(current => showOnWall(current, canonical))
  }, [joinWall])
  /** Off the wall: a column stays as it is (its picture there stops); a room open in the wall only is closed. */
  const removeFromWall = useCallback((roomId: number) => {
    if (wallRemoval(roomId, wallLists.current.wallOnly) === 'hide') { setWallHidden(current => hideOnWall(current, roomId)); return }
    void leave(roomId).then(() => setPlayerOpen(roomId, false)).catch(err => toast(`关闭直播间失败：${errorMessage(err)}`))
  }, [leave])
  /** The wall shows the columns again, and the rooms opened in it only are closed. */
  const resetWall = useCallback(() => {
    setWallHidden(new Set())
    for (const roomId of wallLists.current.wallOnly) removeFromWall(roomId)
  }, [removeFromWall])
  const openRoom = useCallback(async (roomId: number, asColumn: boolean) => {
    // Over the wall, a room asked for from the dynamics or a reminder goes on the wall, not into a column behind it.
    if (!asColumn && viewNow.current === 'wall' && focusedNow.current === undefined) { await addToWall(roomId); return }
    const selector = `.room-slot[data-room-id="${roomId}"]`
    const canonical = document.querySelector(selector) ? roomId : (await join(String(roomId))).roomId
    setFocusRoom(current => current === undefined ? undefined : canonical)
    // A newly joined column is committed by React before the next frame.
    requestAnimationFrame(() => spotlightRoom(canonical))
  }, [join, addToWall])
  const openNotifiedRoom = useCallback((roomId: number) => openRoom(roomId, false), [openRoom])
  /**
   * The guide points at the top bar, which neither focus mode nor the wall shows: both are left first, at once and in
   * the same render the guide opens in, so its first step finds the bar in place.
   */
  const replayGuide = useCallback(() => {
    setSettingsId(undefined)
    setFocusRoom(undefined)
    // A switch into the wall still running is turned around, or it would land on the wall under the guide.
    if (wallHeading() === 'wall') leaveWall()
    if (viewNow.current === 'wall') showView('columns')
    setTourOpen(true)
  }, [showView, leaveWall])
  // A saved record is read in a column's message list, which the wall does not have: asked for over the wall, the wall
  // is left and the room opens as a column. (It used to be added to the wall, and the request was dropped unanswered.)
  const openForRecord = useCallback(async (roomId: number) => {
    if ((wallHeading() ?? viewNow.current) === 'wall' && focusedNow.current === undefined) leaveWall()
    await openRoom(roomId, true)
  }, [openRoom, leaveWall])
  // A click on a desktop notice brings the window forward. Never replace a dialog with unsaved edits.
  useEffect(() => window.api.appWindow.onUpdateOpen(() => {
    if (!document.querySelector('dialog:modal, .tour')) openSettings('about')
  }), [openSettings])
  // The Mac menu bar's 关于 Kaleido and 检查更新… open the page that has both. Asked for from outside the page, so it
  // waits its turn like the settings shortcut does: not over the guide, and not while a settings write is under way.
  const canOpenSettings = settings !== undefined
  useEffect(() => window.api.appWindow.onOpenSettings(section => {
    if (!canOpenSettings || document.querySelector('.tour') || document.querySelector('.settings-layout[aria-busy="true"]')) return
    openSettings(section)
  }), [canOpenSettings, openSettings])
  // A search hit shown in its column: the column comes into view first, as for a reminder.
  useEffect(() => hostHistoryJump(openForRecord), [openForRecord])
  const liveRooms = useLiveMonitor(openNotifiedRoom, [...rooms, ...wallRooms].map(r=>r.info.roomId))
  // Important messages belong to this account. High volume rooms never render the shell on arrival.
  const inbox = useMemo(() => new ImportantMessages(), [selfUid])
  const alertQuiet = useMemo(() => new Map<number, number>(), [selfUid])
  useEffect(() => {
    if (!(preferences.highlightMentions && (selfUid || selfName.trim().length >= 2)) && !preferences.highlightKeywords.length && !preferences.highlightUsers.length) return
    const roomName = (id: number) => liveMessageRoom(id)?.info.anchorName || '直播间 ' + id
    const alerter = createHighlightAlerter(preferences, { uid: selfUid, name: selfName }, Date.now, alertQuiet,
      (event, reasons) => inbox.remember(event, reasons, roomName(event.roomId)))
    return onRoomEvents(batch => {
      const event = alerter(batch, columnWatched)
      if (!event) return
      const room = roomName(batch.roomId)
      const text = event.text.length > 60 ? `${event.text.slice(0, 60)}…` : event.text
      toast(`${room} · ${event.uname}：${text}`, 'info', { kind: 'highlight', duration: 8000, action: { label: '查看', run: () => void openNotifiedRoom(batch.roomId) } })
    })
  }, [preferences, selfUid, selfName, alertQuiet, inbox, openNotifiedRoom])
  const openDynamics = useCallback(() => { setCommunitySide('left'); setCommunityTab('dynamics') }, [])
  const toggleDynamics = useCallback(() => { setCommunitySide('left'); setCommunityTab(current => current === 'dynamics' ? undefined : 'dynamics') }, [])
  useDynamics(openDynamics)
  const dynamicsUnread = useDynamicsUnread()
  const openWallPanel = useCallback((tab: 'following' | 'dynamics') => { setCommunitySide('left'); setCommunityTab(tab) }, [])
  const openReminderSettings = useCallback(() => { setCommunityTab(undefined); openSettings('reminders') }, [openSettings])
  const enableDynamics = useCallback(async () => {
    const current = await window.api.settings.get()
    setSettings(await window.api.settings.update({ dynamicReminders: { ...current.dynamicReminders, enabled: true } }))
  }, [])
  const roomsRef = useRef<HTMLElement>(null)
  useEffect(() => {
    const row = roomsRef.current
    if (!row) return
    // Only the native horizontal scrollbar and the empty gutter immediately above it. Wheel events over
    // a column (including the message list, volume control and input) keep their original destination.
    const wheel = (event: WheelEvent): void => {
      if (event.target !== row || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey ||
          !event.deltaY || Math.abs(event.deltaX) >= Math.abs(event.deltaY) || row.matches('.reordering, .resizing')) return
      const rect = row.getBoundingClientRect()
      if (event.clientY < rect.top + row.clientHeight - parseFloat(getComputedStyle(row).paddingBottom) || event.clientY > rect.bottom) return
      const max = row.scrollWidth - row.clientWidth
      if (max <= 0) return
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? row.clientWidth : event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 40 : 1
      const left = Math.max(0, Math.min(max, row.scrollLeft + event.deltaY * unit))
      if (left === row.scrollLeft) return
      event.preventDefault()
      row.scrollLeft = left
    }
    row.addEventListener('wheel', wheel, { passive: false })
    return () => row.removeEventListener('wheel', wheel)
  }, [])
  const columnWidths = useColumnWidths(roomsRef, view === 'columns' && focusRoom === undefined)
  const reorder = useColumnReorder(roomsRef, rooms.map((room) => room.info.roomId), move)
  // The columns are memoized, so what they are handed has to stay the same function between renders.
  const reorderRef = useRef(reorder)
  reorderRef.current = reorder
  const startReorder = useCallback((roomId: number, event: ReactPointerEvent<HTMLElement>) => reorderRef.current.startDrag(roomId, event), [])
  const reorderByKey = useCallback((roomId: number, event: KeyboardEvent<HTMLElement>) => reorderRef.current.moveByKey(roomId, event), [])
  const { theme: appliedTheme, preference, cycle, choose, palette, choosePalette } = useTheme()
  // A closing column folds away first; then it is removed and its connection closed.
  const [leaving, setLeaving] = useState<ReadonlySet<number>>(() => new Set())
  const leavingRef = useRef(leaving)
  leavingRef.current = leaving
  // Only explicit closes count. No account data, drafts or tasks are carried over.
  type ClosedRoom = { id: number; index: number; pending: boolean }
  const closed = useMemo(() => ({ stack: [] as ClosedRoom[], queued: undefined as ClosedRoom | undefined, busy: false }), [selfUid])
  const closeRoom = (roomId: number): void => {
    if (leavingRef.current.has(roomId)) return
    if (isPaying(roomId)) { toast('付款正在处理，请等待结果后再关闭直播间'); return }
    // Remember click order even if the exits finish out of order.
    const index = columns.findIndex(column => column.kind === 'room' && column.room.info.roomId === roomId)
    const entry = { id: roomId, index, pending: true }
    if (index >= 0) closed.stack = [...closed.stack.filter(row => row.id !== roomId).slice(-19), entry]
    setLeaving((current) => new Set(current).add(roomId))
    const finish = (): void => {
      reorder.capturePositions()
      void leave(roomId).then(() => {
        setPlayerOpen(roomId, false)
      }).catch((err) => {
        closed.stack = closed.stack.filter(row => row !== entry)
        if (closed.queued === entry) closed.queued = undefined
        toast(`关闭直播间失败：${errorMessage(err)}`)
      }).finally(() => {
        entry.pending = false
        setLeaving((current) => { const next = new Set(current); next.delete(roomId); return next })
      })
    }
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) finish()
    else setTimeout(finish, COLUMN_EXIT_MS)
  }
  // Stable, so the memoized columns and directory are not re-rendered with every parent update.
  const closeRoomRef = useRef(closeRoom)
  closeRoomRef.current = closeRoom
  const closeRoomById = useCallback((roomId: number) => closeRoomRef.current(roomId), [])
  const selectFromStrip = useCallback((roomId: number) => spotlightRoom(roomId, { focusInput: true }), [])
  // Dragging a chip of the strip ends in the same move as dragging a column, and the columns slide to their new places.
  const moveFromStrip = useCallback((roomId: number, to: number) => { reorderRef.current.capturePositions(); move(roomId, to) }, [move])
  // The lists of open rooms (strip, focus navigation, directory) ask for this menu and for closing through roomMenu.ts.
  const [roomMenu, setRoomMenu] = useState<RoomMenuRequest>()
  const closeRoomMenu = useCallback(() => setRoomMenu(undefined), [])
  useEffect(() => hostRoomMenu({
    open: setRoomMenu,
    // Closing a room stops its 独轮车; that one case asks first, and only when the close did not come from its own column.
    close: roomId => {
      void window.api.autoSend.state(roomId).catch(() => undefined).then(state => {
        if (state?.phase === 'running' || state?.phase === 'paused') {
          toast('独轮车运行中，关闭会停止', 'info', { duration: 8000, action: { label: '仍然关闭', run: () => closeRoomById(roomId) } })
        } else closeRoomById(roomId)
      })
    },
  }), [closeRoomById])

  useEffect(() => {
    // A failed check answers `unconfirmed` (shown in the top bar with 重试); a push that came first is newer.
    window.api.auth
      .status()
      .then(status => { if (!authPushed.current) applyAuth(status); if (status.storage) setStorageStatus(status.storage) })
      .catch((err) => {
        if (!authPushed.current) applyAuth({ loggedIn: false })
        toast(`检查登录状态失败：${errorMessage(err)}`)
      })
  }, [applyAuth])
  const unconfirmed = auth?.loggedIn === false && auth.unconfirmed === true
  const [rechecking, setRechecking] = useState(false)
  const recheckLogin = useCallback(() => {
    setRechecking(true)
    window.api.auth.status()
      .then(status => {
        applyAuth(status)
        // `problem` already names the check (获取登录状态失败：…).
        if (!status.loggedIn && status.unconfirmed) toast(status.problem ?? '获取登录状态失败')
      })
      .catch(err => toast(`获取登录状态失败：${errorMessage(err)}`))
      .finally(() => setRechecking(false))
  }, [applyAuth])
  // Back online: check at once instead of waiting for the main process's next try. Its answer arrives as a push.
  useEffect(() => {
    if (!unconfirmed) return
    const online = (): void => { window.api.auth.status().catch(() => {}) }
    window.addEventListener('online', online)
    return () => window.removeEventListener('online', online)
  }, [unconfirmed])

  // The records could not be put, or found, where the user chose: said once, when the window opens.
  useEffect(() => { window.api.appWindow.storageProblem().then(problem => { if (problem) toast(problem, 'info', { duration: 15000 }) }).catch(() => {}) }, [])

  // The follow card: once per install, the first time the app is in use with an account and the guide is over.
  const loggedIn = auth?.loggedIn === true
  useEffect(() => {
    if (tourOpen || !loggedIn || followEggSeen()) return
    const timer = setTimeout(() => { markFollowEggSeen(); setEggOpen(true) }, 900)
    return () => clearTimeout(timer)
  }, [tourOpen, loggedIn])

  const layoutMenu = useRef<LayoutMenuHandle>(null)
  const applyLayout = async (layout: SavedLayout) => {
    reorder.capturePositions()
    const result = await replace(layout.rooms)
    for (const id of result.closed) setPlayerOpen(id, false)
    if (!result.failedClose) {
      const ids = layout.rooms.map(room => room.roomId)
      columnWidths.assign(ids, layout.widths)
      if (layout.players) assignPlayers(ids, layout.players)
    }
    return result
  }

  // A focused room that closes (or leaves with a layout switch) ends focus mode.
  const focused = focusRoom !== undefined && rooms.some((room) => room.info.roomId === focusRoom) ? focusRoom : undefined
  const wallActive = view === 'wall' && focused === undefined
  // On the way back from the wall the columns stay asleep until they have landed: waking them renders every message
  // that arrived meanwhile, which in the middle of the movement costs it frames. They catch up right after.
  const wallSwitch = useSyncExternalStore(subscribeWallMorph, wallHeading)
  const columnsAsleep = wallActive || wallSwitch === 'columns'
  focusedNow.current = focused
  roomOrder.current = rooms.map(room => room.info.roomId)
  const emptyState = usePresence(columns.length === 0, FADE_EXIT_MS)
  const failedOpens = columns.reduce((count, column) => count + (column.kind === 'pending' && column.pending.error ? 1 : 0), 0)
  useEffect(() => { if (focusRoom !== undefined && focused === undefined) setFocusRoom(undefined) }, [focusRoom, focused])
  useEffect(() => {
    if (view === 'wall' && !anyRoom) showView('columns')
  }, [view, anyRoom, showView])
  // The question about the playback mode goes with the button it stands in for.
  useEffect(() => { if (!anyRoom || focused !== undefined || view === 'wall') setWallAsk(false) }, [anyRoom, focused, view])
  // A closed column has no place on the wall to come back to.
  const columnKey = rooms.map(room => room.info.roomId).join()
  useEffect(() => {
    const open = new Set(columnKey ? columnKey.split(',').map(Number) : [])
    setWallHidden(current => keepOpenHidden(current, open))
  }, [columnKey])
  /** Focus needs a column: a room open in the wall only gets one first. */
  const focusFromWall = useCallback((roomId: number) => {
    if (!wallLists.current.wallOnly.has(roomId)) { switchFocus(roomId); return }
    keepWallRoom(roomId).then(() => switchFocus(roomId), () => {})
  }, [keepWallRoom, switchFocus])
  // Out of the wall for a while, its wall-only rooms are disconnected: nothing of them runs while nobody looks. Two
  // minutes, so stepping out and back does not reconnect them; the wall still lists them and wakes them when it opens.
  const wallOnlyConnected = wallRooms.some(room => !parkedRooms.has(room.info.roomId))
  useEffect(() => {
    if (view === 'wall') { wakeWallRooms(); return }
    if (!wallOnlyConnected) return
    const timer = setTimeout(parkWallRooms, WALL_ONLY_LINGER_MS)
    return () => clearTimeout(timer)
  }, [view, wallOnlyConnected, parkWallRooms, wakeWallRooms])
  useEffect(() => { if (focused === undefined && navigationOpen) setNavigationRequest({ open: false }) }, [focused, navigationOpen])
  // The navigation counts what arrived in a room since it was last on screen: every room until focus began, and the
  // focused one until another took its place.
  const inFocus = focused !== undefined
  useEffect(() => { if (inFocus) for (const roomId of roomOrder.current) markRoomSeen(roomId) }, [inFocus])
  // Leaving focus mode ends a full screen its stage turned on. Switching the focused room is not leaving: the next
  // room's stage shows the window as it is.
  useEffect(() => { if (!inFocus) releaseWindowFullscreen('focus') }, [inFocus])
  useEffect(() => focused === undefined ? undefined : () => markRoomSeen(focused), [focused])
  /** Room whose input Alt+digit asked for while another room was focused. */
  const composerAfterFocus = useRef<number | undefined>(undefined)
  useLayoutEffect(() => {
    const roomId = composerAfterFocus.current
    composerAfterFocus.current = undefined
    if (roomId !== undefined && roomId === focused) focusRoomComposer(document.querySelector(`.room-slot[data-room-id="${roomId}"]`), true)
  }, [focused])

  // An important message can belong to another column, to a wall tile, or to a column hidden from the wall.
  const [replyRoom, setReplyRoom] = useState<number>()
  useLayoutEffect(() => {
    if (replyRoom === undefined || wallSwitch) return
    if (!readReply(selfUid, replyRoom)) { setReplyRoom(undefined); return }
    if (focused !== undefined && wallOnlyIds.has(replyRoom) && view === 'wall') { switchFocus(undefined); return }
    if (wallActive) {
      const tile = document.querySelector<HTMLElement>(`.monitor-wall:not([hidden]) .wall-tile[data-room-id="${replyRoom}"]`)
      if (!tile && !wallOnlyIds.has(replyRoom)) { leaveWall(); return }
      setReplyRoom(undefined)
      if (!tile || !openWallSend(Number(tile.dataset.index))) toast('请先在监控室显示该直播间', 'info')
      return
    }
    setReplyRoom(undefined)
    if (focused !== undefined && focused !== replyRoom) { composerAfterFocus.current = replyRoom; switchFocus(replyRoom); return }
    // Typing scrolls the caret into view, which would interrupt a smooth pan to the other column.
    if (focused === undefined) spotlightRoom(replyRoom, { instant: true })
    focusReply(replyRoom)
  }, [replyRoom, wallSwitch, selfUid, view, wallActive, wallOnlyIds, focused, leaveWall, switchFocus])
  const joinInput = useRef<HTMLInputElement>(null)
  const refreshingWall = useRef(new Set<number>())
  function findMessages(roomId?: number) {
    if (wallActive) return
    const slot = roomId ? document.querySelector(`.room-slot[data-room-id="${roomId}"]`)
      : document.querySelector('.room-slot.is-focused') ?? document.activeElement?.closest('.room-slot')
        ?? document.querySelector('.room-slot:hover') ?? [...document.querySelectorAll('.room-slot')].find(el => {
          const r = el.getBoundingClientRect()
          return r.right > 0 && r.left < innerWidth && r.width > 0
        })
    const list = slot?.querySelector<HTMLElement>('.event-list')
    if (!list) return
    setCommunityTab(undefined)
    slot?.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'instant' })
    list.dispatchEvent(new Event('find-messages'))
  }
  const restoreRoom = (entry: ClosedRoom): void => {
    closed.busy = true
    void reopen(entry.id, entry.index).then(() => {
      if (focusedNow.current !== undefined) switchFocus(entry.id)
      else requestAnimationFrame(() => spotlightRoom(entry.id))
    }).catch(err => { closed.stack.push(entry); toast(errorMessage(err)) }).finally(() => { closed.busy = false })
  }
  // Wait for React to commit the removal so join cannot return the closing room.
  useEffect(() => {
    const entry = closed.queued
    if (!entry || entry.pending || leaving.has(entry.id)) return
    closed.queued = undefined
    if (wallActive) closed.stack.push(entry)
    else restoreRoom(entry)
  })
  useShortcuts({
    findMessages,
    reopenRoom: () => {
      if (wallActive || closed.busy || closed.queued) return
      const open = new Set([...rooms, ...wallRooms].map(r => r.info.roomId))
      let last = closed.stack.pop()
      while (last && !last.pending && !leaving.has(last.id) && open.has(last.id)) last = closed.stack.pop()
      if (!last) { toast('没有刚关闭的直播间', 'info'); return }
      if (last.pending || leaving.has(last.id)) closed.queued = last
      else restoreRoom(last)
    },
    switchLayout: (index) => layoutMenu.current?.switchTo(index),
    toggleWall,
    refreshWall: id => {
      if (parkedRooms.has(id) || refreshingWall.current.has(id)) return
      refreshingWall.current.add(id)
      void refresh(id).catch(err => toast(`重新连接失败：${errorMessage(err)}`)).finally(() => refreshingWall.current.delete(id))
    },
    toggleDynamics,
    focusJoin: () => {
      if (focused !== undefined) {
        // Repeated Ctrl+L reselects the text. The first press also finishes a pending pointer entrance.
        if (navigationRequest.input && navigationInput.current) { navigationInput.current.focus(); navigationInput.current.select() }
        else setNavigationRequest({ open: true, instant: true, input: true })
      } else { joinInput.current?.focus(); joinInput.current?.select() }
    },
    toggleFocus: (roomId) => {
      if (wallActive) {
        const selected = Number(document.querySelector<HTMLElement>('.wall-tile.is-selected')?.dataset.roomId)
        focusFromWall(Number.isSafeInteger(selected) && selected > 0 ? selected : roomId)
      } else switchFocus(focused !== undefined ? undefined : roomId)
    },
    cycleRoom: (step) => {
      const ids = rooms.map((room) => room.info.roomId)
      if (!ids.length) return
      const here = focused ?? Number((document.activeElement as HTMLElement | null)?.closest<HTMLElement>('.room-slot')?.dataset.roomId)
      const index = ids.indexOf(here)
      const next = index < 0 ? (step < 0 ? ids.at(-1)! : ids[0]) : ids[(index + step + ids.length) % ids.length]
      if (focused !== undefined) switchFocus(next)
      else spotlightRoom(next, { focusInput: true })
    },
    openSettings: () => { if (settings) openSettings() },
    focusComposer: (index) => {
      // On the wall the same keys go to the tile at that place.
      if (wallActive) return openWallSend(index)
      const roomId = rooms.filter(room => !leaving.has(room.info.roomId))[index]?.info.roomId
      if (roomId === undefined) return false
      // In focus mode the other columns are hidden: bring the room forward first, then focus its input once it shows.
      if (focused !== undefined && focused !== roomId) { composerAfterFocus.current = roomId; switchFocus(roomId) }
      else focusRoomComposer(document.querySelector(`.room-slot[data-room-id="${roomId}"]`), true)
      return true
    },
    // Topmost first: whatever Esc closes should be what is on top, wherever keyboard focus happens to be.
    closeTop: () => {
      if (cardOpen) { setCardOpen(false); return true }
      if (communityTab) { setCommunityTab(undefined); return true }
      // Small pop-ups (emoticons, layouts, reservations, 独轮车) go before the panels they were opened over.
      if (dismissTop()) return true
      if (closeTopPanel()) return true
      if (navigationOpen) { closeNavigation(true); return true }
      if (focused !== undefined) { switchFocus(undefined); return true }
      if ((wallHeading() ?? viewNow.current) === 'wall') { leaveWall(); return true }
      return false
    },
  })

  const openIds = useRef<number[]>([])
  openIds.current = rooms.map((room) => room.info.roomId)
  const joinFromForm = useCallback(async (input: string) => {
    const known = new Set(openIds.current)
    const info = await join(input)
    // Asking for a room that is already open means "show it to me".
    if (known.has(info.roomId)) spotlightRoom(info.roomId)
  }, [join])

  const onLogout = async () => {
    try {
      const warning = await window.api.auth.logout()
      if (warning) toast(warning, 'error', { duration: 10000 })
      applyAuth({ loggedIn: false })
      setCommunityTab(undefined);setCard(undefined);setCardOpen(false)
    } catch (err) {
      toast(`退出登录失败：${errorMessage(err)}`)
    }
  }
  // Logging out stops what runs for the account. With anything running, the button asks in place first.
  const [logoutNote, setLogoutNote] = useState<string>()
  const [logoutBusy, setLogoutBusy] = useState(false)
  const accountUid = useRef(0)
  accountUid.current = selfUid
  useEffect(() => setLogoutNote(undefined), [selfUid])
  // A logout question that arrives late (its lists are read first) replaces the wall's question, which it would hide.
  useEffect(() => { if (logoutNote) setWallAsk(false) }, [logoutNote])
  const requestLogout = async () => {
    if (logoutBusy) return
    const uid = selfUid
    setLogoutBusy(true)
    try {
      const note = await readLogoutImpact()
      // The account changed while the lists were read: the question would be about another one.
      if (accountUid.current !== uid || !uid) return
      if (note) setLogoutNote(note)
      else await onLogout()
    } finally { setLogoutBusy(false) }
  }

  const onLoginSuccess = useCallback((user: UserInfo) => {
    applyAuth({ loggedIn: true, user })
    setLoginId(undefined)
    setCommunityTab(undefined);setCard(undefined);setCardOpen(false)
  }, [applyAuth])

  const ThemeIcon = preference === 'system' ? Monitor : preference === 'dark' ? Moon : Sun
  // The all-rooms switch says how the open rooms actually stand, since each room can be set on its own.
  const recordingCount = settings ? rooms.filter(room => recordsRoom(settings, room.info.roomId)).length : 0
  const recordingNote = !settings ? '' : rooms.length && recordingCount === rooms.length ? '打开的房间都在保存到本机'
    : recordingCount === 0 ? (settings.saveDanmaku ? '新打开的房间会保存到本机' : '已暂停，可在房间栏单独开启')
    : `${recordingCount} / ${rooms.length} 个房间在保存，点击统一${settings.saveDanmaku ? '关闭' : '开启'}`

  const roomWidth = (id?: number) => (id === undefined ? undefined : columnWidths.widths[id]) ?? columnWidths.defaultWidth
  // A closing room no longer counts, so the last column's drag grip folds away while its neighbour does, not after it.
  const alone = rooms.reduce((count, room) => count + (leaving.has(room.info.roomId) ? 0 : 1), 0) < 2
  const renderRoom = (room: RoomView) => {
    const { roomId } = room.info, width = roomWidth(roomId)
    const isFocused = focused === roomId, closing = leaving.has(roomId)
    return <ErrorBoundary key={roomId} where={`room-column ${roomId}`} fallback={retry =>
      <div className={`room-slot${isFocused ? ' is-focused' : ''}${closing ? ' is-leaving' : ''}`} data-room-id={roomId}
        style={isFocused ? undefined : { flex: `0 0 ${width}px`, width }} inert={closing}>
        <div className="room-placeholder-card focus-stage-error" role="alert">
          <p>直播间 {roomId} 显示出错</p>
          <div className="confirm-actions">
            <button type="button" onClick={retry}>重试</button>
            {isFocused && <button type="button" onClick={() => switchFocus(undefined)}>退出聚焦</button>}
            <button type="button" onClick={() => requestRoomClose(roomId)}>关闭直播间</button>
          </div>
        </div>
      </div>
    }><RoomColumn
      pending={<RoomPlaceholder label={room.info.anchorName || `直播间 ${roomId}`} width={width}/>}
      room={room}
      leaving={closing}
      selfUid={auth?.loggedIn ? auth.user.uid : 0}
      recording={settings ? recordsRoom(settings, roomId) : undefined}
      onRecordingChange={recordRoom}
      selfProfile={auth?.loggedIn ? auth.user : undefined}
      preferences={preferences}
      onDisplayChange={updateDisplay}
      onUserCard={showCard}
      onFilters={openFilters}
      width={width}
      onWidthChange={columnWidths.setWidth}
      onClose={closeRoomById}
      onRefresh={refresh}
      dragging={reorder.draggingId === roomId}
      alone={alone}
      canReorder={!alone && focused === undefined && !columnsAsleep}
      inactive={columnsAsleep || (focused !== undefined && !isFocused)}
      focused={isFocused}
      focusNavigation={isFocused ? focusNavigation : undefined}
      onFocusChange={changeFocus}
      onReorderStart={startReorder}
      onReorderKey={reorderByKey}
    /></ErrorBoundary>
  }

  return (
    <AssetsProvider enabled={rooms.length > 0}>
      <PaymentLockProvider uid={auth?.loggedIn ? auth.user.uid : 0}>
      <UpdateProvider settings={settings}>
      <ReminderSettings.Provider value={settings}>
      <div className={`app${focused !== undefined ? ' is-focus' : ''}${wallActive ? ' is-wall' : ''}`} onPointerDownCapture={event => {
        // The focus stage's code is fetched as the press begins, so the click does not wait for it.
        const control = (event.target as Element).closest?.('.focus-toggle, .focus-exit')
        if (control?.closest('.room-slot')) warmFocusMorph()
        // Likewise the wall's code for the switch to the wall and back.
        if ((event.target as Element).closest?.('.wall-trigger, .wall-confirm .primary, .wall-exit')) warmWallMorph()
      }}>
        <header className="topbar" onPointerEnter={warmPanels} onFocus={warmPanels}>
          <div className="topbar-lists">
            <button type="button" className="follow-trigger" aria-label="打开关注直播" title="直播列表、收藏与最近提醒" aria-expanded={communityTab==='following'} onClick={()=>{setCommunitySide('left');setCommunityTab('following')}}><Heart size={16}/><span>直播列表</span></button>
            <button type="button" className="dynamics-trigger" aria-label={dynamicsUnread ? `动态，${dynamicsUnread} 条新动态` : '动态'} title={`收藏主播的动态（${keyLabel('dynamics')}）`}
              aria-expanded={communityTab==='dynamics'} data-unread={dynamicsUnread > 0 || undefined} onClick={toggleDynamics}>
              <Newspaper size={16}/>{dynamicsUnread > 0 && <b key={dynamicsUnread} className="dynamics-count">{dynamicsUnread > 99 ? '99+' : dynamicsUnread}</b>}
            </button>
          </div>
          <JoinForm inputRef={joinInput} onJoin={joinFromForm}/>

          <div className={logoutNote && auth?.loggedIn ? 'account is-confirming' : wallAsk ? 'account is-asking' : 'account'}>
            <PlaybackMenu/>
            {wallAsk ? <div className="wall-confirm">
              <span className="account-confirm" title="将切换为「多画面 · 单声音」">将切换为「多画面 · 单声音」</span>
              <ConfirmActions label="将切换为「多画面 · 单声音」" action="切换并进入" tone="primary" onConfirm={() => void enterWall(true)} onCancel={restore => {
                if (restore) toolbarFocus.request('wall')
                setWallAsk(false)
              }}/>
            </div> : <button type="button" className="wall-trigger" aria-label="进入监控室" title={anyRoom ? `监控室（${keyLabel('wall')}）` : '打开直播间后可进入监控室'} disabled={!anyRoom}
              ref={toolbarFocus.ref('wall')}
              onPointerEnter={warmWall} onFocus={warmWall} onClick={() => void toggleWall()}><Cctv size={16}/><span>监控室</span></button>}
            <LayoutMenu ref={layoutMenu} widths={columnWidths.widths} apply={applyLayout}
              opening={columns.some((column) => column.kind === 'pending' && !column.pending.error) || leaving.size > 0}
              openRooms={rooms.map((room) => ({ roomId: room.info.roomId, label: room.info.anchorName || `直播间 ${room.info.roomId}` }))}/>
            <ScReservationCenter />
            <AutoSendCenter names={(roomId) => contexts.find((room) => room.roomId === roomId)?.name ?? `直播间 ${roomId}`} onGoTo={(roomId) => {
              if (focused !== undefined) switchFocus(roomId)
              else spotlightRoom(roomId)
            }}/>
            <PopMenu className={`bar-menu tools-trigger${recordingCount > 0 ? ' is-recording' : ''}`} label="工具" title={recordingCount > 0 ? '工具（正在保存弹幕）' : '工具（消息、录像与快捷设置）'} items={[
              { group: '消息与提醒', label: '重要消息', ariaLabel: '打开重要消息', note: '提到我、高亮用户和关键词', icon: <Sparkles size={16}/>, onSelect: () => openImportant() },
              { label: '最近提醒', ariaLabel: '最近提醒', icon: <Bell size={16}/>, note: '开播和动态', onSelect: () => { setCommunitySide('right'); setCommunityTab('recent') } },
              { group: '录像与弹幕', label: '本地录像', ariaLabel: '打开本地录像', note: '播放录像与回看片段', icon: <Video size={16}/>, onSelect: () => setRecordingPanelId(current => current ?? ++dialogOpens.current) },
              { label: '搜索与统计', ariaLabel: '打开本地记录工具', note: '搜索、统计和导出弹幕', icon: <History size={16}/>, onSelect: () => setHistoryToolsId((current) => current ?? ++dialogOpens.current) },
              { label: '全部保存弹幕', ariaLabel: '全部保存弹幕', note: recordingNote, icon: <Database size={16}/>, checked: settings?.saveDanmaku ?? false, disabled: !settings || savingSettings, onSelect: () => void toggleHistory() },
              { group: '账号与设置', label: '消费账本', ariaLabel: '打开消费账本', icon: <ReceiptText size={16}/>, onSelect: () => setLedgerId((current) => current ?? ++dialogOpens.current) },
              { label: '粉丝牌', ariaLabel: '管理粉丝牌', icon: <Medal size={16}/>, onSelect: () => { setCommunitySide('right'); setCommunityTab('medals') } },
              { label: '静音与快捷键', icon: <Keyboard size={16}/>, disabled: !settings, onSelect: () => openSettings('shortcuts') },
            ]}><Wrench size={16} aria-hidden/><span>工具</span></PopMenu>
            <button type="button" className="bar-menu settings-trigger" aria-label="打开设置" title={`设置（${keyLabel('settings')}）`} disabled={!settings} onClick={() => openSettings()}><Settings size={16} /><span>设置</span><UpdateMark/></button>
            <button type="button" className="icon-btn theme-toggle" onClick={cycle}
              title={`主题：${THEME_LABEL[preference]}（点击切换）`} aria-label={`切换主题，当前${THEME_LABEL[preference]}`}>
              <ThemeIcon size={16} />
            </button>
            {auth === undefined ? null : auth.loggedIn ? (
              <div className="account-chip" title={logoutNote ?? auth.user.uname}>
                {auth.user.face
                  ? <img className="avatar" src={auth.user.face} alt="" draggable={false} />
                  : <span className="avatar avatar-fallback">{avatarInitial(auth.user.uname)}</span>}
                {/* Design preview, development builds only: double-click the name to see the follow card again. */}
                {logoutNote ? <>
                  <span className="account-confirm" title={logoutNote}>{logoutNote}</span>
                  <ConfirmActions label={logoutNote} action="退出登录" onCancel={restore => {
                    if (restore) toolbarFocus.request('logout')
                    setLogoutNote(undefined)
                  }}
                    onConfirm={() => { setLogoutNote(undefined); void onLogout() }}/>
                </> : <>
                  <span className="account-name" onDoubleClick={import.meta.env.DEV ? () => setEggOpen(true) : undefined}>{auth.user.uname}</span>
                  <button type="button" className="icon-btn" ref={toolbarFocus.ref('logout')} disabled={logoutBusy} onClick={() => void requestLogout()} title="退出登录" aria-label="退出登录">
                    <LogOut size={16} />
                  </button>
                </>}
              </div>
            ) : unconfirmed ? (
              <>
                {/* Narrows with the bar: the words end in an ellipsis, then only the icon is left; the title says it in full. */}
                <span className="account-hint is-unconfirmed" title="登录状态未确认"><CircleAlert size={16} aria-hidden/><span>登录状态未确认</span></span>
                <button type="button" className="account-retry" disabled={rechecking} onClick={recheckLogin} title="重新检查登录状态" aria-label="重新检查登录状态">
                  <RefreshCw size={16} aria-hidden /><span>重试</span>
                </button>
                {/* The check may keep failing for a reason other than the network: logging in again replaces the stored login. */}
                <button type="button" className="icon-btn" onClick={showLogin} title="扫码登录" aria-label="扫码登录">
                  <QrCode size={16} />
                </button>
              </>
            ) : (
              <>
                <span className="account-hint" title="未登录时部分用户名会打码">未登录时部分用户名会打码</span>
                <button type="button" className="primary" onClick={showLogin}>
                  <QrCode size={16} aria-hidden />扫码登录
                </button>
              </>
            )}
          </div>
        </header>

        {!tourOpen && !wallActive && <UpdateNotice onOpen={() => openSettings('about')}/>}
        {storageWarning.value && <div className="session-storage-warning" role="alert" data-leaving={storageWarning.leaving || undefined}>{storageWarning.value}</div>}
        {/* A closing column folds to nothing with its chat clipped inside it: not a room that needs finding. */}
        {/* Kept (hidden) behind the wall, so coming back neither opens it again nor moves the columns under it. */}
        {focused === undefined && <RoomStrip rooms={leaving.size ? rooms.filter(room => !leaving.has(room.info.roomId)) : rooms} container={roomsRef} paused={columnsAsleep} onSelect={selectFromStrip} onMove={moveFromStrip}/>}
        <main className="rooms" ref={roomsRef}>
          {/* The empty state fades out over the first column's entrance instead of being cut. */}
          {emptyState.mounted && (
            <div className="empty-state" data-leaving={emptyState.closing || undefined} inert={emptyState.closing}>
              <div className="empty-art" aria-hidden>
                <span className="bubble b1" />
                <span className="bubble b2" />
                <span className="bubble b3" />
              </div>
              <h1>暂无打开的直播间</h1>
              <p>在上方输入房间号或粘贴链接，支持同时打开多个。</p>
              <div className="empty-actions">
                <button type="button" className="primary" onClick={() => { setCommunitySide('left'); setCommunityTab('following') }}><Heart size={16} aria-hidden/>打开直播列表</button>
                {auth && !auth.loggedIn && !unconfirmed && <button type="button" onClick={showLogin}><QrCode size={16} aria-hidden/>扫码登录</button>}
              </div>
              <ul className="empty-tips">
                <li><kbd>{keyLabel('join')}</kbd> 定位到房间号输入框</li>
                <li>{auth && !auth.loggedIn ? '登录后可发弹幕、送礼物并查看完整昵称' : '右键弹幕可复制、+1、屏蔽或高亮'}</li>
                <li>顶栏「布局」可将一组直播间保存为方案</li>
              </ul>
            </div>
          )}
          {columns.map((column) => column.kind === 'pending'
            ? <RoomPlaceholder key={column.pending.key} label={column.pending.label} width={roomWidth(column.pending.roomId)} error={column.pending.error}
              onRetry={() => void join(String(column.pending.roomId), column.pending.key).catch(() => {})} onRetryAll={failedOpens > 1 ? retryFailed : undefined}
              onDismiss={() => dismissPending(column.pending.key, column.pending.roomId)} />
            : renderRoom(column.room))}
        </main>

        {/* A failure inside the wall leaves the columns, their input and the rest of the window as they are. */}
        {view === 'wall' && <ErrorBoundary where="monitor-wall" fallback={<section className="monitor-wall" aria-label="监控室" hidden={focused !== undefined}>
          <div className="wall-empty" role="alert"><p>监控室出错</p><div className="wall-empty-actions"><button type="button" onClick={leaveWall}>返回</button></div></div>
        </section>}><Suspense fallback={null}><MonitorWallView
          rooms={wallTiles(rooms, wallRooms, wallHidden, leaving)}
          wallOnly={wallOnlyIds}
          connecting={parkedRooms}
          changed={wallHidden.size > 0 || wallRooms.length > 0}
          hidden={focused !== undefined}
          dynamicsUnread={dynamicsUnread}
          selfUid={auth?.loggedIn ? auth.user.uid : 0}
          historyLimit={preferences.sentHistoryLimit}
          onExit={leaveWall}
          onFocus={focusFromWall}
          onRemove={removeFromWall}
          onKeepAsColumn={keepFromWall}
          onReconnect={wakeWallRooms}
          onReset={resetWall}
          onOpenPanel={openWallPanel}
        /></Suspense></ErrorBoundary>}

        {focused !== undefined && <>
          <div className="focus-navigation-edge" hidden={navigationOpen} onPointerEnter={warmNavigation} onFocus={warmNavigation}>
            <button type="button" className="focus-navigation-trigger" aria-label="打开直播导航" title={`直播导航（${keyLabel('join')}）`} aria-controls="focus-navigation" aria-expanded={navigationOpen} onClick={e => setNavigationRequest({ open: true, instant: e.detail === 0 })}><PanelLeftOpen size={16}/></button>
          </div>
          {navigation.mounted && <ErrorBoundary where="focus-navigation" fallback={retry =>
            <aside id="focus-navigation" className="focus-navigation focus-stage-error" aria-label="聚焦模式直播导航"
              data-instant={navigationRequest.instant || undefined} data-leaving={navigation.closing || undefined} inert={navigation.closing}>
              <p role="alert">直播导航出错</p>
              <div className="confirm-actions">
                <button type="button" onClick={retry}>重试</button>
                <button type="button" onClick={e => closeNavigation(e.detail === 0)}>收起直播导航</button>
              </div>
            </aside>
          }><FocusNavigation pending={<div role="status" className="focus-navigation" data-instant={navigationRequest.instant || undefined} data-leaving={navigation.closing || undefined} inert={navigation.closing}>正在打开直播导航…</div>}
            rooms={rooms} focused={focused} uid={auth?.loggedIn ? auth.user.uid : 0} preferences={preferences} liveRooms={liveRooms} inputRef={navigationInput}
            wantsInput={navigationRequest.input} instant={navigationRequest.instant} leaving={navigation.closing}
            onJoin={join} onFocus={id => { switchFocus(id); closeNavigation() }} onClose={closeNavigation} onLogin={showLogin} onUserCard={showCard}
          /></ErrorBoundary>}
        </>}

        <Suspense fallback={<div role="status" className="lazy-panel-status">正在打开面板…</div>}>
        {communityOpened.current && <CommunityPanel key={auth?.loggedIn?auth.user.uid:0} tab={communityTab} uid={auth?.loggedIn?auth.user.uid:0} dynamicPollSeconds={settings?.dynamicReminders?.pollSeconds}
          rooms={wallActive ? wallContexts : contexts} liveRooms={liveRooms} side={communitySide} onTab={setCommunityTab} onClose={closeCommunity} onLogin={loginFromCommunity}
          onAddRoom={wallActive ? addToWall : addFollowedRoom} onCloseRoom={wallActive ? removeFromWall : requestRoomClose}
          onOpenRoom={openNotifiedRoom} onOpenSettings={openReminderSettings} onImportant={openImportant} onEnableDynamics={enableDynamics}/>}
        {card && <UserCardDialog key={`${auth?.loggedIn?auth.user.uid:0}:${card.roomId}:${card.uid}`} open={cardOpen} roomId={card.roomId} uid={card.uid} preferences={preferences} onClose={closeCard} onBlock={toggleBlock}/>}

        {loginId !== undefined && <LoginDialog key={loginId} onClose={() => setLoginId(undefined)} onSuccess={onLoginSuccess} />}

        {ledgerId !== undefined && <LedgerPanel key={`${selfUid}:${ledgerId}`} uid={selfUid} onClose={() => setLedgerId(undefined)} />}
        {important && <ImportantPanel key={selfUid + '-' + important.id} inbox={inbox} preferences={preferences} name={selfName}
          initialRoom={important.roomId} selfUid={selfUid} onReply={setReplyRoom} onClose={() => setImportant(undefined)} onVisit={openForRecord} onSettings={openFilters}/>}
        {recordingPanelId !== undefined && <RecordingPanel key={recordingPanelId} onClose={() => setRecordingPanelId(undefined)} />}
        {historyToolsId !== undefined && <HistoryToolsPanel key={historyToolsId} onClose={() => setHistoryToolsId(undefined)} />}
        {settingsId !== undefined && settings && <SettingsDialog key={settingsId} settings={settings} muteUnavailable={muteUnavailable} preferences={preferences} theme={preference} appliedTheme={appliedTheme} palette={palette} onPalette={choosePalette} section={settingsSection} onSettingsChange={setSettings} onTheme={choose} onClose={() => setSettingsId(undefined)} onImported={next => { setSettings(next); updateDisplay(readDisplay()); const theme = localStorage.getItem('themePreference'); choose(theme === 'dark' || theme === 'light' ? theme : 'system'); choosePalette(readPalette()) }} onSave={async (patch,display) => {
          setSettings(await window.api.settings.update(patch))
          if (patch.muteShortcut !== undefined) setMuteUnavailable(false)
          updateDisplay(display)
        }} onReplayGuide={replayGuide} />}
        </Suspense>
        {/* Waits for the login state, which decides whether the login step is shown. */}
        {roomMenu && rooms.some(room => room.info.roomId === roomMenu.roomId) && <ContextMenu x={roomMenu.x} y={roomMenu.y} label="直播间操作" onClose={closeRoomMenu} items={[
          ...(focused === undefined ? [{ label: '转到该直播间', icon: <ArrowUpRight size={14}/>, run: () => { setCommunityTab(undefined); spotlightRoom(roomMenu.roomId) } }]
            : focused !== roomMenu.roomId ? [{ label: '切换聚焦到这里', icon: <ArrowUpRight size={14}/>, run: () => switchFocus(roomMenu.roomId) }] : []),
          { label: '重要消息', icon: <Sparkles size={14}/>, run: () => openImportant(roomMenu.roomId) },
          ...(!wallActive && (focused === undefined || focused === roomMenu.roomId) ? [{ label: '查找弹幕', icon: <Search size={14}/>, run: () => findMessages(roomMenu.roomId) }] : []),
          { label: '在浏览器打开', icon: <ExternalLink size={14}/>, run: () => { window.open(`https://live.bilibili.com/${roomMenu.roomId}`, '_blank', 'noreferrer') } },
          { label: '复制房间号', icon: <Copy size={14}/>, run: () => { window.api.clipboard.copy(String(roomMenu.roomId)).then(() => toast('已复制房间号', 'ok', { duration: 1400 })).catch(err => toast(`复制失败：${errorMessage(err)}`)) } },
          { label: '关闭直播间', icon: <X size={14}/>, danger: true, run: () => requestRoomClose(roomMenu.roomId) },
        ]}/>}
        {eggOpen && auth?.loggedIn && <Suspense fallback={null}><FollowEgg onClose={closeEgg}/></Suspense>}
        {tourOpen && auth && <Suspense fallback={null}><OnboardingTour loggedIn={auth.loggedIn} onClose={closeTour}/></Suspense>}
        <Toaster livePosition={settings?.liveReminders?.position} />
        <ImageViewer />
        <TitleTooltip />
      </div>
      </ReminderSettings.Provider>
      </UpdateProvider>
      </PaymentLockProvider>
    </AssetsProvider>
  )
}

import type { AppSettings, AuthStatus, UserInfo } from '@shared/types'
import { Database, Heart, LogOut, Medal, Monitor, Moon, Plus, QrCode, ReceiptText, Search, Settings, Sun } from 'lucide-react'
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { DisplayPreferences } from '@shared/community'
import { CommunityPanel, type CommunityTab } from './CommunityPanel'
import { UserCardDialog } from './UserCardDialog'
import { normalizeDisplay, readDisplay, saveDisplay } from './displayPreferences'
import { AssetsProvider } from './styleAssets'
import { LoginDialog } from './LoginDialog'
import { SettingsDialog } from './SettingsDialog'
import { RoomColumn } from './RoomColumn'
import { useTheme } from './theme'
import { useColumnReorder } from './useColumnReorder'
import { useColumnWidths } from './useColumnWidths'
import { type RoomView, useRooms } from './useRooms'
import { RoomPlaceholder } from './RoomPlaceholder'
import { ScReservationCenter } from './ScReservationCenter'
import { LedgerPanel } from './LedgerPanel'
import { LayoutMenu, type LayoutMenuHandle } from './LayoutMenu'
import type { SavedLayout } from './layouts'
import { useShortcuts } from './shortcuts'
import { errorMessage, toast, Toaster } from './toasts'
import { useLiveMonitor } from './useLiveMonitor'

/** Matches the column-out animation in styles.css. */
const COLUMN_EXIT_MS = 200

const THEME_LABEL = { system: '跟随系统', dark: '深色', light: '浅色' } as const

export default function App() {
  const [auth, setAuth] = useState<AuthStatus>()
  // Dialogs get a new id (and instance) per open, so reopening during an exit transition is never swallowed.
  const dialogOpens = useRef(0)
  const [loginId, setLoginId] = useState<number>()
  const showLogin = useCallback(() => setLoginId(++dialogOpens.current), [])
  const [roomInput, setRoomInput] = useState('')
  const [joining, setJoining] = useState(false)
  const [settings, setSettings] = useState<AppSettings>()
  const [savingSettings, setSavingSettings] = useState(false)
  const [settingsId, setSettingsId] = useState<number>()
  const [communityTab, setCommunityTab] = useState<CommunityTab>()
  const [communitySide,setCommunitySide] = useState<'left'|'right'>('left')
  const [preferences, setPreferences] = useState(readDisplay)
  const [card, setCard] = useState<{ roomId: number; uid: number }>()
  const [cardOpen, setCardOpen] = useState(false)
  useEffect(() => saveDisplay(preferences), [preferences])
  const closeCommunity = useCallback(() => setCommunityTab(undefined), [])
  const loginFromCommunity = useCallback(() => { setCommunityTab(undefined);showLogin() }, [showLogin])
  const closeCard = useCallback(() => setCardOpen(false), [])
  const showCard = useCallback((roomId: number, uid: number) => { setCard({roomId,uid});setCardOpen(true) }, [])
  const openFilters = useCallback(() => {setCommunitySide('right');setCommunityTab('filters')}, [])
  const updateDisplay = useCallback((next: DisplayPreferences) => setPreferences(normalizeDisplay(next)), [])
  const toggleBlock = useCallback((uid: number, name: string) => setPreferences(current => normalizeDisplay({ ...current,
    blockedUsers: current.blockedUsers.some(u=>u.uid===uid) ? current.blockedUsers.filter(u=>u.uid!==uid) : [...current.blockedUsers,{uid,name}],
  })), [])
  const [ledgerId, setLedgerId] = useState<number>()
  /** Focus mode: one room fills the window; the others stay connected but hidden. */
  const [focusRoom, setFocusRoom] = useState<number>()
  useEffect(() => window.api.history.onError((message) => toast(message)), [])
  useEffect(() => window.api.ledger.onError((message) => toast(message)), [])
  useEffect(() => { window.api.settings.get().then(setSettings).catch((err) => toast(`读取设置失败：${errorMessage(err)}`)) }, [])
  const toggleHistory = async () => {
    if (!settings || savingSettings) return
    setSavingSettings(true)
    try { setSettings(await window.api.settings.update({ saveDanmaku: !settings.saveDanmaku })) }
    catch (err) { toast(`切换本地记录失败：${errorMessage(err)}`) }
    finally { setSavingSettings(false) }
  }
  const { rooms, columns, join, leave, refresh, move, replace } = useRooms()
  const roomSignature = JSON.stringify(rooms.map(r => [r.info.roomId,r.info.anchorName,r.info.title,r.status.liveStatus??r.info.liveStatus]))
  const contexts = useMemo(() => rooms.map(r=>({roomId:r.info.roomId,name:r.info.anchorName||`直播间 ${r.info.roomId}`,title:r.info.title,liveStatus:r.status.liveStatus??r.info.liveStatus})), [roomSignature])
  const addFollowedRoom = useCallback(async (roomId: number) => { await join(String(roomId)) }, [join])
  const openNotifiedRoom = useCallback(async (roomId: number) => {
    const selector = `.room-slot[data-room-id="${roomId}"]`
    if (!document.querySelector(selector)) await join(String(roomId))
    // A newly joined column is committed by React before the next frame.
    requestAnimationFrame(() => document.querySelector(selector)?.scrollIntoView({ block: 'nearest', inline: 'nearest',
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' }))
  }, [join])
  const liveRooms = useLiveMonitor(openNotifiedRoom, rooms.map(r=>r.info.roomId))
  const roomsRef = useRef<HTMLElement>(null)
  const columnWidths = useColumnWidths(roomsRef)
  const reorder = useColumnReorder(roomsRef, rooms.map((room) => room.info.roomId), move)
  const { preference, cycle } = useTheme()
  // A closing column folds away first; then it is removed and its connection closed.
  const [leaving, setLeaving] = useState<ReadonlySet<number>>(() => new Set())
  const leavingRef = useRef(leaving)
  leavingRef.current = leaving
  const closeRoom = (roomId: number): void => {
    if (leavingRef.current.has(roomId)) return
    setLeaving((current) => new Set(current).add(roomId))
    const finish = (): void => {
      reorder.capturePositions()
      void leave(roomId).catch((err) => toast(`关闭直播间失败：${errorMessage(err)}`))
      setLeaving((current) => { const next = new Set(current); next.delete(roomId); return next })
    }
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) finish()
    else setTimeout(finish, COLUMN_EXIT_MS)
  }

  useEffect(() => {
    window.api.auth
      .status()
      .then(setAuth)
      .catch((err) => {
        setAuth({ loggedIn: false })
        toast(`检查登录状态失败：${errorMessage(err)}`)
      })
  }, [])

  const layoutMenu = useRef<LayoutMenuHandle>(null)
  const applyLayout = async (layout: SavedLayout) => {
    reorder.capturePositions()
    columnWidths.assign(layout.rooms.map((room) => room.roomId), layout.widths)
    return replace(layout.rooms)
  }

  // A focused room that closes (or leaves with a layout switch) ends focus mode.
  const focused = focusRoom !== undefined && rooms.some((room) => room.info.roomId === focusRoom) ? focusRoom : undefined
  useEffect(() => { if (focusRoom !== undefined && focused === undefined) setFocusRoom(undefined) }, [focusRoom, focused])

  const joinInput = useRef<HTMLInputElement>(null)
  useShortcuts({
    switchLayout: (index) => layoutMenu.current?.switchTo(index),
    focusJoin: () => { joinInput.current?.focus(); joinInput.current?.select() },
    toggleFocus: (roomId) => setFocusRoom((current) => current !== undefined ? undefined : roomId),
    closeTop: () => {
      if (cardOpen) { setCardOpen(false); return true }
      if (communityTab) { setCommunityTab(undefined); return true }
      if (focused !== undefined) { setFocusRoom(undefined); return true }
      return false
    },
  })

  const onJoin = async (e: FormEvent) => {
    e.preventDefault()
    if (!roomInput.trim() || joining) return
    setJoining(true)
    try {
      await join(roomInput)
      setRoomInput('')
    } catch (err) {
      toast(`打开直播间失败：${errorMessage(err)}`)
    } finally {
      setJoining(false)
    }
  }

  const onLogout = async () => {
    try {
      await window.api.auth.logout()
      setAuth({ loggedIn: false })
      setCommunityTab(undefined);setCard(undefined);setCardOpen(false)
    } catch (err) {
      toast(`退出登录失败：${errorMessage(err)}`)
    }
  }

  const onLoginSuccess = useCallback((user: UserInfo) => {
    setAuth({ loggedIn: true, user })
    setLoginId(undefined)
    setCommunityTab(undefined);setCard(undefined);setCardOpen(false)
  }, [])

  const ThemeIcon = preference === 'system' ? Monitor : preference === 'dark' ? Moon : Sun

  const fallbackWidth = columnWidths.fallbackWidth(rooms.map((room) => room.info.roomId))
  const renderRoom = (room: RoomView) => (
    <RoomColumn
      key={room.info.roomId}
      room={room}
      leaving={leaving.has(room.info.roomId)}
      selfUid={auth?.loggedIn ? auth.user.uid : 0}
      selfProfile={auth?.loggedIn ? auth.user : undefined}
      preferences={preferences}
      onUserCard={showCard}
      onFilters={openFilters}
      width={columnWidths.widths[room.info.roomId]}
      fallbackWidth={fallbackWidth}
      onResizeStart={columnWidths.freeze}
      onWidthChange={columnWidths.setWidth}
      onClose={() => closeRoom(room.info.roomId)}
      onRefresh={() => refresh(room.info.roomId)}
      dragging={reorder.draggingId === room.info.roomId}
      canReorder={rooms.length > 1 && focused === undefined}
      focused={focused === room.info.roomId}
      onFocusChange={(on) => setFocusRoom(on ? room.info.roomId : undefined)}
      onReorderStart={(event) => reorder.startDrag(room.info.roomId, event)}
      onReorderKey={(event) => reorder.moveByKey(room.info.roomId, event)}
    />
  )

  return (
    <AssetsProvider enabled={rooms.length > 0}>
      <div className={`app${focused !== undefined ? ' is-focus' : ''}`}>
        <header className="topbar">
          <button type="button" className="follow-trigger" aria-label="打开关注直播" title="收藏与 B 站关注" aria-expanded={communityTab==='following'} onClick={()=>{setCommunitySide('left');setCommunityTab('following')}}><Heart size={16}/><span>直播列表</span></button>
          <form className="join-form" onSubmit={onJoin}>
            <Search size={16} className="join-icon" aria-hidden />
            <input
              ref={joinInput}
              title="Ctrl+L"
              value={roomInput}
              onChange={(e) => setRoomInput(e.target.value)}
              placeholder="直播间号或链接"
              aria-label="直播间号或链接"
            />
            <button type="submit" className="primary" aria-label={joining ? '正在添加直播间' : '添加直播间'} disabled={joining || !roomInput.trim()}>
              <Plus size={16} aria-hidden /><span className="join-submit-label">{joining ? '连接中…' : '添加直播间'}</span>
            </button>
          </form>

          <div className="account">
            <LayoutMenu ref={layoutMenu} widths={columnWidths.widths} apply={applyLayout}
              opening={columns.some((column) => column.kind === 'pending') || leaving.size > 0}
              openRooms={rooms.map((room) => ({ roomId: room.info.roomId, label: room.info.anchorName || `直播间 ${room.info.roomId}` }))}/>
            <ScReservationCenter />
            <button type="button" className="icon-btn" aria-label="打开消费账本" title="消费账本" aria-expanded={ledgerId !== undefined}
              onClick={() => setLedgerId((current) => current ?? ++dialogOpens.current)}><ReceiptText size={17}/></button>
            <button type="button" className="icon-btn" aria-label="管理粉丝牌" title="粉丝牌" onClick={()=>{setCommunitySide('right');setCommunityTab('medals')}}><Medal size={18}/></button>
            <button type="button" className="icon-btn" aria-label="打开设置" title="设置" disabled={!settings} onClick={() => setSettingsId(++dialogOpens.current)}><Settings size={17} /></button>
            <button type="button" className="chip chip-toggle history-setting" disabled={!settings || savingSettings}
              aria-pressed={settings?.saveDanmaku ?? false} onClick={() => void toggleHistory()}
              title={settings?.saveDanmaku ? '正在把收到的消息保存到本机，点击暂停' : '已暂停保存，点击继续（已有记录不受影响）'} aria-label="切换本地弹幕记录">
              <Database size={13}/><span className="history-setting-label">{settings?.saveDanmaku ? '本地记录：开' : '本地记录：关'}</span>
            </button>
            <button type="button" className="icon-btn theme-toggle" onClick={cycle}
              title={`主题：${THEME_LABEL[preference]}（点击切换）`} aria-label={`切换主题，当前${THEME_LABEL[preference]}`}>
              <ThemeIcon size={17} />
            </button>
            {auth === undefined ? null : auth.loggedIn ? (
              <div className="account-chip">
                {auth.user.face
                  ? <img className="avatar" src={auth.user.face} alt="" draggable={false} />
                  : <span className="avatar avatar-fallback">{auth.user.uname.slice(0, 1)}</span>}
                <span className="account-name">{auth.user.uname}</span>
                <button type="button" className="icon-btn" onClick={() => void onLogout()} title="退出登录" aria-label="退出登录">
                  <LogOut size={15} />
                </button>
              </div>
            ) : (
              <>
                <span className="account-hint">未登录时部分用户名会打码</span>
                <button type="button" className="primary" onClick={showLogin}>
                  <QrCode size={16} aria-hidden />扫码登录
                </button>
              </>
            )}
          </div>
        </header>

        <main className="rooms" ref={roomsRef}>
          {columns.length === 0 ? (
            <div className="empty-state">
              <div className="empty-art" aria-hidden>
                <span className="bubble b1" />
                <span className="bubble b2" />
                <span className="bubble b3" />
              </div>
              <h1>还没有打开直播间</h1>
              <p>在上方输入房间号或粘贴直播间链接，可以同时打开多个。</p>
            </div>
          ) : (
            columns.map((column) => column.kind === 'pending'
              ? <RoomPlaceholder key={column.pending.key} label={column.pending.label} width={fallbackWidth} />
              : renderRoom(column.room))
          )}
        </main>

        <CommunityPanel key={auth?.loggedIn?auth.user.uid:0} tab={communityTab} uid={auth?.loggedIn?auth.user.uid:0}
          rooms={contexts} liveRooms={liveRooms} side={communitySide} preferences={preferences} onTab={setCommunityTab} onClose={closeCommunity} onLogin={loginFromCommunity} onAddRoom={addFollowedRoom} onSave={updateDisplay}/>
        {card && <UserCardDialog key={`${auth?.loggedIn?auth.user.uid:0}:${card.roomId}:${card.uid}`} open={cardOpen} roomId={card.roomId} uid={card.uid} preferences={preferences} onClose={closeCard} onBlock={toggleBlock}/>}

        {loginId !== undefined && <LoginDialog key={loginId} onClose={() => setLoginId(undefined)} onSuccess={onLoginSuccess} />}
        <Toaster />
        {ledgerId !== undefined && <LedgerPanel key={ledgerId} onClose={() => setLedgerId(undefined)} />}
        {settingsId !== undefined && settings && <SettingsDialog key={settingsId} settings={settings} preferences={preferences} onClose={() => setSettingsId(undefined)} onSave={async (patch,display) => { setSettings(await window.api.settings.update(patch));updateDisplay(display) }} />}
      </div>
    </AssetsProvider>
  )
}

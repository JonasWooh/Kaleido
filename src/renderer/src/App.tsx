import type { AuthStatus, UserInfo } from '@shared/types'
import { CircleAlert, LogOut, Monitor, Moon, Plus, QrCode, Search, Sun, X } from 'lucide-react'
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react'
import { AssetsProvider } from './styleAssets'
import { LoginDialog } from './LoginDialog'
import { RoomColumn } from './RoomColumn'
import { useTheme } from './theme'
import { useColumnReorder } from './useColumnReorder'
import { useRooms } from './useRooms'

const THEME_LABEL = { system: '跟随系统', dark: '深色', light: '浅色' } as const

export default function App() {
  const [auth, setAuth] = useState<AuthStatus>()
  const [showLogin, setShowLogin] = useState(false)
  const [roomInput, setRoomInput] = useState('')
  const [joining, setJoining] = useState(false)
  const [error, setError] = useState<string>()
  const { rooms, join, leave, refresh, move } = useRooms()
  const roomsRef = useRef<HTMLElement>(null)
  const reorder = useColumnReorder(roomsRef, rooms.map((room) => room.info.roomId), move)
  const { theme, preference, cycle } = useTheme()

  useEffect(() => {
    window.api.auth
      .status()
      .then(setAuth)
      .catch((err) => {
        setAuth({ loggedIn: false })
        setError(`检查登录状态失败：${err instanceof Error ? err.message : err}`)
      })
  }, [])

  const onJoin = async (e: FormEvent) => {
    e.preventDefault()
    if (!roomInput.trim() || joining) return
    setJoining(true)
    setError(undefined)
    try {
      await join(roomInput)
      setRoomInput('')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setJoining(false)
    }
  }

  const onLogout = async () => {
    try {
      await window.api.auth.logout()
      setAuth({ loggedIn: false })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const onLoginSuccess = useCallback((user: UserInfo) => {
    setAuth({ loggedIn: true, user })
    setShowLogin(false)
  }, [])

  const ThemeIcon = preference === 'system' ? Monitor : preference === 'dark' ? Moon : Sun

  return (
    <AssetsProvider theme={theme} enabled={rooms.length > 0}>
      <div className="app">
        <header className="topbar">
          <div className="brand">
            <span className="brand-mark" aria-hidden>L</span>
            <span className="brand-text">LAPLACE Chat<small>Local</small></span>
          </div>

          <form className="join-form" onSubmit={onJoin}>
            <Search size={16} className="join-icon" aria-hidden />
            <input
              value={roomInput}
              onChange={(e) => setRoomInput(e.target.value)}
              placeholder="直播间号或链接"
              aria-label="直播间号或链接"
            />
            <button type="submit" className="primary" disabled={joining || !roomInput.trim()}>
              <Plus size={16} aria-hidden />{joining ? '连接中…' : '添加直播间'}
            </button>
          </form>

          <div className="account">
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
                <span className="account-hint">未登录 · 部分用户名可能被打码</span>
                <button type="button" className="primary" onClick={() => setShowLogin(true)}>
                  <QrCode size={16} aria-hidden />扫码登录
                </button>
              </>
            )}
          </div>
        </header>

        {error && (
          <div className="banner error" role="alert">
            <CircleAlert size={16} aria-hidden />
            <span>{error}</span>
            <button type="button" className="icon-btn" onClick={() => setError(undefined)} aria-label="关闭">
              <X size={15} />
            </button>
          </div>
        )}

        <main className="rooms" ref={roomsRef}>
          {rooms.length === 0 ? (
            <div className="empty-state">
              <div className="empty-art" aria-hidden>
                <span className="bubble b1" />
                <span className="bubble b2" />
                <span className="bubble b3" />
              </div>
              <h1>打开一个直播间开始吧</h1>
              <p>在上方输入直播间号，或直接粘贴 live.bilibili.com 的链接。可以同时打开多个直播间并排查看。</p>
            </div>
          ) : (
            rooms.map((room) => (
              <RoomColumn
                key={room.info.roomId}
                room={room}
                selfUid={auth?.loggedIn ? auth.user.uid : 0}
                onClose={() => void leave(room.info.roomId)}
                onRefresh={() => refresh(room.info.roomId)}
                dragging={reorder.draggingId === room.info.roomId}
                canReorder={rooms.length > 1}
                onReorderStart={(event) => reorder.startDrag(room.info.roomId, event)}
                onReorderKey={(event) => reorder.moveByKey(room.info.roomId, event)}
              />
            ))
          )}
        </main>

        {showLogin && <LoginDialog onClose={() => setShowLogin(false)} onSuccess={onLoginSuccess} />}
      </div>
    </AssetsProvider>
  )
}

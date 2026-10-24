import type { AuthStatus, UserInfo } from '@shared/types'
import { type FormEvent, useCallback, useEffect, useState } from 'react'
import { LoginDialog } from './LoginDialog'
import { RoomColumn } from './RoomColumn'
import { useRooms } from './useRooms'

export default function App() {
  const [auth, setAuth] = useState<AuthStatus>()
  const [showLogin, setShowLogin] = useState(false)
  const [roomInput, setRoomInput] = useState('')
  const [joining, setJoining] = useState(false)
  const [error, setError] = useState<string>()
  const { rooms, join, leave } = useRooms()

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

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">LAPLACE Chat Local</div>

        <form className="join-form" onSubmit={onJoin}>
          <input
            value={roomInput}
            onChange={(e) => setRoomInput(e.target.value)}
            placeholder="直播间号或链接"
            aria-label="直播间号或链接"
          />
          <button type="submit" className="primary" disabled={joining || !roomInput.trim()}>
            {joining ? '连接中…' : '添加直播间'}
          </button>
        </form>

        <div className="account">
          {auth === undefined ? null : auth.loggedIn ? (
            <>
              {auth.user.face && <img className="avatar" src={auth.user.face} alt="" />}
              <span className="account-name">{auth.user.uname}</span>
              <button type="button" onClick={() => void onLogout()}>
                退出登录
              </button>
            </>
          ) : (
            <>
              <span className="account-hint">未登录（部分用户名可能被打码）</span>
              <button type="button" className="primary" onClick={() => setShowLogin(true)}>
                扫码登录
              </button>
            </>
          )}
        </div>
      </header>

      {error && (
        <div className="banner error" role="alert">
          {error}
          <button type="button" className="icon-btn" onClick={() => setError(undefined)} aria-label="关闭">
            ×
          </button>
        </div>
      )}

      <main className="rooms">
        {rooms.length === 0 ? (
          <div className="empty-state">
            <p>还没有打开任何直播间</p>
            <p className="hint">在上方输入直播间号（例如 21452505）或粘贴直播间链接</p>
          </div>
        ) : (
          rooms.map((room) => (
            <RoomColumn
              key={room.info.roomId}
              room={room}
              selfUid={auth?.loggedIn ? auth.user.uid : 0}
              onClose={() => void leave(room.info.roomId)}
            />
          ))
        )}
      </main>

      {showLogin && <LoginDialog onClose={() => setShowLogin(false)} onSuccess={onLoginSuccess} />}
    </div>
  )
}

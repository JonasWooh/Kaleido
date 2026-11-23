import { keyLabel } from './keyLabel'
import type { RevenueSource, RoomInfo, RoomStatus } from '@shared/types'
import { ExternalLink, Eye, Gift, Maximize, Minimize, Minimize2, RefreshCw, Zap } from '@icons'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { DanmakuReservationButton } from './DanmakuReservation'
import { OverlayControl } from './OverlayControl'
import { PlayerSurface } from './PlayerSurface'
import { ListenButton } from './ListenButton'
import { compactCount as compact } from './compactCount'

/**
 * The left side of focus mode: a room bar, the picture filling the space, and an action row. The room's own column
 * (danmaku, SC board, composer) stays mounted to its right, so nothing is reloaded when entering or leaving focus.
 */
export function FocusStage({ info, status, title, uid, onRevenue, onRevenueIntent, revenueSource, onRefresh, refreshing, onExit, navigation }: {
  info: RoomInfo
  status: RoomStatus
  title: string
  uid: number
  onRevenue: (source: RevenueSource, trigger?: HTMLElement) => void
  onRevenueIntent: (source: RevenueSource) => void
  revenueSource?: RevenueSource
  onRefresh: () => void
  refreshing: boolean
  onExit: () => void
  navigation?: ReactNode
}) {
  const live = status.liveStatus === 1
  const roomUrl = `https://live.bilibili.com/${info.shortId || info.roomId}`
  const [fullscreen, setFullscreen] = useState<boolean>()
  const enteredHere = useRef(false)
  useEffect(() => {
    let useInitial = true
    const off = window.api.appWindow.onFullscreenChanged(on => {
      useInitial = false
      if (!on) enteredHere.current = false
      setFullscreen(on)
    })
    void window.api.appWindow.isFullscreen().then(on => { if (useInitial) setFullscreen(on) })
    return () => {
      useInitial = false
      off()
      if (enteredHere.current) void window.api.appWindow.fullscreen(false)
    }
  }, [])
  const toggleFullscreen = (): void => {
    if (fullscreen === undefined) return
    enteredHere.current = !fullscreen
    void window.api.appWindow.fullscreen(!fullscreen)
  }

  return <div className="focus-stage" aria-label={`聚焦：${title}`}>
    <header className="focus-bar">
      {info.anchorFace ? <img className="focus-avatar" src={info.anchorFace} alt="" draggable={false}/> : <span className="focus-avatar">{title.slice(0, 1)}</span>}
      <div className="focus-heading">
        <div className="room-name-row">
          <span className="focus-name" title={`${title} · 房间 ${info.shortId || info.roomId}`}>{title}</span>
          <a className="room-open-web" href={roomUrl} target="_blank" rel="noreferrer" aria-label="在浏览器中打开" title="在浏览器中打开"><ExternalLink size={13}/></a>
        </div>
        <span className="focus-title" title={info.title}>{info.title || (live ? '直播中' : '未开播')}</span>
      </div>
      <span className={`chip focus-live${live ? ' is-live' : ''}`}>{live ? '直播中' : status.liveStatus === 2 ? '轮播中' : '未开播'}</span>
      {status.watched !== undefined && <span className="chip" title={`${status.watched.toLocaleString('zh-CN')} 人看过`}><Eye size={12} aria-hidden/>{compact(status.watched)}</span>}
      <span className="focus-spacer"/>
      {navigation}
      <ListenButton roomId={info.roomId}/>
      <button type="button" className="icon-btn" aria-label="刷新直播间连接" title={`重新连接（${keyLabel('reconnect')}）`} disabled={refreshing} onClick={onRefresh}>
        <RefreshCw size={16} className={refreshing ? 'spin' : undefined}/></button>
      <button type="button" className="icon-btn" aria-label={fullscreen ? '退出窗口全屏' : '窗口全屏'} title={fullscreen ? '退出窗口全屏' : '窗口全屏'} disabled={fullscreen === undefined} onClick={toggleFullscreen}>
        {fullscreen ? <Minimize size={16}/> : <Maximize size={16}/>}</button>
      <button type="button" className="focus-exit" aria-label="退出聚焦" title="退出聚焦（Esc）" onClick={onExit}><Minimize2 size={15}/>退出聚焦</button>
    </header>

    <div className="focus-player">
      <PlayerSurface variant="focus" roomId={info.roomId} liveStatus={status.liveStatus ?? info.liveStatus} title={title} subtitle={info.title}/>
    </div>

    <footer className="focus-actions">
      <button type="button" className="action-gift" aria-expanded={revenueSource !== undefined && revenueSource !== 'superchat'} disabled={!uid} onPointerEnter={() => onRevenueIntent('gold')} onFocus={() => onRevenueIntent('gold')} onClick={event => onRevenue('gold', event.currentTarget)}><Gift size={14} aria-hidden/>赠送礼物</button>
      <button type="button" className="action-sc" aria-expanded={revenueSource === 'superchat'} disabled={!uid} onPointerEnter={() => onRevenueIntent('superchat')} onFocus={() => onRevenueIntent('superchat')} onClick={event => onRevenue('superchat', event.currentTarget)}><Zap size={14} aria-hidden/>发送 SC</button>
      <DanmakuReservationButton room={{ ...info, liveStatus: status.liveStatus ?? info.liveStatus }} uid={uid}/>
      <span className="focus-spacer"/>
      <OverlayControl roomId={info.roomId} className="focus-overlay-toggle">置顶弹幕窗</OverlayControl>
    </footer>
  </div>
}

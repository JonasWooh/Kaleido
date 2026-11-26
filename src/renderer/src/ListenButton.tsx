import { Headphones } from '@icons'
import { playerCommand, usePlayback } from './usePlayback'

/**
 * Which room is heard. Headphones, not a speaker: the speaker belongs to the volume control next to it, and the two
 * looked the same. `labeled` adds 收听 / 收听中 where there is room (the wall's control bar).
 */
export function ListenButton({ roomId, labeled = false }: { roomId: number; labeled?: boolean }) {
  const room = usePlayback().rooms.find(r => r.roomId === roomId)
  if (!room) return null
  return <button type="button" className={`icon-btn listen-toggle${labeled ? ' is-labeled' : ''}`} aria-label={room.listening ? '静音直播间' : '收听直播间'} aria-pressed={room.listening} disabled={!room.playing}
    title={room.listening ? '正在收听这个房间，点一下静音（画面继续播放）' : '收听这个房间'} onClick={() => playerCommand(roomId, 'mute')}>
    <Headphones size={15}/>{labeled && <span className="listen-label">{room.listening ? '收听中' : '收听'}</span>}<span className="listen-dot"/>
  </button>
}

import { Volume2, VolumeX } from '@icons'
import { playerCommand, usePlayback } from './usePlayback'

export function ListenButton({ roomId }: { roomId: number }) {
  const room = usePlayback().rooms.find(r => r.roomId === roomId)
  if (!room) return null
  return <button type="button" className="icon-btn listen-toggle" aria-label={room.listening ? '静音直播间' : '收听直播间'} aria-pressed={room.listening} disabled={!room.playing}
    title={room.listening ? '静音，画面继续播放' : '收听这个房间'} onClick={() => playerCommand(roomId, 'mute')}>
    {room.listening ? <Volume2 size={16}/> : <VolumeX size={16}/>}<span className="listen-dot"/>
  </button>
}

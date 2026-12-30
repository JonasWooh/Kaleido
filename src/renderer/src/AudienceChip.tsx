import { Users } from '@icons'
import { compactCount } from './compactCount'
import { useRoomAudience } from './useRooms'

/** 房间观众, the number on the web's audience tab. Absent until the room's first count arrives. */
export function AudienceChip({ roomId }: { roomId: number }) {
  const audience = useRoomAudience(roomId)
  if (audience === undefined) return null
  return <span className="chip room-audience" title={`房间观众 ${audience.toLocaleString('zh-CN')}`}><Users size={12} aria-hidden/>{compactCount(audience)}</span>
}

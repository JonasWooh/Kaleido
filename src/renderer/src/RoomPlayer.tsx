import type { ComponentProps } from 'react'
import { FocusStage } from './FocusStage'
import { PlayerSurface } from './PlayerSurface'

// One lazy component for both placements: once video is playing, switching to focus cannot suspend.
export function RoomPlayer(props: { focus: ComponentProps<typeof FocusStage> } | { column: ComponentProps<typeof PlayerSurface> }) {
  return 'focus' in props ? <FocusStage {...props.focus} /> : <PlayerSurface {...props.column} />
}

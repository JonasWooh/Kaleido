import type { LiveStatus } from '@shared/types'
import type { PlayerVariant } from '@shared/player'
import { PlayerSurfaceInDom } from './PlayerSurfaceInDom'

interface Props {
  roomId: number; variant?: PlayerVariant; startSmall?: boolean; liveStatus?: LiveStatus; title?: string; subtitle?: string; onFocus?: () => void
  /** Receives an element in the control bar to draw into, and null whenever the bar is not there (PlayerChrome). */
  barSlot?: (element: HTMLElement | null) => void
  resumeAction?: React.ReactNode
}

/**
 * Where a room's picture shows. The callers (column, focus stage, wall tile, picture window) only know this component;
 * the main page plays every room itself and moves the picture into the surface that shows it (PlayerSurfaceInDom.tsx).
 */
export function PlayerSurface(props: Props) {
  return <PlayerSurfaceInDom {...props}/>
}

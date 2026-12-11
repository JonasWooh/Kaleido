import type { DynamicsState } from '../shared/dynamics'

/** One main window. While the drawer is closed, send only changes visible on its badge. */
export class DynamicsPush {
  open = false
  private lastBadge?: number

  payload(state: DynamicsState): DynamicsState | number | undefined {
    const badge = state.status === 'off' ? 0 : state.unread
    const changed = this.lastBadge !== badge
    this.lastBadge = badge
    return this.open ? state : changed ? badge : undefined
  }
}

import { SC_RESERVATION_COUNTDOWN_MS } from '../shared/scReservation'

// A brief layout transition is allowed. Missing the beginning, a sustained gap or a stale last
// report cannot be fixed by showing the cancel button for a single frame at submission time.
const MAX_GAP_MS = 1500

export class CountdownVisibility {
  private readonly reports = new Map<string, { first: number; last: number; visible: boolean }>()

  report(ids: string[], now = Date.now()): void {
    const visible = new Set(ids)
    for (const [id, report] of this.reports) {
      if (now - report.last > MAX_GAP_MS) this.reports.delete(id)
      else report.visible = visible.has(id)
    }
    for (const id of visible) {
      const previous = this.reports.get(id)
      const continuous = previous && now >= previous.last && now - previous.last <= MAX_GAP_MS
      this.reports.set(id, { first: continuous ? previous.first : now, last: now, visible: true })
    }
  }

  /**
   * Seen since the countdown ending at `fireAt` began, and seen now. Asked with `fireAt = now + countdown`, it says
   * whether a countdown starting now would be seen.
   */
  visible(id: string, fireAt: number, now = Date.now()): boolean {
    const report = this.reports.get(id)
    return !!report?.visible && report.first <= fireAt - SC_RESERVATION_COUNTDOWN_MS + MAX_GAP_MS &&
      report.last <= now && now - report.last <= MAX_GAP_MS
  }

  /** Out of sight for longer than a brief transition since the countdown ending at `fireAt` began. */
  interrupted(id: string, fireAt: number, now = Date.now()): boolean {
    const report = this.reports.get(id)
    return !report || now - report.last > MAX_GAP_MS || report.first > fireAt - SC_RESERVATION_COUNTDOWN_MS + MAX_GAP_MS
  }
}

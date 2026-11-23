import { isActiveReservation, type ScReservation } from '../shared/scReservation'

export function needsExitConfirmation(confirmed: boolean, activeWork: readonly string[]): boolean {
  return !confirmed && activeWork.length > 0
}

/**
 * What would be lost by closing or reloading the window right now, in words. Reservations only live for this run of the
 * app and are never restarted, so cancelling them silently would look like they simply never fired. 独轮车 is not listed:
 * closing the window is how it is meant to end, and it stops without asking.
 */
export function describeActiveWork(work: { reservations: readonly ScReservation[]; paying: boolean }): string[] {
  const lines: string[] = []
  if (work.paying) lines.push('有一笔付款正在提交，结果可能看不到')
  const sc = work.reservations.filter(item => isActiveReservation(item) && item.action === 'superchat').length
  const danmaku = work.reservations.filter(item => isActiveReservation(item) && item.action !== 'superchat').length
  if (sc) lines.push(`${sc} 个预约 SC 会被取消`)
  if (danmaku) lines.push(`${danmaku} 个预约弹幕会被取消`)
  return lines
}

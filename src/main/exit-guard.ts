import { isActiveReservation, type ScReservation } from '../shared/scReservation'

/**
 * What would be lost by closing or reloading the window right now, in words. Reservations only live for this run of the
 * app and are never restarted, so cancelling them silently would look like they simply never fired. 独轮车 is not listed:
 * closing the window is how it is meant to end, and it stops without asking.
 */
export function describeActiveWork(work: { reservations: readonly ScReservation[]; paying: boolean; checking?: boolean; recordings?: number }): string[] {
  const lines: string[] = []
  if (work.paying || work.reservations.some(item => item.action === 'superchat' && item.phase === 'sending')) {
    lines.push('有一笔付款已提交，无法撤回，中断后可能看不到结果')
  } else if (work.checking) lines.push('正在核对的付款会被取消')
  if (work.reservations.some(item => item.action === 'danmaku' && item.phase === 'sending')) lines.push('正在发送的预约弹幕无法撤回')
  const cancellable = work.reservations.filter(item => isActiveReservation(item) && item.phase !== 'sending')
  const sc = cancellable.filter(item => item.action === 'superchat').length
  const danmaku = cancellable.length - sc
  if (sc) lines.push(`${sc} 个预约 SC 会被取消`)
  if (danmaku) lines.push(`${danmaku} 个预约弹幕会被取消`)
  if (work.recordings) lines.push(`${work.recordings} 个直播间正在录像，将被停止`)
  return lines
}

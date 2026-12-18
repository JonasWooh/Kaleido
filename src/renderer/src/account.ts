import type { AutoSendState } from '../../shared/autoSend'
import type { PlaybackState } from '../../shared/player'
import { isActiveReservation, type ScReservation } from '../../shared/scReservation'
import type { AuthStatus } from '../../shared/types'

/**
 * Logging out stops every 独轮车, cancels every reservation not yet submitted and stops every picture. Undefined when
 * none of them is running: the logout then needs no question.
 */
export function logoutImpact(tasks: readonly AutoSendState[], reservations: readonly ScReservation[], playback?: PlaybackState): string | undefined {
  const sending = tasks.filter(task => task.phase === 'running' || task.phase === 'paused').length
  const reserved = reservations.filter(isActiveReservation).length
  const playing = playback?.rooms.filter(room => room.playing).length ?? 0
  const parts = [
    ...(sending ? [`停止 ${sending} 个独轮车`] : []),
    ...(reserved ? [`取消 ${reserved} 个预约`] : []),
    ...(playing ? [`停止 ${playing} 路画面`] : []),
  ]
  return parts.length ? `退出会${parts.join('、')}` : undefined
}

/** Read at the click, from the main process: what the top bar shows may lag behind by a push. */
export async function readLogoutImpact(): Promise<string | undefined> {
  const [tasks, reservations, playback] = await Promise.all([
    window.api.autoSend.list().catch(() => []),
    window.api.scReservations.list().catch(() => []),
    window.api.player.playbackState().catch(() => undefined),
  ])
  return logoutImpact(tasks, reservations, playback)
}

/** The same account and the same things to show: a push that changes nothing re-renders nothing. */
export function sameAuth(a: AuthStatus | undefined, b: AuthStatus): boolean {
  if (!a || a.loggedIn !== b.loggedIn) return false
  if (a.loggedIn && b.loggedIn) return a.user.uid === b.user.uid && a.user.uname === b.user.uname && a.user.face === b.user.face
  return !a.loggedIn && !b.loggedIn && !!a.unconfirmed === !!b.unconfirmed
}
